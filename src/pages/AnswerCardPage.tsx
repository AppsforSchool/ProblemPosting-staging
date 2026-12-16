import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { AppFrame, type MeInfo } from '../components/AppFrame'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { shuffleArray, type FavoriteEntry } from '../features/answer/answerData'
import { ImpressionWriteModal } from '../features/answer/ImpressionWriteModal'
import { arrayRemove, arrayUnion, db, doc, getDoc, hedged, serverTimestamp, setDoc, updateDoc } from '../firebase'
import { runFirestoreDiagnostics } from '../lib/diag'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished, startPush } from '../lib/push'
import { getUserCache, hasActivePrize, setUserCache, toMillisOrNull } from '../lib/userCache'
import { useDialog } from '../ui/DialogProvider'

// ★ 暗記カードの学習。既存の answerCard.html + answerCardScript.js と同じHTML構造・同じ挙動。
//   ・読み込み：自分の情報・暗記カードを同時に取得 → 権限の確認 → 出題順を**常に**シャッフル → 最初のカードを表示して、読み込み画面を閉じる。
//   ・操作：「答えをみる」（表→裏）、「次へ」、左右のスワイプ（右から左：裏返す／次へ、左から右：表に戻す／前へ）。
//   ・アドレス：#/cards/<ID>/answer?flip=1&favoritesOnly=1（既存の answerCard.html?id=<ID>&flip=1&favoritesOnly=1）。
//     flip=1 は、「裏返しを許可」した暗記カードだけで有効（表と裏を入れ替えて出す）。
//   ・書き込み：最後のカードを過ぎたとき、暗記カードの solvedBy に自分を追加／お気に入りは users_random.favorites
//     （{type:'card', bookId, index}。index は、シャッフル・絞り込み前の元の番号）。**この形は変えない**。
//
//   ★ 裏返し・カードの切り替え・スワイプは、既存と同じ順序・同じタイミングで、CSSのクラスを直接付け外しする（Reactの再描画に任せない）。
//     CSSのアニメーション（transitionend）と、強制リフロー（offsetWidth）・requestAnimationFrame の順序に依存しているため。
//     この部分の要素は、className を、Reactから変えない（初期値のまま）。

interface CardData {
	front: string
	back: string
	/** 暗記カードの中での元の番号（シャッフル・絞り込みの前）。お気に入りは、この番号で管理する。 */
	originalIndex: number
}

