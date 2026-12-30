import { useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { UserListModal } from '../features/home/UserListModal'
import { NoticeListModal, NoticeSendModal, SentNoticesModal } from '../features/notices/NoticeModals'
import { ProfileModal, type ProfileTarget } from '../features/ProfileModal'
import { useDialog } from '../ui/DialogProvider'
import { PushButton } from './PushButton'

// ★ ホームと解答の画面に共通の「枠」（既存の app.html / answer.html / answerCard.html に、同じものが、それぞれあった）。
//   ・ヘッダー（タイトル・シェア・アカウント情報）、シェアのモーダル（サイトのQRコード）
//   ・アカウント設定のドロワー（ID・ユーザーネーム・プロフィール編集・ユーザー一覧（管理者）・通知・ログアウト）
//   ・ユーザー一覧のモーダル（管理者）、プロフィールのモーダル
//   HTML構造・ID・クラス・要素の並び順は、既存と同じ。**あとに書いた要素が上に重なる**ので、順序も同じにしている：
//     シェア → （ページ固有のモーダル）→ ユーザー一覧 → プロフィール → ドロワー → ヘッダー → （本文 <main>）
//   ※ 作成・編集の画面には、この枠は、ない（既存も、ない）。
//   画面ごとの違い（既存のHTML・スクリプトが、画面ごとに違う）：
//     ・暗記カードの学習の画面には、シェアのボタンとモーダルが、ない（hideShare）。
//     ・ドロワーの「プロフィールを編集」は、ホームでは、編集の状態で開く。解答の2画面（問題集・暗記カード）では、閲覧の状態で開く（drawerProfileStartsInEditMode）。

/** 自分の情報（ドロワーの表示に使う）。 */
export interface MeInfo {
	name: string
	isAdmin: boolean
	nameClass: '' | 'admin' | 'prize'
}

/** ページ側から、枠の機能を呼ぶためのもの。 */
export interface AppFrameApi {
	/** プロフィールを開く（startEditMode: 編集モードで開く）。 */
	openProfile: (userId: string, startEditMode?: boolean) => void
}

interface Props {
	myUserId: string
	me: MeInfo | null
	meIsAdmin: boolean
	/** `<p id="header-title">` の中身。 */
	headerTitle: ReactNode
	/** シェアのモーダルのあと、ユーザー一覧のモーダルの前に置く、ページ固有のモーダル。 */
	modals?: (api: AppFrameApi) => ReactNode
	/** 本文（`<main>`）。 */
	children: (api: AppFrameApi) => ReactNode
	/** シェアのボタンとモーダルを出さない（暗記カードの学習の画面）。 */
	hideShare?: boolean
	/** ドロワーの「プロフィールを編集」で、プロフィールを、編集の状態で開く（ホーム）。false なら、閲覧の状態で開く（解答の2画面）。 */
	drawerProfileStartsInEditMode?: boolean
}

export function AppFrame({ myUserId, me, meIsAdmin, headerTitle, modals, children, hideShare = false, drawerProfileStartsInEditMode = true }: Props) {
	const { logout } = useAuth()
	const dialog = useDialog()

	const [drawerOpen, setDrawerOpen] = useState(false)
	const [shareOpen, setShareOpen] = useState(false)
	const [profileTarget, setProfileTarget] = useState<ProfileTarget | null>(null)
	const profileToken = useRef(0)
	const [userListToken, setUserListToken] = useState(0)
	const userListCounter = useRef(0)
	// 自分のプロフィールを保存したあと、ドロワーの表示名を、すぐ更新する（ページ側の me は、読み込み時の値のため）
	const [savedName, setSavedName] = useState<string | null>(null)

	const [noticeView, setNoticeView] = useState<'list' | 'send' | 'sent' | null>(null)
	const closeNotice = () => setNoticeView(null)

	const closeDrawer = () => setDrawerOpen(false)

	const openProfile = (userId: string, startEditMode = false) => {
		profileToken.current += 1
		setProfileTarget({ userId, startEditMode, token: profileToken.current })
	}
	const api: AppFrameApi = { openProfile }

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

	const displayName = savedName ?? (me && me.name) ?? ''

	return (
		<>
			{!hideShare && (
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
			)}

			{modals ? modals(api) : null}

			<UserListModal token={userListToken} onClose={() => setUserListToken(0)} onOpenProfile={(userId) => openProfile(userId)} />

			<ProfileModal
				target={profileTarget}
				myUserId={myUserId}
				meIsAdmin={meIsAdmin}
				onClose={() => setProfileTarget(null)}
				onSaved={(savedUserId, updated) => {
					// 自分自身のプロフィールを編集した場合のみ、ドロワーの表示名も更新する
					if (savedUserId === myUserId) setSavedName(updated.name || '')
				}}
			/>

			{noticeView === 'list' && <NoticeListModal onClose={closeNotice} />}
			{noticeView === 'send' && <NoticeSendModal onClose={closeNotice} />}
			{noticeView === 'sent' && <SentNoticesModal onClose={closeNotice} />}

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
							ユーザーネーム:{' '}
							<strong id="drawerUsername" className={(me && me.nameClass) || undefined}>
								{displayName || '取得中...'}
							</strong>
						</p>

						<button
							id="drawer-edit-profile-button"
							className="normal-button"
							style={{ marginBottom: '1rem' }}
							onClick={() => {
								closeDrawer()
								openProfile(myUserId, drawerProfileStartsInEditMode) // ホーム：編集の状態で開く／解答の画面：閲覧の状態で開く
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
						<button
							type="button"
							className={'normal-button'}
							style={{ marginBottom: '1rem' }}
							onClick={() => {
								closeDrawer()
								setNoticeView('list')
							}}
						>
							お知らせ
						</button>
						<button
							type="button"
							className={'normal-button' + (meIsAdmin ? '' : ' hidden')}
							style={{ marginBottom: '1rem' }}
							onClick={() => {
								closeDrawer()
								setNoticeView('send')
							}}
						>
							お知らせを送る
						</button>
						<button
							type="button"
							className={'normal-button' + (meIsAdmin ? '' : ' hidden')}
							style={{ marginBottom: '1rem' }}
							onClick={() => {
								closeDrawer()
								setNoticeView('sent')
							}}
						>
							送信済みのお知らせ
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
					<p id="header-title">{headerTitle}</p>
					{!hideShare && (
						<button id="share-modal-btn" onClick={() => setShareOpen(true)}>
							シェア
						</button>
					)}
				</div>

				<div id="user-data">
					<button id="setting-button" onClick={() => setDrawerOpen(true)}>
						アカウント情報
					</button>
				</div>
			</header>

			{children(api)}
		</>
	)
}
