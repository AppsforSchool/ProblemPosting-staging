// ★ 問題集の作成・編集で使う「入力中の問題」のデータと、その操作（既存の makeScript.js / editScript.js の、
//   addProblemBlock・collectProblemForExport・enforceSingleCorrectChoice・handleSubmit の入力チェック に当たる）。
//   既存は、入力欄（DOM）が状態を持っていた。ここでは、データとして持つ。
//   ★ 画像は、入力中は File のまま持つ（既存の card._selectedImageFile）。下書き・JSONの書き出しには、入れない（既存と同じ）。

export type AnswerType = 'single' | 'multiple' | 'text' | 'descriptive'
export const ANSWER_TYPES: AnswerType[] = ['single', 'multiple', 'text', 'descriptive']

export const MIN_CHOICES = 2
export const MAX_CHOICES = 6
export const MIN_TEXT_ANSWERS = 1
export const MAX_TEXT_ANSWERS = 6

export interface ChoiceRow {
	key: number
	text: string
	correct: boolean
}
export interface TextAnswerRow {
	key: number
	text: string
}

/** 問題の画像。既存の card._selectedImageFile / _existingImageUrl / _imageRemoved と、プレビューの表示に当たる。 */
export interface ProblemImage {
	/** 新しく選んだ画像（まだアップロードしていない）。 */
	file: File | null
	/** プレビューに出している画像のURL。空なら、プレビューは出さない（「＋ 画像を選択」を出す）。 */
	previewSrc: string
	/** 編集のとき、すでに保存されている画像のURL（作成では、空）。 */
	existingUrl: string
	/** 編集のとき、「画像を削除」を押したか（作成では、常に false）。 */
	removed: boolean
}

export interface ProblemDraft {
	/** 画面の中での通し番号（既存の data-uid）。回答形式のラジオボタンの name に使う。 */
	uid: number
	problem: string
	answerType: AnswerType
	choices: ChoiceRow[]
	textAnswers: TextAnswerRow[]
	modelAnswer: string
	gradingCriteria: string
	shuffleChoices: boolean
	explanation: string
	image: ProblemImage
}

/** 通し番号の発行（既存の problemUidCounter。選択肢などの key にも使う）。 */
export interface IdSource {
	next: () => number
}
export function createIdSource(): IdSource {
	let n = 0
	return { next: () => n++ }
}

const blankChoice = (ids: IdSource): ChoiceRow => ({ key: ids.next(), text: '', correct: false })
const blankTextAnswer = (ids: IdSource): TextAnswerRow => ({ key: ids.next(), text: '' })

/** 入力欄に入れる値。既存は input.value = 値 としていたので、null は空、数値などは文字列になる。 */
function toInputValue(v: unknown): string {
	return v === undefined || v === null ? '' : String(v)
}

/** 空の問題（既存の addProblemBlock() ）。選択肢2つ、単語記述の正解1つ、形式は単数選択。 */
export function newProblemDraft(ids: IdSource, existingImageUrl = ''): ProblemDraft {
	const uid = ids.next()
	return {
		uid,
		problem: '',
		answerType: 'single',
		choices: [blankChoice(ids), blankChoice(ids)],
		textAnswers: [blankTextAnswer(ids)],
		modelAnswer: '',
		gradingCriteria: '',
		shuffleChoices: false,
		explanation: '',
		image: { file: null, previewSrc: existingImageUrl, existingUrl: existingImageUrl, removed: false },
	}
}

/**
 * JSONの読み込み・下書きの復元・（編集で）保存済みの問題から、入力中の問題を作る（既存の addProblemBlock(prefill) ）。
 * ★ 式は、既存のまま（`prefill.answer.includes(index)` や forEach など、形が違うときに例外になる箇所も同じ）。
 *   選択肢・正解の欄は、最大数（6）までしか作らない。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function problemFromPrefill(prefill: any, ids: IdSource): ProblemDraft {
	const draft = newProblemDraft(ids)
	draft.choices = []
	draft.textAnswers = []
	const addChoice = (text?: unknown, checked?: boolean) => {
		if (draft.choices.length >= MAX_CHOICES) return
		draft.choices.push({ key: ids.next(), text: text === undefined ? '' : toInputValue(text), correct: !!checked })
	}
	const addTextAnswer = (text?: unknown) => {
		if (draft.textAnswers.length >= MAX_TEXT_ANSWERS) return
		draft.textAnswers.push({ key: ids.next(), text: text === undefined ? '' : toInputValue(text) })
	}

	draft.problem = toInputValue(prefill.problem || '')
	draft.explanation = toInputValue(prefill.explanation || '')
	draft.shuffleChoices = !!prefill.shuffleChoices
	draft.image = { file: null, previewSrc: toInputValue(prefill.imageUrl || ''), existingUrl: toInputValue(prefill.imageUrl || ''), removed: false }

	const answerType: AnswerType = ANSWER_TYPES.includes(prefill.answerType) ? prefill.answerType : 'single'
	draft.answerType = answerType

	if (answerType === 'text') {
		const textAnswers = prefill.answer && prefill.answer.length ? prefill.answer : ['']
		textAnswers.forEach((text: unknown) => addTextAnswer(text))
		// 選択肢欄も念のため最低数だけ用意しておく（後で選択式に切り替えても壊れないように）
		addChoice()
		addChoice()
	} else if (answerType === 'descriptive') {
		draft.modelAnswer = toInputValue(prefill.modelAnswer || '')
		draft.gradingCriteria = toInputValue(prefill.gradingCriteria || '')
		addChoice()
		addChoice()
		addTextAnswer()
	} else {
		const choices = prefill.choices && prefill.choices.length ? prefill.choices : ['', '']
		const answer = prefill.answer || []
		choices.forEach((choiceText: unknown, index: number) => addChoice(choiceText, answer.includes(index)))
		addTextAnswer()
	}
	return draft
}

/** 回答形式を「単数選択」にするとき・単数選択で正解にチェックしたとき：正解は、1つだけ残す（既存の enforceSingleCorrectChoice）。 */
export function enforceSingleCorrect(choices: ChoiceRow[], keepKey?: number): ChoiceRow[] {
	const checked = choices.filter((c) => c.correct)
	if (checked.length <= 1) return choices
	const toKeep = keepKey !== undefined && checked.some((c) => c.key === keepKey) ? keepKey : checked[0].key
	return choices.map((c) => (c.correct && c.key !== toKeep ? { ...c, correct: false } : c))
}

