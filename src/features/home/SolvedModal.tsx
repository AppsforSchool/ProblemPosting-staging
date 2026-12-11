import { Avatar } from '../../components/Avatar'
import { getUserCache, hasActivePrize } from '../../lib/userCache'

// ★ 「解いた人」／「参加者」の一覧のモーダル（既存の appScript.js の openSolvedModal と同じHTML構造・同じ挙動）。
//   開いた時点の一覧を出す（開いている間は、更新しない）。名前をタップすると、その人のプロフィール。

export interface SolvedTarget {
	title: string
	userIds: string[]
	emptyMessage: string
}

export function SolvedModal({
	target,
	onClose,
	onOpenProfile,
}: {
	target: SolvedTarget | null
	onClose: () => void
	onOpenProfile: (userId: string) => void
}) {
	return (
		<div id="solved-modal" className={'modal-overlay' + (target ? '' : ' hidden')}>
			<div className="modal-content">
				<div className="modal-header">
					<p id="solved-modal-title" className="title">
						{target ? target.title : '解いた人'}
					</p>
					<span id="solved-modal-close" className="close-button" onClick={onClose}>
						&times;
					</span>
				</div>
				<div id="solved-area">
					{target &&
						(target.userIds.length === 0 ? (
							<p>{target.emptyMessage}</p>
						) : (
							target.userIds.map((userId) => {
								const cached = getUserCache(userId) || {}
								const nameClass = cached.isAdmin ? ' admin' : hasActivePrize(cached) ? ' prize' : ''
								return (
									<div key={userId} className="member-item" onClick={() => onOpenProfile(userId)}>
										<div className="member-left">
											<Avatar name={cached.name} size="small" imageUrl={cached.imageUrl} />
											<span className={'member-name' + nameClass}>{cached.name || '不明なユーザー'}</span>
										</div>
									</div>
								)
							})
						))}
				</div>
			</div>
		</div>
	)
}
