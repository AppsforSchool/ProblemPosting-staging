import { useEffect, useRef } from 'react'
import { NOTICE_LIMITS, type NoticeItem, type NoticeListResult } from '../../../shared/notices'
import { apiFetch } from '../../lib/api'
import { reloadLatest } from '../../lib/reload'
import { useDialog } from '../../ui/DialogProvider'

// ★ 管理者からのお知らせを、アラートで出す（T-each の lib/notices.ts）。各お知らせは、一度だけ。
//   自動で出すのは、ホームの画面だけ（解答中・ライブ中には、割り込まない）。

/** お知らせを表示する。「最新バージョンに更新」が押されたら true。 */
export function useShowNotice() {
	const dialog = useDialog()
	return async (n: NoticeItem): Promise<boolean> => {
		const title = n.title || 'お知らせ'
		if (n.updateButton) return dialog.confirm(n.text, { title, okText: '最新バージョンに更新', cancelText: '閉じる' })
		await dialog.alert(n.text, { title, okText: '閉じる' })
		return false
	}
}

let running = false

export function useNoticeAlerts(enabled: boolean) {
	const show = useShowNotice()
	const showRef = useRef(show)
	showRef.current = show

	useEffect(() => {
		if (!enabled) return
		let stopped = false
		const check = async () => {
			if (running) return
			running = true
			try {
				const r = await apiFetch<NoticeListResult>('/api/notices')
				const unseen = r.items
					.filter((n) => !r.seenAt || n.createdAt > r.seenAt)
					.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)) // 古い順に出す
					.slice(-NOTICE_LIMITS.alertMax)
				for (const n of unseen) {
					if (stopped) return // ホームを離れたら、残りは次の機会に
					const update = await showRef.current(n)
					await apiFetch('/api/notices/seen', { upTo: n.createdAt }).catch(() => {})
					if (update) return void (await reloadLatest())
				}
			} catch {
				// 通信できないときは、黙って、次の機会に回す
			} finally {
				running = false
			}
		}
		void check()
		const onVisible = () => document.visibilityState === 'visible' && void check()
		document.addEventListener('visibilitychange', onVisible)
		const timer = window.setInterval(onVisible, NOTICE_LIMITS.checkIntervalMs)
		return () => {
			stopped = true
			document.removeEventListener('visibilitychange', onVisible)
			window.clearInterval(timer)
		}
	}, [enabled])
}
