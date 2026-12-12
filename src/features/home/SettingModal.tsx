import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { rtdb, rtdbGet, rtdbRef, rtdbServerTimestamp, rtdbSet } from '../../firebase'
import { getUserCache, hasActivePrize } from '../../lib/userCache'
import type { ImageGroupTracker } from '../../lib/statusBadge'
import { useDialog } from '../../ui/DialogProvider'
import { DatesArea, SolvedByArea, StackIcon } from './ContentCards'
import { buildQuery } from './contentRef'
import { GRADE_NAMES, SUBJECT_NAMES, type ContentEntry, type LiveSession } from './homeData'

// ★ 出題設定のモーダル（既存の appScript.js の openSettingModal / openCardSettingModal / applyRecruitModeToSettingModal と、
//   スタート・参加・編集・募集コメントの編集などのボタンの処理）。HTML構造・ID・クラスは、既存の app.html と同じ。
//   既存は、ボタンの表示・非表示を、classList で、その都度書き換えていた。
//   ここでは、「問題集のデータ」と「募集の状況（liveSessions）」から、毎回、表示を決める（同じ条件・同じ結果）。
//   開くたびに初期化される状態（トグル・編集中の状態）は、モーダルの中身を、開くたびに作り直すことで、初期化する。

export interface SettingModalData {
	type: 'books' | 'cards'
	id: string
	entry: ContentEntry
	/** 問題集：募集中のセッション（なければ undefined）。暗記カードには、募集中の概念がない。 */
	session?: LiveSession
}

interface Props {
	data: SettingModalData | null
	myUserId: string
	meIsAdmin: boolean
	tracker: ImageGroupTracker
	onClose: () => void
	onOpenProfile: (userId: string) => void
	onOpenSolved: (isWaiting: boolean) => void
	onShare: () => void
	onViewImpressions: () => void
	onOpenRecruitStart: () => void
}

export function SettingModal({ data, ...rest }: Props) {
	return (
		<div id="setting-modal" className={'modal-overlay' + (data ? '' : ' hidden')}>
			<div className="modal-content">{data ? <SettingModalBody key={`${data.type}:${data.id}`} data={data} {...rest} /> : null}</div>
		</div>
	)
}

