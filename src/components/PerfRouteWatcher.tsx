import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { parseHomeRoute } from '../lib/homeRoute'
import { perfBeginPage } from '../lib/perf'

/**
 * 画面を移ったとき、新しい画面の計測を始める（lib/perf.ts の perfBeginPage）。画面には何も出さない。
 * 既存のサイトは、画面ごとにページを読み込み直していたため、計測も画面ごとに0から始まっていた。それを再現する。
 * ※ ホームの中の移動（一覧 ⇔ 出題設定のモーダル、問題集 ⇔ 暗記カード）は、既存でも同じページ内の操作なので、始め直さない。
 */
export function PerfRouteWatcher() {
	const location = useLocation()
	const pageKey = parseHomeRoute(location.pathname) ? 'home' : location.key
	useEffect(() => {
		perfBeginPage(pageKey)
	}, [pageKey])
	return null
}
