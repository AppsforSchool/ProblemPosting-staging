import { useEffect, useState } from 'react'
import { db, doc, getDoc, updateDoc } from '../../firebase'
import { useDialog } from '../../ui/DialogProvider'

// ★ 「感想を書く」のモーダル（解答の画面と、暗記カードの学習の画面で共通。既存の openImpressionModal / saveImpression と同じ）。
//   ・開いたとき、自分の感想を取り直して、入力欄に入れる（取得中は、入力欄が使えない）。
//   ・保存は、問題集・暗記カードのドキュメントの impressions.<自分のユーザーID> の1項目だけ（**この形は変えない**）。
//   ・保存したら「感想を保存しました。」のアラートのあと、閉じる。失敗したら、アラートのみ（モーダルは開いたまま）。

export function ImpressionWriteModal({
	token,
	onClose,
	collectionName,
	contentId,
	myUserId,
	placeholder,
}: {
	/** 開くたびに増える（0 は、閉じている）。 */
	token: number
	onClose: () => void
	collectionName: 'books' | 'cards'
	contentId: string
	myUserId: string
	placeholder: string
}) {
	const dialog = useDialog()
	const [text, setText] = useState('')
	const [loading, setLoading] = useState(false)
	const [saving, setSaving] = useState(false)

	useEffect(() => {
		if (token === 0) return
		let cancelled = false
		setText('')
		setLoading(true)
		void (async () => {
			try {
				const snap = await getDoc(doc(db, 'ProblemPosting', collectionName, 'data', contentId))
				const impressions = ((snap.exists() && (snap.data() as { impressions?: Record<string, string> }).impressions) || {}) as Record<string, string>
				if (!cancelled) setText(impressions[myUserId] || '')
			} catch (error) {
				console.error('感想の取得エラー:', error)
			} finally {
				if (!cancelled) setLoading(false)
			}
		})()
		return () => {
			cancelled = true
		}
	}, [token, collectionName, contentId, myUserId])

	const save = async () => {
		const trimmed = text.trim()
		setSaving(true)
		try {
			await updateDoc(doc(db, 'ProblemPosting', collectionName, 'data', contentId), { [`impressions.${myUserId}`]: trimmed })
			await dialog.alert('感想を保存しました。')
			onClose()
		} catch (error) {
			console.error('感想の保存エラー:', error)
			await dialog.alert('感想の保存に失敗しました。\n' + error)
		} finally {
			setSaving(false)
		}
	}

	return (
		<div id="impression-modal" className={'modal-overlay top-sheet' + (token === 0 ? ' hidden' : '')}>
			<div className="modal-content top-sheet-content">
				<div className="modal-header">
					<p className="title">感想を書く</p>
					<span id="impression-modal-close" className="close-button" onClick={onClose}>
						&times;
					</span>
				</div>
				<textarea id="impression-input" rows={5} placeholder={placeholder} value={text} disabled={loading} onChange={(e) => setText(e.target.value)}></textarea>
				<button id="impression-save-button" className="answer-next-button" disabled={saving} onClick={() => void save()}>
					{saving ? '保存中...' : '保存する'}
				</button>
			</div>
		</div>
	)
}
