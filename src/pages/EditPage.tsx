import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { createIdSource, newProblemDraft, problemFromPrefill, validateProblems, type ProblemDraft } from '../features/editor/bookDraft'
import {
	applyBackupSnapshot,
	applyImportedBookJson,
	checkImportedBookJson,
	collectBackupSnapshot,
	exportBookData,
	initialBookForm,
	type BookFormState,
} from '../features/editor/bookForm'
import { BookEditorForm } from '../features/editor/BookEditorForm'
import { GRADE_OPTIONS, normalizeSelectValue, SUBJECT_OPTIONS } from '../features/editor/constants'
import { clearBackup, loadBackup, saveBackup, useDraftBackupScheduler } from '../features/editor/draftBackup'
import { downloadJsonFile, safeFileName } from '../features/editor/jsonFile'
import { collection, db, doc, getDoc, getDocs, hedged, orderBy, query, serverTimestamp, setDoc, writeBatch } from '../firebase'
import { runFirestoreDiagnostics } from '../lib/diag'
import { uploadImageToImgbb } from '../lib/imageUpload'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished, sendPushToAllOthers, startPush } from '../lib/push'
import { useDialog } from '../ui/DialogProvider'

// ★ 問題集の編集・削除（既存の edit.html + editScript.js）。ルートは #/books/<ID>/edit。
//   ・共通の枠（AppFrame）は、ない。入力フォームは、作成（MakePage）と共用（features/editor/BookEditorForm）。
//   ・作成者本人か管理者だけが編集できる。それ以外は、全面に「編集できません」を出す。
//   ・一度公開した問題集は、非公開に戻せない（管理者は戻せる）。
//   ・更新：問題集を update し、既存の problems を全部消して、新しいIDで作り直す（1つの writeBatch）。
//     非公開→公開に変わったときだけ、全員（自分以外）に通知。削除：problems と問題集を、1つの writeBatch で消す。
//   ・下書きは、問題集ごと（problemBookBackup_edit_<ID>）。
//
//   ★ 既存からの、ユーザーの指示による修正（MIGRATION.md「挙動の変更点」）：
//     1. 下書きを復元して保存しても、既存の画像が外れない（下書きの問題に imageUrl を入れる。features/editor/bookForm.ts）
//     2. 読み込みに失敗したとき、読み込み画面が止まったままにならない（アラートのあと、一覧へ戻る）

