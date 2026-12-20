// ★ 暗記カードの作成・編集で使う「入力中のカード」のデータと、フォーム全体の下書き・JSONの処理。
//   既存の makeCardScript.js / editCardScript.js の addCardBlock・collectBackupSnapshot・applyBackupSnapshot・handleExportJson・
//   applyImportedDeckJson・handleSubmit の入力チェック に当たる。画面を持たない（データの変換だけ）。
//   式は、既存のまま（形の違うデータを読んだときに、例外になる箇所も同じ）。

import { GRADE_OPTIONS, normalizeSelectValue, SUBJECT_OPTIONS } from './constants'
import type { IdSource } from './bookDraft'

export const MIN_CARDS = 1

export interface CardDraft {
	/** 画面の中での通し番号（Reactの key に使う）。 */
	uid: number
	front: string
	back: string
}

/** 入力欄に入れる値。既存は input.value = 値 としていたので、null は空、数値などは文字列になる。 */
function toInputValue(v: unknown): string {
	return v === undefined || v === null ? '' : String(v)
}

/** 空のカード（既存の addCardBlock()）。 */
export function newCardDraft(ids: IdSource): CardDraft {
	return { uid: ids.next(), front: '', back: '' }
}

/** JSON・下書きから、入力中のカードを作る（既存の addCardBlock(prefill)）。prefill が空（null など）なら、空のカード。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function cardFromPrefill(prefill: any, ids: IdSource): CardDraft {
	const card = newCardDraft(ids)
	if (prefill) {
		card.front = toInputValue(prefill.front || '')
		card.back = toInputValue(prefill.back || '')
	}
	return card
}

export interface DeckFormState {
	title: string
	description: string
	/** 作成者のユーザーID（編集で、管理者にだけ出る欄）。作成では、使わない。 */
	madeBy: string
	subjectId: string
	gradeId: string
	allowFlip: boolean
	isPrivate: boolean
	cards: CardDraft[]
}

/** 最初の状態（既存は、最初に、2枚分の入力欄を用意する）。 */
export function initialDeckForm(ids: IdSource): DeckFormState {
	return {
		title: '',
		description: '',
		madeBy: '',
		subjectId: '0',
		gradeId: '0',
		allowFlip: false,
		isPrivate: false,
		cards: [newCardDraft(ids), newCardDraft(ids)],
	}
}

/** 下書きの形（既存の collectBackupSnapshot）。入力のまま（trimしない）。管理者のときは、作成者IDも保存する（編集）。 */
export function collectDeckBackupSnapshot(f: DeckFormState, opts: { includeMadeBy?: boolean } = {}) {
	const snapshot: Record<string, unknown> = {
		title: f.title,
		description: f.description,
		subjectId: f.subjectId,
		gradeId: f.gradeId,
		allowFlip: f.allowFlip,
		isPrivate: f.isPrivate,
		cards: f.cards.map((c) => ({ front: c.front, back: c.back })),
	}
	if (opts.includeMadeBy) snapshot.madeBy = f.madeBy
	return snapshot
}

export interface ApplyDeckBackupOptions {
	/** 一度公開された暗記カードは、非公開に戻せないため、復元のときも、公開設定を変えない（既存の編集：wasAlreadyPublic）。 */
	keepVisibility?: boolean
	/** 管理者のとき、下書きの作成者IDも復元する。 */
	isAdmin?: boolean
}

/** 下書きを、フォームに反映する（既存の applyBackupSnapshot）。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyDeckBackupSnapshot(cur: DeckFormState, data: any, ids: IdSource, opts: ApplyDeckBackupOptions = {}): DeckFormState {
	if (!data) return cur
	const next: DeckFormState = { ...cur }
	if (typeof data.title === 'string') next.title = data.title
	if (typeof data.description === 'string') next.description = data.description
	if (data.subjectId !== undefined) next.subjectId = normalizeSelectValue(data.subjectId, SUBJECT_OPTIONS)
	if (data.gradeId !== undefined) next.gradeId = normalizeSelectValue(data.gradeId, GRADE_OPTIONS)
	if (data.allowFlip !== undefined) next.allowFlip = !!data.allowFlip
	if (!opts.keepVisibility) next.isPrivate = !!data.isPrivate
	if (opts.isAdmin && typeof data.madeBy === 'string') next.madeBy = data.madeBy
	const cards = Array.isArray(data.cards) ? data.cards : []
	if (cards.length > 0) next.cards = cards.map((c: unknown) => cardFromPrefill(c, ids))
	return next
}

/** JSONの書き出し（既存の handleExportJson）。`isPrivate` は、含まない。前後の空白は、取り除く。 */
export function exportDeckData(f: DeckFormState) {
	return {
		title: f.title.trim(),
		description: f.description.trim(),
		subjectId: Number(f.subjectId) || 0,
		gradeId: Number(f.gradeId) || 0,
		allowFlip: f.allowFlip,
		cards: f.cards.map((c) => ({ front: c.front.trim(), back: c.back.trim() })),
	}
}

/** 読み込んだJSONを調べる（既存の applyImportedDeckJson の前半）。問題があれば、アラートに出す文言を返す。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function checkImportedDeckJson(data: any): { error: string } | { count: number } {
	if (!data || typeof data !== 'object') return { error: 'JSONの形式が正しくありません。' }
	const cards = Array.isArray(data.cards) ? data.cards : []
	if (cards.length === 0) return { error: 'cards配列が見つからないか、中身が空です。' }
	return { count: cards.length }
}

/** 読み込んだJSONを、フォームに反映する（確認のあと）。`isPrivate` は、変えない。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyImportedDeckJson(cur: DeckFormState, data: any, ids: IdSource): DeckFormState {
	const built: CardDraft[] = data.cards.map((c: unknown) => cardFromPrefill(c, ids))
	if (built.length === 0) built.push(newCardDraft(ids))
	const next: DeckFormState = { ...cur, cards: built }
	if (typeof data.title === 'string') next.title = data.title
	if (typeof data.description === 'string') next.description = data.description
	if (data.subjectId !== undefined) next.subjectId = normalizeSelectValue(Number(data.subjectId) || 0, SUBJECT_OPTIONS)
	if (data.gradeId !== undefined) next.gradeId = normalizeSelectValue(Number(data.gradeId) || 0, GRADE_OPTIONS)
	if (data.allowFlip !== undefined) next.allowFlip = !!data.allowFlip
	return next
}

/** カードの入力チェック（既存の handleSubmit のカードのループ）。順番も文言も、既存と同じ。 */
export function validateCards(cards: CardDraft[]): { error: string } | { payload: Array<{ front: string; back: string }> } {
	if (cards.length < MIN_CARDS) return { error: 'カードを1枚以上追加してください。' }
	const payload: Array<{ front: string; back: string }> = []
	for (let i = 0; i < cards.length; i++) {
		const cardNumber = i + 1
		const front = cards[i].front.trim()
		const back = cards[i].back.trim()
		if (!front) return { error: `${cardNumber}枚目の表面を入力してください。` }
		if (!back) return { error: `${cardNumber}枚目の裏面を入力してください。` }
		payload.push({ front, back })
	}
	return { payload }
}
