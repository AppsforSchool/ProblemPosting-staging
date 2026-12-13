import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { AppFrame, type MeInfo } from '../components/AppFrame'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { isSameIndexSet, currentYearMonth, parseProblems, shuffleArray, type FavoriteEntry, type Problem } from '../features/answer/answerData'
import { gradeDescriptiveAnswer } from '../features/answer/gemini'
import { arrayRemove, arrayUnion, collection, db, doc, getDoc, getDocs, hedged, increment, orderBy, query, serverTimestamp, setDoc, updateDoc } from '../firebase'
import { runFirestoreDiagnostics } from '../lib/diag'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNote, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished, startPush } from '../lib/push'
import { getUserCache, hasActivePrize, setUserCache, toMillisOrNull } from '../lib/userCache'
import { useDialog } from '../ui/DialogProvider'

// ★ 解答（問題集）。既存の answer.html + answerScript.js と同じHTML構造・同じ挙動。
//   ・読み込み：自分の情報・問題集・問題を同時に取得 → 権限の確認 → 画像を先読み → 最初の問題を表示して、読み込み画面を閉じる。
//   ・問題の形式：single（1つ選ぶ）／multiple（複数選ぶ。選んだ集合が、正解の集合と同じなら正解）／
//     text（単語記述。前後の空白を除いた文字列が、正解のどれかと完全一致なら正解）／descriptive（記述。AI採点）。
//   ・「スキップ」は、不正解扱いで、解答数にも数えない。
//   ・書き込み：解答のたびに users_random.monthlyProblemCounts.<年月> を +1／最後に問題集の solvedBy に自分を追加／
//     お気に入りは users_random.favorites（{type:'problem', bookId, index}）。**この形は変えない**。
//   ・アドレス：#/books/<ID>/answer?shuffle=1&favoritesOnly=1（既存の answer.html?id=<ID>&shuffle=1&favoritesOnly=1）。

/** 初回表示で、画像の読み込みを待つ上限。超えた分は、そのまま裏で読み込みを続け、読み込み画面は、先に閉じる。 */
const IMAGE_WAIT_LIMIT_MS = 3000

/** 解答のモーダルに出す内容（既存の lastAnswerResult / showAnswerModal / showDescriptiveModal の state）。 */
type AnswerResult =
	| { kind: 'choice'; isCorrect: boolean | null } // null = スキップ
	| { kind: 'desc'; phase: 'grading' }
	| { kind: 'desc'; phase: 'error' }
	| { kind: 'desc'; phase: 'skipped' }
	| { kind: 'desc'; phase: 'result'; score: number; reason: string; model: string }

/** 1枚の画像を読み込む。失敗しても、他の画像の読み込みを止めないよう、常に完了する。 */
function preloadImage(url: string): Promise<void> {
	return new Promise((resolve) => {
		if (!url) {
			resolve()
			return
		}
		const img = new Image()
		img.onload = () => resolve()
		img.onerror = () => resolve()
		img.src = url
		// 回線が遅い・画像が返ってこない場合に、読み込み画面が閉じなくならないよう、8秒で打ち切る（あとからでも、表示はされる）
		setTimeout(resolve, 8000)
	})
}

