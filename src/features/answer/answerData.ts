// ★ 解答画面（問題集）のデータの形と、判定・並べ替え（既存の answerScript.js の problemsData / loadProblemBook / isSameIndexSet / shuffleArray と同じ）。
//   既存は、問題を「配列」で持っていた（[0]=問題文 … [9]=元の番号）。ここでは、同じ内容に名前を付けた。

export type AnswerType = 'single' | 'multiple' | 'text' | 'descriptive'

export interface Problem {
	problem: string // [0]
	choices: string[] // [1] 選択式のとき
	/** [2] 選択式：正解の選択肢の番号（0始まり）／単語記述：正解の文字列（どれでも正解）／記述式：空 */
	answer: Array<number | string>
	explanation: string // [3]
	imageUrl: string // [4]
	answerType: AnswerType // [5]
	shuffleChoices: boolean // [6]
	modelAnswer: string // [7] 記述式のとき
	gradingCriteria: string // [8] 記述式のとき
	/** [9] 問題集の中での元の番号（シャッフル・絞り込みの前）。お気に入りは、この番号で管理する。 */
	originalIndex: number
}

/** お気に入りの1件（users_random.favorites の要素。**この形は変えない**）。 */
export interface FavoriteEntry {
	type: 'problem' | 'card'
	bookId: string
	index: number
}

type DocLike = { data: () => Record<string, unknown> }

/** 問題のドキュメントの一覧を、問題の配列にする。足りない項目は、既存と同じ文言のエラーにする。 */
export function parseProblems(docs: DocLike[]): Problem[] {
	const problems: Problem[] = []
	for (const d of docs) {
		const data = d.data()
		if (!data.problem) throw new Error('問題文がありません')
		const problem = data.problem as string

		const rawAnswer = data.answer as unknown[] | undefined
		const answerType = ((data.answerType as AnswerType) || (rawAnswer && rawAnswer.length === 1 ? 'single' : 'multiple')) as AnswerType
		const shuffleChoices = (data.shuffleChoices as boolean) || false
		const explanation = (data.explanation as string) || ''
		const imageUrl = (data.imageUrl as string) || ''

		let choices: string[] = []
		let answer: Array<number | string> = []
		let modelAnswer = ''
		let gradingCriteria = ''

		if (answerType === 'descriptive') {
			if (!data.modelAnswer) throw new Error('模範解答がありません')
			modelAnswer = data.modelAnswer as string
			gradingCriteria = (data.gradingCriteria as string) || ''
		} else {
			if (!data.choices) throw new Error('選択肢がありません')
			choices = data.choices as string[]
			if (!data.answer) throw new Error('解答がありません')
			answer = data.answer as Array<number | string>
		}

		problems.push({ problem, choices, answer, explanation, imageUrl, answerType, shuffleChoices, modelAnswer, gradingCriteria, originalIndex: problems.length })
	}
	return problems
}

/** Fisher-Yatesシャッフル（元の配列は変更せず、シャッフル済みの新しい配列を返す）。 */
export function shuffleArray<T>(array: T[]): T[] {
	const result = array.slice()
	for (let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1))
		;[result[i], result[j]] = [result[j], result[i]]
	}
	return result
}

/** 選んだ番号の集合と、正解の番号の集合が、同じか（順序は問わない）。 */
export function isSameIndexSet(a: number[], b: number[]): boolean {
	if (a.length !== b.length) return false
	const sortedA = [...a].sort((x, y) => x - y)
	const sortedB = [...b].sort((x, y) => x - y)
	return sortedA.every((value, i) => value === sortedB[i])
}

/** 月ごとの解答数のキー（YYYYMM）。 */
export function currentYearMonth(now = new Date()): string {
	return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
}
