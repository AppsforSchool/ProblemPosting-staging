// ★ ライブの参加者の画面の動き（既存の liveAnswerScript.js）。
//   ・画面の骨組み（HTML）は、LiveAnswerPage が、既存の liveAnswer.html と同じものを一度だけ描く。このコントローラーは、
//     その要素を、既存のスクリプトと同じやり方で操作する（ランキングのアニメーション・タイマー・表彰台の演出など、
//     DOMを直接動かす処理が多く、見た目・動きを既存と同じにするため。React の状態には、移していない）。
//   ・既存の関数は、ほぼそのまま、メソッドにした。ページ全体の変数は、フィールドにした。
//   ・画面を離れるとき（destroy）に、購読・タイマーを、すべて止める。
//   ・RTDB（liveSessions/{問題集ID}）への書き込みの形は、既存と同じ：participants/{自分} と answers/{問題番号}/{自分} だけ。

import {
	collection,
	db,
	doc,
	getDoc,
	getDocs,
	hedged,
	increment,
	onValue,
	orderBy,
	query,
	rtdb,
	rtdbGet,
	rtdbRef,
	rtdbRemove,
	rtdbServerTimestamp,
	rtdbSet,
	setDoc,
	updateDoc,
} from '../../firebase'
import { perfMark, perfNote } from '../../lib/perf'
import { startPush } from '../../lib/push'
import { PRIZE_DURATION_MS } from '../../lib/userCache'
import type { LiveAudioApi } from './liveAudio'
import type { LiveDialogApi } from './liveDialog'
import { LeaderboardEngine } from './leaderboard'
import type { LiveShareModalApi } from './qrShare'
import { applyRainbowNameClass, ensureUserInfo } from './userInfo'

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface LiveAnswerUi {
	setStage: (text: string, percent?: number, ceilingPercent?: number) => void
	createReadTracker: (total: number, fromPercent: number, toPercent: number) => <T>(label: string, promise: Promise<T>) => Promise<T>
	/** 読み込み画面を、閉じる（既存の loadingOverlay.classList.add("hidden")）。 */
	hideLoading: () => void
	/** 読み込み完了（既存の finishLoading）。 */
	finishLoading: () => void
	goHome: () => void
}

export interface LiveAnswerDeps {
	root: HTMLElement
	myUserId: string
	bookId: string
	audio: LiveAudioApi
	dialog: LiveDialogApi
	share: LiveShareModalApi
	ui: LiveAnswerUi
}

// [problem, choices, answer, explanation, imageUrl, answerType, shuffleChoices, modelAnswer, gradingCriteria]
type ProblemTuple = [string, any[], any[], string, string, string, boolean, string, string]

export class LiveAnswerController {
	private disposed = false
	private timeouts = new Set<number>()
	private intervals = new Set<number>()
	private removers: Array<() => void> = []
	private unsubscribers: Array<() => void> = []

	private myUserId: string
	private myUserName = ''
	private bookId: string
	private sessionData: any = null
	private serverTimeOffset = 0
	private loadingFinished = false // ★ RTDBのリスナーは何度も呼ばれるので、読み込み完了の処理は最初の1回だけにする

	private currentDisplayedIndex = -1
	private currentChoiceOrder: number[] = []
	private selectedIndices: number[] = []
	private timerRefreshHandle: number | null = null
	private problemsData: ProblemTuple[] = []

	private hostNameFetched = false
	private bgmStarted = false
	private lastRenderedStatus: string | null = null
	private resultsRevealTimeoutHandle: number | null = null
	private countdownRunning = false
	private resultsSequencePlayedIndex = -1
	private finishedRevealStarted = false
	private prizeModalShown = false

	private board: LeaderboardEngine

	// 画面の要素
	private el: Record<string, any> = {}