export default function AnswerPage() {
	const { userId: authUserId } = useAuth()
	const dialog = useDialog()
	const navigate = useNavigate()
	const { id: bookIdParam } = useParams()
	const { search } = useLocation()
	const myUserId = authUserId || ''
	const bookId = bookIdParam || ''

	// ---- 読み込み画面 ----
	const stage = useLoadingStage('問題を読み込んでいます｡')
	const { setStage, createReadTracker } = stage
	const [overlayHidden, setOverlayHidden] = useState(false)
	const [noPermission, setNoPermission] = useState(false)

	// ---- 自分・問題集 ----
	const [me, setMe] = useState<MeInfo | null>(null)
	const [meIsAdmin, setMeIsAdmin] = useState(false)
	const [title, setTitle] = useState('loading...')
	const [ready, setReady] = useState(false)
	const [problems, setProblems] = useState<Problem[]>([])
	const myFavorites = useRef<FavoriteEntry[]>([])
	const correctCount = useRef(0)
	const lastDescriptiveSubmission = useRef<string | null>(null)

	// ---- いま解いている問題の状態（既存の nextProblem で、問題ごとに初期化されていたもの） ----
	const [index, setIndex] = useState(0)
	const [choiceOrder, setChoiceOrder] = useState<number[]>([])
	const [selected, setSelected] = useState<number[]>([])
	const [marks, setMarks] = useState<Record<number, 'correct' | 'incorrect'>>({})
	const [textInput, setTextInput] = useState('')
	const [descInput, setDescInput] = useState('')
	const [locked, setLocked] = useState(false) // 解答・スキップのあと（入力欄・選択肢・ボタンが使えない）
	const [skipDisabled, setSkipDisabled] = useState(false)
	const [answered, setAnswered] = useState(false) // 解答のモーダルを出したあと（「答える」「スキップ」の列を隠す）
	const [modalOpen, setModalOpen] = useState(false)
	const [lastResult, setLastResult] = useState<AnswerResult | null>(null)
	const [favorited, setFavorited] = useState(false)
	const [favText, setFavText] = useState('☆ お気に入りに追加')
	const [favDisabled, setFavDisabled] = useState(false)

	// ---- 結果・感想 ----
	const [resultOpen, setResultOpen] = useState(false)
	const [impressionOpen, setImpressionOpen] = useState(false)
	const [impressionText, setImpressionText] = useState('')
	const [impressionLoading, setImpressionLoading] = useState(false)
	const [impressionSaving, setImpressionSaving] = useState(false)

	// ---- 問題の切り替え（既存の nextProblem） ----
	const showProblem = useCallback(
		(list: Problem[], i: number) => {
			const p = list[i]
			setIndex(i)
			setSelected([])
			setMarks({})
			setTextInput('')
			setDescInput('')
			setLocked(false)
			setSkipDisabled(false)
			setAnswered(false)
			setModalOpen(false)
			setLastResult(null)
			lastDescriptiveSubmission.current = null
			const isFav = myFavorites.current.some((f) => f && f.type === 'problem' && f.bookId === bookId && f.index === p.originalIndex)
			setFavorited(isFav)
			setFavText(isFav ? '★ お気に入りに追加済み' : '☆ お気に入りに追加')
			setFavDisabled(false)
			if (p.answerType === 'text' || p.answerType === 'descriptive') {
				setChoiceOrder([])
			} else {
				const order = p.choices.map((_, k) => k)
				setChoiceOrder(p.shuffleChoices ? shuffleArray(order) : order)
			}
		},
		[bookId],
	)

	// ---- 読み込み（既存の onAuthStateChanged の、ログイン済みのときの中身） ----
	useEffect(() => {
		if (!myUserId || !bookId) return
		let cancelled = false
		perfMark('DOMContentLoaded（DOM構築完了まで）')
		setStage('Firebaseに接続しています｡', 5, 15)

		void (async () => {
			perfMark('ログイン状態の確定（Firebase Auth）')
			// ★ プッシュ通知の初期化（失敗しても、問題の表示には影響させない。結果は待たない）
			startPush(myUserId)

			// ★ 自分のユーザー情報・問題集の情報・問題の一覧は、互いに依存しない（権限の判定は、取得後に行う）ので、
			//   順番に待たず、同時に発行する。hedged() は、読み取りが4秒返らないときに、同じ読み取りを出し直す
			setStage('ユーザー情報・問題を読み込んでいます｡', 15, 65)
			const trackRead = createReadTracker(3, 15, 65)
			const userSnapshotPromise = trackRead('ユーザー情報', hedged(() => getDoc(doc(db, 'users_random', myUserId))))
			const bookSnapshotPromise = trackRead('問題集の情報', hedged(() => getDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId))))
			const problemsSnapshotPromise = trackRead(
				'問題',
				hedged(() => getDocs(query(collection(db, 'ProblemPosting', 'books', 'data', bookId, 'problems'), orderBy('no')))),
			)
			// ★ 権限が無くて使われないまま失敗した場合に、「未処理のエラー」として残らないようにしておく
			bookSnapshotPromise.catch(() => {})
			problemsSnapshotPromise.catch(() => {})

			const userSnapshot = await userSnapshotPromise
			if (cancelled) return
			// ※ ユーザー文書がなければ、ここで TypeError になる（既存と同じ）
			const userData = userSnapshot.data() as Record<string, unknown>
			perfMark('自分のユーザー情報の取得（Firestore）')
			myFavorites.current = (userData.favorites as FavoriteEntry[]) || []
			setUserCache(myUserId, {
				name: userData.name as string,
				isAdmin: userData.isAdmin as boolean,
				imageUrl: (userData.imageUrl as string) || '',
				profileText: (userData.profileText as string) || '',
				prizeGrantedAt: toMillisOrNull(userData.prizeGrantedAt),
			})
			const isAdmin = (userData.isAdmin as boolean) || false
			setMeIsAdmin(isAdmin)
			setMe({ name: userData.name as string, isAdmin, nameClass: isAdmin ? 'admin' : hasActivePrize(getUserCache(myUserId)) ? 'prize' : '' })

			// ---- 問題集と問題の読み込み（既存の loadProblemBook） ----
			let loaded: Problem[] | null = null
			try {
				const bookData = await bookSnapshotPromise
				if (!bookData.exists()) {
					loaded = null
				} else {
					const isPrivate = !!bookData.get('isPrivate')
					const madeBy = bookData.get('madeBy')
					// ★ 非公開の問題集は、作成者本人か管理者以外は、IDを知っていても解けないようにする
					if (isPrivate && madeBy !== myUserId && !isAdmin) {
						loaded = null
					} else {
						setTitle(bookData.get('title'))
						const problemsSnapshot = await problemsSnapshotPromise
						let list = parseProblems(problemsSnapshot.docs)

						// ★ 「お気に入りの問題だけを解く」が指定されていたら、この問題集についてのお気に入り（シャッフル順に依存しない、元の番号）だけに絞り込む
						const params = new URLSearchParams(search)
						if (params.get('favoritesOnly') === '1') {
							const favoriteIndexes = new Set(myFavorites.current.filter((f) => f && f.type === 'problem' && f.bookId === bookId).map((f) => f.index))
							list = list.filter((p) => favoriteIndexes.has(p.originalIndex))
							if (list.length === 0) {
								await dialog.alert('お気に入りに登録された問題がありません。')
								loaded = null
							}
						}
						if (list.length > 0) {
							const shuffleRequested = params.get('shuffle') === '1'
							const shuffleAllowed = !!bookData.get('shuffleProblems')
							if (shuffleRequested && shuffleAllowed) list = shuffleArray(list)
							loaded = list
						}
					}
				}
			} catch (error) {
				console.log(error)
				await dialog.alert(String(error))
				loaded = null
			}
			if (cancelled) return
			perfMark('問題集・問題の到着待ちと整理（Firestore）')
			if (!loaded) {
				setOverlayHidden(true)
				setNoPermission(true)
				return
			}

			// ---- 問題内の画像を、読み込み画面のうちに、まとめて読み込んでおく（解答中に切り替えても、すぐ表示できる） ----
			const imageUrls = loaded.map((p) => p.imageUrl).filter((url) => !!url)
			if (imageUrls.length > 0) {
				let loadedCount = 0
				// 画像の読み込みの進捗は、全体の進捗バーのうち、70%〜95%の区間にする
				const percentFor = (count: number) => 70 + (count / imageUrls.length) * 25
				setStage(`画像を読み込んでいます (${loadedCount}/${imageUrls.length})｡`, percentFor(loadedCount))
				const allLoaded = Promise.all(
					imageUrls.map((url) =>
						preloadImage(url).then(() => {
							loadedCount++
							setStage(`画像を読み込んでいます (${loadedCount}/${imageUrls.length})｡`, percentFor(loadedCount))
						}),
					),
				)
				const timedOut = await Promise.race([allLoaded.then(() => false), new Promise<boolean>((resolve) => setTimeout(() => resolve(true), IMAGE_WAIT_LIMIT_MS))])
				if (timedOut) perfNote(`画像の読み込み待ちを${IMAGE_WAIT_LIMIT_MS / 1000}秒で打ち切りました（${loadedCount}/${imageUrls.length}枚が完了。残りは裏で読み込み続行）`)
			}
			if (cancelled) return
			perfMark('画像の読み込み')

			setProblems(loaded)
			setReady(true)
			showProblem(loaded, 0)
			perfMark('最初の問題の表示')

			// ---- 読み込み完了（既存の finishLoading） ----
			setStage('読み込みが完了しました｡', 100)
			setOverlayHidden(true)
			perfMark('オーバーレイを閉じて表示')
			notifyPageLoadFinished()
			perfNotifyReportAvailable({ isAdmin, page: 'answer.html（問題を解く）', diagnostics: () => runFirestoreDiagnostics(myUserId) })

			// ★ 最終アクセス日時の更新。優先度が低いので、他の読み込みを妨げないよう、待たずに投げっぱなしにする
			setDoc(doc(db, 'users_random', myUserId), { lastOpenedAt: serverTimestamp() }, { merge: true }).catch((error) => console.error('最終アクセス日時の更新エラー:', error))
		})()

		return () => {
			cancelled = true
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [myUserId, bookId, search])

	const problem: Problem | undefined = problems[index]
	const isLast = problems.length > 0 && index === problems.length - 1

	// ---- 解答のモーダルを出す（既存の showAnswerModal / showDescriptiveModal） ----
	const openResult = (result: AnswerResult) => {
		setLastResult(result)
		setAnswered(true)
		setModalOpen(true)
	}

	/** 月ごとの解答済み問題数を加算する（key: YYYYMM, value: 問題数）。待たずに投げっぱなし。 */
	const incrementMonthlyProblemCount = () => {
		setDoc(doc(db, 'users_random', myUserId), { monthlyProblemCounts: { [currentYearMonth()]: increment(1) } }, { merge: true }).catch((error) =>
			console.error('月間解答数の更新エラー:', error),
		)
	}

	// ---- 記述式の採点（既存の runDescriptiveGrading） ----
	const runDescriptiveGrading = async (submittedText: string) => {
		if (!problem) return
		lastDescriptiveSubmission.current = submittedText
		openResult({ kind: 'desc', phase: 'grading' })
		try {
			const result = await gradeDescriptiveAnswer({
				problem: problem.problem,
				modelAnswer: problem.modelAnswer,
				gradingCriteria: problem.gradingCriteria,
				submittedText,
				imageUrl: problem.imageUrl,
			})
			// 6/10点以上を「正解」扱いとして、結果画面の正解数にカウントする（あくまで、目安の合格ライン）
			if (result.score >= 6) correctCount.current++
			openResult({ kind: 'desc', phase: 'result', score: result.score, reason: result.reason, model: result.model })
		} catch (error) {
			console.error('Gemini採点エラー:', error)
			await dialog.alert('採点でエラーが発生しました。\n' + (error && (error as Error).message ? (error as Error).message : error))
			openResult({ kind: 'desc', phase: 'error' })
		}
	}

	// ---- 「答える」 ----
	const handleAnswerSubmit = async () => {
		if (!problem) return
		if (problem.answerType === 'descriptive') {
			const submittedText = descInput.trim()
			if (!submittedText) {
				await dialog.alert('答えを入力してください。')
				return
			}
			setLocked(true)
			setSkipDisabled(true)
			incrementMonthlyProblemCount()
			void runDescriptiveGrading(submittedText)
			return
		}

		if (problem.answerType === 'text') {
			const submittedText = textInput.trim()
			if (!submittedText) {
				await dialog.alert('答えを入力してください。')
				return
			}
			const isCorrect = (problem.answer as string[]).includes(submittedText)
			if (isCorrect) correctCount.current++
			setLocked(true)
			incrementMonthlyProblemCount()
			openResult({ kind: 'choice', isCorrect })
			return
		}

		const selectedIndices = selected
		if (selectedIndices.length === 0) {
			await dialog.alert('選択肢を選んでください。')
			return
		}
		const correctIndices = problem.answer as number[]
		const isCorrect = isSameIndexSet(selectedIndices, correctIndices)
		if (isCorrect) correctCount.current++

		const nextMarks: Record<number, 'correct' | 'incorrect'> = {}
		choiceOrder.forEach((k) => {
			if (correctIndices.includes(k)) nextMarks[k] = 'correct'
			else if (selectedIndices.includes(k)) nextMarks[k] = 'incorrect'
		})
		setMarks(nextMarks)
		setSelected([])
		setLocked(true)
		incrementMonthlyProblemCount()
		openResult({ kind: 'choice', isCorrect })
	}

	// ---- 「スキップ」（不正解扱いで、解答数にも数えない） ----
	const handleSkip = () => {
		if (!problem) return
		if (problem.answerType === 'text' || problem.answerType === 'descriptive') {
			// 入力欄を使えなくする
		} else {
			const correctIndices = problem.answer as number[]
			const nextMarks: Record<number, 'correct' | 'incorrect'> = {}
			choiceOrder.forEach((k) => {
				if (correctIndices.includes(k)) nextMarks[k] = 'correct'
			})
			setMarks(nextMarks)
			setSelected([])
		}
		setLocked(true)
		setSkipDisabled(true)
		if (problem.answerType === 'descriptive') openResult({ kind: 'desc', phase: 'skipped' })
		else openResult({ kind: 'choice', isCorrect: null })
	}

	// ---- モーダルを再度開く（問題タイプに応じて、同じ内容を出す） ----
	const reopenAnswerModal = () => {
		if (lastResult) openResult(lastResult)
	}

	const handleAnswerModalNext = () => {
		setModalOpen(false)
		const nextIndex = index + 1
		if (nextIndex < problems.length) {
			showProblem(problems, nextIndex)
		} else {
			// 結果の表示。解答済みの記録は、待たずに投げっぱなし
			setResultOpen(true)
			updateDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId), { solvedBy: arrayUnion(myUserId) }).catch((error) => console.error('解答済み記録エラー:', error))
		}
	}

	// ---- お気に入り（現在表示中の問題を、追加/解除。シャッフル順に依存しない、元の番号で管理する） ----
	const handleToggleFavorite = async () => {
		if (!problem) return
		const originalIndex = problem.originalIndex
		const favoriteEntry: FavoriteEntry = { type: 'problem', bookId, index: originalIndex }
		const isFavorited = favorited

		setFavDisabled(true)
		setFavText(isFavorited ? '削除中...' : '追加中...')
		try {
			await setDoc(doc(db, 'users_random', myUserId), { favorites: isFavorited ? arrayRemove(favoriteEntry) : arrayUnion(favoriteEntry) }, { merge: true })
			if (isFavorited) {
				myFavorites.current = myFavorites.current.filter((f) => !(f && f.type === 'problem' && f.bookId === bookId && f.index === originalIndex))
				setFavText('☆ お気に入りに追加')
				setFavorited(false)
			} else {
				myFavorites.current.push(favoriteEntry)
				setFavText('★ お気に入りに追加済み')
				setFavorited(true)
			}
		} catch (error) {
			console.error('お気に入りの更新に失敗しました:', error)
			await dialog.alert('お気に入りの更新に失敗しました。\n' + error)
			setFavText(isFavorited ? '★ お気に入りに追加済み' : '☆ お気に入りに追加')
		} finally {
			setFavDisabled(false)
		}
	}

	// ---- 感想 ----
	const openImpressionModal = async () => {
		setImpressionText('')
		setImpressionLoading(true)
		setImpressionOpen(true)
		try {
			const bookSnap = await getDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId))
			const impressions = ((bookSnap.exists() && (bookSnap.data() as { impressions?: Record<string, string> }).impressions) || {}) as Record<string, string>
			setImpressionText(impressions[myUserId] || '')
		} catch (error) {
			console.error('感想の取得エラー:', error)
		} finally {
			setImpressionLoading(false)
		}
	}
	const saveImpression = async () => {
		const text = impressionText.trim()
		setImpressionSaving(true)
		try {
			await updateDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId), { [`impressions.${myUserId}`]: text })
			await dialog.alert('感想を保存しました。')
			setImpressionOpen(false)
		} catch (error) {
			console.error('感想の保存エラー:', error)
			await dialog.alert('感想の保存に失敗しました。\n' + error)
		} finally {
			setImpressionSaving(false)
		}
	}

	const goHome = () => navigate('/books') // 既存は ./app.html（ハッシュなし＝問題集の一覧）

	// ---- 表示用の計算 ----
	const answerType = problem ? problem.answerType : 'single'
	const isText = answerType === 'text'
	const isDescriptive = answerType === 'descriptive'
	const isSingle = answerType === 'single'
	const answerTypeLabel = isText ? '単語記述' : isDescriptive ? '記述' : isSingle ? '単数選択' : '複数選択'
	// 「答える」が押せるか（既存の updateAnswerButtonState。答えたあとは、使えない）
	const answerDisabled = locked || (isText ? textInput.trim() === '' : isDescriptive ? descInput.trim() === '' : selected.length === 0)
	const viewExplanationShown = answered && !(lastResult && lastResult.kind === 'desc' && lastResult.phase === 'grading')

	const modalView = problem && lastResult ? describeModal(lastResult, problem, isLast) : null

	return (
		<PageShell name="answer">
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall />

			<div id="no-permission-overlay" className={noPermission ? undefined : 'hidden'}>
				<h1>解答できません</h1>
				<p>この問題集を解く権限がありません。</p>
				<a
					href="#/books"
					className="answer-next-button"
					onClick={(e) => {
						e.preventDefault()
						goHome()
					}}
				>
					ホームにもどる
				</a>
			</div>

			<AppFrame
				myUserId={myUserId}
				me={me}
				meIsAdmin={meIsAdmin}
				headerTitle="問題投稿"
				modals={() => (
					<>
						<div id="answer-modal" className={'modal-overlay' + (modalOpen ? '' : ' hidden')}>
							<div className="modal-content answer-modal-content">
								<p
									id="answer-result-text"
									className={'answer-result-text' + (modalView && modalView.resultText ? ' ' + modalView.resultText.cls : ' hidden')}
								>
									{modalView && modalView.resultText ? modalView.resultText.text : ''}
								</p>
								<p id="grading-disclaimer-text" className={'grading-disclaimer-text' + (modalView && modalView.disclaimer ? '' : ' hidden')}>
									AIによる採点のため､誤りを含む可能性があります。
								</p>
								<p id="grading-model-text" className={'grading-model-text' + (modalView && modalView.modelText ? '' : ' hidden')}>
									{modalView && modalView.modelText ? modalView.modelText : ''}
								</p>

								<div id="grading-status-area" className={'grading-status-area' + (modalView && modalView.statusVisible ? '' : ' hidden')}>
									<p id="grading-status-text" className="grading-status-text">
										採点中...
									</p>
								</div>

								<div id="grading-error-area" className={'grading-error-area' + (modalView && modalView.errorVisible ? '' : ' hidden')}>
									<p id="grading-error-text" className="grading-error-text">
										時間を空けてもう一度試してください。
									</p>
									<button
										id="grading-retry-button"
										className="answer-next-button"
										onClick={() => {
											if (lastDescriptiveSubmission.current !== null) void runDescriptiveGrading(lastDescriptiveSubmission.current)
										}}
									>
										もう一度
									</button>
								</div>

								<div id="answer-correct-area" className={'answer-correct-area' + (modalView && modalView.correctVisible ? '' : ' hidden')}>
									<p id="answer-correct-label" className="answer-correct-label">
										{modalView ? modalView.correctLabel : '正解'}
									</p>
									<ul id="answer-correct-list" className="answer-correct-list">
										{modalView && modalView.correctItems.map((text, k) => <li key={k}>{text}</li>)}
									</ul>
								</div>
								<div id="grading-criteria-area" className={'answer-explanation-area' + (modalView && modalView.criteria ? '' : ' hidden')}>
									<p className="answer-explanation-label">採点基準</p>
									<p id="grading-criteria-text">{modalView && modalView.criteria ? modalView.criteria : ''}</p>
								</div>
								<div id="grading-reason-area" className={'answer-explanation-area' + (modalView && modalView.reason ? '' : ' hidden')}>
									<p className="answer-explanation-label">AIによる評価理由</p>
									<p id="grading-reason-text">{modalView && modalView.reason ? modalView.reason : ''}</p>
								</div>
								<div id="answer-explanation-area" className={'answer-explanation-area' + (modalView && modalView.explanation ? '' : ' hidden')}>
									<p className="answer-explanation-label">解説</p>
									<p id="answer-explanation-text">{modalView && modalView.explanation ? modalView.explanation : ''}</p>
								</div>
								<div id="answer-modal-actions-row" className={'answer-modal-actions' + (modalView && modalView.actionsRowVisible ? '' : ' hidden')}>
									<button id="show-problem-button" className={'secondary-next-button' + (modalView && modalView.showProblemVisible ? '' : ' hidden')} onClick={() => setModalOpen(false)}>
										問題を表示
									</button>
									<button
										id="answer-modal-next-button"
										className={'answer-next-button' + (modalView && modalView.nextVisible ? '' : ' hidden')}
										onClick={handleAnswerModalNext}
									>
										{modalView ? modalView.nextText : '次へ'}
									</button>
								</div>
							</div>
						</div>

						<div id="result-modal" className={'modal-overlay' + (resultOpen ? '' : ' hidden')}>
							<div className="modal-content answer-modal-content">
								<p className="result-title">結果発表</p>
								<p id="result-score-text" className="result-score-text">
									{`${correctCount.current} / ${problems.length} 問正解`}
								</p>
								<button id="write-impression-button" className="secondary-next-button" onClick={() => void openImpressionModal()}>
									感想を書く
								</button>
								<button id="result-home-button" className="answer-next-button" onClick={goHome}>
									ホームにもどる
								</button>
							</div>
						</div>

						<div id="impression-modal" className={'modal-overlay top-sheet' + (impressionOpen ? '' : ' hidden')}>
							<div className="modal-content top-sheet-content">
								<div className="modal-header">
									<p className="title">感想を書く</p>
									<span id="impression-modal-close" className="close-button" onClick={() => setImpressionOpen(false)}>
										&times;
									</span>
								</div>
								<textarea
									id="impression-input"
									rows={5}
									placeholder="この問題集の感想を書いてみましょう"
									value={impressionText}
									disabled={impressionLoading}
									onChange={(e) => setImpressionText(e.target.value)}
								></textarea>
								<button id="impression-save-button" className="answer-next-button" disabled={impressionSaving} onClick={() => void saveImpression()}>
									{impressionSaving ? '保存中...' : '保存する'}
								</button>
							</div>
						</div>
					</>
				)}
			>
				{() => (
					<main>
						<div className="books-container">
							<button
								id="home-button"
								className="home-button"
								aria-label="ホームへもどる"
								onClick={async () => {
									if (await dialog.confirm('本当にやめますか？')) goHome()
								}}
							>
								&larr; ホームへもどる
							</button>
							<div id="title-area">
								<p id="title-area-title">{title}</p>
								<div id="gauge-area">
									<div className="gauge-container">
										<div id="gauge-bar" className="gauge-bar" style={{ width: problems.length ? `${((index + 1) / problems.length) * 100}%` : undefined }}></div>
									</div>
									<p id="title-area-count">
										<span id="now-problem-count">{ready ? index + 1 : ''}</span>/<span id="all-problems-count">{problems.length || ''}</span>
									</p>
								</div>
							</div>

							<div id="problem-area" className={'problem-area' + (ready ? '' : ' hidden')}>
								<p id="answer-type-text">{ready ? answerTypeLabel : ''}</p>
								<p id="problem-text">{problem ? problem.problem : ''}</p>
								<img id="problem-image" className={'problem-image' + (problem && problem.imageUrl ? '' : ' hidden')} alt="問題の画像" src={problem && problem.imageUrl ? problem.imageUrl : undefined} />
								<button id="favorite-button" type="button" className={'favorite-button' + (favorited ? ' is-favorited' : '')} disabled={favDisabled} onClick={() => void handleToggleFavorite()}>
									{favText}
								</button>
								<div id="choices-area" className={'choices-area' + (isText || isDescriptive ? ' hidden' : '')}>
									{choiceOrder.map((k) => {
										const mark = marks[k]
										const active = selected.includes(k)
										return (
											<button
												key={k}
												data-index={k}
												className={[active ? 'active' : '', mark || ''].filter(Boolean).join(' ') || undefined}
												disabled={locked}
												onClick={() => {
													if (isSingle) setSelected([k])
													else setSelected((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]))
												}}
											>
												{problem ? problem.choices[k] : ''}
											</button>
										)
									})}
								</div>
								<input
									type="text"
									id="text-answer-input"
									className={'text-answer-input' + (isText ? '' : ' hidden')}
									placeholder="答えを入力してください"
									autoComplete="off"
									autoCorrect="off"
									autoCapitalize="off"
									spellCheck={false}
									value={textInput}
									disabled={locked}
									onChange={(e) => setTextInput(e.target.value)}
								/>
								<textarea
									id="descriptive-answer-input"
									className={'descriptive-answer-input' + (isDescriptive ? '' : ' hidden')}
									rows={6}
									placeholder="ここに解答を記述してください"
									autoCorrect="off"
									spellCheck={false}
									value={descInput}
									disabled={locked}
									onChange={(e) => setDescInput(e.target.value)}
								></textarea>
								<div className={'answer-actions' + (answered ? ' hidden' : '')}>
									<button id="answer-button" disabled={answerDisabled} onClick={() => void handleAnswerSubmit()}>
										答える
									</button>
									<button id="skip-button" className="skip-button" disabled={skipDisabled} onClick={handleSkip}>
										スキップ
									</button>
								</div>
								<button id="view-explanation-button" className={'answer-next-button' + (viewExplanationShown ? '' : ' hidden')} onClick={reopenAnswerModal}>
									解説をみる
								</button>
							</div>
						</div>
					</main>
				)}
			</AppFrame>
		</PageShell>
	)
}