function SettingModalBody({
	data,
	myUserId,
	meIsAdmin,
	tracker,
	onClose,
	onOpenProfile,
	onOpenSolved,
	onShare,
	onViewImpressions,
	onOpenRecruitStart,
}: Props & { data: SettingModalData }) {
	const { type, id, entry, session } = data
	const navigate = useNavigate()
	const dialog = useDialog()
	const isCard = type === 'cards'
	const isMaker = entry.madeBy === myUserId
	const isPrivate = entry.isPrivate
	const isRecruiting = !isCard && !!session
	const isCurrentlyWaiting = isRecruiting && (session as LiveSession).status === 'waiting'

	// ---- 開くたびに初期化される状態（既存の openSettingModal / openCardSettingModal の初期化） ----
	const [shuffle, setShuffle] = useState(!isCard && entry.flag) // シャッフル可能な問題集は、初期状態でオン
	const [flip, setFlip] = useState(false)
	const [favoriteOnly, setFavoriteOnly] = useState(false)
	const [editingComment, setEditingComment] = useState(false)
	const [commentInput, setCommentInput] = useState('')
	const [savingComment, setSavingComment] = useState(false)
	const [savedComment, setSavedComment] = useState<string | null>(null)
	const [joining, setJoining] = useState(false)
	const [joinBlocked, setJoinBlocked] = useState(false) // 参加しようとしたら、すでに待機中でなかった
	const commentInputRef = useRef<HTMLTextAreaElement>(null)

	// 募集の状況が変わると、既存は applyRecruitModeToSettingModal で、参加ボタンなどを組み直していた
	useEffect(() => {
		setJoining(false)
		setJoinBlocked(false)
		setSavedComment(null)
	}, [session])

	// ★ 既存の挙動：募集中のあいだに編集ボタンを隠すと、募集が終わっても、開いたままのモーダルでは戻らない（開き直すと戻る）
	const editHiddenWhileRecruited = useRef(false)
	if (isRecruiting) editHiddenWhileRecruited.current = true

	// ---- ボタンの出し分け（既存の applyRecruitModeToSettingModal） ----
	const editHidden = !(isMaker || meIsAdmin) || isRecruiting || editHiddenWhileRecruited.current
	let startHidden = false
	let startText = 'スタート'
	const startClasses: string[] = []
	let soloHidden = true
	const soloClasses: string[] = []
	let joinHidden = true
	let joinText = '参加する'
	const joinClasses: string[] = []
	let joinDisabledTextShown = false
	let shuffleRowHidden = isCard
	let favoriteRowHidden = false
	let viewImpressionsHidden = false
	let recruitStartOpenShown = false
	let recruitStartOpenText = 'みんなで解く'
	let commentEditButtonShown = false

	if (isRecruiting) {
		const live = session as LiveSession
		viewImpressionsHidden = true // 募集中は、編集・感想を隠す。シェアは残す
		// 募集中の「スタート」（一人で解く）は、公開済みの問題集の時だけ出す。非公開の問題集は、募集中は、ライブ関連のボタンだけ
		const showSoloStart = !isPrivate
		if (showSoloStart) soloHidden = false
		else {
			shuffleRowHidden = true
			favoriteRowHidden = true
		}
		if (isMaker) {
			startText = '待機画面へ' // 主催者：待機画面（進行管理）へ ＋（公開済みなら）一人で解く
			commentEditButtonShown = !editingComment // 主催者なら、募集中でも、募集コメントを、あとから編集できる
			if (showSoloStart) {
				startClasses.push('split-primary', 'live-gradient-button')
				soloClasses.push('split-secondary')
			} else {
				startClasses.push('full-width-button', 'live-gradient-button')
			}
		} else {
			startHidden = true // 参加者：参加する／待機画面へ ＋（公開済みなら）一人で解く
			const alreadyJoined = Object.prototype.hasOwnProperty.call(live.participants || {}, myUserId)
			joinHidden = false
			if (alreadyJoined) {
				joinText = '待機画面へ'
				if (showSoloStart) {
					joinClasses.push('split-primary')
					soloClasses.push('split-secondary')
				}
			} else if (live.status === 'waiting') {
				joinText = '参加する'
				if (showSoloStart) {
					joinClasses.push('split-primary')
					soloClasses.push('split-secondary')
				}
			} else {
				joinHidden = true // すでに開始済みで、未参加：参加ボタンは出さない（一人で解くボタンは、単独で出る）
				joinDisabledTextShown = true
			}
		}
	} else if (!isCard && isMaker) {
		// 公開済みの問題集でも、作成者なら、「みんなで解き直す」として、募集を開始できる
		recruitStartOpenShown = true
		recruitStartOpenText = isPrivate ? 'みんなで解く' : 'みんなで解き直す'
	}
	// 参加できないと分かったあと（参加ボタンを押して、待機中でなかった）
	if (joinBlocked) {
		joinHidden = true
		joinDisabledTextShown = true
	}
	// 編集ボタンと参加ボタンが両方隠れているなら、スタートボタンは、常に横幅100％（募集中は、split で幅を制御するので、対象外）
	if (!isRecruiting && !startHidden && editHidden && joinHidden) startClasses.push('full-width-button')

	const maker = getUserCache(entry.madeBy) || {}
	const makerClass = 'clickable-user' + (maker.isAdmin ? ' admin' : !maker.isAdmin && hasActivePrize(maker) ? ' prize' : '')
	const solvedUserIds = isCurrentlyWaiting ? Object.keys((session && session.participants) || {}) : entry.solvedBy || []
	const shownComment = savedComment ?? ((session && session.recruitComment) || '')

	// ---- 操作 ----
	const handleStart = () => {
		const fav = favoriteOnly
		if (isCard) {
			navigate(`/cards/${encodeURIComponent(id)}/answer${buildQuery([['flip', flip && entry.flag], ['favoritesOnly', fav]])}`)
		} else if (session) {
			// 募集中の問題集は、主催者用のライブ進行画面へ（お気に入り絞り込みは対象外）
			navigate(`/live/${encodeURIComponent(id)}/host`)
		} else {
			navigate(`/books/${encodeURIComponent(id)}/answer${buildQuery([['shuffle', shuffle && entry.flag], ['favoritesOnly', fav]])}`)
		}
	}
	// 募集中でも一人で解けるようにするための「スタート」ボタン。ライブセッションを無視して、通常の解答画面へ
	const handleSolo = () => {
		navigate(`/books/${encodeURIComponent(id)}/answer${buildQuery([['shuffle', shuffle && entry.flag], ['favoritesOnly', favoriteOnly]])}`)
	}
	const handleEdit = () => navigate(`/${type}/${encodeURIComponent(id)}/edit`)

	const handleJoin = async () => {
		const participants = (session && session.participants) || {}
		if (Object.prototype.hasOwnProperty.call(participants, myUserId)) {
			// すでに参加済みの場合は、そのまま待機画面（解答画面）へ移動するだけ
			navigate(`/live/${encodeURIComponent(id)}`)
			return
		}
		setJoining(true)
		try {
			const statusSnap = await rtdbGet(rtdbRef(rtdb, `liveSessions/${id}/status`))
			const status = statusSnap.exists() ? statusSnap.val() : null
			if (status !== 'waiting') {
				setJoinBlocked(true)
				return
			}
			const myCached = getUserCache(myUserId) || {}
			await rtdbSet(rtdbRef(rtdb, `liveSessions/${id}/participants/${myUserId}`), {
				name: myCached.name || myUserId,
				joinedAt: rtdbServerTimestamp(),
			})
			navigate(`/live/${encodeURIComponent(id)}`)
		} catch (error) {
			console.error(error)
			await dialog.alert('参加処理に失敗しました。')
			setJoining(false)
		}
	}

	const startEditComment = () => {
		setCommentInput((session && session.recruitComment) || '')
		setEditingComment(true)
		setTimeout(() => commentInputRef.current && commentInputRef.current.focus(), 0)
	}
	const cancelEditComment = () => setEditingComment(false)
	const saveComment = async () => {
		const newComment = commentInput.trim()
		setSavingComment(true)
		try {
			await rtdbSet(rtdbRef(rtdb, `liveSessions/${id}/recruitComment`), newComment)
			setEditingComment(false)
			setSavedComment(newComment)
		} catch (error) {
			console.error('募集コメントの更新に失敗しました:', error)
			await dialog.alert('募集コメントの更新に失敗しました。\n' + error)
		} finally {
			setSavingComment(false)
		}
	}

	const cls = (base: string, hidden: boolean, extra: string[] = []) => [base, ...extra, hidden ? 'hidden' : ''].filter(Boolean).join(' ') || undefined

	return (
		<>
			<div className="modal-header">
				<p className="title">出題設定</p>
				<span id="setting-modal-close" className="close-button" onClick={onClose}>
					&times;
				</span>
			</div>

			<div className="setting-card-top">
				<span id="setting-subject" className={`badge t${entry.subjectId}`}>
					{SUBJECT_NAMES[entry.subjectId]}
				</span>
				<span id="setting-grade" className={`badge t${entry.subjectId}`}>
					{GRADE_NAMES[entry.gradeId]}
				</span>
				<span id="setting-count" className={`badge t${entry.subjectId}`}>
					<StackIcon />
					<span id="setting-count-text">{`${entry.count}${isCard ? '枚' : '問'}`}</span>
				</span>
			</div>
			<div className="card-info-area">
				<p id="setting-title">{entry.title}</p>
				<p id="setting-description">{entry.description}</p>
				<p id="setting-madeBy-p">
					{'作成者: '}
					<span id="setting-madeBy-name" className={makerClass} onClick={() => onOpenProfile(entry.madeBy)}>
						{maker.name}
					</span>
				</p>
			</div>
			<div id="setting-solved-by-container">
				<DatesArea createdAt={entry.createdAt} updatedAt={entry.updatedAt} isAdmin={meIsAdmin} />
				<SolvedByArea userIds={solvedUserIds} isWaiting={isCurrentlyWaiting} tracker={tracker} onOpen={() => onOpenSolved(isCurrentlyWaiting)} />
			</div>

			<div id="recruit-comment-area" className={cls('recruit-comment-area', !isRecruiting)}>
				<div className="recruit-comment-header">
					<p className="recruit-comment-label">募集コメント</p>
					<button
						id="recruit-comment-edit-button"
						type="button"
						className={cls('recruit-comment-edit-button', !commentEditButtonShown)}
						onClick={startEditComment}
					>
						編集
					</button>
				</div>
				<p id="recruit-comment-text" className={cls('recruit-comment-text', editingComment)}>
					{isRecruiting ? shownComment || '(コメントはありません)' : ''}
				</p>
				<div id="recruit-comment-edit-area" className={cls('recruit-comment-edit-area', !editingComment)}>
					<textarea
						id="recruit-comment-edit-input"
						ref={commentInputRef}
						rows={3}
						maxLength={100}
						placeholder="例: 今からみんなで解きましょう！"
						value={commentInput}
						onChange={(e) => setCommentInput(e.target.value)}
					></textarea>
					<div className="recruit-comment-edit-actions">
						<button id="recruit-comment-save-button" type="button" className="recruit-comment-save-button" disabled={savingComment} onClick={() => void saveComment()}>
							保存する
						</button>
						<button id="recruit-comment-cancel-button" type="button" className="recruit-comment-cancel-button" disabled={savingComment} onClick={cancelEditComment}>
							キャンセル
						</button>
					</div>
				</div>
			</div>

			<label className={cls('shuffle-toggle-row', shuffleRowHidden)} id="shuffle-toggle-row">
				<span>出題順をシャッフル</span>
				<input type="checkbox" id="shuffle-problems-toggle" checked={shuffle} disabled={!entry.flag} onChange={(e) => setShuffle(e.target.checked)} />
			</label>
			<label className={cls('shuffle-toggle-row', !isCard)} id="flip-toggle-row">
				<span>表と裏を逆転する</span>
				<input type="checkbox" id="flip-cards-toggle" checked={flip} disabled={!entry.flag} onChange={(e) => setFlip(e.target.checked)} />
			</label>
			<label className={cls('shuffle-toggle-row', favoriteRowHidden)} id="favorite-only-toggle-row">
				<span id="favorite-only-toggle-label">{isCard ? 'お気に入りの暗記カードだけを解く' : 'お気に入りの問題だけを解く'}</span>
				<input type="checkbox" id="favorite-only-toggle" checked={favoriteOnly} onChange={(e) => setFavoriteOnly(e.target.checked)} />
			</label>
			<button id="recruit-start-open-button" className={cls('recruit-open-button', !recruitStartOpenShown)} onClick={onOpenRecruitStart}>
				{recruitStartOpenText}
			</button>
			<p id="join-disabled-text" className={cls('join-disabled-text', !joinDisabledTextShown)}>
				すでに開始済みのため、参加できません。
			</p>
			<div className="buttons-area">
				<button id="edit-button" className={cls('', editHidden)} onClick={handleEdit}>
					編集
				</button>
				<button id="join-button" className={cls('', joinHidden, joinClasses)} disabled={joining} onClick={() => void handleJoin()}>
					{joinText}
				</button>
				<button id="start-button" className={cls('', startHidden, startClasses)} onClick={handleStart}>
					{startText}
				</button>
				<button id="solo-start-button" className={cls('', soloHidden, soloClasses)} onClick={handleSolo}>
					スタート
				</button>
			</div>
			<button id="view-impressions-button" className={cls('view-impressions-button', viewImpressionsHidden)} onClick={onViewImpressions}>
				感想を見る
			</button>
			<button id="setting-modal-share-button" className="view-impressions-button" onClick={onShare}>
				シェア
			</button>
		</>
	)
}
