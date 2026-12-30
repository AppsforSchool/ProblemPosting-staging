import { auth } from '../firebase'

// 問題投稿の Worker（worker/）を呼ぶ。公開URLは、秘密の情報ではない。
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? 'https://problemposting-api.sugaku496.workers.dev'

export class ApiError extends Error {}

export async function apiFetch<T>(path: string, body?: unknown): Promise<T> {
	const user = auth.currentUser
	if (!user) throw new ApiError('ログインが必要です')
	let res: Response
	try {
		res = await fetch(`${API_BASE}${path}`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
		})
	} catch {
		throw new ApiError('通信できませんでした。接続を確認して、もう一度お試しください')
	}
	const json = (await res.json().catch(() => null)) as { message?: string } | null
	if (!res.ok) throw new ApiError(json?.message ?? `エラーが発生しました（${res.status}）`)
	return json as T
}
