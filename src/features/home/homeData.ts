// ★ ホームの一覧のデータの形と、並べ方・絞り込み（既存の appScript.js の bookCache / deckCache と、makeDisplayBooks / makeDisplayCards の中身）。
//   既存は、問題集・暗記カードを「配列」で持っていた（[0]=タイトル … [10]=非公開）。ここでは、同じ内容に名前を付けた。

export const SUBJECT_NAMES = ['不明', '国語', '数学', '理科', '英語', '社会(歴史)', '社会(地理)', '社会(公民)', '保健体育(保健)', '保健体育(実技)']
export const GRADE_NAMES = ['不明', '1年', '2年', '3年', '総合']

/** 一覧の1件（問題集・暗記カード共通）。 */
export interface ContentEntry {
	title: string // [0]
	description: string // [1]
	subjectId: number // [2]
	gradeId: number // [3]
	count: number // [4] 問題数（問題集）／枚数（暗記カード）
	madeBy: string // [5]
	solvedBy: string[] // [6]
	createdAt: number // [7] ミリ秒。なければ 0
	updatedAt: number // [8] ミリ秒。なければ createdAt
	/** [9] 問題集：出題順をシャッフルするか（shuffleProblems）／暗記カード：表と裏を逆転できるか（allowFlip） */
	flag: boolean
	isPrivate: boolean // [10]
}

export type ContentCache = Record<string, ContentEntry>

/** RTDB（liveSessions）の1件。使う項目だけ。 */
export interface LiveSession {
	status?: string
	participants?: Record<string, unknown>
	recruitComment?: string
	isSpecial?: boolean
	[key: string]: unknown
}

type FirestoreData = Record<string, unknown>

function toMillisField(value: unknown): number {
	const v = value as { toMillis?: () => number } | null | undefined
	return v && typeof v.toMillis === 'function' ? v.toMillis() : 0
}

function str(value: unknown, fallback: string): string {
	return (value as string) || fallback
}

function common(data: FirestoreData) {
	let subjectId = (data.subjectId as number) || 0
	if (9 < subjectId) subjectId = 0
	let gradeId = (data.gradeId as number) || 0
	if (4 < gradeId) gradeId = 0
	const createdAt = toMillisField(data.createdAt)
	const updatedAt = data.updatedAt && typeof (data.updatedAt as { toMillis?: unknown }).toMillis === 'function' ? toMillisField(data.updatedAt) : createdAt
	return {
		title: str(data.title, 'タイトルがありません'),
		description: str(data.description, '説明文がありません'),
		subjectId,
		gradeId,
		madeBy: (data.madeBy as string) || '',
		solvedBy: (data.solvedBy as string[]) || [],
		createdAt,
		updatedAt,
		isPrivate: !!data.isPrivate,
	}
}

/** 問題集のドキュメントを、一覧の1件にする（loadProblemBooks / fetchAndAddBookToCache）。 */
export function parseBook(data: FirestoreData): ContentEntry {
	return { ...common(data), count: (data.problemCount as number) || 0, flag: !!data.shuffleProblems }
}

/** 暗記カードのドキュメントを、一覧の1件にする（loadCardDecks）。 */
export function parseDeck(data: FirestoreData): ContentEntry {
	return { ...common(data), count: (data.cardCount as number) || 0, flag: !!data.allowFlip }
}

export function isActiveSessionStatus(status: string | undefined | null): boolean {
	return !!status && status !== 'finished' && status !== 'cancelled' && status !== 'ended'
}

export type SortOrder = 'created' | 'updated'

/**
 * 並べ方。「募集中」が先（問題集のみ。live を渡したとき）、そのあと、更新順または作成順（新しいものが先）。
 * 同じ値のときは、キャッシュに入った順のまま（既存と同じ）。
 */
export function sortEntries(cache: ContentCache, sortOrder: SortOrder, live?: Record<string, LiveSession>): Array<[string, ContentEntry]> {
	const key = sortOrder === 'updated' ? 'updatedAt' : 'createdAt'
	return Object.entries(cache).sort(([idA, a], [idB, b]) => {
		if (live) {
			const recruitingDiff = (live[idB] ? 1 : 0) - (live[idA] ? 1 : 0)
			if (recruitingDiff !== 0) return recruitingDiff
		}
		return (b[key] || 0) - (a[key] || 0)
	})
}

export type SolvedFilter = 'all' | 'solved' | 'unsolved'

/** 教科・学年・解答済みの絞り込み。 */
export function matchesFilters(
	entry: ContentEntry,
	subjectFilter: string,
	gradeFilter: string,
	solvedFilter: SolvedFilter | string,
	myUserId: string,
): boolean {
	const subjectMatches = subjectFilter === 'all' || entry.subjectId === Number(subjectFilter)
	const gradeMatches = gradeFilter === 'all' || entry.gradeId === Number(gradeFilter)
	const hasSolved = (entry.solvedBy || []).includes(myUserId)
	const solvedMatches = !solvedFilter || solvedFilter === 'all' || (solvedFilter === 'solved' && hasSolved) || (solvedFilter === 'unsolved' && !hasSolved)
	return subjectMatches && gradeMatches && solvedMatches
}
