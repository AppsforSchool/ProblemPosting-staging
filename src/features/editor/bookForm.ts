// ★ 問題集の作成（make）と編集（edit）で共通の、フォーム全体のデータと、下書き・JSONの処理。
//   既存の makeScript.js / editScript.js の collectBackupSnapshot・applyBackupSnapshot・handleExportJson・applyImportedBookJson に当たる。
//   画面を持たない（データの変換だけ）。例外が出る箇所（形の違うデータを読んだとき）は、既存と同じ式を使っている。

import {
	collectProblemForExport,
	newProblemDraft,
	problemFromPrefill,
	type ExportedProblem,
	type IdSource,
	type ProblemDraft,
} from './bookDraft'
import { GRADE_OPTIONS, normalizeSelectValue, SUBJECT_OPTIONS } from './constants'

export interface BookFormState {
	title: string
	description: string
	/** 作成者のユーザーID（編集で、管理者にだけ出る欄）。作成では、使わない。 */
	madeBy: string
	subjectId: string
	gradeId: string
	shuffleProblems: boolean
	isPrivate: boolean
	problems: ProblemDraft[]
}

/** 最初の状態（既存は、最初に、空の問題を1つ用意する）。 */
export function initialBookForm(ids: IdSource): BookFormState {
	return {
		title: '',
		description: '',
		madeBy: '',
		subjectId: '0',
		gradeId: '0',
		shuffleProblems: false,
		isPrivate: false,
		problems: [newProblemDraft(ids)],
	}
}

export interface BackupSnapshotOptions {
	/** 管理者のとき、作成者IDも保存する（既存の編集：if (meIsAdmin) snapshot.madeBy）。 */
	includeMadeBy?: boolean
	/** 編集のとき、問題の画像のURLも保存する（★既存の不具合の修正：下書きを復元して保存すると、既存の画像が外れていた）。 */
	includeImageUrl?: boolean
}

/** 下書きの形（既存の collectBackupSnapshot）。タイトル・説明・教科・学年は入力のまま（trimしない）、問題は trim 済み。 */
export function collectBackupSnapshot(f: BookFormState, opts: BackupSnapshotOptions = {}) {
	const snapshot: Record<string, unknown> = {
		title: f.title,
		description: f.description,
		subjectId: f.subjectId,
		gradeId: f.gradeId,
		shuffleProblems: f.shuffleProblems,
		isPrivate: f.isPrivate,
		problems: f.problems.map((p) => {
			const exported = collectProblemForExport(p)
			// 保存済みの画像は、残す。削除した画像は、空にする（新しく選んだ、まだ保存していない画像は、入れられない）
			return opts.includeImageUrl ? { ...exported, imageUrl: p.image.removed ? '' : p.image.existingUrl } : exported
		}),
	}
	if (opts.includeMadeBy) snapshot.madeBy = f.madeBy
	return snapshot
}

export interface ApplyBackupOptions {
	/** 一度公開された問題集は、非公開に戻せないため、復元のときも、公開設定を変えない（既存の編集：wasAlreadyPublic）。 */
	keepVisibility?: boolean
	/** 管理者のとき、下書きの作成者IDも復元する。 */
	isAdmin?: boolean
}

/** 下書きを、フォームに反映する（既存の applyBackupSnapshot）。形が違う問題で例外になる箇所は、状態を変える前に済ませる。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyBackupSnapshot(cur: BookFormState, data: any, ids: IdSource, opts: ApplyBackupOptions = {}): BookFormState {
	if (!data) return cur
	const problems = Array.isArray(data.problems) ? data.problems : []
	const built: ProblemDraft[] | null = problems.length > 0 ? problems.map((p: unknown) => problemFromPrefill(p, ids)) : null

	const next: BookFormState = { ...cur }
	if (typeof data.title === 'string') next.title = data.title
	if (typeof data.description === 'string') next.description = data.description
	if (data.subjectId !== undefined) next.subjectId = normalizeSelectValue(data.subjectId, SUBJECT_OPTIONS)
	if (data.gradeId !== undefined) next.gradeId = normalizeSelectValue(data.gradeId, GRADE_OPTIONS)
	if (data.shuffleProblems !== undefined) next.shuffleProblems = !!data.shuffleProblems
	if (!opts.keepVisibility) next.isPrivate = !!data.isPrivate
	if (opts.isAdmin && typeof data.madeBy === 'string') next.madeBy = data.madeBy
	if (built) next.problems = built
	return next
}

/** JSONの書き出し（既存の handleExportJson）。`isPrivate`・`madeBy`・画像は、含まない。 */
export function exportBookData(f: BookFormState) {
	return {
		title: f.title.trim(),
		description: f.description.trim(),
		subjectId: Number(f.subjectId) || 0,
		gradeId: Number(f.gradeId) || 0,
		shuffleProblems: f.shuffleProblems,
		problems: f.problems.map(collectProblemForExport) as ExportedProblem[],
	}
}

/**
 * 読み込んだJSONを調べる（既存の applyImportedBookJson の前半）。
 * 問題があれば、アラートに出す文言を error で返す。なければ、確認ダイアログに出す問題数を返す。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function checkImportedBookJson(data: any): { error: string } | { count: number } {
	if (!data || typeof data !== 'object') return { error: 'JSONの形式が正しくありません。' }
	const problems = Array.isArray(data.problems) ? data.problems : []
	if (problems.length === 0) return { error: 'problems配列が見つからないか、中身が空です。' }
	return { count: problems.length }
}

/** 読み込んだJSONを、フォームに反映する（既存の applyImportedBookJson の後半。確認のあと）。`isPrivate`・`madeBy` は、変えない。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyImportedBookJson(cur: BookFormState, data: any, ids: IdSource): BookFormState {
	const built: ProblemDraft[] = data.problems.map((p: unknown) => problemFromPrefill(p, ids))
	if (built.length === 0) built.push(newProblemDraft(ids))
	const next: BookFormState = { ...cur, problems: built }
	if (typeof data.title === 'string') next.title = data.title
	if (typeof data.description === 'string') next.description = data.description
	if (data.subjectId !== undefined) next.subjectId = normalizeSelectValue(Number(data.subjectId) || 0, SUBJECT_OPTIONS)
	if (data.gradeId !== undefined) next.gradeId = normalizeSelectValue(Number(data.gradeId) || 0, GRADE_OPTIONS)
	if (data.shuffleProblems !== undefined) next.shuffleProblems = !!data.shuffleProblems
	return next
}