/** 下書き・JSON書き出しに使う、1問分の形（既存の collectProblemForExport）。前後の空白は、取り除く。画像は、入れない。 */
export interface ExportedProblem {
	problem: string
	answerType: AnswerType
	choices: string[]
	answer: Array<string | number>
	modelAnswer: string
	gradingCriteria: string
	shuffleChoices: boolean
	explanation: string
}

export function collectProblemForExport(p: ProblemDraft): ExportedProblem {
	const answerType = p.answerType
	const choices: string[] = []
	let answer: Array<string | number> = []
	let modelAnswer = ''
	let gradingCriteria = ''

	if (answerType === 'text') {
		answer = p.textAnswers.map((r) => r.text.trim())
	} else if (answerType === 'descriptive') {
		modelAnswer = p.modelAnswer.trim()
		gradingCriteria = p.gradingCriteria.trim()
	} else {
		p.choices.forEach((row, index) => {
			choices.push(row.text.trim())
			if (row.correct) answer.push(index)
		})
	}

	return {
		problem: p.problem.trim(),
		answerType,
		choices,
		answer,
		modelAnswer,
		gradingCriteria,
		shuffleChoices: (answerType === 'single' || answerType === 'multiple') && p.shuffleChoices,
		explanation: p.explanation.trim(),
	}
}

/** 保存する1問分（入力チェックを通ったもの）。imageFile 以降は、画像のアップロード・編集の保存に使う。 */
export interface ProblemPayload {
	problem: string
	choices: string[]
	answer: Array<string | number>
	answerType: AnswerType
	modelAnswer: string
	gradingCriteria: string
	shuffleChoices: boolean
	explanation: string
	imageFile: File | null
	imageRemoved: boolean
	existingImageUrl: string
	imageUrl?: string
}

/**
 * 問題の入力チェック（既存の handleSubmit / validateAndCollectPayload の、問題のループ）。
 * 順番も文言も、既存と同じ。最初に見つかった不備の文言を error で返す。
 */
export function validateProblems(problems: ProblemDraft[]): { error: string } | { payload: ProblemPayload[] } {
	const payload: ProblemPayload[] = []

	for (let i = 0; i < problems.length; i++) {
		const p = problems[i]
		const problemNumber = i + 1

		const problemText = p.problem.trim()
		if (!problemText) return { error: `${problemNumber}問目の問題文を入力してください。` }

		const answerType = p.answerType
		const choices: string[] = []
		const answer: Array<string | number> = []
		let modelAnswer = ''
		let gradingCriteria = ''

		if (answerType === 'text') {
			if (p.textAnswers.length < MIN_TEXT_ANSWERS) return { error: `${problemNumber}問目の正解を${MIN_TEXT_ANSWERS}つ以上入力してください。` }
			for (let a = 0; a < p.textAnswers.length; a++) {
				const text = p.textAnswers[a].text.trim()
				if (!text) return { error: `${problemNumber}問目の正解${a + 1}を入力してください。` }
				answer.push(text)
			}
		} else if (answerType === 'descriptive') {
			modelAnswer = p.modelAnswer.trim()
			if (!modelAnswer) return { error: `${problemNumber}問目の模範解答を入力してください。` }
			gradingCriteria = p.gradingCriteria.trim()
		} else {
			if (p.choices.length < MIN_CHOICES) return { error: `${problemNumber}問目の選択肢は${MIN_CHOICES}個以上入力してください。` }
			for (let c = 0; c < p.choices.length; c++) {
				const choiceText = p.choices[c].text.trim()
				if (!choiceText) return { error: `${problemNumber}問目の選択肢${c + 1}を入力してください。` }
				choices.push(choiceText)
				if (p.choices[c].correct) answer.push(c)
			}
			if (answer.length === 0) return { error: `${problemNumber}問目の正解を1つ以上チェックしてください。` }
			if (answerType === 'single' && answer.length !== 1) return { error: `${problemNumber}問目は単数選択なので、正解は1つだけチェックしてください。` }
		}

		payload.push({
			problem: problemText,
			choices,
			answer,
			answerType,
			modelAnswer,
			gradingCriteria,
			shuffleChoices: (answerType === 'single' || answerType === 'multiple') && p.shuffleChoices,
			explanation: p.explanation.trim(),
			imageFile: p.image.file,
			imageRemoved: p.image.removed,
			existingImageUrl: p.image.existingUrl,
		})
	}

	return { payload }
}
