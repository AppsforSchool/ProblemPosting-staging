// ★ ホームの画面に当たるパス（#/ のあとの部分）の判定。
//   ・/books、/cards                … 一覧
//   ・/books/:id、/cards/:id        … 一覧を出して、出題設定のモーダルを開く（既存の app.html#<ID>）
//   ・/open/:id                      … 旧URL（app.html#<ID>）の変換先。IDを調べて、上の2つのどちらかへ移す
//   ・/books/new、/cards/new         … 作成の画面（ホームではない）
//   ※ ホームの画面は、ルートが変わっても、作り直さない（一覧のデータ・絞り込みを保つため）。そのため、<Routes> の外で判定する。

export type HomeRoute =
	| { kind: 'list'; type: 'books' | 'cards' }
	| { kind: 'modal'; type: 'books' | 'cards'; id: string }
	| { kind: 'open'; id: string }

function decode(segment: string): string {
	try {
		return decodeURIComponent(segment)
	} catch {
		return segment
	}
}

/** パス（例：/books/abc）がホームの画面なら、その内容を返す。ホームでなければ null。 */
export function parseHomeRoute(pathname: string): HomeRoute | null {
	const parts = pathname.split('/').filter((p) => p !== '')
	if (parts.length === 1 && (parts[0] === 'books' || parts[0] === 'cards')) return { kind: 'list', type: parts[0] }
	if (parts.length === 2 && (parts[0] === 'books' || parts[0] === 'cards') && parts[1] !== 'new') {
		return { kind: 'modal', type: parts[0], id: decode(parts[1]) }
	}
	if (parts.length === 2 && parts[0] === 'open') return { kind: 'open', id: decode(parts[1]) }
	return null
}

export function homePath(type: 'books' | 'cards', id?: string): string {
	return id ? `/${type}/${encodeURIComponent(id)}` : `/${type}`
}