const SWIPE_DISTANCE_THRESHOLD = 60 // px
/** ポインターをキャプチャし始める、横方向の動きの大きさ（px）。これ未満の動き（=タップ）では、キャプチャしない。 */
const SWIPE_CAPTURE_THRESHOLD = 10
export default function AnswerCardPage() {
	const { userId: authUserId } = useAuth()
	const dialog = useDialog()
	const navigate = useNavigate()
	const { id: deckIdParam } = useParams()
	const { search } = useLocation()
	const myUserId = authUserId || ''
	const deckId = deckIdParam || ''

	// ---- 読み込み画面 ----
	const stage = useLoadingStage('カードを読み込んでいます｡')
	const { setStage, createReadTracker } = stage
	const [overlayHidden, setOverlayHidden] = useState(false)
	const [noPermission, setNoPermission] = useState(false)

	// ---- 自分・暗記カード ----
	const [me, setMe] = useState<MeInfo | null>(null)
	const [meIsAdmin, setMeIsAdmin] = useState(false)
	const [title, setTitle] = useState('loading...')
	const [total, setTotal] = useState<number | null>(null)
	const [nowCount, setNowCount] = useState<number | null>(null)
	const [gaugeWidth, setGaugeWidth] = useState<string | undefined>(undefined)
	const [favorited, setFavorited] = useState(false)
	const [favText, setFavText] = useState('☆ お気に入りに追加')
	const [favDisabled, setFavDisabled] = useState(false)
	const [showBackDisabled, setShowBackDisabled] = useState(false)
	const [nextDisabled, setNextDisabled] = useState(false)
	const [impressionToken, setImpressionToken] = useState(0)
	const impressionCounter = useRef(0)

	// ---- 既存のモジュール変数（cardsData / currentCardIndex / isTransitioning / myFavorites） ----
	const cardsRef = useRef<CardData[]>([])
	const indexRef = useRef(0)
	const transitioningRef = useRef(false)
	const myFavorites = useRef<FavoriteEntry[]>([])
	const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())

	// ---- 要素（アニメーションの class を、直接付け外しする） ----
	const cardContainerEl = useRef<HTMLDivElement>(null)
	const cardFinishedEl = useRef<HTMLDivElement>(null)
	const flipCardContainerEl = useRef<HTMLDivElement>(null)
	const flipCardSlideEl = useRef<HTMLDivElement>(null)
	const flipCardEl = useRef<HTMLDivElement>(null)
	const flipCardPeekEl = useRef<HTMLDivElement>(null)
	const peekCardText = useRef<HTMLParagraphElement>(null)
	const peekCardButton = useRef<HTMLButtonElement>(null)
	const cardFrontText = useRef<HTMLParagraphElement>(null)
	const cardBackText = useRef<HTMLParagraphElement>(null)

	const later = (fn: () => void, ms: number) => {
		const id = setTimeout(() => {
			timers.current.delete(id)
			fn()
		}, ms)
		timers.current.add(id)
	}

	const isCardFavorited = (originalIndex: number) =>
		myFavorites.current.some((f) => f && f.type === 'card' && f.bookId === deckId && f.index === originalIndex)

	const applyFavoriteButton = (originalIndex: number) => {
		setFavDisabled(false)
		if (isCardFavorited(originalIndex)) {
			setFavText('★ お気に入りに追加済み')
			setFavorited(true)
		} else {
			setFavText('☆ お気に入りに追加')
			setFavorited(false)
		}
	}

	// ---- 覗き見レイヤー（次/前のカードを、切替アニメーション中だけ後ろにうっすら見せる） ----
	const showPeek = (text: string, faceClass: 'is-front' | 'is-back') => {
		const peek = flipCardPeekEl.current as HTMLDivElement
		;(peekCardText.current as HTMLParagraphElement).textContent = text
		;(peekCardButton.current as HTMLButtonElement).textContent = faceClass === 'is-front' ? '答えをみる' : '次へ'
		peek.classList.remove('is-front', 'is-back')
		peek.classList.add(faceClass)
		peek.classList.add('is-active')
	}
	const hidePeek = () => {
		;(flipCardPeekEl.current as HTMLDivElement).classList.remove('is-active', 'is-growing')
	}

	// ---- カードの表示（既存の showCard） ----
	const showCard = (index: number) => {
		const cards = cardsRef.current
		indexRef.current = index
		const flipCard = flipCardEl.current as HTMLDivElement
		const slide = flipCardSlideEl.current as HTMLDivElement
		flipCard.classList.remove('flipped')
		slide.classList.remove('card-exit-left', 'card-exit-right', 'card-enter')
		hidePeek()

		setGaugeWidth(`${((index + 1) / cards.length) * 100}%`)
		setNowCount(index + 1)
		;(cardFrontText.current as HTMLParagraphElement).textContent = cards[index].front
		;(cardBackText.current as HTMLParagraphElement).textContent = cards[index].back

		setShowBackDisabled(false)
		setNextDisabled(false)
		applyFavoriteButton(cards[index].originalIndex)
	}

	const isCardFlipped = () => (flipCardEl.current as HTMLDivElement).classList.contains('flipped')

	// ---- 表→裏 / 裏→表（カードの切り替えは伴わない、その場でのフリップ） ----
	const flipInPlace = (toBack: boolean) => {
		const flipCard = flipCardEl.current as HTMLDivElement
		setShowBackDisabled(true)
		setNextDisabled(true)

		// ★ 固定時間で戻すのではなく、実際に回転アニメーションが終わったタイミングで、ボタンを使えるように戻す
		let finalized = false
		const finalize = () => {
			if (finalized) return
			finalized = true
			flipCard.removeEventListener('transitionend', onFlipTransitionEnd)
			setShowBackDisabled(false)
			setNextDisabled(false)
		}
		const onFlipTransitionEnd = (event: TransitionEvent) => {
			if (event.target !== flipCard || event.propertyName !== 'transform') return
			finalize()
		}
		flipCard.addEventListener('transitionend', onFlipTransitionEnd)
		// transitionendが発火しない環境に備えたフォールバック
		later(finalize, 600)

		flipCard.classList.toggle('flipped', toBack)
	}
	const flipToBack = () => {
		if (transitioningRef.current || isCardFlipped()) return
		flipInPlace(true)
	}
	const flipToFront = () => {
		if (transitioningRef.current || !isCardFlipped()) return
		flipInPlace(false)
	}

	/** 「今のカードが抜けていく」と「後ろのカードが等倍まで育つ」を同時に走らせ、両方終わったら onDone を呼ぶ。 */
	const runExitAndGrow = (onDone: () => void) => {
		const slide = flipCardSlideEl.current as HTMLDivElement
		const peek = flipCardPeekEl.current as HTMLDivElement
		let exitDone = false
		let growDone = false
		const tryFinish = () => {
			if (exitDone && growDone) onDone()
		}

		let exitFinalized = false
		const finalizeExit = () => {
			if (exitFinalized) return
			exitFinalized = true
			slide.removeEventListener('transitionend', onExitTransitionEnd)
			exitDone = true
			tryFinish()
		}
		const onExitTransitionEnd = (event: TransitionEvent) => {
			if (event.target !== slide || event.propertyName !== 'transform') return
			finalizeExit()
		}
		slide.addEventListener('transitionend', onExitTransitionEnd)

		let growFinalized = false
		const finalizeGrow = () => {
			if (growFinalized) return
			growFinalized = true
			peek.removeEventListener('transitionend', onGrowTransitionEnd)
			growDone = true
			tryFinish()
		}
		const onGrowTransitionEnd = (event: TransitionEvent) => {
			if (event.target !== peek || event.propertyName !== 'transform') return
			finalizeGrow()
		}
		peek.addEventListener('transitionend', onGrowTransitionEnd)

		// transitionendが発火しない環境に備えたフォールバック（2つとも確実に呼ぶ）
		later(() => {
			finalizeExit()
			finalizeGrow()
		}, 600)
	}

	/** カード切替の完了処理。新しいカードの内容を反映し、位置/表裏のリセットは、アニメーション無しで瞬時に行う。 */
	const applyCardChange = (index: number, showBack: boolean) => {
		const cards = cardsRef.current
		const slide = flipCardSlideEl.current as HTMLDivElement
		const flipCard = flipCardEl.current as HTMLDivElement
		indexRef.current = index

		setGaugeWidth(`${((index + 1) / cards.length) * 100}%`)
		setNowCount(index + 1)
		;(cardFrontText.current as HTMLParagraphElement).textContent = cards[index].front
		;(cardBackText.current as HTMLParagraphElement).textContent = cards[index].back
		applyFavoriteButton(cards[index].originalIndex)

		// ★ このタイミングだけtransitionを止め、位置リセットと表裏の切替を瞬時に行う（見た目には隠れているので違和感が無い）
		slide.classList.add('card-enter')
		flipCard.classList.add('no-transition')

		slide.classList.remove('card-exit-left', 'card-exit-right')
		flipCard.classList.toggle('flipped', showBack)

		hidePeek()

		// 強制リフローを挟んでから、次のフレームでtransitionを復活させる
		void slide.offsetWidth
		requestAnimationFrame(() => {
			slide.classList.remove('card-enter')
			flipCard.classList.remove('no-transition')
		})

		setShowBackDisabled(false)
		setNextDisabled(false)
		transitioningRef.current = false
	}

	const recordDeckSolved = () => {
		updateDoc(doc(db, 'ProblemPosting', 'cards', 'data', deckId), { solvedBy: arrayUnion(myUserId) }).catch((error) => console.error('解答済み記録エラー:', error))
	}

	/** 次のカードへ（現在のカードが左へスライドして抜けていくのと同時に、後ろの次のカードが等倍に育つ）。 */
	const goToNextCard = () => {
		if (transitioningRef.current) return
		const cards = cardsRef.current
		const nextIndex = indexRef.current + 1
		const slide = flipCardSlideEl.current as HTMLDivElement
		const peek = flipCardPeekEl.current as HTMLDivElement

		transitioningRef.current = true
		setShowBackDisabled(true)
		setNextDisabled(true)

		if (nextIndex >= cards.length) {
			slide.classList.add('card-exit-left')
			later(() => {
				;(cardContainerEl.current as HTMLDivElement).classList.add('hidden')
				const finished = cardFinishedEl.current as HTMLDivElement
				finished.classList.remove('hidden')
				// ★ 通常のカード切替と同じく、フェードイン＋拡大のアニメーションで終了メッセージを出す
				void finished.offsetWidth
				finished.classList.add('is-visible')
				recordDeckSolved()
			}, 500)
			return
		}

		showPeek(cards[nextIndex].front, 'is-front')
		// ★ 抜けていくアニメーションと、育つアニメーションを同時に開始する
		slide.classList.add('card-exit-left')
		peek.classList.add('is-growing')
		runExitAndGrow(() => applyCardChange(nextIndex, false))
	}

	/** 前のカードへ（現在のカードが右へスライドして抜けていくのと同時に、後ろの前のカードの裏面が等倍に育つ）。 */
	const goToPreviousCard = () => {
		if (transitioningRef.current) return
		const cards = cardsRef.current
		const prevIndex = indexRef.current - 1
		if (prevIndex < 0) return // 最初のカードより前には戻れない
		const slide = flipCardSlideEl.current as HTMLDivElement
		const peek = flipCardPeekEl.current as HTMLDivElement

		transitioningRef.current = true
		setShowBackDisabled(true)
		setNextDisabled(true)

		showPeek(cards[prevIndex].back, 'is-back')
		slide.classList.add('card-exit-right')
		peek.classList.add('is-growing')
		runExitAndGrow(() => applyCardChange(prevIndex, true)) // 前のカードは「裏」の状態から再開する
	}

	/** 終了メッセージの「シャッフルして最初から」。終了メッセージをフェードアウトさせつつ、カードをフェードインさせて最初から再開する。 */
	const handleRestartShuffled = () => {
		transitioningRef.current = false
		const finished = cardFinishedEl.current as HTMLDivElement
		const container = cardContainerEl.current as HTMLDivElement

		// 終了メッセージをフェードアウト
		finished.classList.remove('is-visible')

		// 単語カードを、フェードインしながら表示する
		container.classList.remove('hidden')
		container.classList.add('fade-in-start')
		void container.offsetWidth
		container.classList.remove('fade-in-start')

		// シャッフルし直して、最初のカードから再開する
		cardsRef.current = shuffleArray(cardsRef.current)
		showCard(0)

		// 終了メッセージのフェードアウトが完了してから非表示にする
		later(() => finished.classList.add('hidden'), 450)
	}

	// ---- スワイプ操作（ポインターイベントで統一し、タッチ/マウス両対応）。最新の関数を呼ぶための参照 ----
	const actions = useRef({ goToNextCard, goToPreviousCard, flipToBack, flipToFront, isCardFlipped })
	actions.current = { goToNextCard, goToPreviousCard, flipToBack, flipToFront, isCardFlipped }

	useEffect(() => {
		const el = flipCardContainerEl.current as HTMLDivElement
		let startX: number | null = null
		let startY: number | null = null
		let active = false
		let captured = false
		const onDown = (event: PointerEvent) => {
			if (transitioningRef.current) return
			startX = event.clientX
			startY = event.clientY
			active = true
			captured = false
		}
		// ★ 速いスワイプで指がこの要素の外に出ても、pointerup/pointercancelを確実にこの要素で受け取れるようにする（ポインターのキャプチャ）。
		//   ★ 既存は、pointerdown の時点で、無条件にキャプチャしていた。最新のChromeでは、キャプチャすると、その中のボタンの click が、
		//     ボタンに届かず（領域の click になり）、「答えをみる」「次へ」を、マウスで押せなくなる（動作確認で再現）。
		//     そのため、横方向に動き始めたとき（=スワイプのとき）だけ、キャプチャする。タップでは、キャプチャしない。
		const onMove = (event: PointerEvent) => {
			if (!active || captured) return
			if (Math.abs(event.clientX - (startX as number)) < SWIPE_CAPTURE_THRESHOLD) return
			captured = true
			if (el.setPointerCapture) {
				try {
					el.setPointerCapture(event.pointerId)
				} catch {
					// 一部環境でpointerIdが無効な場合は無視する
				}
			}
		}
		const onCancel = () => {
			active = false
			captured = false
		}
		const onUp = (event: PointerEvent) => {
			if (!active) return
			active = false
			captured = false
			if (el.releasePointerCapture && el.hasPointerCapture && el.hasPointerCapture(event.pointerId)) {
				el.releasePointerCapture(event.pointerId)
			}
			if (transitioningRef.current) return

			const dx = event.clientX - (startX as number)
			const dy = event.clientY - (startY as number)
			// 横方向優位で、かつ一定距離以上動いた場合だけスワイプとして扱う（タップやボタン操作と混同しないため）
			if (Math.abs(dx) < SWIPE_DISTANCE_THRESHOLD || Math.abs(dx) < Math.abs(dy)) return

			const a = actions.current
			if (dx < 0) {
				// 右から左へのスワイプ：裏返す or 次のカードへ
				if (a.isCardFlipped()) a.goToNextCard()
				else a.flipToBack()
			} else {
				// 左から右へのスワイプ：表に返す or 前のカードに戻る
				if (a.isCardFlipped()) a.flipToFront()
				else a.goToPreviousCard()
			}
		}
		el.addEventListener('pointerdown', onDown)
		el.addEventListener('pointermove', onMove)
		el.addEventListener('pointerup', onUp)
		el.addEventListener('pointercancel', onCancel)
		return () => {
			el.removeEventListener('pointerdown', onDown)
			el.removeEventListener('pointermove', onMove)
			el.removeEventListener('pointerup', onUp)
			el.removeEventListener('pointercancel', onCancel)
		}
	}, [])

	// 画面を離れるとき、残っているタイマーを止める
	useEffect(() => {
		const set = timers.current
		return () => {
			set.forEach((id) => clearTimeout(id))
			set.clear()
		}
	}, [])

	// ---- 読み込み（既存の onAuthStateChanged の、ログイン済みのときの中身） ----
	useEffect(() => {
		if (!myUserId || !deckId) return
		let cancelled = false
		perfMark('DOMContentLoaded（DOM構築完了まで）')
		setStage('Firebaseに接続しています｡', 5, 15)

		void (async () => {
			perfMark('ログイン状態の確定（Firebase Auth）')
			// ★ プッシュ通知の初期化（失敗してもカードの表示には影響させない。結果は待たない）
			startPush(myUserId)

			// ★ 自分のユーザー情報と暗記カードは互いに依存しない（権限の判定は取得後に行う）ので、同時に発行する
			setStage('ユーザー情報・暗記カードを読み込んでいます｡', 15, 80)
			const trackRead = createReadTracker(2, 15, 80)
			const userSnapshotPromise = trackRead('ユーザー情報', hedged(() => getDoc(doc(db, 'users_random', myUserId))))
			const deckSnapshotPromise = trackRead('暗記カード', hedged(() => getDoc(doc(db, 'ProblemPosting', 'cards', 'data', deckId))))
			deckSnapshotPromise.catch(() => {}) // ★ 権限が無くて使われないまま失敗しても、未処理のエラーとして残さない

			const userSnapshot = await userSnapshotPromise
			if (cancelled) return
			// ※ ユーザー文書がなければ、ここで TypeError になる（既存と同じ）
			const userData = userSnapshot.data() as Record<string, unknown>
			perfMark('自分のユーザー情報の取得（Firestore）')
			myFavorites.current = (userData.favorites as FavoriteEntry[]) || []
			const isAdmin = !!userData.isAdmin
			setMeIsAdmin(isAdmin)
			setUserCache(myUserId, {
				name: userData.name as string,
				isAdmin: userData.isAdmin as boolean,
				imageUrl: (userData.imageUrl as string) || '',
				profileText: (userData.profileText as string) || '',
				prizeGrantedAt: toMillisOrNull(userData.prizeGrantedAt),
			})
			setMe({ name: userData.name as string, isAdmin, nameClass: isAdmin ? 'admin' : hasActivePrize(getUserCache(myUserId)) ? 'prize' : '' })

			// ---- 暗記カードの読み込み（既存の loadDeck） ----
			let ok = false
			try {
				const deckSnap = await deckSnapshotPromise
				if (!deckSnap.exists()) {
					await dialog.alert('暗記カードが見つかりません。')
				} else {
					const deckData = deckSnap.data() as Record<string, unknown>
					// ★ 非公開の暗記カードは、作成者本人か管理者以外は、IDを知っていても解けないようにする
					if (deckData.isPrivate && deckData.madeBy !== myUserId && !isAdmin) {
						ok = false
					} else {
						setTitle((deckData.title as string) || '')
						const rawCards = ((deckData.cards as Array<{ front: string; back: string }>) || []) as Array<{ front: string; back: string }>
						const params = new URLSearchParams(search)
						const shouldFlip = params.get('flip') === '1' && !!deckData.allowFlip
						let list: CardData[] = rawCards.map((c, index) => ({
							front: shouldFlip ? c.back : c.front,
							back: shouldFlip ? c.front : c.back,
							originalIndex: index,
						}))

						// ★ 「お気に入りの暗記カードだけを解く」が指定されていたら、このデッキについてのお気に入り（元のインデックス）だけに絞り込む
						if (params.get('favoritesOnly') === '1') {
							const favoriteIndexes = new Set(myFavorites.current.filter((f) => f && f.type === 'card' && f.bookId === deckId).map((f) => f.index))
							list = list.filter((c) => favoriteIndexes.has(c.originalIndex))
							if (list.length === 0) {
								await dialog.alert('お気に入りに登録された暗記カードがありません。')
								list = []
								ok = false
							} else ok = true
						} else ok = true

						if (ok) {
							// ★ 出題順のシャッフルは無条件に行う
							cardsRef.current = shuffleArray(list)
							setTotal(cardsRef.current.length)
						}
					}
				}
			} catch (error) {
				console.error(error)
				await dialog.alert(String(error))
				ok = false
			}
			if (cancelled) return
			perfMark('暗記カードの到着待ちと整理（Firestore）')
			if (!ok) {
				setOverlayHidden(true)
				setNoPermission(true)
				return
			}
			;(cardContainerEl.current as HTMLDivElement).classList.remove('hidden')

			showCard(0)
			perfMark('最初のカードの表示')

			// ---- 読み込み完了（既存の finishLoading） ----
			setStage('読み込みが完了しました｡', 100)
			setOverlayHidden(true)
			perfMark('オーバーレイを閉じて表示')
			notifyPageLoadFinished()
			perfNotifyReportAvailable({ isAdmin, page: 'answerCard.html（暗記カードを解く）', diagnostics: () => runFirestoreDiagnostics(myUserId) })

			// ★ 最終アクセス日時の更新。優先度が低いので、他の読み込みを妨げないよう、待たずに投げっぱなしにする
			setDoc(doc(db, 'users_random', myUserId), { lastOpenedAt: serverTimestamp() }, { merge: true }).catch((error) => console.error('最終アクセス日時の更新エラー:', error))
		})()

		return () => {
			cancelled = true
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [myUserId, deckId, search])

	// ---- お気に入り（現在表示中のカードを、追加/解除。シャッフル順に依存しない、元の番号で管理する） ----
	const handleToggleFavorite = async () => {
		const card = cardsRef.current[indexRef.current]
		if (!card) return
		const originalIndex = card.originalIndex
		const favoriteEntry: FavoriteEntry = { type: 'card', bookId: deckId, index: originalIndex }
		const isFavorited = favorited

		setFavDisabled(true)
		setFavText(isFavorited ? '削除中...' : '追加中...')
		try {
			await setDoc(doc(db, 'users_random', myUserId), { favorites: isFavorited ? arrayRemove(favoriteEntry) : arrayUnion(favoriteEntry) }, { merge: true })
			if (isFavorited) {
				myFavorites.current = myFavorites.current.filter((f) => !(f && f.type === 'card' && f.bookId === deckId && f.index === originalIndex))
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

	const goHome = () => navigate('/cards') // 既存は ./app.html#cards（暗記カードの一覧）

	return (
		<PageShell name="answerCard">
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall />

			<div id="no-permission-overlay" className={noPermission ? undefined : 'hidden'}>
				<h1>解答できません</h1>
				<p>この暗記カードを解く権限がありません。</p>
				<a
					href="#/cards"
					className="answer-next-button"
					onClick={(e) => {
						e.preventDefault()
						goHome()
					}}
				>
					ホームにもどる
				</a>
			</div>

			<AppFrame myUserId={myUserId} me={me} meIsAdmin={meIsAdmin} headerTitle="問題投稿" hideShare drawerProfileStartsInEditMode={false}>
				{() => (
					<>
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
											<div id="gauge-bar" className="gauge-bar" style={{ width: gaugeWidth }}></div>
										</div>
										<p id="title-area-count">
											<span id="now-problem-count">{nowCount ?? ''}</span>/<span id="all-problems-count">{total ?? ''}</span>
										</p>
									</div>
								</div>

								<div id="card-container" className="card-container hidden" ref={cardContainerEl}>
									<div className="flip-card-container" id="flip-card-container" ref={flipCardContainerEl}>
										<div className="flip-card-peek" id="flip-card-peek" ref={flipCardPeekEl}>
											<p id="peek-card-text" ref={peekCardText}></p>
											<button id="peek-card-button" className="peek-card-button" tabIndex={-1} disabled ref={peekCardButton}></button>
										</div>
										<div className="flip-card-slide" id="flip-card-slide" ref={flipCardSlideEl}>
											<div className="flip-card-inner" id="flip-card" ref={flipCardEl}>
												<div className="flip-card-front">
													<p id="card-front-text" ref={cardFrontText}></p>
													<button id="show-back-button" disabled={showBackDisabled} onClick={flipToBack}>
														答えをみる
													</button>
												</div>
												<div className="flip-card-back">
													<p id="card-back-text" ref={cardBackText}></p>
													<button id="next-card-button" disabled={nextDisabled} onClick={goToNextCard}>
														次へ
													</button>
												</div>
											</div>
										</div>
									</div>
									<button
										id="favorite-button"
										type="button"
										className={'favorite-button' + (favorited ? ' is-favorited' : '')}
										disabled={favDisabled}
										onClick={() => void handleToggleFavorite()}
									>
										{favText}
									</button>
									<p className="swipe-hint">左右にスワイプでも操作できます</p>
								</div>

								<div id="card-finished-area" className="card-finished-area hidden" ref={cardFinishedEl}>
									<p className="card-finished-title">終了！</p>
									<button id="restart-shuffled-button" className="secondary-next-button" onClick={handleRestartShuffled}>
										シャッフルして最初から
									</button>
									<button
										id="write-impression-button"
										className="secondary-next-button"
										onClick={() => {
											impressionCounter.current += 1
											setImpressionToken(impressionCounter.current)
										}}
									>
										感想を書く
									</button>
									<button id="finished-home-button" className="answer-next-button" onClick={goHome}>
										ホームにもどる
									</button>
								</div>
							</div>
						</main>

						{/* ★ 暗記カードの画面では、感想のモーダルは、本文のあとにある（既存の answerCard.html と同じ重なり順） */}
						<ImpressionWriteModal
							token={impressionToken}
							onClose={() => setImpressionToken(0)}
							collectionName="cards"
							contentId={deckId}
							myUserId={myUserId}
							placeholder="この暗記カードの感想を書いてみましょう"
						/>
					</>
				)}
			</AppFrame>
		</PageShell>
	)
}
