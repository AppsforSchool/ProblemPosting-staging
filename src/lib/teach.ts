// ★ T-each（教え合いのサイト）へのリンク。検証用サイトからは T-each のテスト環境、本番からは本番へ向ける
//   （仕様書の「一時的に書き換える」だと、戻し忘れが本番に入るので、自動で選ぶ）。
export const TEACH_HOME_URL = location.pathname.includes('/ProblemPosting-staging/')
	? 'https://appsforschool.github.io/T-each-staging/#/'
	: 'https://appsforschool.github.io/T-each/#/'

/** 解答画面で提出した答え。選択式は、元の番号（0から）。スキップは null。 */
export type SubmittedAnswer = { type: 'choice'; indices: number[] } | { type: 'text'; text: string } | null

/** 「依頼を作る」画面のリンク。n は、元の順番の問題番号（1から）。c は、利用者の答えだけ（500文字まで）。 */
export function buildTeachAskUrl(bookId: string, originalIndex: number, answer: SubmittedAnswer): string {
	let c = ''
	if (answer?.type === 'choice') c = answer.indices.map((i) => i + 1).sort((a, b) => a - b).join(', ')
	else if (answer) c = answer.text
	if (c.length > 500) c = c.slice(0, 499) + '…'
	const url = `${TEACH_HOME_URL}ask?b=${encodeURIComponent(bookId)}&n=${originalIndex + 1}`
	return c ? `${url}&c=${encodeURIComponent(c)}` : url
}