	constructor(private deps: LiveAnswerDeps) {
		this.myUserId = deps.myUserId
		this.bookId = deps.bookId
		this.board = new LeaderboardEngine(
			() => this.sessionData,
			this.myUserId,
			() => this.disposed,
		)
		const q = (sel: string) => deps.root.querySelector(sel) as any
		this.el = {
			liveHeaderTitle: q('#host-title-text'),
			hostNameText: q('#host-name-text'),
			phaseWaiting: q('#phase-waiting'),
			phaseCountdown: q('#phase-countdown'),
			phaseQuestion: q('#phase-question'),
			phaseGrading: q('#phase-grading'),
			phaseResults: q('#phase-results'),
			phaseFinished: q('#phase-finished'),
			phaseCancelled: q('#phase-cancelled'),
			phaseSessionEnded: q('#phase-session-ended'),
			answerRevealBanner: q('#answer-reveal-banner'),
			answerRevealText: q('#answer-reveal-text'),
			waitingParticipantsList: q('#waiting-participants-list'),
			waitingCommentText: q('#waiting-comment-text'),
			leaveWaitingButton: q('#leave-waiting-button'),
			countdownNumberEl: q('#countdown-number'),
			questionIndexText: q('#question-index-text'),
			questionTimerText: q('#question-timer-text'),
			questionTimerBar: q('#question-timer-bar'),
			answerTypeText: q('#answer-type-text'),
			questionText: q('#problem-text'),
			questionImage: q('#problem-image'),
			choicesArea: q('#choices-area'),
			textAnswerInput: q('#text-answer-input'),
			descriptiveAnswerInput: q('#descriptive-answer-input'),
			submitAnswerButton: q('#submit-answer-button'),
			submittedHintText: q('#submitted-hint-text'),
			resultMyScoreText: q('#result-my-score-text'),
			resultCorrectArea: q('#result-correct-area'),
			resultLeaderboardArea: q('#result-leaderboard-area'),
			resultWaitingHint: q('#result-waiting-hint'),
			finishedMyRankText: q('#finished-my-rank-text'),
			finishedLeaderboardArea: q('#finished-leaderboard-area'),
			finishedButtonsArea: q('#finished-buttons-area'),
			writeImpressionButton: q('#write-impression-button'),
			finishedHomeButton: q('#finished-home-button'),
			impressionModal: q('#impression-modal'),
			impressionModalClose: q('#impression-modal-close'),
			impressionInput: q('#impression-input'),
			impressionSaveButton: q('#impression-save-button'),
			prizeModal: q('#prize-modal'),
			prizeModalClose: q('#prize-modal-close'),
			prizeModalText: q('#prize-modal-text'),
			audioMuteButton: q('#audio-mute-button'),
			waitingShareButton: q('#waiting-share-button'),
			cancelledHomeButton: q('#cancelled-home-button'),
			sessionEndedHomeButton: q('#session-ended-home-button'),
		}
	}

	// ---- 後始末つきの、タイマー・リスナー ----
	private later(fn: () => void, ms: number): number {
		const id = window.setTimeout(() => {
			this.timeouts.delete(id)
			if (!this.disposed) fn()
		}, ms)
		this.timeouts.add(id)
		return id
	}
	private clearLater(id: number | null) {
		if (id !== null) {
			clearTimeout(id)
			this.timeouts.delete(id)
		}
	}
	private every(fn: () => void, ms: number): number {
		const id = window.setInterval(() => {
			if (!this.disposed) fn()
		}, ms)
		this.intervals.add(id)
		return id
	}
	private clearEvery(id: number | null) {
		if (id !== null) {
			clearInterval(id)
			this.intervals.delete(id)
		}
	}
	private raf(fn: () => void) {
		requestAnimationFrame(() => {
			if (!this.disposed) fn()
		})
	}
	private on(target: EventTarget, type: string, handler: (event: any) => void) {
		target.addEventListener(type, handler)
		this.removers.push(() => target.removeEventListener(type, handler))
	}

	destroy() {
		this.disposed = true
		this.timeouts.forEach((id) => clearTimeout(id))
		this.intervals.forEach((id) => clearInterval(id))
		this.timeouts.clear()
		this.intervals.clear()
		this.removers.forEach((remove) => remove())
		this.removers = []
		this.unsubscribers.forEach((unsubscribe) => unsubscribe())
		this.unsubscribers = []
		this.deps.audio.stopBgm()
	}

	private now(): number {
		return Date.now() + this.serverTimeOffset
	}

	private updateAudioMuteButtonLabel() {
		this.el.audioMuteButton.innerHTML = this.deps.audio.iconMarkup(this.deps.audio.isMuted())
	}

	// ====================================================================
	// 開始（既存の DOMContentLoaded と onAuthStateChanged の、ログイン済みのときの中身）
	// ====================================================================
	start() {
		const { ui, audio } = this.deps
		const e = this.el
		perfMark('DOMContentLoaded（DOM構築完了まで）')
		ui.setStage('Firebaseに接続しています｡', 10, 20)

		this.on(e.prizeModalClose, 'click', () => e.prizeModal.classList.add('hidden'))
		this.on(e.prizeModal, 'click', (event) => {
			if (event.target === e.prizeModal) e.prizeModal.classList.add('hidden')
		})

		this.updateAudioMuteButtonLabel()
		this.on(e.audioMuteButton, 'click', () => {
			audio.toggleMuted()
			this.updateAudioMuteButtonLabel()
		})

		this.on(e.waitingShareButton, 'click', () => {
			void this.deps.share.open(this.bookId)
		})

		this.on(e.leaveWaitingButton, 'click', () => void this.leaveSession())
		this.on(e.textAnswerInput, 'input', () => this.updateSubmitButtonState())
		this.on(e.descriptiveAnswerInput, 'input', () => this.updateSubmitButtonState())
		this.on(e.submitAnswerButton, 'click', () => void this.submitAnswer())
		this.on(e.finishedHomeButton, 'click', () => ui.goHome())
		this.on(e.cancelledHomeButton, 'click', () => ui.goHome())
		this.on(e.sessionEndedHomeButton, 'click', () => ui.goHome())
		this.on(e.writeImpressionButton, 'click', () => void this.openImpressionModal())
		this.on(e.impressionModalClose, 'click', () => e.impressionModal.classList.add('hidden'))
		this.on(e.impressionSaveButton, 'click', () => void this.saveImpression())

		this.unsubscribers.push(
			onValue(rtdbRef(rtdb, '.info/serverTimeOffset'), (snap) => {
				this.serverTimeOffset = snap.val() || 0
			}),
		)

		void this.initAfterLogin()
	}

