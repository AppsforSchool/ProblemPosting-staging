// ★ 日時の表示形式（既存の appScript.js の formatDateTime / formatContentDate と同じ）。

/** 日時を「yyyy/mm/dd hh:mm」形式の文字列に整形する。 */
export function formatDateTime(date: Date): string {
	const yyyy = date.getFullYear()
	const mm = String(date.getMonth() + 1).padStart(2, '0')
	const dd = String(date.getDate()).padStart(2, '0')
	const hh = String(date.getHours()).padStart(2, '0')
	const min = String(date.getMinutes()).padStart(2, '0')
	return `${yyyy}/${mm}/${dd} ${hh}:${min}`
}

/** 作成日時・更新日時の表示形式。管理者は時刻まで（YYYY/MM/DD HH:MM）、一般ユーザーは日付のみ（YYYY/MM/DD）。 */
export function formatContentDate(millis: number | null | undefined, isAdmin: boolean): string {
	if (!millis) return '不明'
	const date = new Date(millis)
	if (isAdmin) return formatDateTime(date)
	const yyyy = date.getFullYear()
	const mm = String(date.getMonth() + 1).padStart(2, '0')
	const dd = String(date.getDate()).padStart(2, '0')
	return `${yyyy}/${mm}/${dd}`
}
