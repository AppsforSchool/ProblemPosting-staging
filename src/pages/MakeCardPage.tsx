import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { createIdSource } from '../features/editor/bookDraft'
import {
	applyDeckBackupSnapshot,
	applyImportedDeckJson,
	checkImportedDeckJson,
	collectDeckBackupSnapshot,
	exportDeckData,
	initialDeckForm,
	newCardDraft,
	validateCards,
	type CardDraft,
	type DeckFormState,
} from '../features/editor/cardDraft'
import { DeckEditorForm } from '../features/editor/DeckEditorForm'
import { clearBackup, loadBackup, saveBackup, useDraftBackupScheduler } from '../features/editor/draftBackup'
import { downloadJsonFile, safeFileName } from '../features/editor/jsonFile'
import { addDoc, collection, db, doc, serverTimestamp, setDoc } from '../firebase'
import { runFirestoreDiagnostics } from '../lib/diag'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished, sendPushToAllOthers, startPush } from '../lib/push'
import { useDialog } from '../ui/DialogProvider'

// ★ 暗記カードの作成（既存の makeCard.html + makeCardScript.js）。ルートは #/cards/new。
//   ・共通の枠（AppFrame）は、ない。入力フォームは、編集（3c-④）と共用する（features/editor/DeckEditorForm）。
//   ・作業中の入力は、localStorage に自動保存（cardDeckBackup_create）。次に開くと、復元するか聞く。作成に成功すると消す。
//   ・作成：cards/data に addDoc を1回（カードは、文書の中の cards 配列。問題集と違い、サブコレクション・writeBatch は使わない）。
//     公開で作ったときだけ、全員（自分以外）に通知。
//   ・このページはユーザー文書を読まない（計測レポートも、管理者でないものとして扱う＝既存と同じ）。

const BACKUP_KEY = 'cardDeckBackup_create'

