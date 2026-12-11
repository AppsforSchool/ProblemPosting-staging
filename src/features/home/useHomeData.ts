import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import {
	collection,
	db,
	doc,
	getDoc,
	getDocs,
	hedged,
	onChildAdded,
	onChildChanged,
	onChildRemoved,
	orderBy,
	query,
	rtdb,
	rtdbGet,
	rtdbRef,
	serverTimestamp,
	setDoc,
} from '../../firebase'
import type { LoadingStage } from '../../lib/loadingStage'
import { perfMark, perfNote } from '../../lib/perf'
import { startPush } from '../../lib/push'
import type { ImageGroupTracker } from '../../lib/statusBadge'
import { getUserCache, hasActivePrize, resetUserCache, setUserCache, toMillisOrNull } from '../../lib/userCache'
import type { DialogOptions } from '../../ui/DialogProvider'
import { isActiveSessionStatus, parseBook, parseDeck, type ContentCache, type LiveSession } from './homeData'

// ★ ホームの一覧のデータ（既存の appScript.js の、onAuthStateChanged の中身・loadProblemBooks・loadCardDecks・
//   attachLiveSessionsListener・handleLiveSessionUpdate・fetchAndAddBookToCache・ensureUserCached と同じ順序・同じ内容）。
//   既存は、モジュールの変数（bookCache など）を直接書き換えて、そのたびに一覧を作り直していた。
//   ここでは、同じ変数を ref に持ち、「作り直して」の合図（rebuild の epoch）を出す。画面は、その合図ごとに、一覧を作り直す。

/** 自分の情報（ドロワーの表示に使う）。 */
export interface HomeMe {
	name: string
	isAdmin: boolean
	nameClass: '' | 'admin' | 'prize'
}

/** 一覧を作り直す合図。animate のカードは、強調の動き（just-started-card）が付く。 */
export interface Rebuild {
	epoch: number
	animate: string | Set<string> | null
}

interface Args {
	myUserId: string
	stage: LoadingStage
	userIconTracker: ImageGroupTracker
	alert: (message: string, options?: DialogOptions) => Promise<void>
	onMe: (me: HomeMe) => void
	/** 一覧の最初の表示が済んだとき（既存の finishLoading を呼ぶ位置）。 */
	onFinished: (info: { isAdmin: boolean }) => void
	/** 募集の状況が変わったとき（モーダルを開いたまま反映するため。3a-③で使う）。 */
	onSessionUpdate?: (bookId: string) => void
}

export interface HomeData {
	/** 一覧のデータが揃ったか。 */
	ready: boolean
	meIsAdmin: boolean
	books: MutableRefObject<ContentCache>
	decks: MutableRefObject<ContentCache>
	live: MutableRefObject<Record<string, LiveSession>>
	rebuild: Rebuild
	/** 一覧を作り直す（既存の handleFilterChange）。 */
	requestRebuild: (animate?: string | Set<string> | null) => void
}

// ★ 最終確認時刻が指定日時より前（=未確認）なら、最新のお知らせをモーダルで表示する。
//   一度表示されれば、直後に updateLastChecked() で最終確認時刻が更新されるため、次回以降は表示されない。
const NOTICE_CUTOFF_MS = new Date(2026, 8, 1, 0, 0, 0).getTime() // 2026/09/01 0:00

/** ユーザー情報がキャッシュになければ、個別に取得する（既存の ensureUserCached。一括取得に含まれなかった人・あとから現れた人用）。 */
async function ensureUserCached(userId: string): Promise<void> {
	if (getUserCache(userId)) return
	const userSnapshot = await hedged(() => getDoc(doc(db, 'users_random', userId)))
	if (userSnapshot.exists()) {
		const userData = userSnapshot.data() as Record<string, unknown>
		setUserCache(userId, {
			name: (userData.name as string) || '名前未設定',
			isAdmin: (userData.isAdmin as boolean) || false,
			imageUrl: (userData.imageUrl as string) || '',
			profileText: (userData.profileText as string) || '',
			prizeGrantedAt: userData.prizeGrantedAt,
		})
	} else {
		setUserCache(userId, { name: '不明なユーザー', isAdmin: false, imageUrl: '', profileText: '', prizeGrantedAt: null })
	}
}

