import { useEffect, useState } from 'react'
import { Avatar } from '../../components/Avatar'
import { collection, db, getDocs, orderBy, query } from '../../firebase'
import { formatDateTime } from '../../lib/dateFormat'
import { getUserCache, hasActivePrize, setUserCache } from '../../lib/userCache'

// ★ 管理者向け：全ユーザーを no 順に一覧表示し、右端に最終確認日時を表示する（既存の appScript.js の openUserListModal と同じ）。
//   開くたびに、Firestore から取り直す。名前をタップすると、その人のプロフィール。

interface Row {
	userId: string
	name: string
	isAdmin: boolean
	imageUrl: string
	lastChecked: string
}

type State = { kind: 'loading' } | { kind: 'empty' } | { kind: 'error'; message: string } | { kind: 'list'; rows: Row[] }

/** token が変わるたびに開く（0 は、閉じている）。 */
export function UserListModal({ token, onClose, onOpenProfile }: { token: number; onClose: () => void; onOpenProfile: (userId: string) => void }) {
	const [state, setState] = useState<State>({ kind: 'loading' })

	useEffect(() => {
		if (token === 0) return
		let cancelled = false
		setState({ kind: 'loading' })
		void (async () => {
			try {
				const usersSnap = await getDocs(query(collection(db, 'users_random'), orderBy('no')))
				if (cancelled) return
				if (usersSnap.empty) {
					setState({ kind: 'empty' })
					return
				}
				const rows: Row[] = []
				usersSnap.forEach((d) => {
					const userData = d.data() as Record<string, unknown>
					const name = (userData.name as string) || '名前未設定'
					const isAdmin = !!userData.isAdmin
					const imageUrl = (userData.imageUrl as string) || ''
					// 他の画面のキャッシュとも整合するよう更新しておく
					setUserCache(d.id, {
						name,
						isAdmin,
						imageUrl,
						profileText: (userData.profileText as string) || '',
						prizeGrantedAt: userData.prizeGrantedAt,
					})
					const lastOpenedAt = userData.lastOpenedAt as { toDate: () => Date } | undefined
					rows.push({ userId: d.id, name, isAdmin, imageUrl, lastChecked: lastOpenedAt ? formatDateTime(lastOpenedAt.toDate()) : '未確認' })
				})
				setState({ kind: 'list', rows })
			} catch (error) {
				if (cancelled) return
				console.error('ユーザー一覧の取得エラー:', error)
				setState({ kind: 'error', message: 'ユーザー一覧の取得に失敗しました。\n' + error })
			}
		})()
		return () => {
			cancelled = true
		}
	}, [token])

	return (
		<div id="user-list-modal" className={'modal-overlay' + (token === 0 ? ' hidden' : '')}>
			<div className="modal-content">
				<div className="modal-header">
					<p className="title">ユーザー一覧</p>
					<span id="user-list-modal-close" className="close-button" onClick={onClose}>
						&times;
					</span>
				</div>
				<div id="user-list-area">
					{state.kind === 'loading' && <p>読み込み中...</p>}
					{state.kind === 'empty' && <p>ユーザーが見つかりません</p>}
					{state.kind === 'error' && <p>{state.message}</p>}
					{state.kind === 'list' &&
						state.rows.map((row) => {
							const nameClass = row.isAdmin ? ' admin' : hasActivePrize(getUserCache(row.userId)) ? ' prize' : ''
							return (
								<div key={row.userId} className="member-item" onClick={() => onOpenProfile(row.userId)}>
									<div className="member-left">
										<Avatar name={row.name} size="small" imageUrl={row.imageUrl} />
										<span className={'member-name' + nameClass}>{row.name}</span>
									</div>
									<span className="member-last-checked">{row.lastChecked}</span>
								</div>
							)
						})}
				</div>
			</div>
		</div>
	)
}
