import { useEffect, useState } from 'react'
import { Avatar } from '../../components/Avatar'
import { getDoc, hedged, updateDoc } from '../../firebase'
import { getUserCache, hasActivePrize } from '../../lib/userCache'
import { useDialog } from '../../ui/DialogProvider'
import { getContentDocRef } from './contentRef'
import { ensureUserCached } from './ensureUserCached'

// ★ 感想の一覧と、感想の編集（既存の appScript.js の openImpressionsModal / openImpressionEditModal / saveImpressionEdit と同じ）。
//   ・一覧は、開くたびに、問題集・暗記カードのドキュメントから取り直す。空の感想は出さない。
//   ・自分の感想と、管理者は全員の感想を、編集できる。保存するのは、impressions.<ユーザーID> の1項目だけ（**この形は変えない**）。
//   ・保存したら、編集のモーダルを閉じて、一覧を取り直す。

export interface ImpressionsTarget {
	id: string
	type: 'book' | 'card'
	/** 開くたびに増える（同じ問題集を続けて開き直しても、取り直すための合図）。 */
	token: number
}

type ListState = { kind: 'loading' } | { kind: 'error' } | { kind: 'empty' } | { kind: 'list'; entries: Array<[string, string]> }

export function ImpressionsModal({
	target,
	myUserId,
	meIsAdmin,
	onClose,
	onOpenProfile,
	onEdit,
}: {
	target: ImpressionsTarget | null
	myUserId: string
	meIsAdmin: boolean
	onClose: () => void
	onOpenProfile: (userId: string) => void
	onEdit: (userId: string, text: string) => void
}) {
	const [state, setState] = useState<ListState>({ kind: 'loading' })

	useEffect(() => {
		if (!target) return
		let cancelled = false
		setState({ kind: 'loading' })
		void (async () => {
			try {
				const snap = await hedged(() => getDoc(getContentDocRef(target.id, target.type)))
				const impressions = ((snap.exists() && (snap.data() as { impressions?: Record<string, string> }).impressions) || {}) as Record<string, string>
				const entries = Object.entries(impressions).filter(([, text]) => text && text.trim() !== '')
				if (entries.length === 0) {
					if (!cancelled) setState({ kind: 'empty' })
					return
				}
				await Promise.all(entries.map(([userId]) => ensureUserCached(userId)))
				if (!cancelled) setState({ kind: 'list', entries })
			} catch (error) {
				console.error('感想の取得エラー:', error)
				if (!cancelled) setState({ kind: 'error' })
			}
		})()
		return () => {
			cancelled = true
		}
	}, [target])

	return (
		<div id="impressions-modal" className={'modal-overlay top-sheet' + (target ? '' : ' hidden')}>
			<div className="modal-content top-sheet-content">
				<div className="modal-header">
					<p className="title">感想</p>
					<span id="impressions-modal-close" className="close-button" onClick={onClose}>
						&times;
					</span>
				</div>
				<div id="impressions-area">
					{state.kind === 'loading' && <p>読み込み中...</p>}
					{state.kind === 'error' && <p>感想の取得に失敗しました。</p>}
					{state.kind === 'empty' && <p>まだ感想はありません</p>}
					{state.kind === 'list' &&
						state.entries.map(([userId, text]) => {
							const cached = getUserCache(userId) || {}
							const nameClass = cached.isAdmin ? ' admin' : hasActivePrize(cached) ? ' prize' : ''
							return (
								<div key={userId} className="impression-card">
									<div className="impression-card-header">
										<Avatar name={cached.name} size="small" imageUrl={cached.imageUrl} />
										<span className={'impression-card-name clickable-user' + nameClass} onClick={() => onOpenProfile(userId)}>
											{cached.name || '不明なユーザー'}
										</span>
										{(userId === myUserId || meIsAdmin) && (
											<button type="button" className="impression-card-edit-button" onClick={() => onEdit(userId, text)}>
												編集
											</button>
										)}
									</div>
									<p className="impression-card-text">{text}</p>
								</div>
							)
						})}
				</div>
			</div>
		</div>
	)
}

export interface ImpressionEditTarget {
	id: string
	type: 'book' | 'card'
	userId: string
	text: string
	token: number
}

export function ImpressionEditModal({
	target,
	onClose,
	onSaved,
}: {
	target: ImpressionEditTarget | null
	onClose: () => void
	/** 保存できたとき（一覧を取り直す）。 */
	onSaved: (target: ImpressionEditTarget) => void
}) {
	const dialog = useDialog()
	const [text, setText] = useState('')
	const [saving, setSaving] = useState(false)

	useEffect(() => {
		if (target) setText(target.text || '')
	}, [target])

	const save = async () => {
		if (!target) return
		const trimmed = text.trim()
		setSaving(true)
		try {
			await updateDoc(getContentDocRef(target.id, target.type), { [`impressions.${target.userId}`]: trimmed })
			onClose()
			onSaved(target)
		} catch (error) {
			console.error('感想の保存エラー:', error)
			await dialog.alert('感想の保存に失敗しました。\n' + error)
		} finally {
			setSaving(false)
		}
	}

	return (
		<div id="impression-edit-modal" className={'modal-overlay top-sheet' + (target ? '' : ' hidden')}>
			<div className="modal-content top-sheet-content">
				<div className="modal-header">
					<p className="title">感想を編集</p>
					<span id="impression-edit-modal-close" className="close-button" onClick={onClose}>
						&times;
					</span>
				</div>
				<textarea
					id="impression-edit-input"
					rows={5}
					placeholder="この問題集の感想を書いてみましょう"
					value={text}
					onChange={(e) => setText(e.target.value)}
				></textarea>
				<button id="impression-edit-save-button" className="impression-save-button" disabled={saving} onClick={() => void save()}>
					{saving ? '保存中...' : '保存する'}
				</button>
			</div>
		</div>
	)
}