	private async initAfterLogin() {
		const { ui, dialog } = this.deps
		const myUserId = this.myUserId
		const bookId = this.bookId
		perfMark('ログイン状態の確定（Firebase Auth）')
		// ★ プッシュ通知の初期化（失敗しても画面の表示には影響させない。結果は待たない）
		startPush(myUserId)

		try {
			// ★ 自分のユーザー情報・問題集の情報・問題の一覧は互いに依存しないので、同時に発行する
			//   (参加登録 ensureJoined だけは、参加者名のためにユーザー情報が届いてから行う)
			ui.setStage('ユーザー情報・問題を読み込んでいます｡', 15, 55)
			const trackRead = ui.createReadTracker(3, 15, 55)
			const userSnapPromise = trackRead('ユーザー情報', hedged(() => getDoc(doc(db, 'users_random', myUserId))))
			const bookSnapshotPromise = trackRead('問題集の情報', hedged(() => getDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId))))
			const problemsSnapshotPromise = trackRead(
				'問題',
				hedged(() => getDocs(query(collection(db, 'ProblemPosting', 'books', 'data', bookId, 'problems'), orderBy('no')))),
			)
			bookSnapshotPromise.catch(() => {})
			problemsSnapshotPromise.catch(() => {}) // ★ 参加できずに使われないまま失敗しても、未処理のエラーとして残さない

			const userSnap = await userSnapPromise
			if (this.disposed) return
			this.myUserName = (userSnap.exists() && (userSnap.data() as any).name) || myUserId
			perfMark('自分のユーザー情報の取得（Firestore）')

