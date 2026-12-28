// ★ ライブのランキング表示（既存の liveAnswerScript.js の buildRanking・buildRankingBeforeThisRound・buildScoreDeltaMap・
//   buildLeaderboardRow・renderLeaderboard・animateCountUp・playResultsLeaderboardSequence）。
//   順位の入れ替え（FLIPアニメーション）や、点数のカウントアップは、DOMを直接操作する作りのまま移した
//   （見た目・動きを、既存と同じにするため）。主催者の画面（3d-②）でも、同じものを使う。
//   ・既存は、ページ全体の変数（sessionData・myUserId）を読んでいた。ここでは、getSession() と myUserId を渡す。
//   ・画面を離れたあと（dispose）は、待ち時間の後の処理を、行わない。

import { applyRainbowNameClass } from './userInfo'

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface RankingEntry {
	uid: string
	name: string
	score: number
}

export interface ScoreDelta {
	before: number
	after: number
	delta: number
}

export function escapeHtml(text: string): string {
	const div = document.createElement('div')
	div.textContent = text
	return div.innerHTML
}

// ★ 数値表示を、指定時間かけて滑らかにカウントアップさせる
export function animateCountUp(el: Element, from: number, to: number, duration: number): Promise<void> {
	if (from === to) {
		el.textContent = String(to)
		return Promise.resolve()
	}
	return new Promise((resolve) => {
		const startTime = performance.now()
		function step(now: number) {
			const progress = Math.min(1, (now - startTime) / duration)
			const eased = 1 - Math.pow(1 - progress, 3) // ease-out
			el.textContent = String(Math.round(from + (to - from) * eased))
			if (progress < 1) {
				requestAnimationFrame(step)
			} else {
				el.textContent = String(to)
				resolve()
			}
		}
		requestAnimationFrame(step)
	})
}

export function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms))
}

export class LeaderboardEngine {
	constructor(
		private getSession: () => any,
		private myUserId: string,
		private isDisposed: () => boolean,
	) {}

	// ★ 前回の問題までの累計点数を基準にした、今回加算する前の順位
	buildRankingBeforeThisRound(): RankingEntry[] {
		const session = this.getSession()
		const participants = session.participants || {}
		const deltaMap = this.buildScoreDeltaMap()
		return Object.keys(participants)
			.map((uid) => ({
				uid,
				name: (participants[uid] && participants[uid].name) || uid,
				score: deltaMap[uid] ? deltaMap[uid].before : 0,
			}))
			.filter((entry) => entry.score > 0) // ★ 0点の人はランキングから除外する
			.sort((a, b) => b.score - a.score)
	}

	// ★ uid -> { before(今回加算前の累計), after(現在の累計), delta(今回の得点) }
	buildScoreDeltaMap(): Record<string, ScoreDelta> {
		const session = this.getSession()
		const index = session.currentQuestionIndex
		const totalScores = session.totalScores || {}
		const participants = session.participants || {}
		const roundAnswers = (session.answers && session.answers[index]) || {}
		const map: Record<string, ScoreDelta> = {}
		Object.keys(participants).forEach((uid) => {
			const thisRoundScore = roundAnswers[uid] && typeof roundAnswers[uid].score === 'number' ? roundAnswers[uid].score : 0
			const after = totalScores[uid] || 0
			const before = Math.max(0, after - thisRoundScore)
			map[uid] = { before, after, delta: after - before }
		})
		return map
	}

	buildRanking(): RankingEntry[] {
		const session = this.getSession()
		const totalScores = session.totalScores || {}
		const participants = session.participants || {}
		return Object.keys(participants)
			.map((uid) => ({ uid, name: (participants[uid] && participants[uid].name) || uid, score: totalScores[uid] || 0 }))
			.filter((entry) => entry.score > 0) // ★ 0点の人はランキングから除外する
			.sort((a, b) => b.score - a.score)
	}

	buildLeaderboardRow(entry: { uid: string; name: string; score: number | string }, rank: number): HTMLElement {
		const row = document.createElement('div')
		row.classList.add('leaderboard-row')
		row.dataset.uid = entry.uid
		if (entry.uid === this.myUserId) row.classList.add('is-me')
		row.innerHTML = `<span class="leaderboard-rank">${rank}</span><span class="leaderboard-name">${escapeHtml(
			entry.name,
		)}</span><span class="leaderboard-score">${entry.score}</span>`
		applyRainbowNameClass(row.querySelector('.leaderboard-name'), entry.uid)
		return row
	}

	// ★ ①ランキングが変動したら、順位の入れ替わりを滑らかにアニメーションさせる(FLIPテクニック)
	renderLeaderboard(container: HTMLElement, isFinal?: boolean): void {
		const ranking = this.buildRanking()

		const firstRects: Record<string, DOMRect> = {}
		Array.from(container.children).forEach((row) => {
			const uid = (row as HTMLElement).dataset.uid
			if (uid) firstRects[uid] = row.getBoundingClientRect()
		})

		container.innerHTML = ''
		ranking.forEach((entry, i) => {
			const rank = i + 1
			const row = this.buildLeaderboardRow(entry, rank)
			if (isFinal && rank <= 3) row.classList.add(`rank-${rank}`)
			container.appendChild(row)
		})

		Array.from(container.children).forEach((rowEl) => {
			const row = rowEl as HTMLElement
			const first = firstRects[row.dataset.uid || '']
			if (!first) {
				row.classList.add('row-pop-in')
				return
			}
			const last = row.getBoundingClientRect()
			const deltaY = first.top - last.top
			if (Math.abs(deltaY) > 1) {
				row.style.transition = 'none'
				row.style.transform = `translateY(${deltaY}px)`
				requestAnimationFrame(() => {
					row.style.transition = 'transform 0.5s cubic-bezier(0.22, 1, 0.36, 1)'
					row.style.transform = ''
				})
			}
		})
	}

	// ★ 今回の結果発表を「①加算前の順位を表示→②得点がカウントアップ→③順位が入れ替わる」の3段階で見せる
	async playResultsLeaderboardSequence(container: HTMLElement, isFinal?: boolean): Promise<void> {
		const beforeRanking = this.buildRankingBeforeThisRound()
		const deltaMap = this.buildScoreDeltaMap()

		// ★①まずは、今回の得点を加算する前の順位をそのまま表示する
		container.innerHTML = ''
		beforeRanking.forEach((entry, i) => {
			const row = this.buildLeaderboardRow(entry, i + 1)
			container.appendChild(row)
		})

		await wait(700)
		if (this.isDisposed()) return

		// ★②各自の得点を、加算前の点数から加算後の点数までカウントアップさせる
		const countPromises = Array.from(container.children).map((rowEl) => {
			const row = rowEl as HTMLElement
			const info = deltaMap[row.dataset.uid || '']
			if (!info || info.delta === 0) return Promise.resolve()
			const scoreEl = row.querySelector('.leaderboard-score')
			if (!scoreEl) return Promise.resolve()
			return animateCountUp(scoreEl, info.before, info.after, 700)
		})
		await Promise.all(countPromises)

		await wait(350)
		if (this.isDisposed()) return

		// ★③加算後の順位へ、既存のFLIPアニメーションで入れ替える
		this.renderLeaderboard(container, isFinal)
	}
}
