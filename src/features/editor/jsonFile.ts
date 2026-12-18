// ★ JSONの書き出し（ダウンロード）。既存の downloadJsonFile / safeFileName と同じ。

export function downloadJsonFile(data: unknown, filename: string): void {
	const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
	const url = URL.createObjectURL(blob)
	const a = document.createElement('a')
	a.href = url
	a.download = filename
	document.body.appendChild(a)
	a.click()
	a.remove()
	URL.revokeObjectURL(url)
}

/** ファイル名に使えない文字を「_」にして、「.json」を付ける。fallback は、名前が空のときの既定の名前（問題集：problem-book、暗記カード：card-deck）。 */
export function safeFileName(name: string, fallback: string): string {
	const base = (name || fallback).trim() || fallback
	return base.replace(/[\\/:*?"<>|]/g, '_') + '.json'
}