export function useHomeData({ myUserId, stage, userIconTracker, alert, onMe, onFinished, onSessionUpdate }: Args): HomeData {
	const [ready, setReady] = useState(false)
	const [meIsAdmin, setMeIsAdmin] = useState(false)
	const [rebuild, setRebuild] = useState<Rebuild>({ epoch: 0, animate: null })

	const books = useRef<ContentCache>({})
	const decks = useRef<ContentCache>({})
	const live = useRef<Record<string, LiveSession>>({})
	const meIsAdminRef = useRef(false)

	// 最新の関数を、effect の中から呼ぶための参照（effect の条件に入れて、読み込みをやり直さないため）
	const latest = useRef({ stage, userIconTracker, alert, onMe, onFinished, onSessionUpdate })
	latest.current = { stage, userIconTracker, alert, onMe, onFinished, onSessionUpdate }

	const requestRebuild = useCallback((animate?: string | Set<string> | null) => {
		setRebuild((r) => ({ epoch: r.epoch + 1, animate: animate ?? null }))
	}, [])

	// ---- 読み込み（既存の onAuthStateChanged の、ログイン済みのときの中身） ----
	useEffect(() => {
		if (!myUserId) return
		let cancelled = false
		resetUserCache() // 既存は、ページを開くたびに、空のキャッシュから始まっていた

		void (async () => {
			const { stage: st } = latest.current

			// ★ プッシュ通知の初期化（失敗しても一覧の表示には影響させない。結果は待たない）
			startPush(myUserId)

			// ★ 以下の4つの読み取りは互いに依存しない（非公開の絞り込みは取得後にクライアント側で行う）ので、
			//   順番に待たず同時に発行する。1つ終わるごとに進捗バーを実際の完了数で進める。
			//   hedged() は、読み取りが4秒返らないときに同じ読み取りをもう1本出し直す（先に返ったほうを使う）
			st.setStage('ユーザー情報・一覧を読み込んでいます｡', 15, 80)
			const trackRead = st.createReadTracker(4, 15, 80)
			const userSnapshotPromise = trackRead('ユーザー情報', hedged(() => getDoc(doc(db, 'users_random', myUserId))))
			const booksSnapshotPromise = trackRead(
				'問題集一覧',
				hedged(() => getDocs(query(collection(db, 'ProblemPosting', 'books', 'data'), orderBy('createdAt', 'desc')))),
			)
			const cardsSnapshotPromise = trackRead(
				'暗記カード一覧',
				hedged(() => getDocs(query(collection(db, 'ProblemPosting', 'cards', 'data'), orderBy('createdAt', 'desc')))),
			)
			// ★ 作成者・解答者の名前を出すためのユーザー情報は、身内サイト（約8人）なので全件を1回で取る。失敗しても個別取得で補える
			const allUsersPromise = trackRead('全ユーザー情報', hedged(() => getDocs(collection(db, 'users_random')))).catch((error) => {
				console.warn('全ユーザー情報の一括取得に失敗（個別取得で補います）:', error)
				return null
			})

			const userSnapshot = await userSnapshotPromise
			if (cancelled) return
			// ※ ユーザー文書がなければ、ここで TypeError になる（既存と同じ。想定外のエラーとして、アラートが出る）
			const userData = userSnapshot.data() as Record<string, unknown>
			perfMark('自分のユーザー情報の取得（Firestore）')
			setUserCache(myUserId, {
				name: userData.name as string,
				isAdmin: userData.isAdmin as boolean,
				imageUrl: (userData.imageUrl as string) || '',
				profileText: (userData.profileText as string) || '',
				prizeGrantedAt: userData.prizeGrantedAt,
			})
			const isAdmin = (userData.isAdmin as boolean) || false
			meIsAdminRef.current = isAdmin
			setMeIsAdmin(isAdmin)
			latest.current.onMe({
				name: userData.name as string,
				isAdmin,
				nameClass: isAdmin ? 'admin' : hasActivePrize(getUserCache(myUserId)) ? 'prize' : '',
			})

			// ★ 最終確認時刻に応じて、お知らせモーダルを表示する（結果を待たずに進める）
			const lastMillis = toMillisOrNull(userData.lastOpenedAt) || 0
			if (lastMillis < NOTICE_CUTOFF_MS) {
				void latest.current.alert('ゲームモード(β版)が公開されました！\nゲーム形式で、複数人で同時に問題を解くことができます。', { title: 'お知らせ' })
			}

			// ★ 非公開の絞り込みは isAdmin が必要なので、自分のユーザー情報が届いてから一覧を整理する
			const loadBooks = async (): Promise<Set<string>> => {
				try {
					const querySnapshot = await booksSnapshotPromise
					const userIds = new Set<string>()
					for (const d of querySnapshot.docs) {
						const entry = parseBook(d.data() as Record<string, unknown>)
						// ★ 非公開の問題集は作成者本人と管理者にのみ表示する。
						//   「みんなで解く」募集中かどうかはRTDB(liveSessions)側で別途判定し、
						//   募集中の他人の非公開問題集は、募集の監視（attachLiveSessionsListener）が動的に追加する
						if (entry.isPrivate && entry.madeBy !== myUserId && !isAdmin) continue
						books.current[d.id] = entry
						userIds.add(entry.madeBy)
						entry.solvedBy.forEach((id) => userIds.add(id))
					}
					return userIds
				} catch (error) {
					console.log(error)
					await latest.current.alert(String(error))
					return new Set<string>()
				}
			}
			const loadDecks = async (): Promise<Set<string>> => {
				try {
					const querySnapshot = await cardsSnapshotPromise
					const userIds = new Set<string>()
					for (const d of querySnapshot.docs) {
						const entry = parseDeck(d.data() as Record<string, unknown>)
						// ★ 非公開の暗記カードは作成者本人と管理者にのみ表示する
						if (entry.isPrivate && entry.madeBy !== myUserId && !isAdmin) continue
						decks.current[d.id] = entry
						userIds.add(entry.madeBy)
						entry.solvedBy.forEach((id) => userIds.add(id))
					}
					return userIds
				} catch (error) {
					console.log(error)
					await latest.current.alert(String(error))
					return new Set<string>()
				}
			}
			const [bookUserIds, cardUserIds] = await Promise.all([loadBooks(), loadDecks()])
			if (cancelled) return
			perfMark('問題集・暗記カード一覧の到着待ちと整理（Firestore）')

			const allUsersSnapshot = await allUsersPromise
			if (cancelled) return
			if (allUsersSnapshot) {
				allUsersSnapshot.docs.forEach((userDoc) => {
					const data = (userDoc.data() || {}) as Record<string, unknown>
					setUserCache(userDoc.id, {
						name: (data.name as string) || '名前未設定',
						isAdmin: (data.isAdmin as boolean) || false,
						imageUrl: (data.imageUrl as string) || '',
						profileText: (data.profileText as string) || '',
						prizeGrantedAt: data.prizeGrantedAt,
					})
				})
			}
			await Promise.all(Array.from(new Set([...bookUserIds, ...cardUserIds])).map((id) => ensureUserCached(id)))
			if (cancelled) return
			perfMark('全ユーザー情報の到着待ち・キャッシュ（Firestore）')

			st.setStage('表示を準備しています｡', 90)
			setReady(true) // → 一覧を作る。そのあとの処理は、下の effect（ready のとき）
		})()

		return () => {
			cancelled = true
		}
	}, [myUserId])

	// ---- 一覧を作ったあと（既存の、initializeViewFromHash 〜 attachLiveSessionsListener） ----
	useEffect(() => {
		if (!ready) return
		let disposed = false
		const requestRebuildSafe = (animate?: string | Set<string> | null) => {
			if (!disposed) requestRebuild(animate)
		}
		requestRebuildSafe() // 最初の一覧の表示

		perfNote(`問題集: ${Object.keys(books.current).length}件 / 暗記カード: ${Object.keys(decks.current).length}件 / 管理者: ${meIsAdminRef.current ? 'はい' : 'いいえ'}`)
		perfMark('一覧のDOM構築')
		latest.current.onFinished({ isAdmin: meIsAdminRef.current })

		// ★ 最終アクセス日時の更新。優先度が低いので他の読み込みを妨げないよう、待たずに投げっぱなしにする
		setDoc(doc(db, 'users_random', myUserId), { lastOpenedAt: serverTimestamp() }, { merge: true }).catch((error) =>
			console.error('最終アクセス日時の更新エラー:', error),
		)

		// ★ RTDBの liveSessions を監視し、「募集中」の状態をリアルタイムに一覧へ反映する。
		//   ・自分の問題集や公開問題集は既に books にあるので、バッジと並び順だけ更新すればよい
		//   ・他人の非公開問題集が新たに募集を開始した場合は、Firestoreから該当の問題集を取得して一覧に追加する
		//   ・募集が終わった(finished/cancelled)場合、他人の非公開問題集なら一覧から取り除く
		const bookIdsToHighlightOnce = new Set<string>() // 初回読み込み時点で既に募集中だったが、まだ books に無いもの
		const highlightedOnceBookIds = new Set<string>() // 実際にハイライトを発火させたもの（二重発火を防ぐ）
		let liveSessionsInitialLoadDone = false

		const fetchAndAddBookToCache = async (bookId: string): Promise<void> => {
			try {
				const snap = await hedged(() => getDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId)))
				if (!snap.exists()) return
				const entry = parseBook(snap.data() as Record<string, unknown>)
				books.current[bookId] = entry
				await Promise.all([entry.madeBy, ...entry.solvedBy].map((id) => ensureUserCached(id)))
			} catch (error) {
				console.error('問題集の取得に失敗しました:', error)
			}
		}
		const handleLiveSessionUpdate = async (bookId: string, session: LiveSession | null): Promise<void> => {
			if (disposed) return
			const wasActive = isActiveSessionStatus(live.current[bookId] && live.current[bookId].status)
			const isActive = isActiveSessionStatus(session && session.status)

			if (isActive) live.current[bookId] = session as LiveSession
			else delete live.current[bookId]

			// ★ 初回読み込みが終わったあとに「非アクティブ→アクティブ」になった時だけ新規開始として扱う
			const justStarted = liveSessionsInitialLoadDone && !wasActive && isActive
			const justEnded = wasActive && !isActive
			// ★ 初回読み込み時点で既に募集中だった問題集が、今まさに一覧へ初めて追加される場合もハイライトする。
			//   (a) 初回の取得（get）側が先に処理を終えて bookIdsToHighlightOnce へ登録済みのケースに加えて、
			//   (b) child_added が get より先に発火し、登録がまだ間に合っていないケース（初回読み込み中でまだ books に無い）もここで拾う
			const pendingInitialHighlight =
				!highlightedOnceBookIds.has(bookId) &&
				isActive &&
				(bookIdsToHighlightOnce.has(bookId) || (!liveSessionsInitialLoadDone && !books.current[bookId]))
			if (pendingInitialHighlight) bookIdsToHighlightOnce.delete(bookId)
			const highlightBookId = justStarted || pendingInitialHighlight ? bookId : null
			if (highlightBookId) highlightedOnceBookIds.add(bookId)

			if (!books.current[bookId]) {
				if (isActive) {
					await fetchAndAddBookToCache(bookId)
					requestRebuildSafe(highlightBookId)
					latest.current.onSessionUpdate?.(bookId)
				}
				return
			}

			if (justEnded) {
				const book = books.current[bookId]
				const isMakerOrAdmin = book.madeBy === myUserId || meIsAdminRef.current
				if (book.isPrivate && !isMakerOrAdmin) delete books.current[bookId]
			}

			requestRebuildSafe(highlightBookId)
			// ★ 問題集モーダルを開いている最中に募集開始/終了などが起きても、開いたままリアルタイムで反映する（3a-③）
			latest.current.onSessionUpdate?.(bookId)
		}

		const sessionsRef = rtdbRef(rtdb, 'liveSessions')
		let errorAlertShown = false
		const reportError = (error: unknown) => {
			console.error('募集状況の取得に失敗しました:', error)
			if (!errorAlertShown) {
				errorAlertShown = true
				void latest.current.alert(
					'募集中の問題集の情報取得に失敗しました。RTDBのセキュリティルールで liveSessions 一覧の読み取りが許可されているかご確認ください。\n' +
						(error && (error as Error).message ? (error as Error).message : String(error)),
				)
			}
		}

		rtdbGet(sessionsRef)
			.then((snap) => {
				if (disposed) return
				const all = (snap.val() || {}) as Record<string, LiveSession>
				// ★ 初回表示時、既に募集中のものはすべて強調したい。
				//   books に既にある（公開／自分の問題集など）ものはこの場でハイライトし、
				//   まだ無いもの（非公開の他人の問題集など）は、一覧に追加されたタイミングで改めてハイライトする
				const highlightNow = new Set<string>()
				Object.entries(all).forEach(([bookId, session]) => {
					if (isActiveSessionStatus(session && session.status)) {
						live.current[bookId] = session
						if (highlightedOnceBookIds.has(bookId)) {
							// ★ 既に child_added 側のレース条件でハイライト済みなら、ここで重複して発火させない
						} else if (books.current[bookId]) {
							highlightNow.add(bookId)
							highlightedOnceBookIds.add(bookId)
						} else {
							bookIdsToHighlightOnce.add(bookId)
						}
					}
				})
				liveSessionsInitialLoadDone = true
				requestRebuildSafe(highlightNow)
			})
			.catch(reportError)

		const unsubscribers = [
			onChildAdded(sessionsRef, (snap) => void handleLiveSessionUpdate(snap.key as string, snap.val()), reportError),
			onChildChanged(sessionsRef, (snap) => void handleLiveSessionUpdate(snap.key as string, snap.val()), reportError),
			onChildRemoved(sessionsRef, (snap) => void handleLiveSessionUpdate(snap.key as string, null), reportError),
		]
		return () => {
			disposed = true
			unsubscribers.forEach((off) => off())
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ready])

	return { ready, meIsAdmin, books, decks, live, rebuild, requestRebuild }
}
