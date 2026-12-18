// ★ 作成・編集の画面（問題集・暗記カード）で共通の、教科・学年の選択肢。
//   既存の make.html / edit.html / makeCard.html / editCard.html の <select> と同じ（値は、文字列の数字）。

export const SUBJECT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
	{ value: '0', label: '不明' },
	{ value: '1', label: '国語' },
	{ value: '2', label: '数学' },
	{ value: '3', label: '理科' },
	{ value: '4', label: '英語' },
	{ value: '5', label: '社会(歴史)' },
	{ value: '6', label: '社会(地理)' },
	{ value: '7', label: '社会(公民)' },
	{ value: '8', label: '保健体育(保健)' },
	{ value: '9', label: '保健体育(実技)' },
]

export const GRADE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
	{ value: '0', label: '不明' },
	{ value: '1', label: '1年' },
	{ value: '2', label: '2年' },
	{ value: '3', label: '3年' },
	{ value: '4', label: '総合' },
]

/**
 * 選択肢にない値を <select> に入れたときの、既存の挙動（select.value が空になり、Number('') で 0 になる）を、
 * React では、「空文字にしておく」ことで再現する（空文字は、どの選択肢にも当たらず、数値にすると 0）。
 */
export function normalizeSelectValue(value: unknown, options: ReadonlyArray<{ value: string }>): string {
	const s = String(value)
	return options.some((o) => o.value === s) ? s : ''
}
