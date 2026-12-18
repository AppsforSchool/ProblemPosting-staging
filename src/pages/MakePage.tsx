import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import {
	collectProblemForExport,
	createIdSource,
	newProblemDraft,
	problemFromPrefill,
	validateProblems,
	type ExportedProblem,
	type ProblemDraft,
} from '../features/editor/bookDraft'
import { GRADE_OPTIONS, normalizeSelectValue, SUBJECT_OPTIONS } from '../features/editor/constants'
import { clearBackup, loadBackup, saveBackup, useDraftBackupScheduler } from '../features/editor/draftBackup'
import { downloadJsonFile, safeFileName } from '../features/editor/jsonFile'
import { ProblemCard } from '../features/editor/ProblemCard'
import { addDoc, collection, db, doc, serverTimestamp, setDoc, writeBatch } from '../firebase'
import { runFirestoreDiagnostics } from '../lib/diag'
import { uploadImageToImgbb } from '../lib/imageUpload'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished, sendPushToAllOthers, startPush } from '../lib/push'
import { useDialog } from '../ui/DialogProvider'

// ★ 問題集の作成（既存の make.html + makeScript.js）。ルートは #/books/new。
//   ・共通の枠（ドロワー・プロフィールなど）は、ない（AppFrame は使わない）。
//   ・作業中の入力は、localStorage に自動保存（problemBookBackup_create）。次に開くと、復元するか聞く。作成に成功すると消す。
//   ・作成：books/data に addDoc → writeBatch で problems を書く。公開で作ったときだけ、全員（自分以外）に通知。
//   ・このページはユーザー文書を読まない（計測レポートも、管理者でないものとして扱う＝既存と同じ）。

const BACKUP_KEY = 'problemBookBackup_create'

interface MakeForm {
	title: string
	description: string
	subjectId: string
	gradeId: string
	shuffleProblems: boolean
	isPrivate: boolean
	problems: ProblemDraft[]
}

/** 下書きの形（既存の collectBackupSnapshot）。タイトル・説明・教科・学年は、入力のまま（trimしない）、問題は trim 済み。 */
function collectBackupSnapshot(f: MakeForm) {
	return {
		title: f.title,
		description: f.description,
		subjectId: f.subjectId,
		gradeId: f.gradeId,
		shuffleProblems: f.shuffleProblems,
		isPrivate: f.isPrivate,
		problems: f.problems.map(collectProblemForExport),
	}
}

