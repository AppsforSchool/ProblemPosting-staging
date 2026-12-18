// ★ 作成・編集の下書きの自動保存（localStorage）。既存の makeScript.js などの、バックアップの仕組みと同じ。
//   ・キーの名前・中身の形は、変えない（同じオリジンの旧サイトと共有される。確認チェックリスト付録B）。
//   ・保存のきっかけは、「入力欄の input / change」だけ（追加・削除のボタンだけでは、保存されない）。800ミリ秒の遅延つき。
//   ・画面を離れるときの保存は、ない（既存と同じ）。保存待ちのタイマーは、離れるときに止める。

import { useEffect, useRef, type RefObject } from 'react'

/** localStorage の下書きを読む。なければ null。壊れていれば、消して null。既存の checkForBackup の前半と同じ。 */
export function loadBackup(key: string): unknown | null {
	let raw: string | null
	try {
		raw = localStorage.getItem(key)
	} catch (error) {
		console.error('バックアップの読み込みに失敗しました:', error)
		return null
	}
	if (!raw) return null

	try {
		return JSON.parse(raw)
	} catch (error) {
		console.error('バックアップの解析に失敗しました:', error)
		clearBackup(key)
		return null
	}
}

export function saveBackup(key: string, snapshot: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(snapshot))
	} catch (error) {
		console.error('バックアップの保存に失敗しました:', error)
	}
}

export function clearBackup(key: string): void {
	localStorage.removeItem(key)
}

/**
 * 入力欄（container の中）の input / change のたびに、800ミリ秒後に save() を呼ぶ（続けて入力すると、待ち直す）。
 * 既存は、.make-container に input / change の listener を付けていた。JSONファイルの選択（change）も、これに含まれる。
 * save は、そのときの最新の状態を保存する関数（呼ぶ側で、最新の値を参照するようにする）。
 */
export function useDraftBackupScheduler(containerRef: RefObject<HTMLElement | null>, save: () => void): void {
	const saveRef = useRef(save)
	saveRef.current = save

	useEffect(() => {
		const el = containerRef.current
		if (!el) return
		let timer: ReturnType<typeof setTimeout> | null = null
		const schedule = () => {
			if (timer) clearTimeout(timer)
			timer = setTimeout(() => saveRef.current(), 800)
		}
		el.addEventListener('input', schedule)
		el.addEventListener('change', schedule)
		return () => {
			el.removeEventListener('input', schedule)
			el.removeEventListener('change', schedule)
			if (timer) clearTimeout(timer) // 画面を離れたら、保存待ちは捨てる（既存も、ページごと消えていた）
		}
	}, [containerRef])
}
