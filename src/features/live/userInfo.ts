// ★ 参加者・主催者の名前を、管理者/景品保持者なら虹色で表示するための、ユーザー情報の取得と判定
//   （既存の liveHostScript.js / liveAnswerScript.js が、それぞれ持っていた userInfoCache・ensureUserInfo・applyRainbowNameClass）。
//   ・キャッシュは、ホームなどと同じ userCache（lib/userCache.ts）を使う。既存は、ページごとに空から始まったので、
//     ライブの画面に入るときに、resetUserCache() を呼んで、同じ挙動にする（呼ぶのは、各ライブ画面の側）。
//   ・景品の持続時間（10分）も、userCache の値を使う（既存の PRIZE_DURATION_MS と同じ）。

import { db, doc, getDoc, hedged } from '../../firebase'
import { getUserCache, hasActivePrize, setUserCache, type UserCacheEntry } from '../../lib/userCache'

export async function ensureUserInfo(userId: string): Promise<UserCacheEntry> {
	const cached = getUserCache(userId)
	if (cached) return cached
	try {
		const snap = await hedged(() => getDoc(doc(db, 'users_random', userId)))
		const data = (snap.exists() ? snap.data() : {}) as Record<string, unknown>
		return setUserCache(userId, {
			name: (data.name as string) || userId,
			isAdmin: !!data.isAdmin,
			prizeGrantedAt: data.prizeGrantedAt,
		})
	} catch (error) {
		console.error('ユーザー情報の取得に失敗しました:', error)
		return setUserCache(userId, { name: userId, isAdmin: false, prizeGrantedAt: null })
	}
}

// ★ 名前を表示する要素に、管理者/景品保持者なら虹色クラスを付与する。まだ情報が無ければ、取得してから改めて反映する
export function applyRainbowNameClass(el: Element | null, userId: string): void {
	if (!el || !userId) return
	const cached = getUserCache(userId)
	if (cached) {
		el.classList.toggle('admin', !!cached.isAdmin)
		el.classList.toggle('prize', !cached.isAdmin && hasActivePrize(cached))
		return
	}
	void ensureUserInfo(userId).then((info) => {
		el.classList.toggle('admin', !!info.isAdmin)
		el.classList.toggle('prize', !info.isAdmin && hasActivePrize(info))
	})
}