export default function MakePage() {
	const { userId } = useAuth()
	const myUserId = userId ?? ''
	const dialog = useDialog()
	const navigate = useNavigate()
	const stage = useLoadingStage('ユーザー情報を確認しています｡', 70)
	const { setStage } = stage

	const ids = useRef(createIdSource())
	const [form, setForm] = useState<MakeForm>(() => ({
		title: '',
		description: '',
		subjectId: '0',
		gradeId: '0',
		shuffleProblems: false,
		isPrivate: false,
		problems: [newProblemDraft(ids.current)], // 最初は1問分の入力欄を用意しておく
	}))
	const formRef = useRef(form)
	formRef.current = form

	const [overlayHidden, setOverlayHidden] = useState(false)
	const [initialLoadDone, setInitialLoadDone] = useState(false)
	const [submitting, setSubmitting] = useState(false)

	const containerRef = useRef<HTMLDivElement>(null)
	const jsonInputRef = useRef<HTMLInputElement>(null)

	// ---- 読み込み（既存の onAuthStateChanged の、ログイン済みのときの中身）。ユーザー文書は読まない ----
	useEffect(() => {
		if (!myUserId) return
		perfMark('DOMContentLoaded（DOM構築完了まで）')
		setStage('ユーザー情報を確認しています｡', 70)
		// ★ 最終アクセス日時の更新。優先度が低いので、他の読み込みを妨げないよう、待たずに投げっぱなしにする
		setDoc(doc(db, 'users_random', myUserId), { lastOpenedAt: serverTimestamp() }, { merge: true }).catch((error) =>
			console.error('最終アクセス日時の更新エラー:', error),
		)
		// ★ プッシュ通知の初期化（失敗してもページの表示には影響させない。結果は待たない）
		startPush(myUserId)
		perfMark('ログイン状態の確定（Firebase Auth）')
		// ---- 読み込み完了（既存の finishLoading。ユーザー文書を読まないので、計測レポートは出さない） ----
		setStage('読み込みが完了しました｡', 100)
		setOverlayHidden(true)
		setInitialLoadDone(true)
		perfMark('オーバーレイを閉じて表示')
		notifyPageLoadFinished()
		perfNotifyReportAvailable({ isAdmin: false, page: 'make.html（問題集の作成）', diagnostics: () => runFirestoreDiagnostics(myUserId) })
	}, [myUserId, setStage])

	// ---- 下書き（既存の checkForBackup / applyBackupSnapshot / 自動保存） ----
	const backupChecked = useRef(false)
	useEffect(() => {
		if (backupChecked.current) return // 開発時の二重実行で、確認が2回出ないようにする
		backupChecked.current = true
		void (async () => {
			const data = loadBackup(BACKUP_KEY)
			if (!data) return
			if (await dialog.confirm('前回の作業データが残っています。復元しますか？')) {
				applyBackupSnapshot(data)
			} else {
				clearBackup(BACKUP_KEY)
			}
		})()
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const applyBackupSnapshot = (data: any) => {
		if (!data) return
		// 問題の作成（形が違うと例外になる箇所は、既存と同じ）は、状態を変える前に済ませる
		const problems = Array.isArray(data.problems) ? data.problems : []
		const built: ProblemDraft[] | null = problems.length > 0 ? problems.map((p: unknown) => problemFromPrefill(p, ids.current)) : null
		setForm((cur) => {
			const next: MakeForm = { ...cur }
			if (typeof data.title === 'string') next.title = data.title
			if (typeof data.description === 'string') next.description = data.description
			if (data.subjectId !== undefined) next.subjectId = normalizeSelectValue(data.subjectId, SUBJECT_OPTIONS)
			if (data.gradeId !== undefined) next.gradeId = normalizeSelectValue(data.gradeId, GRADE_OPTIONS)
			if (data.shuffleProblems !== undefined) next.shuffleProblems = !!data.shuffleProblems
			next.isPrivate = !!data.isPrivate
			if (built) next.problems = built
			return next
		})
	}

	// 入力欄の input / change のたびに、800ミリ秒後に、そのときの最新の内容を保存する
	useDraftBackupScheduler(containerRef, () => saveBackup(BACKUP_KEY, collectBackupSnapshot(formRef.current)))

	// ---- 問題の追加・削除・更新（既存の addProblemBlock / renumberProblems） ----
	const updateProblem = (uid: number, updater: (p: ProblemDraft) => ProblemDraft) =>
		setForm((cur) => ({ ...cur, problems: cur.problems.map((p) => (p.uid === uid ? updater(p) : p)) }))
	const removeProblem = (uid: number) => setForm((cur) => ({ ...cur, problems: cur.problems.filter((p) => p.uid !== uid) }))
	const addProblem = () => setForm((cur) => ({ ...cur, problems: [...cur.problems, newProblemDraft(ids.current)] }))

	// ---- JSONの書き出し・読み込み（既存の handleExportJson / handleImportJsonFile / applyImportedBookJson） ----
	const handleExportJson = () => {
		const f = formRef.current
		const data = {
			title: f.title.trim(),
			description: f.description.trim(),
			subjectId: Number(f.subjectId) || 0,
			gradeId: Number(f.gradeId) || 0,
			shuffleProblems: f.shuffleProblems,
			problems: f.problems.map(collectProblemForExport) as ExportedProblem[],
		}
		downloadJsonFile(data, safeFileName(data.title, 'problem-book'))
	}

	const handleImportJsonFile = (file: File | undefined, input: HTMLInputElement) => {
		if (!file) return
		const reader = new FileReader()
		reader.onload = async (e) => {
			try {
				const data = JSON.parse(String(e.target?.result ?? ''))
				await applyImportedBookJson(data)
			} catch (error) {
				console.error(error)
				await dialog.alert('JSONの読み込みに失敗しました。ファイルの形式を確認してください。\n' + error)
			}
		}
		reader.readAsText(file)
		// 同じファイルを連続で選択してもchangeイベントが発火するようにリセット
		input.value = ''
	}

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const applyImportedBookJson = async (data: any) => {
		if (!data || typeof data !== 'object') {
			await dialog.alert('JSONの形式が正しくありません。')
			return
		}
		const problems = Array.isArray(data.problems) ? data.problems : []
		if (problems.length === 0) {
			await dialog.alert('problems配列が見つからないか、中身が空です。')
			return
		}
		const isConfirmed = await dialog.confirm(`${problems.length}問を読み込みます。現在入力中の問題はすべて置き換えられますがよろしいですか？`)
		if (!isConfirmed) return

		const built: ProblemDraft[] = problems.map((p: unknown) => problemFromPrefill(p, ids.current))
		if (built.length === 0) built.push(newProblemDraft(ids.current))
		const cur = formRef.current
		const next: MakeForm = { ...cur, problems: built }
		if (typeof data.title === 'string') next.title = data.title
		if (typeof data.description === 'string') next.description = data.description
		if (data.subjectId !== undefined) next.subjectId = normalizeSelectValue(Number(data.subjectId) || 0, SUBJECT_OPTIONS)
		if (data.gradeId !== undefined) next.gradeId = normalizeSelectValue(Number(data.gradeId) || 0, GRADE_OPTIONS)
		if (data.shuffleProblems !== undefined) next.shuffleProblems = !!data.shuffleProblems
		formRef.current = next
		setForm(next)
		saveBackup(BACKUP_KEY, collectBackupSnapshot(next)) // 既存の saveBackupNow()
	}

	// ---- 作成（既存の handleSubmit） ----
	const handleSubmit = async () => {
		const f = formRef.current
		const title = f.title.trim()
		if (!title) {
			await dialog.alert('タイトルを入力してください。')
			return
		}

		const description = f.description.trim()
		const subjectId = Number(f.subjectId)
		const gradeId = Number(f.gradeId)
		const shuffleProblems = f.shuffleProblems
		const isPrivate = f.isPrivate

		if (f.problems.length === 0) {
			await dialog.alert('問題を1問以上追加してください。')
			return
		}

		const validated = validateProblems(f.problems)
		if ('error' in validated) {
			await dialog.alert(validated.error)
			return
		}
		const problemsPayload = validated.payload

		if (!myUserId) {
			await dialog.alert('ユーザー情報を確認しています。少し待ってからもう一度お試しください。')
			return
		}

		setSubmitting(true)
		setOverlayHidden(false)
		setStage('問題集を保存しています｡', 10, 80)

		try {
			const imageCount = problemsPayload.filter((p) => p.imageFile).length
			if (imageCount > 0) {
				let uploadedCount = 0
				for (const p of problemsPayload) {
					if (p.imageFile) {
						uploadedCount++
						setStage(`画像をアップロードしています (${uploadedCount}/${imageCount})｡`, 10 + (uploadedCount / imageCount) * 70)
						p.imageUrl = await uploadImageToImgbb(p.imageFile)
					} else {
						p.imageUrl = ''
					}
				}
				setStage('問題集を保存しています｡', 85, 98)
			} else {
				problemsPayload.forEach((p) => {
					p.imageUrl = ''
				})
			}

			const bookRef = await addDoc(collection(db, 'ProblemPosting', 'books', 'data'), {
				title,
				description,
				subjectId,
				gradeId,
				madeBy: myUserId,
				problemCount: problemsPayload.length,
				shuffleProblems,
				isPrivate,
				createdAt: serverTimestamp(),
				updatedAt: serverTimestamp(),
			})

			const batch = writeBatch(db)
			problemsPayload.forEach((p, index) => {
				const problemRef = doc(collection(bookRef, 'problems'))
				batch.set(problemRef, {
					no: index + 1,
					problem: p.problem,
					choices: p.choices,
					answer: p.answer,
					answerType: p.answerType,
					modelAnswer: p.modelAnswer,
					gradingCriteria: p.gradingCriteria,
					shuffleChoices: p.shuffleChoices,
					explanation: p.explanation,
					imageUrl: p.imageUrl,
				})
			})
			await batch.commit()

			// ★ 公開で作成された場合のみ、他のユーザーに通知する(非公開なら送らない)。結果は待たない
			//   ※ url は旧URLの形のまま（public/ のリダイレクトが、新しいルートに変換する）
			if (!isPrivate) {
				void sendPushToAllOthers(db, {
					senderId: myUserId,
					title: '新しい問題集が公開されました',
					body: `「${title}」が公開されました。`,
					url: `./answer.html?id=${bookRef.id}`,
					topic: `book-published-${bookRef.id}`,
				})
			}

			await dialog.alert('問題集を作成しました！')
			clearBackup(BACKUP_KEY)
			navigate('/books') // 既存は ./app.html（問題集の一覧）
		} catch (error) {
			console.error(error)
			await dialog.alert('作成に失敗しました。\n' + error)
			setSubmitting(false)
			setOverlayHidden(true)
		}
	}

	return (
		<PageShell name="make">
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall={!initialLoadDone} />

			<header id="app-header">
				<div id="title-area">
					<a
						href="#/books"
						id="back-button"
						aria-label="一覧に戻る"
						onClick={(e) => {
							e.preventDefault()
							navigate('/books') // 既存は ./app.html
						}}
					>
						&larr;
					</a>
					<p id="header-title">問題集を作成</p>
				</div>
			</header>

			<main>
				<div className="make-container" ref={containerRef}>
					<section className="make-section">
						<p className="make-section-title">基本情報</p>

						<label className="make-label" htmlFor="book-title-input">
							タイトル
						</label>
						<input
							type="text"
							id="book-title-input"
							placeholder="例: 近世の日本"
							maxLength={60}
							value={form.title}
							onChange={(e) => setForm((cur) => ({ ...cur, title: e.target.value }))}
						/>

						<label className="make-label" htmlFor="book-description-input">
							説明
						</label>
						<textarea
							id="book-description-input"
							placeholder="どんな問題集か説明を書きましょう"
							maxLength={200}
							value={form.description}
							onChange={(e) => setForm((cur) => ({ ...cur, description: e.target.value }))}
						></textarea>

						<div className="make-inline-fields">
							<div className="make-inline-field">
								<label className="make-label" htmlFor="book-subject-select">
									教科
								</label>
								<select
									id="book-subject-select"
									value={form.subjectId}
									onChange={(e) => setForm((cur) => ({ ...cur, subjectId: e.target.value }))}
								>
									{SUBJECT_OPTIONS.map((o) => (
										<option key={o.value} value={o.value}>
											{o.label}
										</option>
									))}
								</select>
							</div>
							<div className="make-inline-field">
								<label className="make-label" htmlFor="book-grade-select">
									学年
								</label>
								<select
									id="book-grade-select"
									value={form.gradeId}
									onChange={(e) => setForm((cur) => ({ ...cur, gradeId: e.target.value }))}
								>
									{GRADE_OPTIONS.map((o) => (
										<option key={o.value} value={o.value}>
											{o.label}
										</option>
									))}
								</select>
							</div>
						</div>

						<label className="shuffle-choices-option">
							<input
								type="checkbox"
								id="book-shuffle-problems-checkbox"
								checked={form.shuffleProblems}
								onChange={(e) => setForm((cur) => ({ ...cur, shuffleProblems: e.target.checked }))}
							/>
							<span>問題の出題順のシャッフルを許可する</span>
						</label>

						<label className="make-label">公開設定</label>
						<div className="answer-type-selector">
							<label className="answer-type-option">
								<input
									type="radio"
									className="book-visibility-radio"
									name="book-visibility"
									value="public"
									checked={!form.isPrivate}
									onChange={() => setForm((cur) => ({ ...cur, isPrivate: false }))}
								/>
								<span>公開</span>
							</label>
							<label className="answer-type-option">
								<input
									type="radio"
									className="book-visibility-radio"
									name="book-visibility"
									value="private"
									checked={form.isPrivate}
									onChange={() => setForm((cur) => ({ ...cur, isPrivate: true }))}
								/>
								<span>非公開</span>
							</label>
						</div>
					</section>

					<section className="make-section">
						<div className="make-section-header">
							<p className="make-section-title">問題</p>
							<div className="import-export-buttons">
								<button id="import-json-button" type="button" className="io-button" onClick={() => jsonInputRef.current?.click()}>
									JSON読込
								</button>
								<button id="export-json-button" type="button" className="io-button" onClick={handleExportJson}>
									JSON書出
								</button>
								<a
									id="ai-prompt-download-link"
									className="io-button"
									href={`${import.meta.env.BASE_URL}prompts/book-prompt.md`}
									download="book-prompt.md"
								>
									AI用プロンプト
								</a>
							</div>
						</div>
						<p className="io-hint">
							「AI用プロンプト」をダウンロードしてAIに添付すると、AIに問題を作成してもらいやすくなります。できあがったJSONを「JSON読込」で読み込んだり、入力中の内容を「JSON書出」で書き出せます。
						</p>
						<input
							ref={jsonInputRef}
							type="file"
							id="import-json-file-input"
							accept="application/json,.json"
							className="hidden"
							onChange={(e) => handleImportJsonFile(e.target.files?.[0], e.target)}
						/>

						<div id="problems-list">
							{form.problems.map((p, index) => (
								<ProblemCard key={p.uid} index={index} problem={p} ids={ids.current} update={updateProblem} remove={removeProblem} />
							))}
						</div>

						<button id="add-problem-button" type="button" className="add-button" onClick={addProblem}>
							＋ 問題を追加
						</button>
					</section>

					<button id="submit-button" type="button" className="submit-button" disabled={submitting} onClick={handleSubmit}>
						この内容で作成する
					</button>
				</div>
			</main>
		</PageShell>
	)
}
