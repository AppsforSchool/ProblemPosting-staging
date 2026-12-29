// ★ ライブの主催者の画面の動き（既存の liveHostScript.js）。
//   ・作りは、参加者の画面（LiveAnswerController）と同じ：骨組み（LiveHostView）を一度だけ描き、このコントローラーが要素を直接操作する。
//   ・メソッドの中身は、既存の関数を、ほぼそのまま写した（ページ全体の変数は、フィールド。要素は this.el）。
//   ・ランキング・順位の入れ替え・点数のカウントアップは、参加者と共通の LeaderboardEngine（主催者は、is-me を付けない）。
//   ・画面を離れるとき（destroy）に、購読・タイマー・リスナーを、すべて止める。
//   ・RTDB・Firestoreへの書き込みの形は、既存と同じ。
//   ・記述式の採点は、Geminiの一括採点（呼び出しは features/answer/gemini.ts）と、手動採点。
//   ・★ 既存との違い（ユーザーの指示による不具合の修正）：募集コメントの保存先の指定を直した
//     （既存は rtdbRef(sessionRef, 'recruitComment') で、必ず失敗していた）。

import {
	arrayUnion,
	collection,
	db,
	doc,
	getDoc,
	getDocs,
	hedged,
	onValue,
	orderBy,
	query,
	rtdb,
	rtdbGet,
	rtdbRef,
	rtdbServerTimestamp,
	rtdbSet,
	rtdbUpdate,
	serverTimestamp,
	setDoc,
	updateDoc,
} from '../../firebase'
import { gradeDescriptiveBatch } from '../answer/gemini'
import { perfMark, perfNote } from '../../lib/perf'
import { startPush } from '../../lib/push'
import { escapeHtml, LeaderboardEngine } from './leaderboard'
import type { LiveAudioApi } from './liveAudio'
import type { LiveDialogApi } from './liveDialog'
import type { LiveShareModalApi } from './qrShare'
import { applyRainbowNameClass } from './userInfo'

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface LiveHostUi {
	setStage: (text: string, percent?: number, ceilingPercent?: number) => void
	createReadTracker: (total: number, fromPercent: number, toPercent: number) => <T>(label: string, promise: Promise<T>) => Promise<T>
	/** 読み込み画面を、閉じる（既存の loadingOverlay.classList.add("hidden")）。 */
	hideLoading: () => void
	/** 読み込み完了（既存の finishLoading）。 */
	finishLoading: () => void
	goHome: () => void
}

export interface LiveHostDeps {
	root: HTMLElement
	myUserId: string
	bookId: string
	audio: LiveAudioApi
	dialog: LiveDialogApi
	share: LiveShareModalApi
	ui: LiveHostUi
}

// [problem, choices, answer, explanation, imageUrl, answerType, shuffleChoices, modelAnswer, gradingCriteria]
type ProblemTuple = [string, any[], any[], string, string, string, boolean, string, string]

const BASE_SCORE = 1000

export class LiveHostController {
	private disposed = false
	private leftPage = false
	private timeouts = new Set<number>()
	private intervals = new Set<number>()
	private removers: Array<() => void> = []
	private unsubscribers: Array<() => void> = []

	private myUserId: string
	private bookId: string
	private problemsData: ProblemTuple[] = []
	private sessionData: any = null
	private sessionRef: any = null
	private serverTimeOffset = 0
	private loadingFinished = false // ★ RTDBのリスナーは何度も呼ばれるので、読み込み完了の処理は最初の1回だけにする

	private questionTimeoutHandle: number | null = null
	private countdownIntervalHandle: number | null = null
	private timerRefreshHandle: number | null = null

	private isEditingWaitingComment = false
	private selectedTimeLimitSeconds = 20
	private userChangedTimeLimit = false
	private showAnswerStatusEnabled = false
	private showCorrectAnswerEnabled = false
	private bgmStarted = false
	private lastRenderedStatus: string | null = null
	// ★ 結果発表の3段階の演出は、同じ問題では、1回だけ再生する
	private resultsSequencePlayedIndex = -1
	private finishedRevealStarted = false

	// ★ 手動採点中の解答一覧・点数・位置
	private manualGradingEntries: Array<[string, any]> = []
	private manualGradingScores: Record<string, number> = {}
	private manualGradingCurrentIndex = 0
	// ★ 手動採点中にAIの採点が終わったら、結果を保留する（問題がずれて適用されないよう、問題番号も持つ）
	private pendingAiGradingResult: Record<string, any> | null = null
	private pendingAiGradingResultIndex = -1

	private board: LeaderboardEngine
	private el: Record<string, any>