interface ModalView {
	resultText: { text: string; cls: string } | null
	disclaimer: boolean
	modelText: string | null
	statusVisible: boolean
	errorVisible: boolean
	correctVisible: boolean
	correctLabel: string
	correctItems: string[]
	criteria: string | null
	reason: string | null
	explanation: string | null
	actionsRowVisible: boolean
	showProblemVisible: boolean
	nextVisible: boolean
	nextText: string
}

/** 解答のモーダルの表示内容を決める（既存の showAnswerModal / showDescriptiveModal の、要素ごとの表示・非表示と文言）。 */
function describeModal(result: AnswerResult, problem: Problem, isLast: boolean): ModalView {
	const nextText = isLast ? '結果を見る' : '次へ'
	const empty: ModalView = {
		resultText: null,
		disclaimer: false,
		modelText: null,
		statusVisible: false,
		errorVisible: false,
		correctVisible: false,
		correctLabel: '正解',
		correctItems: [],
		criteria: null,
		reason: null,
		explanation: null,
		actionsRowVisible: true,
		showProblemVisible: true,
		nextVisible: true,
		nextText,
	}

	if (result.kind === 'choice') {
		const items = problem.answerType === 'text' ? (problem.answer as string[]) : (problem.answer as number[]).map((k) => problem.choices[k])
		return {
			...empty,
			resultText: result.isCorrect === null ? null : { text: result.isCorrect ? '正解！' : '不正解...', cls: result.isCorrect ? 'correct-text' : 'incorrect-text' },
			correctVisible: true,
			correctItems: items,
			explanation: problem.explanation || null,
		}
	}

	// ---- 記述式 ----
	if (result.phase === 'grading') {
		// 採点中は、結果を確実に確認してもらうため、閉じる手段を出さない
		return { ...empty, statusVisible: true, actionsRowVisible: false }
	}
	if (result.phase === 'error') {
		// 採点に失敗しても、行き詰まらないよう、問題に戻れるようにしておく（「次へ」は出さない）
		return { ...empty, errorVisible: true, nextVisible: false }
	}
	// "result"（採点完了）または "skipped"（スキップ）：模範解答などを、まとめて表示する
	const view: ModalView = {
		...empty,
		correctVisible: true,
		correctLabel: '模範解答',
		correctItems: [problem.modelAnswer],
		criteria: problem.gradingCriteria || null,
		explanation: problem.explanation || null,
	}
	if (result.phase === 'result') {
		view.resultText = { text: `${result.score}/10点`, cls: result.score >= 6 ? 'correct-text' : 'incorrect-text' }
		view.disclaimer = true
		if (result.model) view.modelText = `採点モデル: ${result.model}`
		if (result.reason) view.reason = result.reason
	}
	return view
}