export default function EditPage() {
	const { id: bookId = '' } = useParams()
	const { userId } = useAuth()
	const myUserId = userId ?? ''
	const dialog = useDialog()
	const navigate = useNavigate()
	const stage = useLoadingStage('読み込んでいます｡', 0)
	const { setStage, createReadTracker } = stage

	const ids = useRef(createIdSource())
	// ★ 読み込みが終わるまでは、問題は0件（既存の edit.html は、#problems-list が空で始まる。作成と違い、空の問題を用意しない）
	const [form, setForm] = useState<BookFormState>(() => ({ ...initialBookForm(ids.current), problems: [] }))
	const formRef = useRef(form)
	formRef.current = form

	const [overlayHidden, setOverlayHidden] = useState(false)
	const [initialLoadDone, setInitialLoadDone] = useState(false)
	const [noPermission, setNoPermission] = useState(false)
	const [busy, setBusy] = useState(false)
	// 読み込みのあとに決まる値（既存の meIsAdmin / wasAlreadyPublic）。下書きの保存など、あとから参照するので、refにも持つ
	const [meIsAdmin, setMeIsAdmin] = useState(false)
	const [wasAlreadyPublic, setWasAlreadyPublic] = useState(false)
	const meta = useRef({ isAdmin: false, wasPublic: false })

	const containerRef = useRef<HTMLDivElement>(null)
	const jsonInputRef = useRef<HTMLInputElement>(null)
	const backupKey = `problemBookBackup_edit_${bookId}`

	const snapshot = (f: BookFormState) => collectBackupSnapshot(f, { includeMadeBy: meta.current.isAdmin, includeImageUrl: true })

	// ★ 最終アクセス日時の更新（既存の updateLastChecked）。優先度が低いので、待たずに投げっぱなしにする
	const updateLastChecked = () => {
		setDoc(doc(db, 'users_random', myUserId), { lastOpenedAt: serverTimestamp() }, { merge: true }).catch((error) =>
			console.error('最終アクセス日時の更新エラー:', error),
		)
	}

	// ---- 読み込み（既存の onAuthStateChanged の、ログイン済みのときの中身 + loadBookData） ----
	useEffect(() => {
		if (!myUserId || !bookId) return
		let cancelled = false
		perfMark('DOMContentLoaded（DOM構築完了まで）')

		void (async () => {
			perfMark('ログイン状態の確定（Firebase Auth）')
			// ★ プッシュ通知の初期化（失敗しても、編集画面の表示には影響させない。結果は待たない）
			startPush(myUserId)

			try {
				// ★ 自分のユーザー情報・問題集の情報・問題の一覧は、互いに依存しない（権限の判定は、取得後に行う）ので、同時に発行する
				setStage('ユーザー情報・問題集を読み込んでいます｡', 15, 80)
				const trackRead = createReadTracker(3, 15, 80)
				const userSnapshotPromise = trackRead('ユーザー情報', hedged(() => getDoc(doc(db, 'users_random', myUserId))))
				const bookSnapshotPromise = trackRead('問題集の情報', hedged(() => getDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId))))
				const problemsSnapshotPromise = trackRead(
					'問題',
					hedged(() => getDocs(query(collection(db, 'ProblemPosting', 'books', 'data', bookId, 'problems'), orderBy('no')))),
				)
				// ★ 権限が無くて使われないまま失敗した場合に、「未処理のエラー」として残らないようにしておく
				bookSnapshotPromise.catch(() => {})
				problemsSnapshotPromise.catch(() => {})

				const mySnapshot = await userSnapshotPromise
				if (cancelled) return
				const isAdmin = mySnapshot.exists() ? !!(mySnapshot.data() as Record<string, unknown>).isAdmin : false
				meta.current.isAdmin = isAdmin
				setMeIsAdmin(isAdmin)
				perfMark('自分のユーザー情報の取得（Firestore）')

				// ---- 問題集の読み込み（既存の loadBookData） ----
				setStage('問題集の情報を読み込んでいます｡', 45, 70)
				const bookSnap = await bookSnapshotPromise
				if (cancelled) return

				if (!bookSnap.exists()) {
					await dialog.alert('問題集が見つかりません。')
					if (cancelled) return
					navigate('/books')
					updateLastChecked() // 既存は、画面を移したあとも、loadBookData の後ろの updateLastChecked() が走る
					return
				}

				const bookData = bookSnap.data() as Record<string, unknown>

				if (bookData.madeBy !== myUserId && !isAdmin) {
					setOverlayHidden(true)
					setNoPermission(true)
				} else {
					const publicBefore = !bookData.isPrivate
					meta.current.wasPublic = publicBefore
					setWasAlreadyPublic(publicBefore)

					const problemsSnap = await problemsSnapshotPromise
					if (cancelled) return
					perfMark('問題集・問題の到着待ち（Firestore）')
					setStage('問題を読み込んでいます｡', 70, 95)

					const problems: ProblemDraft[] = problemsSnap.docs.map((d) => {
						const data = d.data() as Record<string, unknown>
						const answer = (data.answer as unknown[]) || []
						const inferredAnswerType = answer.length === 1 ? 'single' : 'multiple'
						return problemFromPrefill(
							{
								problem: data.problem || '',
								choices: data.choices || [],
								answer,
								answerType: data.answerType || inferredAnswerType,
								modelAnswer: data.modelAnswer || '',
								gradingCriteria: data.gradingCriteria || '',
								shuffleChoices: data.shuffleChoices || false,
								explanation: data.explanation || '',
								imageUrl: data.imageUrl || '',
							},
							ids.current,
						)
					})
					if (problems.length === 0) problems.push(newProblemDraft(ids.current))

					const loadedForm: BookFormState = {
						title: (bookData.title as string) || '',
						description: (bookData.description as string) || '',
						madeBy: isAdmin ? (bookData.madeBy as string) || '' : '',
						subjectId: normalizeSelectValue(String(bookData.subjectId || 0), SUBJECT_OPTIONS),
						gradeId: normalizeSelectValue(String(bookData.gradeId || 0), GRADE_OPTIONS),
						shuffleProblems: !!bookData.shuffleProblems,
						isPrivate: !!bookData.isPrivate,
						problems,
					}
					formRef.current = loadedForm
					setForm(loadedForm)
					perfMark('問題フォームの構築')

					// ---- 読み込み完了（既存の finishLoading。管理者にだけ、計測結果を表示） ----
					setStage('読み込みが完了しました｡', 100)
					setOverlayHidden(true)
					setInitialLoadDone(true)
					perfMark('オーバーレイを閉じて表示')
					notifyPageLoadFinished()
					perfNotifyReportAvailable({ isAdmin, page: 'edit.html（問題集の編集）', diagnostics: () => runFirestoreDiagnostics(myUserId) })

					// ★ 前回の作業データが残っていれば、復元するか確認する（この問題集専用のバックアップ枠）。待たない
					void checkForBackup()
				}
				if (cancelled) return
				updateLastChecked() // 既存は、権限がない場合も含めて、loadBookData のあとに必ず呼ぶ
			} catch (error) {
				console.error(error)
				if (cancelled) return
				await dialog.alert('問題集の読み込みに失敗しました。\n' + error)
				// ★ 既存は、アラートだけで、読み込み画面が止まったままだった（指示による修正）。
				//   空の入力欄を出すと、保存で、既存の問題集を空で上書きしてしまうため、一覧へ戻る【仮】
				if (cancelled) return
				navigate('/books')
				updateLastChecked()
			}
		})()
		return () => {
			cancelled = true
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [myUserId, bookId])

	// ---- 下書き（既存の checkForBackup / 自動保存） ----
	const checkForBackup = async () => {
		const data = loadBackup(backupKey)
		if (!data) return
		if (await dialog.confirm('前回の作業データが残っています。復元しますか？')) {
			// 一度公開された問題集は、非公開に戻せないため、復元のときも、公開設定を変えない
			const next = applyBackupSnapshot(formRef.current, data, ids.current, { keepVisibility: meta.current.wasPublic, isAdmin: meta.current.isAdmin })
			setForm(next)
		} else {
			clearBackup(backupKey)
		}
	}

	// 入力欄の input / change のたびに、800ミリ秒後に、そのときの最新の内容を保存する
	useDraftBackupScheduler(containerRef, () => saveBackup(backupKey, snapshot(formRef.current)))

	// ---- 問題の追加・削除・更新 ----
	const updateProblem = (uid: number, updater: (p: ProblemDraft) => ProblemDraft) =>
		setForm((cur) => ({ ...cur, problems: cur.problems.map((p) => (p.uid === uid ? updater(p) : p)) }))
	const removeProblem = (uid: number) => setForm((cur) => ({ ...cur, problems: cur.problems.filter((p) => p.uid !== uid) }))
	const addProblem = () => setForm((cur) => ({ ...cur, problems: [...cur.problems, newProblemDraft(ids.current)] }))

	// ---- JSONの書き出し・読み込み ----
	const handleExportJson = () => {
		const data = exportBookData(formRef.current)
		downloadJsonFile(data, safeFileName(data.title, 'problem-book'))
	}

	const handleImportJsonFile = (file: File | undefined, input: HTMLInputElement) => {
		if (!file) return
		const reader = new FileReader()
		reader.onload = async (e) => {
			try {
				const data = JSON.parse(String(e.target?.result ?? ''))
				await importBookJson(data)
			} catch (error) {
				console.error(error)
				await dialog.alert('JSONの読み込みに失敗しました。ファイルの形式を確認してください。\n' + error)
			}
		}
		reader.readAsText(file)
		input.value = ''
	}

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const importBookJson = async (data: any) => {
		const checked = checkImportedBookJson(data)
		if ('error' in checked) {
			await dialog.alert(checked.error)
			return
		}
		const isConfirmed = await dialog.confirm(`${checked.count}問を読み込みます。現在の問題はすべて置き換えられますがよろしいですか？（画像は引き継がれません）`)
		if (!isConfirmed) return

		const next = applyImportedBookJson(formRef.current, data, ids.current)
		formRef.current = next
		setForm(next)
		saveBackup(backupKey, snapshot(next)) // 既存の saveBackupNow()
	}

	// ---- 更新（既存の validateAndCollectPayload + handleUpdate） ----
	const handleUpdate = async () => {
		const f = formRef.current
		const title = f.title.trim()
		if (!title) {
			await dialog.alert('タイトルを入力してください。')
			return
		}

		const description = f.description.trim()
		const subjectId = Number(f.subjectId)
		const gradeId = Number(f.gradeId)
		const shuffleProblems = f.shuffleProblems
		// 一度公開された問題集は、UIを迂回されても非公開に戻せないようにする(ただし管理者は戻せる)
		const isPrivate = meta.current.wasPublic && !meta.current.isAdmin ? false : f.isPrivate

		let madeBy: string | null = null
		if (meta.current.isAdmin) {
			madeBy = f.madeBy.trim()
			if (!madeBy) {
				await dialog.alert('作成者のユーザーIDを入力してください。')
				return
			}
		}

		if (f.problems.length === 0) {
			await dialog.alert('問題を1問以上追加してください。')
			return
		}

		const validated = validateProblems(f.problems)
		if ('error' in validated) {
			await dialog.alert(validated.error)
			return
		}
		const problemsPayload = validated.payload

		if (!myUserId) {
			await dialog.alert('ユーザー情報を確認しています。少し待ってからもう一度お試しください。')
			return
		}

		setBusy(true)
		setOverlayHidden(false)
		setStage('問題集を更新しています｡', 10, 75)

		try {
			const imageCount = problemsPayload.filter((p) => p.imageFile).length
			if (imageCount > 0) {
				let uploadedCount = 0
				for (const p of problemsPayload) {
					if (p.imageFile) {
						uploadedCount++
						setStage(`画像をアップロードしています (${uploadedCount}/${imageCount})｡`, 10 + (uploadedCount / imageCount) * 60)
						p.imageUrl = await uploadImageToImgbb(p.imageFile)
					} else if (p.imageRemoved) {
						p.imageUrl = ''
					} else {
						p.imageUrl = p.existingImageUrl
					}
				}
				setStage('保存しています｡', 75, 95)
			} else {
				problemsPayload.forEach((p) => {
					p.imageUrl = p.imageRemoved ? '' : p.existingImageUrl
				})
			}

			const bookRef = doc(db, 'ProblemPosting', 'books', 'data', bookId)

			const existingProblemsSnap = await getDocs(collection(bookRef, 'problems'))

			const batch = writeBatch(db)
			const bookUpdateData: Record<string, unknown> = {
				title,
				description,
				subjectId,
				gradeId,
				problemCount: problemsPayload.length,
				shuffleProblems,
				isPrivate,
				updatedAt: serverTimestamp(),
			}
			if (meta.current.isAdmin && madeBy) bookUpdateData.madeBy = madeBy
			batch.update(bookRef, bookUpdateData)
			existingProblemsSnap.forEach((d) => batch.delete(d.ref))
			problemsPayload.forEach((p, index) => {
				const problemRef = doc(collection(bookRef, 'problems'))
				batch.set(problemRef, {
					no: index + 1,
					problem: p.problem,
					choices: p.choices,
					answer: p.answer,
					answerType: p.answerType,
					modelAnswer: p.modelAnswer,
					gradingCriteria: p.gradingCriteria,
					shuffleChoices: p.shuffleChoices,
					explanation: p.explanation,
					imageUrl: p.imageUrl,
				})
			})
			await batch.commit()

			// ★ 非公開→公開に変わった場合のみ、他のユーザーに通知する。結果は待たない
			//   ※ url は旧URLの形のまま（public/ のリダイレクトが、新しいルートに変換する）
			if (!meta.current.wasPublic && !isPrivate) {
				void sendPushToAllOthers(db, {
					senderId: myUserId,
					title: '新しい問題集が公開されました',
					body: `「${title}」が公開されました。`,
					url: `./answer.html?id=${bookId}`,
					topic: `book-published-${bookId}`,
				})
			}

			setStage('読み込みが完了しました｡', 100)
			await dialog.alert('問題集を更新しました！')
			clearBackup(backupKey)
			navigate('/books') // 既存は ./app.html
		} catch (error) {
			console.error(error)
			await dialog.alert('更新に失敗しました。\n' + error)
			setBusy(false)
			setOverlayHidden(true)
		}
	}

	// ---- 削除（既存の handleDeleteBook） ----
	const handleDeleteBook = async () => {
		const isConfirmed = await dialog.confirm('本当にこの問題集を削除しますか？この操作は取り消せません。', {
			okText: '削除する',
			danger: true,
		})
		if (!isConfirmed) return

		setBusy(true)
		setOverlayHidden(false)
		setStage('削除しています｡', 30, 95)

		try {
			const bookRef = doc(db, 'ProblemPosting', 'books', 'data', bookId)

			const problemsSnap = await getDocs(collection(bookRef, 'problems'))
			const batch = writeBatch(db)
			problemsSnap.forEach((d) => batch.delete(d.ref))
			batch.delete(bookRef)
			await batch.commit()

			setStage('読み込みが完了しました｡', 100)
			await dialog.alert('削除しました。')
			clearBackup(backupKey)
			navigate('/books') // 既存は ./app.html
		} catch (error) {
			console.error(error)
			await dialog.alert('削除に失敗しました。\n' + error)
			setBusy(false)
			setOverlayHidden(true)
		}
	}

	return (
		<PageShell name="edit">
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall={!initialLoadDone && !noPermission} />

			<div id="no-permission-overlay" className={noPermission ? '' : 'hidden'}>
				<h1>編集できません</h1>
				<p>この問題集を編集する権限がありません。</p>
				<button id="no-permission-home-button" className="answer-next-button" onClick={() => navigate('/books')}>
					ホームにもどる
				</button>
			</div>

			<header id="app-header">
				<div id="title-area">
					<a
						href="#/books"
						id="back-button"
						aria-label="一覧に戻る"
						onClick={(e) => {
							e.preventDefault()
							navigate('/books') // 既存は ./app.html
						}}
					>
						&larr;
					</a>
					<p id="header-title">問題集を編集</p>
				</div>
			</header>

			<main>
				<BookEditorForm
					mode="edit"
					containerRef={containerRef}
					form={form}
					setForm={setForm}
					ids={ids.current}
					showMadeBy={meIsAdmin}
					visibilityLocked={wasAlreadyPublic && !meIsAdmin}
					updateProblem={updateProblem}
					removeProblem={removeProblem}
					addProblem={addProblem}
					jsonInputRef={jsonInputRef}
					onImportJsonFile={handleImportJsonFile}
					onExportJson={handleExportJson}
					busy={busy}
					onSubmit={handleUpdate}
					onDelete={handleDeleteBook}
				/>
			</main>
		</PageShell>
	)
}