			const [bookDoc] = await Promise.all([bookSnapshotPromise, this.ensureJoined(), this.loadProblems(problemsSnapshotPromise)])
			if (this.disposed) return
			if (bookDoc.exists()) {
				this.el.liveHeaderTitle.textContent = (bookDoc.data() as any).title || ''
			}
			perfMark('問題集・問題の到着待ち・参加登録（Firestore / Realtime Database）')
			ui.setStage('画像を読み込んでいます｡', 60, 84)
			await this.preloadProblemImages()
			if (this.disposed) return
			perfMark('画像の読み込み')
			ui.setStage('進行状況に接続しています｡', 85, 98)
			this.attachSessionListener()
		} catch (error: any) {
			if (error && error.message === 'ALREADY_STARTED') return
			console.error(error)
			if (this.disposed) return
			ui.hideLoading()
			void dialog.alert('読み込みに失敗しました。\n' + error)
		}
	}

	// ====================================================================
	// 参加・取り消し
	// ====================================================================
	private async ensureJoined() {
		const sessionSnap = await rtdbGet(rtdbRef(rtdb, `liveSessions/${this.bookId}`))
		const session = sessionSnap.exists() ? sessionSnap.val() : null
		const alreadyParticipant = !!(session && session.participants && session.participants[this.myUserId])

		if (!alreadyParticipant && session && session.status !== 'waiting') {
			// ★ 未参加のまま既に開始済みのセッションには参加させない
			this.deps.ui.hideLoading()
			const cancelledTitle = this.deps.root.querySelector('#phase-cancelled .live-phase-title')
			const cancelledHint = this.deps.root.querySelector('#phase-cancelled .waiting-result-hint')
			if (cancelledTitle) cancelledTitle.textContent = '参加できません'
			if (cancelledHint) cancelledHint.textContent = 'すでに開始済みのため、この問題集には参加できません。'
			this.el.phaseCancelled.classList.remove('hidden')
			throw new Error('ALREADY_STARTED')
		}

		await rtdbSet(rtdbRef(rtdb, `liveSessions/${this.bookId}/participants/${this.myUserId}`), {
			name: this.myUserName,
			joinedAt: rtdbServerTimestamp(),
		})
	}

	private async leaveSession() {
		if (!(await this.deps.dialog.confirm('参加を取り消しますか？', { danger: true, okText: '取り消す' }))) return
		try {
			await rtdbRemove(rtdbRef(rtdb, `liveSessions/${this.bookId}/participants/${this.myUserId}`))
		} catch (error) {
			console.error(error)
		}
		this.deps.ui.goHome()
	}

	// ★ 開いた時点で問題一式（画像含む）を読み込んでおき、出題時の表示待ちを防ぐ
	private async loadProblems(problemsSnapshotPromise: Promise<any>) {
		const snapshot = await problemsSnapshotPromise

		this.problemsData = snapshot.docs.map((d: any) => {
			const data = d.data()
			return [
				data.problem || '',
				data.choices || [],
				data.answer || [],
				data.explanation || '',
				data.imageUrl || '',
				data.answerType || 'single',
				!!data.shuffleChoices,
				data.modelAnswer || '',
				data.gradingCriteria || '',
			] as ProblemTuple
		})
	}

	private preloadProblemImages(): Promise<void> {
		const urls = this.problemsData.map((problem) => problem[4]).filter(Boolean)
		if (urls.length === 0) return Promise.resolve()

		let loadedCount = 0
		const allLoaded = Promise.all(
			urls.map(
				(url) =>
					new Promise<void>((resolve) => {
						const img = new Image()
						img.onload = img.onerror = () => {
							// 画像取得に失敗しても全体の読み込みは止めない
							loadedCount++
							resolve()
						}
						img.src = url
					}),
			),
		)
		// ★ 初回表示で画像の読み込みを待つのは最大3秒まで。超えた分は裏で読み込みを続け、読み込み画面は先に閉じる
		return Promise.race([
			allLoaded.then(() => undefined),
			new Promise<void>((resolve) =>
				setTimeout(() => {
					if (loadedCount < urls.length) perfNote(`画像の読み込み待ちを3秒で打ち切りました（${loadedCount}/${urls.length}枚が完了。残りは裏で読み込み続行）`)
					resolve()
				}, 3000),
			),
		])
	}

	// ====================================================================
	// セッションの購読と描画
	// ====================================================================
	private attachSessionListener() {
		const sessionRef = rtdbRef(rtdb, `liveSessions/${this.bookId}`)
		this.unsubscribers.push(
			onValue(
				sessionRef,
				(snap) => {
					this.sessionData = snap.val()
					if (!this.loadingFinished) {
						this.loadingFinished = true
						perfMark('進行状況(Realtime Database)の最初の受信')
						this.deps.ui.finishLoading() // ★ このページはユーザー文書の管理者判定をしないので、計測レポートは出さない
					}
					if (!this.sessionData) {
						this.showCancelledMessage('セッション情報が見つかりません', '主催者側で募集がリセットされた可能性があります。')
						this.setPhase(this.el.phaseCancelled)
						return
					}
					if (!this.hostNameFetched && this.sessionData.hostUserId) {
						this.hostNameFetched = true
						void this.renderHostName(this.sessionData.hostUserId)
					}
					this.render()
				},
				(error) => {
					console.error('セッション情報の取得に失敗しました:', error)
					this.deps.ui.hideLoading()
					void this.deps.dialog.alert('セッション情報の取得に失敗しました。権限設定をご確認ください。\n' + error.message)
				},
			),
		)
	}

	// ★ ヘッダーに主催者の名前を表示する(管理者/景品保持者なら虹色で)
	private async renderHostName(hostUserId: string) {
		const info = await ensureUserInfo(hostUserId)
		if (this.disposed) return
		const hostNameText = this.el.hostNameText as HTMLElement
		hostNameText.innerHTML = ''
		hostNameText.appendChild(document.createTextNode('主催者: '))
		const nameSpan = document.createElement('span')
		nameSpan.classList.add('host-name-value')
		nameSpan.textContent = info.name || ''
		hostNameText.appendChild(nameSpan)
		applyRainbowNameClass(nameSpan, hostUserId)
	}

	private showCancelledMessage(title: string, hint: string) {
		const cancelledTitle = this.deps.root.querySelector('#phase-cancelled .live-phase-title')
		const cancelledHint = this.deps.root.querySelector('#phase-cancelled .waiting-result-hint')
		if (cancelledTitle) cancelledTitle.textContent = title
		if (cancelledHint) cancelledHint.textContent = hint
	}

	private setPhase(phase: HTMLElement) {
		const e = this.el
		;[e.phaseWaiting, e.phaseCountdown, e.phaseQuestion, e.phaseGrading, e.phaseResults, e.phaseFinished, e.phaseCancelled, e.phaseSessionEnded].forEach(
			(el: HTMLElement) => el.classList.add('hidden'),
		)
		e.phaseQuestion.classList.remove('question-settled')
		e.phaseResults.classList.remove('show', 'stacked-below')
		phase.classList.remove('hidden')
	}

	// ★ ③ 正解発表後も問題を消さず、少し縮めて下にどかしたまま残し、その下に結果(得点・ランキング)を表示する
	private showResultsStackedBelowQuestion() {
		const e = this.el
		e.phaseQuestion.classList.remove('hidden')
		e.phaseQuestion.classList.add('question-settled')
		e.submittedHintText.classList.add('hidden') // 「他の参加者を待っています」は結果が出た後は不要
		e.phaseResults.classList.remove('hidden')
		e.phaseResults.classList.add('stacked-below')
		this.raf(() => e.phaseResults.classList.add('show'))
	}

	private render() {
		const e = this.el
		const audio = this.deps.audio
		const status = this.sessionData.status

		if (!this.bgmStarted && status !== 'cancelled' && status !== 'finished' && status !== 'ended') {
			this.bgmStarted = true
			audio.startBgm()
		}

		const statusChanged = status !== this.lastRenderedStatus
		this.lastRenderedStatus = status
		if (statusChanged && status !== 'finished') {
			this.finishedRevealStarted = false
		}
		if (statusChanged && status !== 'results' && this.resultsRevealTimeoutHandle) {
			this.clearLater(this.resultsRevealTimeoutHandle)
			this.resultsRevealTimeoutHandle = null
			e.answerRevealBanner.classList.remove('show')
			e.answerRevealBanner.classList.add('hidden')
		}

		if (status === 'waiting') {
			this.setPhase(e.phaseWaiting)
			this.renderWaitingPhase()
		} else if (status === 'countdown') {
			this.setPhase(e.phaseCountdown)
			this.runLocalCountdownIfNeeded()
		} else if (status === 'question') {
			if (statusChanged) audio.playQuestionStart()
			this.setPhase(e.phaseQuestion)
			this.renderQuestionPhase()
		} else if (status === 'grading') {
			this.setPhase(e.phaseGrading)
		} else if (status === 'results') {
			if (statusChanged) {
				this.clearLater(this.resultsRevealTimeoutHandle)
				this.showAnswerRevealBanner()
				this.resultsRevealTimeoutHandle = this.later(() => {
					this.resultsRevealTimeoutHandle = null
					this.hideAnswerRevealBanner()
					this.showResultsStackedBelowQuestion()
					this.renderResultsPhase()
				}, 1600)
			} else if (!this.resultsRevealTimeoutHandle) {
				this.showResultsStackedBelowQuestion()
				this.renderResultsPhase()
			}
		} else if (status === 'finished') {
			this.setPhase(e.phaseFinished)
			if (statusChanged) {
				audio.stopBgm()
				this.bgmStarted = false
			}
			this.renderFinishedPhase(statusChanged)
		} else if (status === 'cancelled') {
			audio.stopBgm()
			this.setPhase(e.phaseCancelled)
		} else if (status === 'ended') {
			audio.stopBgm()
			this.setPhase(e.phaseSessionEnded)
		}
	}

	private renderWaitingPhase() {
		const e = this.el
		const participants = this.sessionData.participants || {}
		const comment = (this.sessionData.recruitComment || '').trim()
		e.waitingCommentText.textContent = comment || '(コメントはありません)'
		e.waitingParticipantsList.innerHTML = ''
		Object.entries(participants).forEach(([uid, p]: [string, any]) => {
			const chip = document.createElement('span')
			chip.classList.add('participant-chip')
			const nameSpan = document.createElement('span')
			nameSpan.classList.add('chip-name')
			nameSpan.textContent = p.name || ''
			applyRainbowNameClass(nameSpan, uid)
			chip.appendChild(nameSpan)
			e.waitingParticipantsList.appendChild(chip)
		})
	}

	private runLocalCountdownIfNeeded() {
		if (this.countdownRunning) return
		this.countdownRunning = true
		let count = 3
		this.showCountdownNumber(count)
		const interval = this.every(() => {
			count -= 1
			if (count <= 0) {
				this.clearEvery(interval)
				this.countdownRunning = false
			} else {
				this.showCountdownNumber(count)
			}
		}, 1000)
	}

	// ★ クラスを一度外して付け直すことで、切り替わるたびにポップイン(最大サイズ)から演出をやり直す
	private showCountdownNumber(count: number) {
		const el = this.el.countdownNumberEl as HTMLElement
		el.textContent = String(count)
		el.classList.remove('pop')
		void el.offsetWidth
		el.classList.add('pop')
		this.deps.audio.playCountdownTick(count === 1)
	}

	private myAnswerForCurrentQuestion() {
		const index = this.sessionData && this.sessionData.currentQuestionIndex
		return this.sessionData && this.sessionData.answers && this.sessionData.answers[index] && this.sessionData.answers[index][this.myUserId]
	}

	private renderQuestionPhase() {
		const e = this.el
		const index = this.sessionData.currentQuestionIndex
		const problem = this.problemsData[index]
		if (!problem) return

		if (this.currentDisplayedIndex !== index) {
			this.currentDisplayedIndex = index
			this.selectedIndices = []
			e.textAnswerInput.value = ''
			e.descriptiveAnswerInput.value = ''
			e.choicesArea.innerHTML = ''
		}

		e.questionIndexText.textContent = `第 ${index + 1} 問 / ${this.problemsData.length || this.sessionData.totalQuestions || '?'} 問`
		e.questionText.textContent = problem[0]

		const imageUrl = problem[4]
		if (imageUrl) {
			e.questionImage.src = imageUrl
			e.questionImage.classList.remove('hidden')
		} else {
			e.questionImage.classList.add('hidden')
		}

		const answerType = problem[5]
		const isText = answerType === 'text'
		const isDescriptive = answerType === 'descriptive'
		const isSingle = answerType === 'single'

		e.choicesArea.classList.toggle('hidden', isText || isDescriptive)
		e.textAnswerInput.classList.toggle('hidden', !isText)
		e.descriptiveAnswerInput.classList.toggle('hidden', !isDescriptive)
		e.answerTypeText.textContent = isText ? '単語記述' : isDescriptive ? '記述' : isSingle ? '単数選択' : '複数選択'

		if (!isText && !isDescriptive && e.choicesArea.childElementCount === 0) {
			const choices = problem[1] || []
			this.currentChoiceOrder = choices.map((_: unknown, i: number) => i)
			if (problem[6]) this.currentChoiceOrder = this.shuffleArray(this.currentChoiceOrder)

			this.currentChoiceOrder.forEach((i) => {
				const button = document.createElement('button')
				button.textContent = choices[i]
				button.dataset.index = String(i)
				button.addEventListener('click', () => {
					if (this.myAnswerForCurrentQuestion()) return // 送信済みなら選択を変更させない
					if (isSingle) {
						Array.from(e.choicesArea.children).forEach((b: any) => b.classList.remove('active'))
						button.classList.add('active')
						this.selectedIndices = [i]
					} else {
						button.classList.toggle('active')
						const idx = this.selectedIndices.indexOf(i)
						if (button.classList.contains('active') && idx === -1) this.selectedIndices.push(i)
						if (!button.classList.contains('active') && idx !== -1) this.selectedIndices.splice(idx, 1)
					}
					this.updateSubmitButtonState()
				})
				e.choicesArea.appendChild(button)
			})
		}

		// ★ 既に解答を送信済みなら、自分の解答内容を表示したまま読み取り専用にする
		const myAnswer = this.myAnswerForCurrentQuestion()
		if (myAnswer) {
			if (isText) {
				e.textAnswerInput.value = myAnswer.raw || ''
				e.textAnswerInput.disabled = true
			} else if (isDescriptive) {
				e.descriptiveAnswerInput.value = myAnswer.raw || ''
				e.descriptiveAnswerInput.disabled = true
			} else {
				const selected = Array.isArray(myAnswer.raw) ? myAnswer.raw : []
				Array.from(e.choicesArea.children).forEach((button: any) => {
					const i = Number(button.dataset.index)
					button.classList.toggle('active', selected.includes(i))
					button.disabled = true
				})
			}
			e.submitAnswerButton.disabled = true
			e.submitAnswerButton.classList.add('hidden')
			e.submittedHintText.classList.remove('hidden')
		} else {
			e.textAnswerInput.disabled = false
			e.descriptiveAnswerInput.disabled = false
			Array.from(e.choicesArea.children).forEach((button: any) => (button.disabled = false))
			e.submitAnswerButton.classList.remove('hidden')
			e.submittedHintText.classList.add('hidden')
			this.updateSubmitButtonState()
		}

		this.updateQuestionTimerDisplay()

		this.clearEvery(this.timerRefreshHandle)
		this.timerRefreshHandle = this.every(() => {
			if (this.sessionData && this.sessionData.status === 'question') {
				this.updateQuestionTimerDisplay()
			} else {
				this.clearEvery(this.timerRefreshHandle)
			}
		}, 250)
	}

	private updateQuestionTimerDisplay() {
		const e = this.el
		const timeLimit = this.sessionData.timeLimitSeconds || 0
		if (timeLimit <= 0) {
			e.questionTimerText.textContent = '無制限'
			e.questionTimerBar.style.width = '100%'
			return
		}
		const startedAt = this.sessionData.questionStartedAt || this.now()
		const elapsedSec = (this.now() - startedAt) / 1000
		const remainingSec = Math.max(0, Math.ceil(timeLimit - elapsedSec))
		e.questionTimerText.textContent = `残り ${remainingSec} 秒`
		const ratio = Math.max(0, Math.min(1, (timeLimit - elapsedSec) / timeLimit))
		e.questionTimerBar.style.width = `${ratio * 100}%`
		e.questionTimerBar.classList.toggle('timer-warning', ratio < 0.3)

		if (remainingSec <= 0) {
			e.submitAnswerButton.disabled = true
		}
	}

	private updateSubmitButtonState() {
		const e = this.el
		const index = this.sessionData && this.sessionData.currentQuestionIndex
		const problem = this.problemsData[index]
		if (!problem) return
		if (this.sessionData.locked || this.myAnswerForCurrentQuestion()) {
			e.submitAnswerButton.disabled = true
			return
		}
		const answerType = problem[5]
		if (answerType === 'text') {
			e.submitAnswerButton.disabled = e.textAnswerInput.value.trim() === ''
		} else if (answerType === 'descriptive') {
			e.submitAnswerButton.disabled = e.descriptiveAnswerInput.value.trim() === ''
		} else {
			e.submitAnswerButton.disabled = this.selectedIndices.length === 0
		}
	}

	private shuffleArray<T>(array: T[]): T[] {
		const result = array.slice()
		for (let i = result.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1))
			;[result[i], result[j]] = [result[j], result[i]]
		}
		return result
	}

	private async submitAnswer() {
		const e = this.el
		const index = this.sessionData.currentQuestionIndex
		const problem = this.problemsData[index]
		const answerType = problem[5]
		let raw: string | number[]
		if (answerType === 'text') {
			raw = e.textAnswerInput.value.trim()
		} else if (answerType === 'descriptive') {
			raw = e.descriptiveAnswerInput.value.trim()
		} else {
			raw = this.selectedIndices
		}

		e.submitAnswerButton.disabled = true
		try {
			await rtdbSet(rtdbRef(rtdb, `liveSessions/${this.bookId}/answers/${index}/${this.myUserId}`), {
				raw,
				submittedAt: rtdbServerTimestamp(),
				graded: false,
			})
			this.incrementMonthlyProblemCount()
		} catch (error) {
			console.error(error)
			void this.deps.dialog.alert('解答の送信に失敗しました。')
			e.submitAnswerButton.disabled = false
		}
	}

	// ★ 月ごとの解答済み問題数を加算する（通常の解答モードと同じ集計に合流させる）
	private incrementMonthlyProblemCount() {
		const now = new Date()
		const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`

		setDoc(
			doc(db, 'users_random', this.myUserId),
			{
				monthlyProblemCounts: {
					[yearMonth]: increment(1),
				},
			},
			{ merge: true },
		).catch((error) => console.error('月間解答数の更新エラー:', error))
	}

	// ★ まず問題画面の上に大きく「正解！」/「不正解...」を表示し、その後で結果画面(得点・ランキング)へ切り替える。
	//   記述式は正誤の二択ではなく点数のばらつきがあるので、「正解/不正解」ではなく「n点/10点」の形式で見せる
	private showAnswerRevealBanner() {
		const e = this.el
		const audio = this.deps.audio
		const index = this.sessionData.currentQuestionIndex
		const myAnswer = this.sessionData.answers && this.sessionData.answers[index] && this.sessionData.answers[index][this.myUserId]
		const problem = this.problemsData[index]
		const isDescriptive = problem && problem[5] === 'descriptive'

		// 問題画面(選んだ答えが読み取り専用でハイライトされた状態)をそのまま裏に表示し続ける
		this.setPhase(e.phaseQuestion)
		this.renderQuestionPhase()

		e.answerRevealBanner.classList.remove('hidden')
		if (!myAnswer) {
			e.answerRevealText.textContent = '未回答...'
		} else if (isDescriptive) {
			const aiScore = typeof myAnswer.aiScore === 'number' ? myAnswer.aiScore : 0
			e.answerRevealText.textContent = `${aiScore}点 / 10点`
			if (myAnswer.correct) audio.playCorrect()
			else audio.playIncorrect()
		} else if (myAnswer.correct) {
			e.answerRevealText.textContent = '正解！'
			audio.playCorrect()
		} else {
			e.answerRevealText.textContent = '不正解...'
			audio.playIncorrect()
		}

		this.raf(() => e.answerRevealBanner.classList.add('show'))
	}

	private hideAnswerRevealBanner() {
		const e = this.el
		e.answerRevealBanner.classList.remove('show')
		this.later(() => e.answerRevealBanner.classList.add('hidden'), 300)
	}

	// ====================================================================
	// 結果・最終結果
	// ====================================================================
	private renderResultsPhase() {
		const e = this.el
		const index = this.sessionData.currentQuestionIndex
		const answerKey = this.sessionData.currentAnswerKey || {}
		const myAnswer = (this.sessionData.answers && this.sessionData.answers[index] && this.sessionData.answers[index][this.myUserId]) || null

		e.resultCorrectArea.innerHTML = ''
		const label = document.createElement('p')
		label.classList.add('results-answer-label')
		label.textContent = '正解'
		e.resultCorrectArea.appendChild(label)
		const value = document.createElement('p')
		value.classList.add('results-answer-value')
		value.textContent = answerKey.answerText || ''
		e.resultCorrectArea.appendChild(value)
		if (answerKey.explanation) {
			const exp = document.createElement('p')
			exp.classList.add('results-explanation')
			exp.textContent = answerKey.explanation
			e.resultCorrectArea.appendChild(exp)
		}

		const resultsProblem = this.problemsData[index]
		const isDescriptiveResult = resultsProblem && resultsProblem[5] === 'descriptive'

		if (myAnswer && myAnswer.graded) {
			e.resultWaitingHint.classList.add('hidden')
			e.resultMyScoreText.classList.remove('hidden')
			if (isDescriptiveResult) {
				const aiScore = typeof myAnswer.aiScore === 'number' ? myAnswer.aiScore : 0
				e.resultMyScoreText.textContent = `${aiScore}点 / 10点`
			} else {
				e.resultMyScoreText.textContent = myAnswer.correct ? `正解！ +${myAnswer.score} 点` : `不正解... +${myAnswer.score} 点`
			}
			e.resultMyScoreText.classList.toggle('correct-text', !!myAnswer.correct)
			e.resultMyScoreText.classList.toggle('incorrect-text', !myAnswer.correct)
		} else if (!myAnswer) {
			e.resultWaitingHint.classList.add('hidden')
			e.resultMyScoreText.classList.remove('hidden')
			e.resultMyScoreText.textContent = '未回答でした (+0 点)'
			e.resultMyScoreText.classList.remove('correct-text')
			e.resultMyScoreText.classList.add('incorrect-text')
		} else {
			e.resultMyScoreText.classList.add('hidden')
			e.resultWaitingHint.classList.remove('hidden')
		}

		// ★ 今回の結果発表のシーケンスは、同じ問題の間に何度 renderResultsPhase() が呼ばれても、初回の1回だけ再生する
		if (this.resultsSequencePlayedIndex !== index) {
			this.resultsSequencePlayedIndex = index
			void this.board.playResultsLeaderboardSequence(e.resultLeaderboardArea)
		} else {
			this.board.renderLeaderboard(e.resultLeaderboardArea)
		}
	}

	// ★ ②最終結果は3位→2位→(ため)→1位の順に一つずつ演出しながら発表する。
	//   自分が4位以下の場合は、順位表示欄に自分の順位を出す(トップ3の場合はポディウム内に既に表示されるので隠す)
	private renderFinishedPhase(isFreshTransition: boolean) {
		const e = this.el
		const ranking = this.board.buildRanking()
		const myIndex = ranking.findIndex((r) => r.uid === this.myUserId)

		if (myIndex >= 0 && myIndex < 3) {
			e.finishedMyRankText.classList.add('hidden')
		} else if (myIndex >= 3) {
			e.finishedMyRankText.textContent = `あなたの順位: ${myIndex + 1} 位 (${ranking[myIndex].score} 点)`
			e.finishedMyRankText.classList.remove('hidden')
		} else {
			e.finishedMyRankText.classList.add('hidden')
		}

		if (this.finishedRevealStarted) return
		this.finishedRevealStarted = true

		e.finishedLeaderboardArea.innerHTML = ''
		e.finishedButtonsArea.classList.remove('show')
		e.finishedButtonsArea.classList.add('hidden')

		// ★ ②表彰台(1〜3位)は最初から場所を確保しておき、中身は隠した状態で挿入する(あとで見た目だけ変える)
		const top3 = [0, 1, 2].map((i) => ranking[i] || { uid: `placeholder-rank-${i + 1}`, name: '-', score: '-' })
		const podiumRows = top3.map((entry, i) => {
			const row = this.board.buildLeaderboardRow(entry, i + 1)
			row.classList.add(`rank-${i + 1}`, 'podium-reveal')
			e.finishedLeaderboardArea.appendChild(row)
			return row
		})

		const rest = ranking.slice(3)
		const restFragment = document.createDocumentFragment()
		rest.forEach((entry, i) => restFragment.appendChild(this.board.buildLeaderboardRow(entry, i + 4)))
		e.finishedLeaderboardArea.appendChild(restFragment)

		if (isFreshTransition) {
			this.revealPodium(podiumRows, ranking)
		} else {
			podiumRows.forEach((row) => row.classList.add('podium-reveal-active'))
			this.showFinishedButtons()
			this.maybeShowPrizeModal(ranking)
		}
	}

	private revealPodium(podiumRows: HTMLElement[], ranking: Array<{ uid: string }>) {
		// podiumRows[0]=1位, [1]=2位, [2]=3位 (既にDOM上には配置済み。表示だけ後から切り替える)
		const revealSeq = [2, 1, 0] // 3位→2位→1位の順
		const delays = [500, 1300, 2900]
		revealSeq.forEach((idx, seq) => {
			const row = podiumRows[idx]
			if (!row) return
			this.later(() => {
				row.classList.add('podium-reveal-active')
				if (idx === 0) {
					row.classList.add('podium-first-flourish')
					this.deps.audio.playFanfare()
					this.later(() => {
						this.showFinishedButtons()
						this.maybeShowPrizeModal(ranking)
					}, 900)
				} else {
					this.deps.audio.playReveal()
				}
			}, delays[seq])
		})
	}

	private showFinishedButtons() {
		const area = this.el.finishedButtonsArea as HTMLElement
		area.classList.remove('hidden')
		this.raf(() => area.classList.add('show'))
	}

	// ★ スペシャルライブで自分が1位だったときだけ、景品獲得モーダルを一度だけ表示する
	private maybeShowPrizeModal(ranking: Array<{ uid: string }>) {
		if (this.prizeModalShown) return
		if (!this.sessionData.isSpecial) return
		const winner = ranking[0]
		if (!winner || winner.uid !== this.myUserId) return

		this.prizeModalShown = true

		// ★ liveHostScript.js側で実際にFirestoreへ書き込む有効期限とは、host/participant間で
		//   数秒程度ズレる可能性があるが、表示上の目安としては十分な精度
		const expiresAt = new Date(this.now() + PRIZE_DURATION_MS)
		this.el.prizeModalText.textContent = `おめでとうございます！\n${formatDateTime(expiresAt)}まで、ユーザー名が虹色に発光します！`
		this.el.prizeModal.classList.remove('hidden')
	}

	// ====================================================================
	// 感想
	// ====================================================================
	private async openImpressionModal() {
		const e = this.el
		e.impressionInput.value = ''
		e.impressionInput.disabled = true
		e.impressionModal.classList.remove('hidden')
		try {
			const bookSnap = await getDoc(doc(db, 'ProblemPosting', 'books', 'data', this.bookId))
			const impressions = (bookSnap.exists() && (bookSnap.data() as any).impressions) || {}
			e.impressionInput.value = impressions[this.myUserId] || ''
		} catch (error) {
			console.error(error)
		} finally {
			e.impressionInput.disabled = false
		}
	}

	private async saveImpression() {
		const e = this.el
		const text = e.impressionInput.value.trim()
		e.impressionSaveButton.disabled = true
		try {
			await updateDoc(doc(db, 'ProblemPosting', 'books', 'data', this.bookId), { [`impressions.${this.myUserId}`]: text })
			void this.deps.dialog.alert('感想を保存しました。')
			e.impressionModal.classList.add('hidden')
		} catch (error) {
			console.error(error)
			void this.deps.dialog.alert('感想の保存に失敗しました。')
		} finally {
			e.impressionSaveButton.disabled = false
		}
	}
}

// ★ Dateを "YYYY/MM/DD HH:MM" 形式に整形する
function formatDateTime(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0')
	return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
