// お知らせ（管理者 → 利用者）の、Workerと画面で共通の形と上限。T-each と同じ。

export const NOTICE_LIMITS = {
	titleMaxChars: 30, // 件名（省略可）
	textMaxChars: 1000, // 本文
	maxTargets: 500, // 「選んだ人」に送るときの、人数の上限
	listMax: 100, // 一覧（履歴）に出す件数
	alertMax: 5, // 一度に、アラートで出す件数の上限
	checkIntervalMs: 5 * 60 * 1000, // 画面を開いたままのとき、新しいお知らせを確認する間隔
}

export type NoticeItem = {
	id: string
	title: string // 空のこともある
	text: string
	createdAt: string // ISO形式の日時
	updateButton?: boolean // true なら、「最新バージョンに更新」ボタンを付ける
}
export type NoticeListResult = { items: NoticeItem[]; seenAt: string | null }
export type SentNoticeItem = NoticeItem & { audience: 'all' | 'some'; targetIds: string[]; createdBy: string }
export type NoticeSeenMap = Record<string, string>
