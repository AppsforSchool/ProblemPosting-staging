import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { AppFrame } from '../components/AppFrame'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { BookShareModal } from '../features/home/BookShareModal'
import { ContentCard, MakeCardButton } from '../features/home/ContentCards'
import { matchesFilters, sortEntries, type LiveSession, type SortOrder } from '../features/home/homeData'
import { ImpressionEditModal, ImpressionsModal, type ImpressionEditTarget, type ImpressionsTarget } from '../features/home/ImpressionModals'
import { RecruitStartModal } from '../features/home/RecruitStartModal'
import { SettingModal, type SettingModalData } from '../features/home/SettingModal'
import { SolvedModal, type SolvedTarget } from '../features/home/SolvedModal'
import { useHomeData, type HomeMe } from '../features/home/useHomeData'
import { useNoticeAlerts } from '../features/notices/useNotices'
import { TEACH_HOME_URL } from '../lib/teach'
import { runFirestoreDiagnostics } from '../lib/diag'
import { useGlobalErrorAlerts } from '../lib/errorAlerts'
import { homePath, type HomeRoute } from '../lib/homeRoute'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished } from '../lib/push'
import { createImageGroupTracker } from '../lib/statusBadge'
import { useDialog } from '../ui/DialogProvider'

// ★ ホーム（問題集・暗記カードの一覧）。既存の app.html + appScript.js と同じHTML構造・同じ挙動。
//   ・ログイン状態の確定 → 通知の初期化（並行）→ 自分の情報・問題集・暗記カード・全ユーザーを同時に取得 → 一覧を作って、読み込み画面を閉じる。
//   ・「問題集」「暗記カード」の切り替えは、アドレス（#/books・#/cards）に反映する（既存の #books・#cards）。
//   ・カードをタップすると、#/books/<ID>（暗記カードは #/cards/<ID>）に移り、出題設定のモーダルを開く。モーダルを閉じると、#/books（#/cards）に置き換える。
//     戻るボタンでも、モーダルが閉じる（アドレスが、モーダルの開閉そのもの）。既存は、戻るボタンでは閉じなかった（唯一の、意図した違い）。
//   ・ルートが変わっても、この画面は作り直さない（App.tsx で、<Routes> の外に置いている）。一覧のデータ・絞り込みを保つため。