	constructor(private deps: LiveHostDeps) {
		this.myUserId = deps.myUserId
		this.bookId = deps.bookId
		// ★ 主催者のランキングには、「自分」の強調がないので、ユーザーIDは渡さない
		this.board = new LeaderboardEngine(
			() => this.sessionData,
			'',
			() => this.disposed,
		)
		const q = (sel: string) => deps.root.querySelector(sel) as any
		this.el = {
			noPermissionOverlay: q('#no-permission-overlay'),
			hostTitleText: q('#host-title-text'),
			phaseWaiting: q('#phase-waiting'),
			phaseCountdown: q('#phase-countdown'),
			phaseQuestion: q('#phase-question'),
			phaseGrading: q('#phase-grading'),
			phaseResults: q('#phase-results'),
			phaseFinished: q('#phase-finished'),
			phaseSessionMissing: q('#phase-session-missing'),
			waitingParticipantsList: q('#waiting-participants-list'),
			waitingParticipantsCount: q('#waiting-participants-count'),
			waitingCommentText: q('#waiting-comment-text'),
			waitingCommentEditButton: q('#waiting-comment-edit-button'),
			waitingCommentEditArea: q('#waiting-comment-edit-area'),
			waitingCommentEditInput: q('#waiting-comment-edit-input'),
			waitingCommentSaveButton: q('#waiting-comment-save-button'),
			waitingCommentCancelButton: q('#waiting-comment-cancel-button'),
			waitingTimeLimitOptions: q('#waiting-time-limit-options'),
			startSessionButton: q('#start-session-button'),
			cancelRecruitmentButton: q('#cancel-recruitment-button'),
			countdownNumberEl: q('#countdown-number'),
			questionIndexText: q('#question-index-text'),
			questionText: q('#host-question-text'),
			questionImage: q('#host-question-image'),
			answerStatusArea: q('#answer-status-area'),
			answerStatusHeading: q('#answer-status-heading'),
			showAnswerStatusToggle: q('#show-answer-status-toggle'),
			showCorrectAnswerToggle: q('#show-correct-answer-toggle'),
			questionTimerText: q('#question-timer-text'),
			questionTimerBar: q('#question-timer-bar'),
			questionAnsweredCount: q('#question-answered-count'),
			cutoffButton: q('#cutoff-button'),
			gradingHintText: q('#grading-hint-text'),
			gradingSubmissionsArea: q('#grading-submissions-area'),
			requestAiGradingButton: q('#request-ai-grading-button'),
			gradingErrorText: q('#grading-error-text'),
			manualGradingButton: q('#manual-grading-button'),
			manualGradingModal: q('#manual-grading-modal'),
			manualGradingModalClose: q('#manual-grading-modal-close'),
			manualGradingCriteriaText: q('#manual-grading-criteria-text'),
			manualGradingModelAnswerText: q('#manual-grading-model-answer-text'),
			manualGradingProgressText: q('#manual-grading-progress-text'),
			manualGradingSubmissionName: q('#manual-grading-submission-name'),
			manualGradingSubmissionText: q('#manual-grading-submission-text'),
			manualGradingScoreSlider: q('#manual-grading-score-slider'),
			manualGradingScoreValue: q('#manual-grading-score-value'),
			manualGradingPrevButton: q('#manual-grading-prev-button'),
			manualGradingNextButton: q('#manual-grading-next-button'),
			manualGradingAiReadyBanner: q('#manual-grading-ai-ready-banner'),
			manualGradingUseAiResultButton: q('#manual-grading-use-ai-result-button'),
			resultsCorrectArea: q('#results-correct-area'),
			resultsLeaderboardArea: q('#results-leaderboard-area'),
			nextQuestionButton: q('#next-question-button'),
			finishedLeaderboardArea: q('#finished-leaderboard-area'),
			finishedButtonsArea: q('#finished-buttons-area'),
			finishedHomeButton: q('#finished-home-button'),
			endLiveEarlyButton: q('#end-live-early-button'),
			homeReturnButton: q('#home-return-button'),
			audioMuteButton: q('#audio-mute-button'),
			liveShareModal: q('#live-share-modal'),
			liveShareModalClose: q('#live-share-modal-close'),
			liveShareQr: q('#live-share-qr'),
			liveShareUrl: q('#live-share-url'),
			waitingShareButton: q('#waiting-share-button'),
			answerStatusNamesModal: q('#answer-status-names-modal'),
			answerStatusNamesModalClose: q('#answer-status-names-modal-close'),
			answerStatusNamesTitle: q('#answer-status-names-title'),
			answerStatusNamesArea: q('#answer-status-names-area'),
			resetSessionButton: q('#reset-session-button'),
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

	// ★ 既存は、ページを移る指示が何度出ても、移動は1回だった。SPAでも、1回だけにする
	private goHome() {
		if (this.leftPage || this.disposed) return
		this.leftPage = true
		this.deps.ui.goHome()
	}

	private updateAudioMuteButtonLabel() {
		this.el.audioMuteButton.innerHTML = this.deps.audio.iconMarkup(this.deps.audio.isMuted())
	}

	// ====================================================================
	// 開始（既存の DOMContentLoaded と onAuthStateChanged の、ログイン済みのときの中身）
	// ====================================================================
	start() {
		perfMark('DOMContentLoaded（DOM構築完了まで）')
		this.deps.ui.setStage('Firebaseに接続しています｡', 10, 20)

		this.on(this.el.showAnswerStatusToggle, "change", () => {
			this.showAnswerStatusEnabled = this.el.showAnswerStatusToggle.checked;
			if (this.sessionData && this.sessionData.status === "question") this.renderQuestionPhase();
		});
		this.on(this.el.showCorrectAnswerToggle, "change", () => {
			this.showCorrectAnswerEnabled = this.el.showCorrectAnswerToggle.checked;
			if (this.sessionData && this.sessionData.status === "question") this.renderQuestionPhase();
		});
		this.on(this.el.startSessionButton, "click", () => void this.startSession());
		this.on(this.el.resetSessionButton, "click", () => this.resetBrokenSessionAndGoHome());
		this.on(this.el.cancelRecruitmentButton, "click", () => this.cancelRecruitment(this.el.cancelRecruitmentButton));

		// ★ 待機画面からも、参加者側と同じ募集コメントを見つつ、その場で編集できるようにする
		this.on(this.el.waitingCommentEditButton, "click", () => {
			this.el.waitingCommentEditInput.value = (this.sessionData && this.sessionData.recruitComment) || "";
			this.isEditingWaitingComment = true;
			this.el.waitingCommentText.classList.add("hidden");
			this.el.waitingCommentEditButton.classList.add("hidden");
			this.el.waitingCommentEditArea.classList.remove("hidden");
			this.el.waitingCommentEditInput.focus();
		});
		this.on(this.el.waitingCommentCancelButton, "click", () => {
			this.isEditingWaitingComment = false;
			this.el.waitingCommentEditArea.classList.add("hidden");
			this.el.waitingCommentEditButton.classList.remove("hidden");
			const comment = (this.sessionData && this.sessionData.recruitComment ? this.sessionData.recruitComment : "").trim();
			this.el.waitingCommentText.textContent = comment || "(コメントはありません)";
			this.el.waitingCommentText.classList.remove("hidden");
		});
		this.on(this.el.waitingCommentSaveButton, "click", async () => {
			const newComment = this.el.waitingCommentEditInput.value.trim();
			this.el.waitingCommentSaveButton.disabled = true;
			this.el.waitingCommentCancelButton.disabled = true;
			try {
				await rtdbSet(rtdbRef(rtdb, `liveSessions/${this.bookId}/recruitComment`), newComment);
				this.isEditingWaitingComment = false;
				this.el.waitingCommentText.textContent = newComment || "(コメントはありません)";
				this.el.waitingCommentText.classList.remove("hidden");
				this.el.waitingCommentEditArea.classList.add("hidden");
				this.el.waitingCommentEditButton.classList.remove("hidden");
			} catch (error) {
				console.error("募集コメントの更新に失敗しました:", error);
				this.deps.dialog.alert("募集コメントの更新に失敗しました。\n" + error);
			} finally {
				this.el.waitingCommentSaveButton.disabled = false;
				this.el.waitingCommentCancelButton.disabled = false;
			}
		});

		Array.from<any>(this.el.waitingTimeLimitOptions.children).forEach(button => {
			this.on(button, "click", () => {
				this.userChangedTimeLimit = true;
				this.selectedTimeLimitSeconds = Number(button.dataset.value) || 0;
				Array.from<any>(this.el.waitingTimeLimitOptions.children).forEach(b => b.classList.toggle("active", b === button));
			});
		});
		this.on(this.el.cutoffButton, "click", () => this.lockQuestion());
		this.on(this.el.requestAiGradingButton, "click", () => void this.requestAiGrading());
		this.on(this.el.manualGradingButton, "click", () => void this.openManualGradingModal());
		this.on(this.el.manualGradingModalClose, "click", () => void this.closeManualGradingModal());
		this.on(this.el.manualGradingModal, "click", (event: any) => {
			if (event.target === this.el.manualGradingModal) this.closeManualGradingModal();
		});
		this.on(this.el.manualGradingScoreSlider, "input", () => {
			this.el.manualGradingScoreValue.textContent = this.el.manualGradingScoreSlider.value;
		});
		this.on(this.el.manualGradingPrevButton, "click", () => this.stepManualGrading(-1));
		this.on(this.el.manualGradingNextButton, "click", () => this.stepManualGrading(1));
		this.on(this.el.manualGradingUseAiResultButton, "click", () => void this.useAiGradingResult());
		this.on(this.el.nextQuestionButton, "click", () => void this.handleNextButton());
		this.on(this.el.finishedHomeButton, "click", () => void this.handleEndLiveClick());

		this.on(this.el.endLiveEarlyButton, "click", () => this.cancelRecruitment(this.el.endLiveEarlyButton));
		// ★ 参加取り消し・中止とは別の、セッションはそのままにして単にホームへ戻るボタン。
		//   主催者が離脱すると誰も進行できなくなるため、一言確認してから移動する
		this.on(this.el.homeReturnButton, "click", async () => {
			const confirmed = await this.deps.dialog.confirm(
				"ホームに戻りますか？\nライブはこのまま継続され、あなたがいない間は進行できません。"
			);
			if (confirmed) this.goHome();
		});

		this.updateAudioMuteButtonLabel();
		this.on(this.el.audioMuteButton, "click", () => {
			this.deps.audio.toggleMuted();
			this.updateAudioMuteButtonLabel();
		});

		this.on(this.el.waitingShareButton, "click", () => void this.deps.share.open(this.bookId));
		this.on(this.el.liveShareModalClose, "click", () => {
			this.el.liveShareModal.classList.add("hidden");
		});

		this.on(this.el.answerStatusNamesModalClose, "click", () => {
			this.el.answerStatusNamesModal.classList.add("hidden");
		});
		this.on(this.el.answerStatusNamesModal, "click", (event: any) => {
			if (event.target === this.el.answerStatusNamesModal) this.el.answerStatusNamesModal.classList.add("hidden");
		});

		this.unsubscribers.push(
			onValue(rtdbRef(rtdb, '.info/serverTimeOffset'), (snap) => {
				this.serverTimeOffset = snap.val() || 0
			}),
		)

		void this.initAfterLogin()
	}

	private async initAfterLogin() {
		const { ui, dialog } = this.deps
		const bookId = this.bookId
		perfMark('ログイン状態の確定（Firebase Auth）')
		// ★ プッシュ通知の初期化（失敗しても画面の表示には影響させない。結果は待たない）
		startPush(this.myUserId)

		try {
			// ★ 問題集の情報と問題の一覧は互いに依存しない(主催者かどうかの判定は取得後に行う)ので、同時に発行する
			ui.setStage('問題集・問題を読み込んでいます｡', 15, 55)
			const trackRead = ui.createReadTracker(2, 15, 55)
			const bookSnapshotPromise = trackRead('問題集の情報', hedged(() => getDoc(doc(db, 'ProblemPosting', 'books', 'data', bookId))))
			const problemsSnapshotPromise = trackRead(
				'問題',
				hedged(() => getDocs(query(collection(db, 'ProblemPosting', 'books', 'data', bookId, 'problems'), orderBy('no')))),
			)
			bookSnapshotPromise.catch(() => {})
			problemsSnapshotPromise.catch(() => {}) // ★ 権限が無くて使われないまま失敗しても、未処理のエラーとして残さない

			const ok = await this.loadBookAndVerifyHost(bookSnapshotPromise)
			if (this.disposed) return
			perfMark('問題集の情報の到着待ち（Firestore）')
			if (!ok) {
				ui.hideLoading()
				this.el.noPermissionOverlay.classList.remove('hidden')
				return
			}
			await this.loadProblems(problemsSnapshotPromise)
			if (this.disposed) return
			perfMark('問題の到着待ちと整理（Firestore）')
			ui.setStage('画像を読み込んでいます｡', 60, 84)
			await this.preloadProblemImages()
			if (this.disposed) return
			perfMark('画像の読み込み')
			ui.setStage('進行状況に接続しています｡', 85, 98)
			this.attachSessionListener()
		} catch (error) {
			console.error(error)
			if (this.disposed) return
			ui.hideLoading()
			void dialog.alert('読み込みに失敗しました。\n' + error)
		}
	}


	private async loadBookAndVerifyHost(bookSnapshotPromise: Promise<any>) {
		const bookDoc = await bookSnapshotPromise;
		if (!bookDoc.exists()) return false;
		const data = bookDoc.data();
		this.el.hostTitleText.textContent = data.title || "";
		return data.madeBy === this.myUserId;
	}

	private async loadProblems(problemsSnapshotPromise: Promise<any>) {
		const snapshot = await problemsSnapshotPromise;

		this.problemsData = snapshot.docs.map((doc: any) => {
			const data = doc.data();
			const answerType = data.answerType || "single";
			return [
				data.problem || "",
				data.choices || [],
				data.answer || [],
				data.explanation || "",
				data.imageUrl || "",
				answerType,
				!!data.shuffleChoices,
				data.modelAnswer || "",
				data.gradingCriteria || ""
			] as ProblemTuple;
		});
	}

	// ★ 問題の画像をあらかじめブラウザにキャッシュさせておく（出題時の表示待ちを防ぐ）
	private preloadProblemImages() {
		const urls = this.problemsData.map(problem => problem[4]).filter(Boolean);
		if (urls.length === 0) return Promise.resolve();

		let loadedCount = 0;
		const allLoaded = Promise.all(
			urls.map(
				url =>
					new Promise<void>(resolve => {
						const img = new Image();
						img.onload = img.onerror = () => { // 画像取得に失敗しても全体の読み込みは止めない
							loadedCount++;
							resolve();
						};
						img.src = url;
					})
			)
		);
		// ★ 初回表示で画像の読み込みを待つのは最大3秒まで。超えた分は裏で読み込みを続け、読み込み画面は先に閉じる
		return Promise.race([
			allLoaded.then(() => undefined),
			new Promise<void>(resolve => setTimeout(() => {
				if (loadedCount < urls.length) perfNote(`画像の読み込み待ちを3秒で打ち切りました（${loadedCount}/${urls.length}枚が完了。残りは裏で読み込み続行）`);
				resolve();
			}, 3000))
		]);
	}

	private attachSessionListener() {
		this.sessionRef = rtdbRef(rtdb, `liveSessions/${this.bookId}`);
		this.unsubscribers.push(onValue(this.sessionRef, snap => {
				this.sessionData = snap.val();
				if (!this.loadingFinished) {
					this.loadingFinished = true;
					perfMark("進行状況(Realtime Database)の最初の受信");
					this.deps.ui.finishLoading(); // ★ このページはユーザー文書の管理者判定をしないので、計測レポートは出さない
				}
				if (!this.sessionData) {
					this.setPhase(this.el.phaseSessionMissing);
					return;
				}
				this.render();
			},
			(error: any) => {
				console.error("セッション情報の取得に失敗しました:", error);
				this.deps.ui.hideLoading();
				this.deps.dialog.alert("セッション情報の取得に失敗しました。権限設定をご確認ください。\n" + error.message);
			}));
	}

	private setPhase(phase: HTMLElement) {
		[this.el.phaseWaiting, this.el.phaseCountdown, this.el.phaseQuestion, this.el.phaseGrading, this.el.phaseResults, this.el.phaseFinished, this.el.phaseSessionMissing].forEach(
			el => el.classList.add("hidden")
		);
		this.el.phaseQuestion.classList.remove("question-settled");
		this.el.phaseResults.classList.remove("show", "stacked-below");
		phase.classList.remove("hidden");
	}

	// ★ 参加者側と同じく、正解発表後も問題カードを消さずに少し縮めて下にどかしたまま残し、
	//   その上に結果(得点・ランキング)を表示する
	private showResultsStackedBelowQuestion() {
		this.el.phaseQuestion.classList.remove("hidden");
		this.el.phaseQuestion.classList.add("question-settled");
		this.el.phaseResults.classList.remove("hidden");
		this.el.phaseResults.classList.add("stacked-below");
		this.raf(() => this.el.phaseResults.classList.add("show"));
	}

	private resetBrokenSessionAndGoHome() {
		// ★ 募集状態はFirestoreではなくRTDBのliveSessionsのみで管理しているため、
		//   セッションが無い(壊れている)場合は特に何も消さずホームへ戻ればよい
		this.goHome();
	}

	private render() {
		const status = this.sessionData.status;
		const participants = this.sessionData.participants || {};
		const participantIds = Object.keys(participants);

		if (!this.bgmStarted && status !== "cancelled" && status !== "finished") {
			this.bgmStarted = true;
			this.deps.audio.startBgm();
		}

		const statusChanged = status !== this.lastRenderedStatus;
		this.lastRenderedStatus = status;
		if (statusChanged && status !== "finished") {
			this.finishedRevealStarted = false;
		}

		const midGameStatuses = ["countdown", "question", "grading", "results"];
		this.el.endLiveEarlyButton.classList.toggle("hidden", !midGameStatuses.includes(status));

		if (status === "waiting") {
			this.setPhase(this.el.phaseWaiting);
			if (!this.isEditingWaitingComment) {
				const comment = (this.sessionData.recruitComment || "").trim();
				this.el.waitingCommentText.textContent = comment || "(コメントはありません)";
			}
			this.el.waitingParticipantsCount.textContent = participantIds.length;
			if (!this.userChangedTimeLimit) {
				this.selectedTimeLimitSeconds = this.sessionData.timeLimitSeconds || 0;
				Array.from<any>(this.el.waitingTimeLimitOptions.children).forEach(b => {
					b.classList.toggle("active", Number(b.dataset.value) === this.selectedTimeLimitSeconds);
				});
			}
			this.el.waitingParticipantsList.innerHTML = "";
			participantIds.forEach(uid => {
				const chip = document.createElement("span");
				chip.classList.add("participant-chip");
				const nameSpan = document.createElement("span");
				nameSpan.classList.add("chip-name");
				nameSpan.textContent = participants[uid].name || uid;
				applyRainbowNameClass(nameSpan, uid);
				chip.appendChild(nameSpan);
				this.el.waitingParticipantsList.appendChild(chip);
			});
			// ★ 参加者が1人もいない場合はスタートできないようにする
			this.el.startSessionButton.disabled = participantIds.length === 0;
		} else if (status === "countdown") {
			// ★ カウントダウンはローカルのタイマーだけで進行させる。RTDBの再通知(ServerValue.TIMESTAMPの
			//   確定タイミングなど)で何度もここに来ても、初回の切り替わり以外は完全に無視する
			if (statusChanged) {
				this.setPhase(this.el.phaseCountdown);
			}
		} else if (status === "question") {
			this.setPhase(this.el.phaseQuestion);
			if (statusChanged) this.deps.audio.playQuestionStart();
			this.renderQuestionPhase();
		} else if (status === "grading") {
			this.setPhase(this.el.phaseGrading);
			this.renderGradingPhase();
		} else if (status === "results") {
			if (statusChanged) this.deps.audio.playReveal();
			this.showResultsStackedBelowQuestion();
			this.renderResultsPhase();
		} else if (status === "finished") {
			this.setPhase(this.el.phaseFinished);
			if (statusChanged) {
				this.deps.audio.stopBgm();
				this.bgmStarted = false;
			}
			this.renderFinishedPhase(statusChanged);
		} else if (status === "cancelled") {
			this.deps.audio.stopBgm();
			this.goHome();
		}
	}

	private renderQuestionPhase() {
		const index = this.sessionData.currentQuestionIndex;
		const problem = this.problemsData[index];
		if (!problem) return;

		this.el.questionIndexText.textContent = `第 ${index + 1} 問 / ${this.problemsData.length} 問`;
		this.el.questionText.textContent = problem[0];

		if (problem[4]) {
			this.el.questionImage.src = problem[4];
			this.el.questionImage.classList.remove("hidden");
		} else {
			this.el.questionImage.classList.add("hidden");
		}

		const answerType = problem[5];

		const answers = (this.sessionData.answers && this.sessionData.answers[index]) || {};
		const participants = this.sessionData.participants || {};
		const answeredCount = Object.keys(answers).length;
		const totalCount = Object.keys(participants).length;
		this.el.questionAnsweredCount.textContent = `解答済み: ${answeredCount} / ${totalCount} 人`;

		this.renderAnswerStatusArea(index, problem, answers, participants, totalCount);

		const locked = !!this.sessionData.locked;
		this.el.cutoffButton.disabled = locked;
		this.el.cutoffButton.textContent = locked ? "締め切り済み" : "この問題の受付を締め切る";
		// ★ 全員解答済みになったら締め切るボタンを強調表示する
		const allAnswered = !locked && totalCount > 0 && answeredCount >= totalCount;
		this.el.cutoffButton.classList.toggle("cutoff-emphasis", allAnswered);

		this.updateQuestionTimerDisplay();
	}

	// ★ 解答者名の一覧をモーダルで表示する(選択肢/単語行のクリック時に使用)
	private showAnswerStatusNamesModal(label: string, names: string[]) {
		this.el.answerStatusNamesTitle.textContent = label;
		this.el.answerStatusNamesArea.innerHTML = "";

		if (names.length === 0) {
			const empty = document.createElement("p");
			empty.classList.add("answer-status-names-empty");
			empty.textContent = "まだ誰もいません";
			this.el.answerStatusNamesArea.appendChild(empty);
		} else {
			names.forEach(name => {
				const chip = document.createElement("span");
				chip.classList.add("participant-chip");
				chip.textContent = name;
				this.el.answerStatusNamesArea.appendChild(chip);
			});
		}

		this.el.answerStatusNamesModal.classList.remove("hidden");
	}

	// ★ 主催者向け: 全員が何を答えたか見える解答状況パネル
	// showAnswerStatusEnabled: 参加人数の内訳(ゲージ・人数・クリックで解答者名)を見せるか
	// showCorrectAnswerEnabled: 正解の強調表示(緑枠・「✓ 正解」・模範解答)を見せるか
	private renderAnswerStatusArea(index: number, problem: ProblemTuple, answers: any, participants: any, totalCount: number) {
		const answerType = problem[5];

		const showStatus = this.showAnswerStatusEnabled;
		const showCorrect = this.showCorrectAnswerEnabled;

		// ★ どちらもオフなら、表示すべき情報が無いのでセクションごと隠す
		const nothingToShow = !showStatus && !showCorrect;
		this.el.answerStatusHeading.classList.toggle("hidden", nothingToShow);
		this.el.answerStatusArea.classList.toggle("hidden", nothingToShow);
		if (nothingToShow) {
			this.el.answerStatusArea.innerHTML = "";
			this.el.answerStatusArea.dataset.renderKey = "";
			return;
		}

		// ★ 同じ問題・同じ表示設定のままの再描画(参加者の解答が増えただけ)かどうかを判定。
		//   選択式はこの場合だけDOMを作り直さずゲージ幅/人数を更新し、CSSのtransitionで滑らかに変化させる。
		//   問題が変わった/表示設定が変わったときは、これまで通り作り直す。
		const renderKey = `${index}|${answerType}|${showStatus}|${showCorrect}`;
		const isChoiceType = answerType === "single" || answerType === "multiple";
		const sameContext =
			isChoiceType &&
			this.el.answerStatusArea.dataset.renderKey === renderKey &&
			this.el.answerStatusArea.children.length === problem[1].length;
		this.el.answerStatusArea.dataset.renderKey = renderKey;

		if (isChoiceType) {
			const choices = problem[1];
			const correctIndices = problem[2];

			if (!sameContext) this.el.answerStatusArea.innerHTML = "";

			choices.forEach((choiceText, i) => {
				const names: string[] = [];
				Object.entries(answers).forEach(([uid, ans]: [string, any]) => {
					const raw = Array.isArray(ans.raw) ? ans.raw : [];
					if (raw.includes(i)) names.push((participants[uid] && participants[uid].name) || uid);
				});
				const count = names.length;
				const percent = totalCount > 0 ? Math.round((count / totalCount) * 100) : 0;
				const isCorrect = showCorrect && correctIndices.includes(i);

				let row: any = sameContext ? this.el.answerStatusArea.children[i] : null;
				if (!row) {
					row = document.createElement("button");
					row.type = "button";
					row.classList.add("answer-status-choice");
					if (!showStatus) row.classList.add("answer-status-choice-plain");
					if (isCorrect) row.classList.add("correct");

					let html = "";
					if (showStatus) html += `<span class="answer-status-fill" style="width:${percent}%"></span>`;
					html += `<span class="answer-status-label">${escapeHtml(choiceText)}${
						isCorrect ? ' <span class="answer-status-correct-mark">✓ 正解</span>' : ""
					}</span>`;
					if (showStatus) html += `<span class="answer-status-count">${count}人 (${percent}%)</span>`;
					row.innerHTML = html;

					row.disabled = !showStatus;
					this.el.answerStatusArea.appendChild(row);
				} else {
					// ★ 既存の行はゲージ幅と人数だけ書き換える(要素は作り直さない)
					const fillEl = row.querySelector(".answer-status-fill");
					if (fillEl) fillEl.style.width = `${percent}%`;
					const countEl = row.querySelector(".answer-status-count");
					if (countEl) countEl.textContent = `${count}人 (${percent}%)`;
				}

				// ★ クリックで常に最新の解答者名を見せられるよう、ハンドラは毎回張り替える
				row.onclick = showStatus ? () => this.showAnswerStatusNamesModal(choiceText, names) : null;
			});
		} else if (answerType === "text") {
			this.el.answerStatusArea.innerHTML = "";

			// ★ 被りがないように単語ごとにまとめつつ、正解の単語は正答者がいなくても常にトップに表示する
			//   (ただし正解を見せない設定のときは、未回答の正解ワードを補うと答えが漏れてしまうため補わない)
			const correctWords = problem[2] || [];
			const wordMap = new Map<string, string[]>(); // word -> [names]
			Object.entries(answers).forEach(([uid, ans]: [string, any]) => {
				const word = (ans.raw || "").trim();
				if (!word) return;
				const name = (participants[uid] && participants[uid].name) || uid;
				if (!wordMap.has(word)) wordMap.set(word, []);
				wordMap.get(word)!.push(name);
			});

			const orderedWords: string[] = [];
			if (showCorrect) {
				correctWords.forEach(w => {
					if (!orderedWords.includes(w)) orderedWords.push(w);
					if (!wordMap.has(w)) wordMap.set(w, []);
				});
			}
			if (showStatus) {
				wordMap.forEach((_, w) => {
					if (!orderedWords.includes(w)) orderedWords.push(w);
				});
			}

			if (orderedWords.length === 0 && showStatus) {
				const empty = document.createElement("p");
				empty.classList.add("answer-status-empty");
				empty.textContent = "まだ解答がありません";
				this.el.answerStatusArea.appendChild(empty);
			}

			orderedWords.forEach(word => {
				const names = showStatus ? (wordMap.get(word) || []) : [];
				const isCorrect = showCorrect && correctWords.includes(word);

				const row = document.createElement("button");
				row.type = "button";
				row.classList.add("answer-status-word-row");
				if (!showStatus) row.classList.add("answer-status-choice-plain");
				if (isCorrect) row.classList.add("correct");
				let html = `<span class="answer-status-label">${escapeHtml(word)}${
					isCorrect ? ' <span class="answer-status-correct-mark">✓ 正解</span>' : ""
				}</span>`;
				if (showStatus) html += `<span class="answer-status-count">${names.length}人</span>`;
				row.innerHTML = html;

				row.disabled = !showStatus;
				row.onclick = showStatus ? () => this.showAnswerStatusNamesModal(word, names) : null;
				this.el.answerStatusArea.appendChild(row);
			});
		} else if (answerType === "descriptive") {
			this.el.answerStatusArea.innerHTML = "";

			// ★ 模範解答は正解表示がオンのときだけ、参加者の解答一覧は解答状況表示がオンのときだけ出す
			if (showCorrect) {
				const modelRow = document.createElement("div");
				modelRow.classList.add("answer-status-descriptive-row", "correct");
				modelRow.innerHTML =
					`<span class="answer-status-descriptive-name">✓ 模範解答</span>` +
					`<span class="answer-status-descriptive-text">${escapeHtml(problem[7] || "")}</span>`;
				this.el.answerStatusArea.appendChild(modelRow);
			}

			if (showStatus) {
				const rows = Object.entries(answers).map(([uid, ans]: [string, any]) => ({
					name: (participants[uid] && participants[uid].name) || uid,
					text: ans.raw || ""
				}));

				if (rows.length === 0) {
					const empty = document.createElement("p");
					empty.classList.add("answer-status-empty");
					empty.textContent = "まだ解答がありません";
					this.el.answerStatusArea.appendChild(empty);
				} else {
					rows.forEach(r => {
						const row = document.createElement("div");
						row.classList.add("answer-status-descriptive-row");
						row.innerHTML =
							`<span class="answer-status-descriptive-name">${escapeHtml(r.name)}</span>` +
							`<span class="answer-status-descriptive-text">${escapeHtml(r.text)}</span>`;
						this.el.answerStatusArea.appendChild(row);
					});
				}
			}
		}
	}

	private updateQuestionTimerDisplay() {
		const timeLimit = this.sessionData.timeLimitSeconds || 0;
		if (timeLimit <= 0) {
			this.el.questionTimerText.textContent = "無制限";
			this.el.questionTimerBar.style.width = "100%";
			return;
		}
		const startedAt = this.sessionData.questionStartedAt || this.now();
		const elapsedSec = (this.now() - startedAt) / 1000;
		const remainingSec = Math.max(0, Math.ceil(timeLimit - elapsedSec));
		this.el.questionTimerText.textContent = `残り ${remainingSec} 秒`;
		const ratio = Math.max(0, Math.min(1, (timeLimit - elapsedSec) / timeLimit));
		this.el.questionTimerBar.style.width = `${ratio * 100}%`;
		this.el.questionTimerBar.classList.toggle("timer-warning", ratio < 0.3);
	}

	private renderGradingPhase() {
		const index = this.sessionData.currentQuestionIndex;
		const problem = this.problemsData[index];
		this.el.gradingErrorText.classList.add("hidden");
		this.el.requestAiGradingButton.disabled = false;
		this.el.requestAiGradingButton.textContent = "AIに一括採点を依頼";

		const answers = (this.sessionData.answers && this.sessionData.answers[index]) || {};
		const participants = this.sessionData.participants || {};
		const entries = Object.entries(answers);

		this.el.gradingHintText.textContent = `${entries.length} 件の記述解答があります。まとめてAIに採点を依頼できます。`;
		this.el.gradingSubmissionsArea.innerHTML = "";
		entries.forEach(([uid, ans]: [string, any]) => {
			const row = document.createElement("div");
			row.classList.add("grading-submission-row");
			const name = (participants[uid] && participants[uid].name) || uid;
			row.innerHTML = `<span class="grading-submission-name">${escapeHtml(name)}</span><span class="grading-submission-text">${escapeHtml(
				ans.raw || ""
			)}</span>`;
			this.el.gradingSubmissionsArea.appendChild(row);
		});

		// ★ AIの採点が長時間終わらない時のために、手動採点ボタンも用意しておく(解答が無ければ出す意味が無い)
		this.el.manualGradingButton.classList.toggle("hidden", entries.length === 0);

		// ★ 問題が変わったら、前の問題用に保留していたAI結果は無効化する
		if (this.pendingAiGradingResultIndex !== index) {
			this.pendingAiGradingResult = null;
			this.pendingAiGradingResultIndex = -1;
		}
	}

	private renderResultsPhase() {
		const index = this.sessionData.currentQuestionIndex;
		const answerKey = this.sessionData.currentAnswerKey || {};
		this.el.resultsCorrectArea.innerHTML = "";

		const label = document.createElement("p");
		label.classList.add("results-answer-label");
		label.textContent = "正解";
		this.el.resultsCorrectArea.appendChild(label);
		const value = document.createElement("p");
		value.classList.add("results-answer-value");
		value.textContent = answerKey.answerText || "";
		this.el.resultsCorrectArea.appendChild(value);
		if (answerKey.explanation) {
			const exp = document.createElement("p");
			exp.classList.add("results-explanation");
			exp.textContent = answerKey.explanation;
			this.el.resultsCorrectArea.appendChild(exp);
		}

		if (this.resultsSequencePlayedIndex !== index) {
			this.resultsSequencePlayedIndex = index;
			this.board.playResultsLeaderboardSequence(this.el.resultsLeaderboardArea);
		} else {
			this.board.renderLeaderboard(this.el.resultsLeaderboardArea);
		}

		const isLast = index >= this.problemsData.length - 1;
		this.el.nextQuestionButton.textContent = isLast ? "結果発表を見る" : "次の問題へ";
	}

	private renderFinishedPhase(isFreshTransition: boolean) {
		if (this.finishedRevealStarted) return;
		this.finishedRevealStarted = true;

		const ranking = this.board.buildRanking();
		this.el.finishedLeaderboardArea.innerHTML = "";
		this.el.finishedButtonsArea.classList.remove("show");
		this.el.finishedButtonsArea.classList.add("hidden");

		// ★ ②表彰台(1〜3位)は最初から場所を確保しておき、中身は隠した状態で挿入する(あとで見た目だけ切り替える)
		// 参加人数が3人未満でも枠は常に3つ表示する(空きは名前を「-」にしたプレースホルダー)
		const top3 = [0, 1, 2].map(i => ranking[i] || { uid: `placeholder-rank-${i + 1}`, name: "-", score: "-" });
		const podiumRows = top3.map((entry, i) => {
			const row = this.board.buildLeaderboardRow(entry, i + 1);
			row.classList.add(`rank-${i + 1}`, "podium-reveal");
			this.el.finishedLeaderboardArea.appendChild(row);
			return row;
		});

		const rest = ranking.slice(3);
		const restFragment = document.createDocumentFragment();
		rest.forEach((entry, i) => restFragment.appendChild(this.board.buildLeaderboardRow(entry, i + 4)));
		this.el.finishedLeaderboardArea.appendChild(restFragment);

		if (isFreshTransition) {
			this.revealPodium(podiumRows);
		} else {
			podiumRows.forEach(row => row.classList.add("podium-reveal-active"));
			this.showFinishedButtons();
		}
	}

	private revealPodium(podiumRows: HTMLElement[]) {
		// podiumRows[0]=1位, [1]=2位, [2]=3位 (既にDOM上には配置済み。表示だけ後から切り替える)
		const revealSeq = [2, 1, 0]; // 3位→2位→1位の順
		const delays = [500, 1300, 2900];
		revealSeq.forEach((idx, seq) => {
			const row = podiumRows[idx];
			if (!row) return;
			this.later(() => {
				row.classList.add("podium-reveal-active");
				if (idx === 0) {
					row.classList.add("podium-first-flourish");
					this.deps.audio.playFanfare();
					this.later(() => this.showFinishedButtons(), 900);
				} else {
					this.deps.audio.playReveal();
				}
			}, delays[seq]);
		});
	}

	private showFinishedButtons() {
		this.el.finishedButtonsArea.classList.remove("hidden");
		this.raf(() => this.el.finishedButtonsArea.classList.add("show"));
	}

	private async startSession() {
		const participantCount = Object.keys((this.sessionData && this.sessionData.participants) || {}).length;
		if (participantCount === 0) return;
		this.el.startSessionButton.disabled = true;
		try {
			const timeLimitSeconds = this.selectedTimeLimitSeconds;
			await rtdbUpdate(this.sessionRef, {
				status: "countdown",
				timeLimitSeconds,
				currentQuestionIndex: 0,
				countdownStartedAt: rtdbServerTimestamp()
			});
			this.runLocalCountdown(() => this.beginQuestion(0));
		} catch (error) {
			console.error(error);
			this.deps.dialog.alert("開始に失敗しました。");
			this.el.startSessionButton.disabled = false;
		}
	}

	private runLocalCountdown(onDone: () => void) {
		let count = 3;
		this.showCountdownNumber(count);
		this.clearEvery(this.countdownIntervalHandle);
		this.countdownIntervalHandle = this.every(() => {
			count -= 1;
			if (count <= 0) {
				this.clearEvery(this.countdownIntervalHandle);
				onDone();
			} else {
				this.showCountdownNumber(count);
			}
		}, 1000);
	}

	// ★ クラスを一度外して付け直すことで、切り替わるたびにポップイン(最大サイズ)から演出をやり直す
	private showCountdownNumber(count: number) {
		this.el.countdownNumberEl.textContent = count;
		this.el.countdownNumberEl.classList.remove("pop");
		void this.el.countdownNumberEl.offsetWidth;
		this.el.countdownNumberEl.classList.add("pop");
		this.deps.audio.playCountdownTick(count === 1);
	}

	private async beginQuestion(index: number) {
		const problem = this.problemsData[index];
		if (!problem) return;

		const currentQuestion = {
			index,
			problem: problem[0],
			imageUrl: problem[4] || "",
			answerType: problem[5],
			choices: problem[5] === "single" || problem[5] === "multiple" ? problem[1] : null,
			shuffleChoices: problem[6]
		};

		await rtdbUpdate(this.sessionRef, {
			status: "question",
			currentQuestionIndex: index,
			currentQuestion,
			currentAnswerKey: null,
			questionStartedAt: rtdbServerTimestamp(),
			locked: false
		});

		this.clearLater(this.questionTimeoutHandle);
		const timeLimit = this.sessionData.timeLimitSeconds || 0;
		if (timeLimit > 0) {
			this.questionTimeoutHandle = this.later(() => this.lockQuestion(), timeLimit * 1000 + 400);
		}

		this.startTimerRefreshLoop();
	}

	private startTimerRefreshLoop() {
		this.clearEvery(this.timerRefreshHandle);
		this.timerRefreshHandle = this.every(() => {
			if (this.sessionData && this.sessionData.status === "question") {
				this.updateQuestionTimerDisplay();
			} else {
				this.clearEvery(this.timerRefreshHandle);
			}
		}, 250);
	}

	private async lockQuestion() {
		if (!this.sessionData || this.sessionData.status !== "question" || this.sessionData.locked) return;
		this.clearLater(this.questionTimeoutHandle);
		this.deps.audio.playLock();
		await rtdbUpdate(this.sessionRef, { locked: true });

		const index = this.sessionData.currentQuestionIndex;
		const answerType = this.problemsData[index][5];
		if (answerType === "descriptive") {
			await rtdbUpdate(this.sessionRef, { status: "grading" });
		} else {
			await this.autoGradeAndShowResults(index);
		}
	}

	// ★ correctFraction(0〜1)と回答時刻から、スピードボーナス込みのスコアを算出する
	private computeScore(correctFraction: number, submittedAt: number, questionStartedAt: number, timeLimitSeconds: number) {
		if (correctFraction <= 0) return 0;
		if (!timeLimitSeconds) return Math.round(BASE_SCORE * correctFraction);
		const elapsedSec = Math.max(0, (submittedAt - questionStartedAt) / 1000);
		const remainingFrac = Math.max(0, Math.min(1, 1 - elapsedSec / timeLimitSeconds));
		return Math.round(BASE_SCORE * correctFraction * (0.5 + 0.5 * remainingFrac));
	}

	private async autoGradeAndShowResults(index: number) {
		const problem = this.problemsData[index];
		const answerType = problem[5];
		const timeLimitSeconds = this.sessionData.timeLimitSeconds || 0;
		const questionStartedAt = this.sessionData.questionStartedAt || 0;

		const answersSnap = await rtdbGet(rtdbRef(rtdb, `liveSessions/${this.bookId}/answers/${index}`));
		const answers = answersSnap.exists() ? answersSnap.val() : {};

		const totalScoresSnap = await rtdbGet(rtdbRef(rtdb, `liveSessions/${this.bookId}/totalScores`));
		const totalScores = totalScoresSnap.exists() ? totalScoresSnap.val() : {};

		const updates: Record<string, any> = {};
		let answerText = "";
		if (answerType === "text") {
			answerText = problem[2].join(" / ");
		} else {
			answerText = problem[1].filter((_: any, i: number) => problem[2].includes(i)).join(" / ");
		}

		Object.entries(answers).forEach(([uid, ans]: [string, any]) => {
			let correctFraction = 0;
			if (answerType === "text") {
				correctFraction = problem[2].includes((ans.raw || "").trim()) ? 1 : 0;
			} else {
				const selected = Array.isArray(ans.raw) ? ans.raw : [];
				const correctIndices = problem[2];
				correctFraction = this.isSameIndexSet(selected, correctIndices) ? 1 : 0;
			}
			const score = this.computeScore(correctFraction, ans.submittedAt || 0, questionStartedAt, timeLimitSeconds);
			updates[`answers/${index}/${uid}/correct`] = correctFraction >= 1;
			updates[`answers/${index}/${uid}/score`] = score;
			updates[`answers/${index}/${uid}/graded`] = true;
			totalScores[uid] = (totalScores[uid] || 0) + score;
		});

		updates["totalScores"] = totalScores;
		updates["currentAnswerKey"] = { answerText, explanation: problem[3] || "" };
		updates["status"] = "results";

		await rtdbUpdate(rtdbRef(rtdb, `liveSessions/${this.bookId}`), updates);
	}

	private openManualGradingModal() {
		const index = this.sessionData.currentQuestionIndex;
		const answers = (this.sessionData.answers && this.sessionData.answers[index]) || {};
		this.manualGradingEntries = Object.entries(answers);
		if (this.manualGradingEntries.length === 0) return;

		this.manualGradingScores = {};
		this.manualGradingEntries.forEach(([uid]) => {
			this.manualGradingScores[uid] = 5; // ★ 初期値は10点満点中5点にしておく(未採点のまま送信されるのを避けるため)
		});
		this.manualGradingCurrentIndex = 0;

		const problem = this.problemsData[index];
		this.el.manualGradingCriteriaText.textContent = problem[8] || "(採点基準は設定されていません)";
		this.el.manualGradingModelAnswerText.textContent = problem[7] || "(模範解答は設定されていません)";

		this.renderManualGradingStep();
		// ★ モーダルを開く前に既にAIの採点が終わっていた場合(一度モーダルを閉じて開き直した場合など)は
		//   最初からバナーを出しておく
		if (this.pendingAiGradingResult && this.pendingAiGradingResultIndex === index) {
			this.showManualGradingAiReadyBanner();
		} else {
			this.hideManualGradingAiReadyBanner();
		}
		this.el.manualGradingModal.classList.remove("hidden");
	}

	private closeManualGradingModal() {
		this.el.manualGradingModal.classList.add("hidden");
	}

	private showManualGradingAiReadyBanner() {
		this.el.manualGradingAiReadyBanner.classList.remove("hidden");
	}

	private hideManualGradingAiReadyBanner() {
		this.el.manualGradingAiReadyBanner.classList.add("hidden");
	}

	private renderManualGradingStep() {
		const [uid, ans] = this.manualGradingEntries[this.manualGradingCurrentIndex];
		const participants = this.sessionData.participants || {};
		const name = (participants[uid] && participants[uid].name) || uid;
		const total = this.manualGradingEntries.length;
		const current = this.manualGradingCurrentIndex + 1;

		this.el.manualGradingProgressText.textContent = `${current} / ${total} 人目`;
		this.el.manualGradingSubmissionName.textContent = name;
		this.el.manualGradingSubmissionText.textContent = ans.raw || "(解答がありません)";

		const score = this.manualGradingScores[uid] !== undefined ? this.manualGradingScores[uid] : 5;
		this.el.manualGradingScoreSlider.value = score;
		this.el.manualGradingScoreValue.textContent = score;

		this.el.manualGradingPrevButton.disabled = this.manualGradingCurrentIndex === 0;
		this.el.manualGradingNextButton.textContent = current === total ? "採点を確定する" : "次へ";
	}

	// ★ direction: -1で前へ、+1で次へ(最後の人の時は確定処理に入る)
	private async stepManualGrading(direction: number) {
		const [uid] = this.manualGradingEntries[this.manualGradingCurrentIndex];
		this.manualGradingScores[uid] = Number(this.el.manualGradingScoreSlider.value);

		const isLast = this.manualGradingCurrentIndex === this.manualGradingEntries.length - 1;
		if (direction > 0 && isLast) {
			await this.finalizeManualGrading();
			return;
		}

		this.manualGradingCurrentIndex = Math.max(0, Math.min(this.manualGradingEntries.length - 1, this.manualGradingCurrentIndex + direction));
		this.renderManualGradingStep();
	}

	private async finalizeManualGrading() {
		this.el.manualGradingNextButton.disabled = true;
		this.el.manualGradingPrevButton.disabled = true;
		try {
			const index = this.sessionData.currentQuestionIndex;
			const problem = this.problemsData[index];
			const scoreMap: Record<string, any> = {};
			this.manualGradingEntries.forEach(([uid]) => {
				scoreMap[uid] = { score: this.manualGradingScores[uid], reason: "主催者による手動採点" };
			});
			await this.finalizeDescriptiveGrading(index, problem, scoreMap);
			// ★ 手動採点を確定したので、同じ問題に対して裏で終わっていたかもしれないAI結果はもう不要
			this.pendingAiGradingResult = null;
			this.pendingAiGradingResultIndex = -1;
			this.closeManualGradingModal();
		} catch (error: any) {
			if (this.disposed) return;
			console.error(error);
			await this.deps.dialog.alert("手動採点の確定に失敗しました。\n" + (error.message || error));
		} finally {
			this.el.manualGradingNextButton.disabled = false;
			this.el.manualGradingPrevButton.disabled = false;
		}
	}

	// ★ 手動採点中にAIの採点が裏で終わった場合、バナーの「AI採点結果を返却」ボタンから呼ばれる。
	//   手動採点は中止し、AIの結果をそのまま採用して確定する
	private async useAiGradingResult() {
		if (!this.pendingAiGradingResult) return;
		const index = this.sessionData.currentQuestionIndex;
		const problem = this.problemsData[index];

		this.el.manualGradingUseAiResultButton.disabled = true;
		try {
			await this.finalizeDescriptiveGrading(index, problem, this.pendingAiGradingResult);
			this.pendingAiGradingResult = null;
			this.pendingAiGradingResultIndex = -1;
			this.closeManualGradingModal();
		} catch (error: any) {
			if (this.disposed) return;
			console.error(error);
			await this.deps.dialog.alert("AI採点結果の返却に失敗しました。\n" + (error.message || error));
		} finally {
			this.el.manualGradingUseAiResultButton.disabled = false;
		}
	}

	private async requestAiGrading() {
		this.el.requestAiGradingButton.disabled = true;
		this.el.requestAiGradingButton.textContent = "採点中...";
		this.el.gradingErrorText.classList.add("hidden");

		const index = this.sessionData.currentQuestionIndex;
		const problem = this.problemsData[index];

		try {
			const answersSnap = await rtdbGet(rtdbRef(rtdb, `liveSessions/${this.bookId}/answers/${index}`));
			const answers = answersSnap.exists() ? answersSnap.val() : {};
			const entries = Object.entries(answers);

			const scoreMap: Record<string, any> = {};
			if (entries.length > 0) {
				const results = await gradeDescriptiveBatch({
					problem: problem[0],
					modelAnswer: problem[7],
					gradingCriteria: problem[8],
					imageUrl: problem[4],
					submissions: entries.map(([uid, ans]: [string, any]) => ({ userId: uid, text: ans.raw || "" }))
				});
				if (this.disposed) return;
				results.forEach(r => {
					scoreMap[r.userId] = { score: r.score, reason: r.reason };
				});
			}

			// ★ 手動採点中(モーダルを開いている間)にAIの結果が返ってきた場合は、
			//   勝手に確定して画面(採点中→結果発表)を切り替えてしまわないよう、一旦保留してバナーで知らせる。
			//   手動採点の進行自体は止めない(裏でAI採点を続けさせたいという要望のため)
			const manualModalOpen = this.el.manualGradingModal && !this.el.manualGradingModal.classList.contains("hidden");
			if (manualModalOpen) {
				this.pendingAiGradingResult = scoreMap;
				this.pendingAiGradingResultIndex = index;
				this.showManualGradingAiReadyBanner();
				this.el.requestAiGradingButton.disabled = false;
				this.el.requestAiGradingButton.textContent = "AIに一括採点を依頼";
				return;
			}

			await this.finalizeDescriptiveGrading(index, problem, scoreMap);
		} catch (error: any) {
			if (this.disposed) return;
			console.error(error);
			this.el.gradingErrorText.textContent = "採点でエラーが発生しました。もう一度試してください。\n" + (error.message || error);
			this.el.gradingErrorText.classList.remove("hidden");
			this.el.requestAiGradingButton.disabled = false;
			this.el.requestAiGradingButton.textContent = "AIに一括採点を依頼";
		}
	}

	private async finalizeDescriptiveGrading(index: number, problem: ProblemTuple, scoreMap: Record<string, any>) {
		const timeLimitSeconds = this.sessionData.timeLimitSeconds || 0;
		const questionStartedAt = this.sessionData.questionStartedAt || 0;

		const answersSnap = await rtdbGet(rtdbRef(rtdb, `liveSessions/${this.bookId}/answers/${index}`));
		const answers = answersSnap.exists() ? answersSnap.val() : {};

		const totalScoresSnap = await rtdbGet(rtdbRef(rtdb, `liveSessions/${this.bookId}/totalScores`));
		const totalScores = totalScoresSnap.exists() ? totalScoresSnap.val() : {};

		if (this.disposed) return;

		const updates: Record<string, any> = {};
		Object.entries(answers).forEach(([uid, ans]: [string, any]) => {
			const aiResult = scoreMap[uid] || { score: 0, reason: "" };
			const correctFraction = Math.max(0, Math.min(10, aiResult.score)) / 10;
			const score = this.computeScore(correctFraction, ans.submittedAt || 0, questionStartedAt, timeLimitSeconds);
			updates[`answers/${index}/${uid}/correct`] = correctFraction >= 0.6;
			updates[`answers/${index}/${uid}/score`] = score;
			updates[`answers/${index}/${uid}/graded`] = true;
			updates[`answers/${index}/${uid}/aiScore`] = aiResult.score;
			updates[`answers/${index}/${uid}/aiReason`] = aiResult.reason;
			totalScores[uid] = (totalScores[uid] || 0) + score;
		});

		updates["totalScores"] = totalScores;
		updates["currentAnswerKey"] = { answerText: problem[7], explanation: problem[3] || "" };
		updates["status"] = "results";

		await rtdbUpdate(rtdbRef(rtdb, `liveSessions/${this.bookId}`), updates);
	}

	private isSameIndexSet(a: number[], b: number[]) {
		if (a.length !== b.length) return false;
		const sortedA = [...a].sort((x, y) => x - y);
		const sortedB = [...b].sort((x, y) => x - y);
		return sortedA.every((value, i) => value === sortedB[i]);
	}

	private handleNextButton() {
		const index = this.sessionData.currentQuestionIndex;
		const isLast = index >= this.problemsData.length - 1;
		if (isLast) {
			// ★ status を "finished" にした時点で、募集中の判定(appScript.js側)は自動的に外れる
			rtdbUpdate(this.sessionRef, { status: "finished" });
			this.bumpBookUpdatedAt();
			this.makeBookPublic();
			this.markParticipantsAsSolved();
			this.grantSpecialLivePrize();
		} else {
			this.el.nextQuestionButton.disabled = true;
			this.beginQuestion(index + 1).finally(() => {
				this.el.nextQuestionButton.disabled = false;
			});
		}
	}

	// ★ 「募集中/開始済み」表示が消えるタイミング(結果発表・中止)で、問題集の更新日時を今にしておく
	private bumpBookUpdatedAt() {
		updateDoc(doc(db, "ProblemPosting", "books", "data", this.bookId), { updatedAt: serverTimestamp() })
			.catch(error => console.error("更新日時の更新に失敗しました:", error));
	}

	// ★ ライブが終了(結果発表画面に到達)したら、この問題集の非公開設定を解除する(主催者側で自動的に公開する)
	private makeBookPublic() {
		updateDoc(doc(db, "ProblemPosting", "books", "data", this.bookId), { isPrivate: false })
			.catch(error => console.error("公開設定の更新に失敗しました:", error));
	}

	// ★ 最終結果発表まで到達したら、参加者全員を「解いた人」に追加する(通常の解答モードと同様)
	private markParticipantsAsSolved() {
		const participantIds = Object.keys(this.sessionData.participants || {});
		if (participantIds.length === 0) return;
		updateDoc(doc(db, "ProblemPosting", "books", "data", this.bookId), { solvedBy: arrayUnion(...participantIds) })
			.catch(error => console.error("解答済み記録の更新に失敗しました:", error));
	}

	// ★ スペシャルライブなら、最終順位1位の参加者(0点は対象外)に景品を付与する。
	//   景品の実体は、Firestoreのユーザーデータに「景品の付与日時(タイムスタンプ)」を持たせるだけ。
	//   付与日時からPRIZE_DURATION_MS以内であれば、名前が管理者と同じように光る(ただしアニメーションは半分の速度)。
	//   (虹色の判定は features/live/userInfo.ts)
	private grantSpecialLivePrize() {
		if (!this.sessionData.isSpecial) return;

		const ranking = this.board.buildRanking(); // 0点の参加者は既に除外済み
		const winner = ranking[0];
		if (!winner) return; // 0点でない参加者がいなければ、誰にも付与しない

		setDoc(doc(db, "users_random", winner.uid), { prizeGrantedAt: serverTimestamp() }, { merge: true })
			.catch(error => console.error("スペシャルライブの景品付与に失敗しました:", error));
	}

	// ★ 「中止」= 途中経過を見せず、その場でブチッと終わらせる。待機中でも進行中でも同じ動作・同じ文言に統一
	private async cancelRecruitment(triggerButton?: HTMLButtonElement) {
		const button = triggerButton || this.el.cancelRecruitmentButton;
		if (!(await this.deps.dialog.confirm("ライブを中止しますか？", { danger: true, okText: "中止する" }))) return;
		button.disabled = true;
		try {
			await rtdbUpdate(this.sessionRef, { status: "cancelled" });
			this.bumpBookUpdatedAt();
			this.goHome();
		} catch (error) {
			console.error(error);
			this.deps.dialog.alert("募集の中止に失敗しました。");
			button.disabled = false;
		}
	}

	private finishAndGoHome() {
		this.goHome();
	}

	// ★ 結果発表後、主催者が「ライブを終了する」を押したときの確認〜セッション終了処理。
	//   status を "ended" にすることで、参加者側は「ホストがライブを終了しました。」の専用画面に切り替わる。
	private async handleEndLiveClick() {
		if (!(await this.deps.dialog.confirm("ライブを終了しますか？", { okText: "終了する" }))) return;
		this.el.finishedHomeButton.disabled = true;
		try {
			await rtdbUpdate(this.sessionRef, { status: "ended" });
		} catch (error) {
			console.error("ライブの終了処理に失敗しました:", error);
		}
		this.finishAndGoHome();
	}
}
