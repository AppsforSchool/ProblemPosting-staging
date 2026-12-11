import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { PushButton } from '../components/PushButton'
import { ContentCard, MakeCardButton } from '../features/home/ContentCards'
import { matchesFilters, sortEntries, type SortOrder } from '../features/home/homeData'
import { SolvedModal, type SolvedTarget } from '../features/home/SolvedModal'
import { UserListModal } from '../features/home/UserListModal'
import { useHomeData, type HomeMe } from '../features/home/useHomeData'
import { ProfileModal, type ProfileTarget } from '../features/ProfileModal'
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
//   ・カードをタップすると、#/books/<ID>（暗記カードは #/cards/<ID>）に移り、出題設定のモーダルを開く。
//     ★ 3a-②の時点では、出題設定のモーダルは、まだ接続していない（3a-③）。アドレスだけが変わる。
//   ・ルートが変わっても、この画面は作り直さない（App.tsx で、<Routes> の外に置いている）。一覧のデータ・絞り込みを保つため。

export default function HomePage({ route }: { route: HomeRoute }) {
	useGlobalErrorAlerts()
	const { userId: authUserId, logout } = useAuth()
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
	const [drawerOpen, setDrawerOpen] = useState(false)
	const [shareOpen, setShareOpen] = useState(false)
	const [profileTarget, setProfileTarget] = useState<ProfileTarget | null>(null)
	const profileToken = useRef(0)
	const [solvedTarget, setSolvedTarget] = useState<SolvedTarget | null>(null)
	const [userListToken, setUserListToken] = useState(0)
	const userListCounter = useRef(0)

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
	}, [ready, route, books, decks, navigate])

	// ---- 操作 ----
	const closeDrawer = () => setDrawerOpen(false)

	const handleLogout = async () => {
		const isConfirmed = await dialog.confirm('ログアウトしますか？', { okText: 'ログアウトする', danger: true })
		if (!isConfirmed) return
		try {
			await logout() // この端末への通知紐づけを解除してから、ログアウト
			console.log('ログアウトしました！')
			// ※ ログアウトすると、ログイン状態の変化で、ログイン画面（#/login）へ移る。このアラートは、その上に出る（OKで閉じる）
			await dialog.alert('ログアウトしました。')
		} catch (error) {
			console.error('ログアウトエラー:', error)
			await dialog.alert('ログアウトに失敗しました。')
		}
	}

	const openProfile = (userId: string, startEditMode = false) => {
		profileToken.current += 1
		setProfileTarget({ userId, startEditMode, token: profileToken.current })
	}

	const openSolved = (id: string, kind: 'book' | 'card', isWaiting: boolean) => {
		if (isWaiting) {
			const session = live.current[id]
			setSolvedTarget({ title: '参加者', userIds: session ? Object.keys(session.participants || {}) : [], emptyMessage: 'まだ参加者がいません' })
		} else {
			const cache = kind === 'card' ? decks.current : books.current
			setSolvedTarget({ title: '解いた人', userIds: (cache[id] && cache[id].solvedBy) || [], emptyMessage: 'まだ誰も解いていません' })
		}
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

			<div id="share-modal" className={'modal-overlay' + (shareOpen ? '' : ' hidden')}>
				<div className="modal-content">
					<div className="modal-header">
						<p className="title">シェア</p>
						<span id="share-modal-close" className="close-button" onClick={() => setShareOpen(false)}>
							&times;
						</span>
					</div>
					<img src={`${import.meta.env.BASE_URL}qrcode.png`} alt="QR Code" />
				</div>
			</div>

			{/* 出題設定・募集・共有・感想などのモーダルは、3a-③で、ここに追加する（既存の app.html と同じ順序） */}

			<SolvedModal target={solvedTarget} onClose={() => setSolvedTarget(null)} onOpenProfile={(userId) => openProfile(userId)} />

			<UserListModal token={userListToken} onClose={() => setUserListToken(0)} onOpenProfile={(userId) => openProfile(userId)} />

			<ProfileModal
				target={profileTarget}
				myUserId={myUserId}
				meIsAdmin={meIsAdmin}
				onClose={() => setProfileTarget(null)}
				onSaved={(savedUserId, updated) => {
					// 自分自身のプロフィールを編集した場合のみ、ドロワーの表示名も更新する
					if (savedUserId === myUserId) setMe((prev) => (prev ? { ...prev, name: updated.name || '' } : prev))
				}}
			/>

			<div id="drawerOverlay" className={'drawer-overlay' + (drawerOpen ? ' is-open' : '')} onClick={closeDrawer}></div>
			<div id="accountSettingsDrawer" className={'drawer' + (drawerOpen ? ' is-open' : '')}>
				<div className="drawer-header">
					<p>アカウント設定</p>
					<span id="drawerCloseButton" className="drawer-close-button" onClick={closeDrawer}>
						&times;
					</span>
				</div>
				<div className="drawer-content">
					<div className="drawer-section">
						<p className="title">現在のユーザー</p>
						<p>
							ID: <strong id="drawerUserId">{myUserId || '取得中...'}</strong>
							<span></span>
						</p>
						<p>
							ユーザーネーム: <strong id="drawerUsername" className={(me && me.nameClass) || undefined}>{(me && me.name) || '取得中...'}</strong>
						</p>

						<button
							id="drawer-edit-profile-button"
							className="normal-button"
							style={{ marginBottom: '1rem' }}
							onClick={() => {
								closeDrawer()
								openProfile(myUserId, true) // 自分のプロフィールを、編集モードで開く
							}}
						>
							プロフィールを編集
						</button>
						<button
							id="drawer-user-list-button"
							className={'normal-button' + (meIsAdmin ? '' : ' hidden')}
							style={{ marginBottom: '1rem' }}
							onClick={() => {
								closeDrawer()
								userListCounter.current += 1
								setUserListToken(userListCounter.current)
							}}
						>
							ユーザー一覧
						</button>
						<PushButton initiallyVisible={false} />
						<button id="logout-button" className="logout-button normal-button" onClick={() => void handleLogout()}>
							ログアウト
						</button>
					</div>
				</div>
			</div>

			<header id="app-header">
				<div id="title-area">
					<p id="header-title">
						螺鈿紫檀五弦琵琶と<span className="rainbow">不愉快な問題たち</span>
						<span className="header-title-suffix">(仮)</span>
					</p>
					<button id="share-modal-btn" onClick={() => setShareOpen(true)}>
						シェア
					</button>
				</div>

				<div id="user-data">
					<button id="setting-button" onClick={() => setDrawerOpen(true)}>
						アカウント情報
					</button>
				</div>
			</header>

			<main>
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
									onOpenProfile={(userId) => openProfile(userId)}
									onOpenSolved={(isWaiting) => openSolved(id, isCards ? 'card' : 'book', isWaiting)}
								/>
							))}
					</div>
				</div>
			</main>
		</PageShell>
	)
}