export default function HomePage({ route }: { route: HomeRoute }) {
	useGlobalErrorAlerts()
	const { userId: authUserId } = useAuth()
	const dialog = useDialog()
	const navigate = useNavigate()
	const myUserId = authUserId || ''

	// ---- 読み込み画面 ----
	const stage = useLoadingStage('読み込んでいます｡')
	const { setStage } = stage
	const [overlayHidden, setOverlayHidden] = useState(false)

	// ---- アイコンの読み込み状況（読み込み画面を閉じた時点で、まだ読めていなければ、左上に通知を出す。order=2 は OneSignal(1) の下） ----
	const userIconTracker = useMemo(() => createImageGroupTracker('ユーザーのアイコン', 2, true), [])
	useEffect(() => () => userIconTracker.dispose(), [userIconTracker])

	// ---- 自分 ----
	const [me, setMe] = useState<HomeMe | null>(null)

	// ---- 画面の状態 ----
	const [solvedTarget, setSolvedTarget] = useState<SolvedTarget | null>(null)
	const [recruitOpen, setRecruitOpen] = useState(false)
	const [shareBookId, setShareBookId] = useState<string | null>(null)
	const [impressionsTarget, setImpressionsTarget] = useState<ImpressionsTarget | null>(null)
	const [impressionEditTarget, setImpressionEditTarget] = useState<ImpressionEditTarget | null>(null)
	const impressionsCounter = useRef(0)

	// ---- 絞り込み（既存の select の値。ページを開くたびに、初期値から） ----
	const [subjectFilter, setSubjectFilter] = useState('all')
	const [gradeFilter, setGradeFilter] = useState('all')
	const [sortOrder, setSortOrder] = useState<SortOrder>('updated')
	const [solvedFilter, setSolvedFilter] = useState('all')

	// ---- 読み込み完了（既存の finishLoading） ----
	const finishLoading = useCallback(
		({ isAdmin }: { isAdmin: boolean }) => {
			setStage('読み込みが完了しました｡', 100)
			setOverlayHidden(true)
			perfMark('オーバーレイを閉じて表示')
			notifyPageLoadFinished() // この時点でOneSignalの初期化が未完了なら、「通知の受信を準備中…」を表示する
			userIconTracker.finish() // アイコンが読み込み中なら、「ユーザーのアイコンを読み込み中…(n/m)」を表示する
			// 管理者にだけ、左上に「計測結果をみる」ボタンを1分間表示
			perfNotifyReportAvailable({
				isAdmin,
				page: 'app.html（問題集一覧）',
				diagnostics: () => runFirestoreDiagnostics(myUserId),
			})
		},
		[setStage, userIconTracker, myUserId],
	)

	const data = useHomeData({
		myUserId,
		stage,
		userIconTracker,
		alert: dialog.alert,
		onMe: setMe,
		onFinished: finishLoading,
	})
	const { ready, meIsAdmin, books, decks, live, rebuild, requestRebuild } = data
	useNoticeAlerts(ready && overlayHidden) // 管理者からのお知らせは、ホームを読み込み終えてから出す

	// ---- ページを開いたとき（既存の DOMContentLoaded） ----
	useEffect(() => {
		perfMark('DOMContentLoaded（DOM構築完了まで）')
		setStage('Firebaseに接続しています｡', 10, 20)
	}, [setStage])

	// ---- 表示する一覧の種類と、開くモーダル（既存の initializeViewFromHash） ----
	//   ・#/books・#/cards                … その一覧
	//   ・#/books/<ID>・#/cards/<ID>      … その一覧を出して、モーダルを開く（3a-③）。IDが無い・権限がない場合は、問題集の一覧にする
	//   ・#/open/<ID>                      … 旧URL（共有リンク）の変換先。IDが問題集か暗記カードかを調べて、上のどちらかに置き換える
	const type: 'books' | 'cards' = route.kind === 'open' ? 'books' : route.type
	useEffect(() => {
		if (!ready) return
		if (route.kind === 'list') return
		const id = route.id
		const isBook = !!books.current[id]
		const isDeck = !!decks.current[id]
		if (route.kind === 'open') {
			navigate(isBook ? homePath('books', id) : isDeck ? homePath('cards', id) : homePath('books'), { replace: true })
		} else if (route.type === 'books' ? !isBook : !isDeck) {
			// 想定した種類にIDが無い。もう一方にあればそちらへ、どちらにも無ければ、問題集の一覧にする（既存のフォールバック）
			const other = route.type === 'books' ? isDeck : isBook
			navigate(other ? homePath(route.type === 'books' ? 'cards' : 'books', id) : homePath('books'), { replace: true })
		}
		// ★ rebuild.epoch：募集の終了で、他人の非公開の問題集が一覧から消えたとき、開いたままのモーダルを閉じる（既存と同じ）
	}, [ready, route, books, decks, navigate, rebuild.epoch])

	// ---- 出題設定のモーダル（アドレスが #/books/<ID>・#/cards/<ID> のとき、開く） ----
	const settingData: SettingModalData | null = (() => {
		if (!ready || route.kind !== 'modal') return null
		const cache = route.type === 'cards' ? decks.current : books.current
		const entry = cache[route.id]
		if (!entry) return null
		return { type: route.type, id: route.id, entry, session: route.type === 'books' ? live.current[route.id] : undefined }
	})()
	// モーダルが閉じたら、その上に開いていた、募集開始・共有・感想のモーダルも閉じる（戻るボタンで閉じたときのため）
	const settingOpen = !!settingData
	useEffect(() => {
		if (settingOpen) return
		setRecruitOpen(false)
		setShareBookId(null)
		setImpressionsTarget(null)
		setImpressionEditTarget(null)
	}, [settingOpen])

	// ---- 操作 ----
	const openSolved = (id: string, kind: 'book' | 'card', isWaiting: boolean) => {
		if (isWaiting) {
			const session = live.current[id]
			setSolvedTarget({ title: '参加者', userIds: session ? Object.keys(session.participants || {}) : [], emptyMessage: 'まだ参加者がいません' })
		} else {
			const cache = kind === 'card' ? decks.current : books.current
			setSolvedTarget({ title: '解いた人', userIds: (cache[id] && cache[id].solvedBy) || [], emptyMessage: 'まだ誰も解いていません' })
		}
	}

	const closeSettingModal = () => {
		// 既存の resetHashToCurrentType（履歴を増やさず、一覧のアドレスに置き換える）
		navigate(homePath(type), { replace: true })
	}

	const openImpressions = (id: string, kind: 'book' | 'card') => {
		impressionsCounter.current += 1
		setImpressionsTarget({ id, type: kind, token: impressionsCounter.current })
	}

	/** 募集を開始できたとき：すぐ一覧・モーダルに反映する（既存の liveSessionsCache への代入と、handleFilterChange）。 */
	const handleRecruitStarted = (bookId: string, session: LiveSession) => {
		live.current[bookId] = session
		requestRebuild()
	}

	const changeFilter = (apply: () => void) => {
		apply()
		requestRebuild() // 既存の handleFilterChange（一覧を作り直す）
	}

	const changeContentType = (next: 'books' | 'cards') => {
		navigate(homePath(next), { replace: true }) // 既存の resetHashToCurrentType（履歴を増やさず、置き換える）
		requestRebuild()
	}

	// ---- 一覧（既存の makeDisplayBooks / makeDisplayCards。rebuild の合図のたびに、作り直す） ----
	const listShown = rebuild.epoch > 0
	const isCards = type === 'cards'
	const entries = listShown ? sortEntries(isCards ? decks.current : books.current, sortOrder, isCards ? undefined : live.current) : []
	const isHighlighted = (id: string) => {
		const target = rebuild.animate
		if (!target) return false
		return target instanceof Set ? target.has(id) : id === target
	}

	return (
		<PageShell name="app">
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall />

			<AppFrame
				myUserId={myUserId}
				me={me}
				meIsAdmin={meIsAdmin}
				headerTitle={
					<>
						螺鈿紫檀五弦琵琶と<span className="rainbow">不愉快な問題たち</span>
						<span className="header-title-suffix">(仮)</span>
					</>
				}
				modals={(frame) => (
					<>
					{/* ★ モーダルの順序は、既存の app.html と同じ（あとのものが、上に重なる） */}
					<SettingModal
						data={settingData}
						myUserId={myUserId}
						meIsAdmin={meIsAdmin}
						tracker={userIconTracker}
						onClose={closeSettingModal}
						onOpenProfile={(userId) => frame.openProfile(userId)}
						onOpenSolved={(isWaiting) => settingData && openSolved(settingData.id, settingData.type === 'cards' ? 'card' : 'book', isWaiting)}
						onShare={() => settingData && setShareBookId(settingData.id)}
						onViewImpressions={() => settingData && openImpressions(settingData.id, settingData.type === 'cards' ? 'card' : 'book')}
						onOpenRecruitStart={() => setRecruitOpen(true)}
					/>

					<RecruitStartModal
						open={recruitOpen && !!settingData}
						bookId={settingData ? settingData.id : ''}
						entry={settingData ? settingData.entry : null}
						myUserId={myUserId}
						meIsAdmin={meIsAdmin}
						onClose={() => setRecruitOpen(false)}
						onStarted={handleRecruitStarted}
					/>

					<BookShareModal bookId={shareBookId} onClose={() => setShareBookId(null)} />

					<ImpressionsModal
						target={impressionsTarget}
						myUserId={myUserId}
						meIsAdmin={meIsAdmin}
						onClose={() => setImpressionsTarget(null)}
						onOpenProfile={(userId) => frame.openProfile(userId)}
						onEdit={(userId, text) => {
							if (!impressionsTarget) return
							setImpressionEditTarget({ id: impressionsTarget.id, type: impressionsTarget.type, userId, text, token: impressionsTarget.token })
						}}
					/>

					<ImpressionEditModal
						target={impressionEditTarget}
						onClose={() => setImpressionEditTarget(null)}
						onSaved={(saved) => openImpressions(saved.id, saved.type)}
					/>

					<SolvedModal target={solvedTarget} onClose={() => setSolvedTarget(null)} onOpenProfile={(userId) => frame.openProfile(userId)} />
					</>
				)}
			>
				{(frame) => (
					<main>
						{/* 【追加した機能】T-eachへのリンク（高校見学の同じバナーと、同じ作り） */}
						<a id="t-each-banner" href={TEACH_HOME_URL} target="_blank" rel="noopener noreferrer">
							T-eachはこちらから →
						</a>

						<div className="books-container">
							<p className="title">問題集一覧</p>
							<div className="narrow-down-area">
								<div className="sort-order-area">
									<select id="content-type-select" value={type} onChange={(e) => changeContentType(e.target.value as 'books' | 'cards')}>
										<option value="books">問題集</option>
										<option value="cards">暗記カード</option>
									</select>
								</div>
								<div className="sort-order-area">
									<select id="sort-order-select" value={sortOrder} onChange={(e) => changeFilter(() => setSortOrder(e.target.value as SortOrder))}>
										<option value="created">作成順</option>
										<option value="updated">更新順</option>
									</select>
								</div>
								<div className="filter-group">
									<p>絞り込み</p>
									<select id="subject-select" value={subjectFilter} onChange={(e) => changeFilter(() => setSubjectFilter(e.target.value))}>
										<option value="all">すべての教科</option>
										<option value="1">国語</option>
										<option value="2">数学</option>
										<option value="3">理科</option>
										<option value="4">英語</option>
										<option value="5">社会(歴史)</option>
										<option value="6">社会(地理)</option>
										<option value="7">社会(公民)</option>
										<option value="8">保健体育(保健)</option>
										<option value="9">保健体育(実技)</option>
									</select>
									<select id="grade-select" value={gradeFilter} onChange={(e) => changeFilter(() => setGradeFilter(e.target.value))}>
										<option value="all">すべての学年</option>
										<option value="1">1年</option>
										<option value="2">2年</option>
										<option value="3">3年</option>
										<option value="4">総合</option>
									</select>
									<select id="solved-filter-select" value={solvedFilter} onChange={(e) => changeFilter(() => setSolvedFilter(e.target.value))}>
										<option value="all">すべての問題集</option>
										<option value="unsolved">未解答</option>
										<option value="solved">解答済み</option>
									</select>
								</div>
							</div>

							<p id="loading-text" className={listShown ? 'hidden' : undefined}>
								読み込み中...
							</p>
							<div id="card-area" className={'card-area' + (listShown ? '' : ' hidden')}>
								<MakeCardButton
									label={isCards ? '暗記カードを作成' : '問題集を作成'}
									onClick={() => navigate(isCards ? '/cards/new' : '/books/new')}
								/>
								{entries
									.filter(([, entry]) => matchesFilters(entry, subjectFilter, gradeFilter, solvedFilter, myUserId))
									.map(([id, entry]) => (
										<ContentCard
											key={`${rebuild.epoch}:${id}`}
											id={id}
											entry={entry}
											kind={isCards ? 'card' : 'book'}
											session={isCards ? undefined : live.current[id]}
											highlight={!isCards && isHighlighted(id)}
											meIsAdmin={meIsAdmin}
											tracker={userIconTracker}
											onOpen={() => navigate(homePath(type, id))}
											onOpenProfile={(userId) => frame.openProfile(userId)}
											onOpenSolved={(isWaiting) => openSolved(id, isCards ? 'card' : 'book', isWaiting)}
										/>
									))}
							</div>
						</div>
					</main>
				)}
			</AppFrame>
		</PageShell>
	)
}
