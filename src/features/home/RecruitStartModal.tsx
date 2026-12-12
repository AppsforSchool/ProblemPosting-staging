import { useState } from 'react'
import { db, rtdb, rtdbRef, rtdbServerTimestamp, rtdbSet } from '../../firebase'
import { sendPushToAllOthers } from '../../lib/push'
import { getUserCache } from '../../lib/userCache'
import { useDialog } from '../../ui/DialogProvider'
import type { ContentEntry, LiveSession } from './homeData'

// ★ 「みんなで解く」の募集を開始するモーダル（既存の appScript.js の recruitStartOpenButton / recruitStartConfirmButton と同じ）。
//   ・募集コメント（100文字まで）、管理者だけ「スペシャルライブにする」。
//   ・「募集を開始」で、RTDB の liveSessions/<問題集ID> を作る（**項目の形は、変えない**。ライブ画面とルールが依存している）。
//   ・成功したら、全員（自分以外）へ通知する（結果は待たない）。
//   ・開くたびに、中身を初期化する（コメントは空、スペシャルはオフ）。

/** 1問あたりの制限時間の初期値。主催者は、待機画面（ライブ画面）で変更できる。 */
const DEFAULT_RECRUIT_TIME_LIMIT_SECONDS = 20

interface Props {
	open: boolean
	bookId: string
	entry: ContentEntry | null
	myUserId: string
	meIsAdmin: boolean
	onClose: () => void
	/** 募集を開始できたとき（一覧・モーダルへ、すぐ反映するため）。 */
	onStarted: (bookId: string, session: LiveSession) => void
}

export function RecruitStartModal({ open, ...rest }: Props) {
	return (
		<div id="recruit-start-modal" className={'modal-overlay' + (open ? '' : ' hidden')}>
			<div className="modal-content">{open ? <RecruitStartBody {...rest} /> : null}</div>
		</div>
	)
}

function RecruitStartBody({ bookId, entry, myUserId, meIsAdmin, onClose, onStarted }: Omit<Props, 'open'>) {
	const dialog = useDialog()
	const [comment, setComment] = useState('')
	const [special, setSpecial] = useState(false)
	const [busy, setBusy] = useState(false)
	const isPrivateBook = !!(entry && entry.isPrivate)

	const confirm = async () => {
		if (!bookId || !entry) return
		const trimmed = comment.trim()
		const timeLimitSeconds = DEFAULT_RECRUIT_TIME_LIMIT_SECONDS // 待機画面（ライブ画面）側で、主催者が変更できる
		const isSpecial = meIsAdmin && special // スペシャルライブ（景品つき）は、管理者のみ設定できる

		setBusy(true)
		try {
			await rtdbSet(rtdbRef(rtdb, `liveSessions/${bookId}`), {
				hostUserId: myUserId,
				status: 'waiting',
				timeLimitSeconds,
				totalQuestions: entry.count || 0,
				recruitComment: trimmed,
				isSpecial,
				currentQuestionIndex: -1,
				currentQuestion: null,
				currentAnswerKey: null,
				locked: false,
				participants: {},
				answers: {},
				totalScores: {},
				createdAt: rtdbServerTimestamp(),
			})
			// ★ 監視（child_added）で自動更新されるが、モーダルの再表示は、それを待たず、すぐ行いたいので、ここでも反映する
			onStarted(bookId, { hostUserId: myUserId, status: 'waiting', timeLimitSeconds, recruitComment: trimmed, isSpecial, participants: {} })
			onClose()

			// ★ 通知の送信は、結果を待たず（await せず）、本来の処理を遅らせない
			const recruitBookTitle = entry.title || '問題集'
			const me = getUserCache(myUserId)
			void sendPushToAllOthers(db, {
				senderId: myUserId,
				title: 'みんなで解く・募集開始',
				body: `${(me && me.name) || myUserId}さんが「${recruitBookTitle}」の募集を開始しました。`,
				url: './app.html',
				topic: `live-recruit-${bookId}`,
			})
		} catch (error) {
			console.error(error)
			await dialog.alert('募集の開始に失敗しました。')
		} finally {
			setBusy(false)
		}
	}

	return (
		<>
			<div className="modal-header">
				<p className="title" id="recruit-start-modal-title">
					{isPrivateBook ? 'みんなで解く' : 'みんなで解き直す'}
				</p>
				<span id="recruit-start-modal-close" className={'close-button' + (busy ? ' hidden' : '')} onClick={onClose}>
					&times;
				</span>
			</div>
			<p className="recruit-modal-hint">
				参加者に向けた募集の一言コメントを設定してください。1問あたりの制限時間は、開始前に待機画面から設定できます。
			</p>
			<label className="make-label" htmlFor="recruit-comment-input">
				募集コメント
			</label>
			<textarea
				id="recruit-comment-input"
				rows={3}
				maxLength={100}
				placeholder="例: 今からみんなで解きましょう！"
				value={comment}
				onChange={(e) => setComment(e.target.value)}
			></textarea>
			<label className={'host-toggle-row' + (meIsAdmin ? '' : ' hidden')} id="special-live-toggle-row">
				<span className="toggle-switch">
					<input type="checkbox" id="special-live-toggle" checked={special} onChange={(e) => setSpecial(e.target.checked)} />
					<span className="toggle-switch-track"></span>
				</span>
				<span>スペシャルライブにする</span>
			</label>
			<button id="recruit-start-confirm-button" className="recruit-confirm-button" disabled={busy} onClick={() => void confirm()}>
				{busy ? 'セッションを作成中…' : '募集を開始'}
			</button>
		</>
	)
}
