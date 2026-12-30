import { useEffect, useState, type ReactNode } from 'react'
import { NOTICE_LIMITS, type NoticeItem, type NoticeListResult, type NoticeSeenMap, type SentNoticeItem } from '../../../shared/notices'
import { collection, db, getDocs, orderBy, query } from '../../firebase'
import { apiFetch } from '../../lib/api'
import { reloadLatest } from '../../lib/reload'
import { useDialog } from '../../ui/DialogProvider'
import { useShowNotice } from './useNotices'

// ★ お知らせの3つの画面（T-each の components/NoticeModals.tsx）：過去のお知らせ／送る（管理者）／送信済み（管理者）。

type User = { id: string; name: string }

const fmt = (iso: string) => {
	const d = new Date(iso)
	return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

function useUsers(): User[] | null {
	const [users, setUsers] = useState<User[] | null>(null)
	useEffect(() => {
		getDocs(query(collection(db, 'users_random'), orderBy('no')))
			.then((snap) => setUsers(snap.docs.map((d) => ({ id: d.id, name: String((d.data() as { name?: string }).name || d.id) }))))
			.catch((e) => console.warn('ユーザー一覧の取得に失敗:', e))
	}, [])
	return users
}

function Modal({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
	return (
		<div className="modal-overlay">
			<div className="modal-content">
				<div className="modal-header">
					<p className="title">{title}</p>
					{onClose && (
						<span className="close-button" onClick={onClose}>
							&times;
						</span>
					)}
				</div>
				<div className="notice-body">{children}</div>
			</div>
		</div>
	)
}

export function NoticeListModal({ onClose }: { onClose: () => void }) {
	const [items, setItems] = useState<NoticeItem[] | null>(null)
	const [error, setError] = useState('')
	const show = useShowNotice()

	useEffect(() => {
		apiFetch<NoticeListResult>('/api/notices')
			.then((r) => setItems(r.items))
			.catch((e) => setError(message(e)))
	}, [])

	return (
		<Modal title="お知らせ" onClose={onClose}>
			{error && <p className="notice-error">{error}</p>}
			{!error && !items && <p className="notice-muted">読み込み中…</p>}
			{items?.length === 0 && <p className="notice-muted">お知らせは、まだありません。</p>}
			{items?.map((n) => (
				<button key={n.id} type="button" className="notice-row notice-row-button" onClick={() => void show(n).then(async (update) => { if (update) await reloadLatest() })}>
					<b>{n.title || 'お知らせ'}</b>
					<span className="notice-muted">{fmt(n.createdAt)}</span>
				</button>
			))}
		</Modal>
	)
}

export function NoticeSendModal({ onClose }: { onClose: () => void }) {
	const dialog = useDialog()
	const users = useUsers()
	const [title, setTitle] = useState('')
	const [text, setText] = useState('')
	const [audience, setAudience] = useState<'all' | 'some'>('all')
	const [selected, setSelected] = useState<string[]>([])
	const [search, setSearch] = useState('')
	const [updateButton, setUpdateButton] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')

	const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
	const canSend = !busy && text.trim() !== '' && (audience === 'all' || selected.length > 0)
	const shown = (users ?? []).filter((u) => u.name.includes(search.trim()) || u.id.includes(search.trim()))

	const send = async () => {
		const who = audience === 'all' ? '全員' : `選んだ${selected.length}人`
		if (!(await dialog.confirm(`${who}に、お知らせを送りますか？\n\n送ったあとは、取り消せません（送信済みの一覧から、削除はできます）。`, { okText: '送る' }))) return
		setBusy(true)
		setError('')
		try {
			await apiFetch('/api/admin/notices/send', { title, text, audience, targetIds: audience === 'some' ? selected : [], updateButton })
			onClose()
			await dialog.alert(`${who}に、送信しました。`)
		} catch (e) {
			setError(message(e))
			setBusy(false)
		}
	}

	return (
		<Modal title="お知らせを送る" onClose={busy ? undefined : onClose}>
			<label>
				件名（省略できます。{NOTICE_LIMITS.titleMaxChars}文字まで）
				<input type="text" value={title} maxLength={NOTICE_LIMITS.titleMaxChars} onChange={(e) => setTitle(e.target.value)} disabled={busy} placeholder="例：メンテナンスのお知らせ" />
			</label>
			<label>
				本文
				<textarea rows={6} value={text} maxLength={NOTICE_LIMITS.textMaxChars} onChange={(e) => setText(e.target.value)} disabled={busy} />
				<span className="notice-muted">
					{text.length} / {NOTICE_LIMITS.textMaxChars}
				</span>
			</label>
			<label className="notice-check">
				<input type="checkbox" checked={updateButton} onChange={(e) => setUpdateButton(e.target.checked)} disabled={busy} />
				「最新バージョンに更新」ボタンをつける
			</label>
			<p>送る相手</p>
			<label className="notice-check">
				<input type="radio" name="notice-audience" checked={audience === 'all'} onChange={() => setAudience('all')} disabled={busy} />
				全員（これから参加する人にも、表示されます）
			</label>
			<label className="notice-check">
				<input type="radio" name="notice-audience" checked={audience === 'some'} onChange={() => setAudience('some')} disabled={busy} />
				選んだ人だけ（1人でも、何人でも）
			</label>
			{audience === 'some' && (
				<>
					<input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="名前・IDで絞り込む" />
					<div className="notice-users">
						{!users && <p className="notice-muted">読み込み中…</p>}
						{shown.map((u) => (
							<label key={u.id} className="notice-check">
								<input type="checkbox" checked={selected.includes(u.id)} onChange={() => toggle(u.id)} disabled={busy} />
								{u.name}
							</label>
						))}
					</div>
					<p>選んだ人：{selected.length}人</p>
				</>
			)}
			{error && <p className="notice-error">{error}</p>}
			<button type="button" className="notice-button" onClick={() => void send()} disabled={!canSend}>
				{busy ? '送信中…' : '送信する'}
			</button>
		</Modal>
	)
}

export function SentNoticesModal({ onClose }: { onClose: () => void }) {
	const dialog = useDialog()
	const users = useUsers()
	const [items, setItems] = useState<SentNoticeItem[] | null>(null)
	const [seen, setSeen] = useState<NoticeSeenMap | null>(null) // 読み込めなかったら、閲覧状況は出さない
	const [error, setError] = useState('')

	useEffect(() => {
		apiFetch<{ items: SentNoticeItem[] }>('/api/admin/notices')
			.then((r) => setItems(r.items))
			.catch((e) => setError(message(e)))
		apiFetch<{ seen: NoticeSeenMap }>('/api/admin/notices/seen')
			.then((r) => setSeen(r.seen))
			.catch(() => {})
	}, [])

	const nameOf = (id: string) => users?.find((u) => u.id === id)?.name ?? id
	const names = (ids: string[]) => (ids.length === 0 ? 'なし' : ids.map(nameOf).join('、'))

	const remove = async (n: SentNoticeItem) => {
		if (!(await dialog.confirm('このお知らせを削除しますか？\n受け取った人の履歴からも、消えます。', { danger: true, okText: '削除する' }))) return
		try {
			await apiFetch(`/api/admin/notices/${n.id}/delete`)
			setItems((cur) => cur?.filter((x) => x.id !== n.id) ?? null)
		} catch (e) {
			await dialog.alert(message(e))
		}
	}

	const status = (n: SentNoticeItem) => {
		if (!seen || !users) return null
		const targets = n.audience === 'all' ? users.map((u) => u.id) : n.targetIds
		const read = targets.filter((id) => !!seen[id] && seen[id] >= n.createdAt)
		return (
			<details>
				<summary>
					閲覧済み {read.length} / {targets.length}人
				</summary>
				<p className="notice-muted">閲覧済み：{names(read)}</p>
				<p className="notice-muted">未閲覧：{names(targets.filter((id) => !read.includes(id)))}</p>
			</details>
		)
	}

	return (
		<Modal title="送信済みのお知らせ" onClose={onClose}>
			{error && <p className="notice-error">{error}</p>}
			{!error && !items && <p className="notice-muted">読み込み中…</p>}
			{items?.length === 0 && <p className="notice-muted">まだ、送っていません。</p>}
			{items?.map((n) => (
				<div key={n.id} className="notice-row">
					<b>{n.title || 'お知らせ'}</b>
					<span className="notice-muted">{fmt(n.createdAt)}</span>
					<p className="notice-text">{n.text}</p>
					{status(n)}
					<p className="notice-muted">
						{n.updateButton ? '［更新ボタンつき］ ' : ''}宛先：{n.audience === 'all' ? '全員' : `${names(n.targetIds)}（${n.targetIds.length}人）`}
					</p>
					<button type="button" className="notice-button notice-delete" onClick={() => void remove(n)}>
						削除
					</button>
				</div>
			))}
		</Modal>
	)
}
