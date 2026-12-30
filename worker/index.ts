// 問題投稿の Worker。いまの役割は、お知らせだけ。
// ★ 利用者のIDは、クライアントの申告を使わず、検証した Firebase のIDトークンから決める（T-each の Worker と同じ）。
import { verifyFirebaseIdToken } from './firebaseAuth'
import type { FsEnv } from './firestore'
import { deleteNotice, fail, listNoticeSeen, listNotices, listSentNotices, markNoticesSeen, sendNotice } from './notices'

export interface Env extends FsEnv {
	ALLOWED_ORIGINS: string
}

const LOGIN_DOMAIN = 'appsforschool.com'

async function authenticate(request: Request, env: Env): Promise<{ userId: string } | null> {
	const m = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')
	if (!m) return null
	const payload = await verifyFirebaseIdToken(m[1], env.FIREBASE_PROJECT_ID)
	if (!payload?.email) return null
	const [local, domain] = payload.email.split('@')
	if (domain !== LOGIN_DOMAIN || !local) return null
	return { userId: local }
}

async function route(request: Request, env: Env): Promise<Response> {
	const path = new URL(request.url).pathname
	if (request.method !== 'POST') return fail(404, 'not_found', '見つかりません')
	const who = await authenticate(request, env)
	if (!who) return fail(401, 'unauthorized', 'ログインが必要です')
	if (path === '/api/notices') return listNotices(env, who)
	if (path === '/api/notices/seen') return markNoticesSeen(request, env, who)
	if (path === '/api/admin/notices') return listSentNotices(env, who)
	if (path === '/api/admin/notices/seen') return listNoticeSeen(env, who)
	if (path === '/api/admin/notices/send') return sendNotice(request, env, who)
	const del = /^\/api\/admin\/notices\/([0-9]{13}-[0-9a-f]{8})\/delete$/.exec(path)
	if (del) return deleteNotice(env, who, del[1])
	return fail(404, 'not_found', '見つかりません')
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
	const origin = request.headers.get('Origin')
	const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim())
	if (!origin || !allowed.includes(origin)) return {}
	return {
		'Access-Control-Allow-Origin': origin,
		'Access-Control-Allow-Headers': 'Authorization, Content-Type',
		'Access-Control-Allow-Methods': 'POST, OPTIONS',
		'Access-Control-Max-Age': '86400',
		Vary: 'Origin',
	}
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) })
		let res: Response
		try {
			res = await route(request, env)
		} catch (e) {
			console.error(e)
			res = fail(500, 'internal', 'サーバーでエラーが発生しました')
		}
		const headers = new Headers(res.headers)
		for (const [k, v] of Object.entries(corsHeaders(request, env))) headers.set(k, v)
		return new Response(res.body, { status: res.status, headers })
	},
}
