import { db, doc } from '../../firebase'

/** 問題集・暗記カードのドキュメント（既存の getContentDocRef）。type は、'book' か 'card'。 */
export function getContentDocRef(id: string, type: 'book' | 'card') {
	const topDoc = type === 'card' ? 'cards' : 'books'
	return doc(db, 'ProblemPosting', topDoc, 'data', id)
}

/** 検索パラメータを組み立てる。値が false・空のものは入れない。入れるときは、渡した順に並べる（既存の URL の並びと同じ）。 */
export function buildQuery(pairs: Array<[string, boolean]>): string {
	const parts = pairs.filter(([, on]) => on).map(([key]) => `${key}=1`)
	return parts.length ? `?${parts.join('&')}` : ''
}
