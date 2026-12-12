import { db, doc, getDoc, hedged } from '../../firebase'
import { getUserCache, setUserCache } from '../../lib/userCache'

/** ユーザー情報がキャッシュになければ、個別に取得する（既存の ensureUserCached。一括取得に含まれなかった人・あとから現れた人用）。 */
export async function ensureUserCached(userId: string): Promise<void> {
	if (getUserCache(userId)) return
	const userSnapshot = await hedged(() => getDoc(doc(db, 'users_random', userId)))
	if (userSnapshot.exists()) {
		const userData = userSnapshot.data() as Record<string, unknown>
		setUserCache(userId, {
			name: (userData.name as string) || '名前未設定',
			isAdmin: (userData.isAdmin as boolean) || false,
			imageUrl: (userData.imageUrl as string) || '',
			profileText: (userData.profileText as string) || '',
			prizeGrantedAt: userData.prizeGrantedAt,
		})
	} else {
		setUserCache(userId, { name: '不明なユーザー', isAdmin: false, imageUrl: '', profileText: '', prizeGrantedAt: null })
	}
}