export default function MakeCardPage() {
	const { userId } = useAuth()
	const myUserId = userId ?? ''
	const dialog = useDialog()
	const navigate = useNavigate()
	const stage = useLoadingStage('ユーザー情報を確認しています｡', 70)
	const { setStage } = stage

	const ids = useRef(createIdSource())
	const [form, setForm] = useState<DeckFormState>(() => initialDeckForm(ids.current))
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
		perfNotifyReportAvailable({ isAdmin: false, page: 'makeCard.html（暗記カードの作成）', diagnostics: () => runFirestoreDiagnostics(myUserId) })
	}, [myUserId, setStage])

	// ---- 下書き（既存の checkForBackup / 自動保存） ----
	const backupChecked = useRef(false)
	useEffect(() => {
		if (backupChecked.current) return // 開発時の二重実行で、確認が2回出ないようにする
		backupChecked.current = true
		void (async () => {
			const data = loadBackup(BACKUP_KEY)
			if (!data) return
			if (await dialog.confirm('前回の作業データが残っています。復元しますか？')) {
				// 形が違うカードで例外になる箇所は、状態を変える前に済ませる（applyDeckBackupSnapshot の中）
				setForm(applyDeckBackupSnapshot(formRef.current, data, ids.current))
			} else {
				clearBackup(BACKUP_KEY)
			}
		})()
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	// 入力欄の input / change のたびに、800ミリ秒後に、そのときの最新の内容を保存する
	useDraftBackupScheduler(containerRef, () => saveBackup(BACKUP_KEY, collectDeckBackupSnapshot(formRef.current)))

	// ---- カードの追加・削除・更新（既存の addCardBlock / renumberCards） ----
	const updateCard = (uid: number, patch: Partial<CardDraft>) =>
		setForm((cur) => ({ ...cur, cards: cur.cards.map((c) => (c.uid === uid ? { ...c, ...patch } : c)) }))
	const removeCard = (uid: number) => setForm((cur) => ({ ...cur, cards: cur.cards.filter((c) => c.uid !== uid) }))
	const addCard = () => setForm((cur) => ({ ...cur, cards: [...cur.cards, newCardDraft(ids.current)] }))

	// ---- JSONの書き出し・読み込み（既存の handleExportJson / handleImportJsonFile / applyImportedDeckJson） ----
	const handleExportJson = () => {
		const data = exportDeckData(formRef.current)
		downloadJsonFile(data, safeFileName(data.title, 'card-deck'))
	}

	const handleImportJsonFile = (file: File | undefined, input: HTMLInputElement) => {
		if (!file) return
		const reader = new FileReader()
		reader.onload = async (e) => {
			try {
				const data = JSON.parse(String(e.target?.result ?? ''))
				await importDeckJson(data)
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
	const importDeckJson = async (data: any) => {
		const checked = checkImportedDeckJson(data)
		if ('error' in checked) {
			await dialog.alert(checked.error)
			return
		}
		const isConfirmed = await dialog.confirm(`${checked.count}枚を読み込みます。現在入力中のカードはすべて置き換えられますがよろしいですか？`)
		if (!isConfirmed) return

		const next = applyImportedDeckJson(formRef.current, data, ids.current)
		formRef.current = next
		setForm(next)
		saveBackup(BACKUP_KEY, collectDeckBackupSnapshot(next)) // 既存の saveBackupNow()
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
		const allowFlip = f.allowFlip
		const isPrivate = f.isPrivate

		const validated = validateCards(f.cards)
		if ('error' in validated) {
			await dialog.alert(validated.error)
			return
		}
		const cardsPayload = validated.payload

		if (!myUserId) {
			await dialog.alert('ユーザー情報を確認しています。少し待ってからもう一度お試しください。')
			return
		}

		setSubmitting(true)
		setOverlayHidden(false)
		setStage('暗記カードを保存しています｡', 50, 95)

		try {
			const deckRef = await addDoc(collection(db, 'ProblemPosting', 'cards', 'data'), {
				title,
				description,
				subjectId,
				gradeId,
				madeBy: myUserId,
				allowFlip,
				isPrivate,
				cardCount: cardsPayload.length,
				cards: cardsPayload,
				createdAt: serverTimestamp(),
				updatedAt: serverTimestamp(),
			})

			// ★ 公開で作成された場合のみ、他のユーザーに通知する(非公開なら送らない)。結果は待たない
			//   ※ url は旧URLの形のまま（public/ のリダイレクトが、新しいルートに変換する）
			if (!isPrivate) {
				void sendPushToAllOthers(db, {
					senderId: myUserId,
					title: '新しい暗記カードが公開されました',
					body: `「${title}」が公開されました。`,
					url: `./answerCard.html?id=${deckRef.id}`,
					topic: `card-published-${deckRef.id}`,
				})
			}

			await dialog.alert('暗記カードを作成しました！')
			clearBackup(BACKUP_KEY)
			navigate('/cards') // 既存は ./app.html#cards（暗記カードの一覧）
		} catch (error) {
			console.error(error)
			await dialog.alert('作成に失敗しました。\n' + error)
			setSubmitting(false)
			setOverlayHidden(true)
		}
	}

	return (
		<PageShell name="makeCard">
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall={!initialLoadDone} />

			<header id="app-header">
				<div id="title-area">
					<a
						href="#/books"
						id="back-button"
						aria-label="一覧に戻る"
						onClick={(e) => {
							e.preventDefault()
							navigate('/books') // 既存は ./app.html（問題集の一覧。暗記カードの一覧ではない）
						}}
					>
						&larr;
					</a>
					<p id="header-title">暗記カードを作成</p>
				</div>
			</header>

			<main>
				<DeckEditorForm
					mode="make"
					containerRef={containerRef}
					form={form}
					setForm={setForm}
					ids={ids.current}
					updateCard={updateCard}
					removeCard={removeCard}
					addCard={addCard}
					jsonInputRef={jsonInputRef}
					onImportJsonFile={handleImportJsonFile}
					onExportJson={handleExportJson}
					busy={submitting}
					onSubmit={handleSubmit}
				/>
			</main>
		</PageShell>
	)
}
