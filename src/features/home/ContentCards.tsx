import type { MouseEvent } from 'react'
import { Avatar } from '../../components/Avatar'
import { formatContentDate } from '../../lib/dateFormat'
import type { ImageGroupTracker } from '../../lib/statusBadge'
import { getUserCache, hasActivePrize } from '../../lib/userCache'
import { GRADE_NAMES, SUBJECT_NAMES, type ContentEntry, type LiveSession } from './homeData'

// ★ 一覧のカード（既存の appScript.js の makeDisplayBooks / makeDisplayCards / buildRecruitBubble / buildSolvedByArea / buildDatesArea と、同じHTML構造・クラス）。

/** スタックのアイコン（既存の STACK_ICON_SVG）。 */
export function StackIcon() {
	return (
		<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
			<rect x="3" y="1" width="11" height="8" rx="1.4" opacity="0.45"></rect>
			<rect x="1.5" y="4" width="11" height="8" rx="1.4" opacity="0.7"></rect>
			<rect x="0" y="7" width="11" height="8" rx="1.4"></rect>
		</svg>
	)
}

/** 募集中の問題集を、吹き出し風のバブルで表示する（ラベル+参加人数を上部、募集メッセージを下部に）。 */
export function RecruitBubble({ session }: { session: LiveSession }) {
	const participantCount = Object.keys(session.participants || {}).length
	const baseLabel = session.isSpecial ? 'スペシャルライブ・募集中' : '募集中'
	return (
		<div className="recruit-bubble">
			<p className="recruit-bubble-label">{`${baseLabel}（${participantCount}人が参加中）`}</p>
			<p className="recruit-bubble-message">{(session.recruitComment || '').trim() || '(コメントはありません)'}</p>
		</div>
	)
}

/** 作成日時・更新日時の表示部品（問題集一覧のカードと、問題集モーダルの両方で使う）。 */
export function DatesArea({ createdAt, updatedAt, isAdmin }: { createdAt: number; updatedAt: number; isAdmin: boolean }) {
	return (
		<p className="card-dates">
			<span className="card-dates-label">{'作成: '}</span>
			{formatContentDate(createdAt, isAdmin) + '　'}
			<span className="card-dates-label">{'更新: '}</span>
			{formatContentDate(updatedAt, isAdmin)}
		</p>
	)
}

const MAX_SHOWN = 4

/** 「解いた人」／「参加者」のアバター一覧（問題集一覧のカードと、問題集モーダルの両方で使う）。 */
export function SolvedByArea({
	userIds,
	isWaiting,
	tracker,
	onOpen,
}: {
	userIds: string[]
	isWaiting: boolean
	tracker?: ImageGroupTracker
	onOpen: () => void
}) {
	const hasAny = userIds.length > 0
	return (
		<div
			className="solved-by-area"
			onClick={
				hasAny
					? (e: MouseEvent) => {
							e.stopPropagation()
							onOpen()
						}
					: undefined
			}
		>
			<span className="solved-by-label">{isWaiting ? '参加者:' : '解いた人:'}</span>
			{hasAny ? (
				<div className="solved-by-stack">
					{userIds.slice(0, MAX_SHOWN).map((userId) => {
						const cached = getUserCache(userId) || {}
						return <Avatar key={userId} name={cached.name} size="small" imageUrl={cached.imageUrl} tracker={tracker} extraClassName="solved-by-avatar" />
					})}
					{userIds.length > MAX_SHOWN && <div className="avatar-circle small solved-by-avatar solved-by-overflow">…</div>}
				</div>
			) : (
				<span className="solved-by-empty-text">{isWaiting ? 'まだ参加者がいません' : '解いた人はまだいません'}</span>
			)}
		</div>
	)
}

interface CardProps {
	id: string
	entry: ContentEntry
	kind: 'book' | 'card'
	/** 問題集のとき：募集中のセッション（なければ undefined）。 */
	session?: LiveSession
	highlight: boolean
	meIsAdmin: boolean
	tracker: ImageGroupTracker
	onOpen: () => void
	onOpenProfile: (userId: string) => void
	onOpenSolved: (isWaiting: boolean) => void
}

/** 一覧のカード1枚。募集中（待機中）のときは、上に吹き出しを添えて、wrapper で包む。 */
export function ContentCard({ id, entry, kind, session, highlight, meIsAdmin, tracker, onOpen, onOpenProfile, onOpenSolved }: CardProps) {
	const isPrivate = entry.isPrivate
	const isRecruiting = kind === 'book' && !!session
	const isWaiting = isRecruiting && (session as LiveSession).status === 'waiting'

	let badge = null
	if (!isWaiting && (isPrivate || isRecruiting)) {
		badge = <span className={'private-badge' + (isRecruiting ? ' started-badge' : '')}>{isRecruiting ? '開始済み' : '非公開'}</span>
	}

	const makerCached = getUserCache(entry.madeBy) || {}
	const nameClass = makerCached.isAdmin ? ' admin' : hasActivePrize(makerCached) ? ' prize' : ''
	const solvedUserIds = isWaiting ? Object.keys((session && session.participants) || {}) : entry.solvedBy || []

	const card = (
		<div className={'card' + (highlight ? ' just-started-card' : '')} data-book-id={kind === 'book' ? id : undefined} onClick={onOpen}>
			{badge}
			<div className="card-top">
				<span className={`badge t${entry.subjectId}`}>{SUBJECT_NAMES[entry.subjectId]}</span>
				<span className={`badge t${entry.subjectId}`}>{GRADE_NAMES[entry.gradeId]}</span>
				<span className={`badge t${entry.subjectId}`}>
					<StackIcon />
					{`${entry.count}${kind === 'book' ? '問' : '枚'}`}
				</span>
			</div>
			<p className="card-title">{entry.title}</p>
			<p className="card-description">{entry.description}</p>
			<span className="card-madeBy">
				{'作成者: '}
				<span
					className={'clickable-user' + nameClass}
					onClick={(e) => {
						e.stopPropagation()
						onOpenProfile(entry.madeBy)
					}}
				>
					{makerCached.name}
				</span>
			</span>
			<DatesArea createdAt={entry.createdAt} updatedAt={entry.updatedAt} isAdmin={meIsAdmin} />
			<SolvedByArea userIds={solvedUserIds} isWaiting={isWaiting} tracker={tracker} onOpen={() => onOpenSolved(isWaiting)} />
		</div>
	)

	if (isWaiting) {
		return (
			<div className="card-wrapper">
				<RecruitBubble session={session as LiveSession} />
				{card}
			</div>
		)
	}
	return card
}

/** 「問題集を作成」「暗記カードを作成」のボタン（カードと同じ見た目）。 */
export function MakeCardButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<button className="card make-card" onClick={onClick}>
			<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
				<circle cx="12" cy="12" r="10" fill="currentColor" />
				<path d="M 12,8 L 12,16 M 8,12 L 16,12" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" />
			</svg>
			<p className="card-title">{label}</p>
		</button>
	)
}
