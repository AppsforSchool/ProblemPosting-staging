import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { createIdSource } from '../features/editor/bookDraft'
import {
	applyDeckBackupSnapshot,
	applyImportedDeckJson,
	cardFromPrefill,
	checkImportedDeckJson,
	collectDeckBackupSnapshot,
	exportDeckData,
	initialDeckForm,
	newCardDraft,
	validateCards,
	type CardDraft,
	type DeckFormState,
} from '../features/editor/cardDraft'
import { GRADE_OPTIONS, normalizeSelectValue, SUBJECT_OPTIONS } from '../features/editor/constants'
import { DeckEditorForm } from '../features/editor/DeckEditorForm'
import { clearBackup, loadBackup, saveBackup, useDraftBackupScheduler } from '../features/editor/draftBackup'
import { downloadJsonFile, safeFileName } from '../features/editor/jsonFile'
import { db, deleteDoc, doc, getDoc, hedged, serverTimestamp, setDoc, updateDoc } from '../firebase'
import { runFirestoreDiagnostics } from '../lib/diag'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished, sendPushToAllOthers, startPush } from '../lib/push'
import { useDialog } from '../ui/DialogProvider'

// ★ 暗記カードの編集・削除（既存の editCard.html + editCardScript.js）。ルートは #/cards/<ID>/edit。
//   ・共通の枠（AppFrame）は、ない。入力フォームは、作成（MakeCardPage）と共用（features/editor/DeckEditorForm）。
//   ・作成者本人か管理者だけが編集できる。それ以外は、全面に「編集できません」を出す。
//   ・一度公開した暗記カードは、非公開に戻せない（管理者は戻せる）。
//   ・更新：updateDoc を1回（カードは、文書の中の cards 配列。問題集と違い、writeBatch は使わない）。
//     非公開→公開に変わったときだけ、全員（自分以外）に通知。削除：deleteDoc を1回。
//   ・下書きは、暗記カードごと（cardDeckBackup_edit_<ID>）。
//
//   ★ 既存からの、ユーザーの指示による変更・修正（MIGRATION.md「挙動の変更点」）：
//     1. 公開の固定を、問題集の編集に合わせる（既存は、管理者も非公開に戻せなかった）
//     2. 読み込みに失敗したとき、読み込み画面が止まったままにならない（アラートのあと、一覧へ戻る）

export default function EditCardPage() {
	const { id: deckId = '' } = useParams()
	const { userId } = useAuth()
	const myUserId = userId ?? ''
	const dialog = useDialog()
	const navigate = useNavigate()
	const stage = useLoadingStage('読み込んでいます｡', 0)
	const { setStage, createReadTracker } = stage

	const ids = useRef(createIdSource())
	// ★ 読み込みが終わるまでは、カードは0枚（既存の editCard.html は、#cards-list が空で始まる。作成と違い、空のカードを用意しない）
	const [form, setForm] = useState<DeckFormState>(() => ({ ...initialDeckForm(ids.current), cards: [] }))
	const formRef = useRef(form)
	formRef.current = form

	const [overlayHidden, setOverlayHidden] = useState(false)
	const [initialLoadDone, setInitialLoadDone] = useState(false)
	const [noPermission, setNoPermission] = useState(false)
	const [busy, setBusy] = useState(false)
	// 読み込みのあとに決まる値（既存の meIsAdmin / wasAlreadyPublic）。下書きの保存など、あとから参照するので、refにも持つ
	const [meIsAdmin, setMeIsAdmin] = useState(false)
	const [wasAlreadyPublic, setWasAlreadyPublic] = useState(false)
	const meta = useRef({ isAdmin: false, wasPublic: false })

	const containerRef = useRef<HTMLDivElement>(null)
	const jsonInputRef = useRef<HTMLInputElement>(null)
	const backupKey = `cardDeckBackup_edit_${deckId}`

	const snapshot = (f: DeckFormState) => collectDeckBackupSnapshot(f, { includeMadeBy: meta.current.isAdmin })

	// ★ 最終アクセス日時の更新（既存の updateLastChecked）。優先度が低いので、待たずに投げっぱなしにする
	const updateLastChecked = () => {
		setDoc(doc(db, 'users_random', myUserId), { lastOpenedAt: serverTimestamp() }, { merge: true }).catch((error) =>
			console.error('最終アクセス日時の更新エラー:', error),
		)
	}

	// ---- 読み込み（既存の onAuthStateChanged の、ログイン済みのときの中身 + loadDeckData） ----
	useEffect(() => {
		if (!myUserId || !deckId) return
		let cancelled = false
		perfMark('DOMContentLoaded（DOM構築完了まで）')

		void (async () => {
			perfMark('ログイン状態の確定（Firebase Auth）')
			// ★ プッシュ通知の初期化（失敗しても、編集画面の表示には影響させない。結果は待たない）
			startPush(myUserId)

			try {
				// ★ 自分のユーザー情報と暗記カードは互いに依存しない（権限の判定は取得後に行う）ので、同時に発行する
				setStage('ユーザー情報・暗記カードを読み込んでいます｡', 15, 80)
				const trackRead = createReadTracker(2, 15, 80)
				const userSnapshotPromise = trackRead('ユーザー情報', hedged(() => getDoc(doc(db, 'users_random', myUserId))))
				const deckSnapshotPromise = trackRead('暗記カード', hedged(() => getDoc(doc(db, 'ProblemPosting', 'cards', 'data', deckId))))
				// ★ 権限が無くて使われないまま失敗した場合に、「未処理のエラー」として残らないようにしておく
				deckSnapshotPromise.catch(() => {})

				const mySnapshot = await userSnapshotPromise
				if (cancelled) return
				const isAdmin = mySnapshot.exists() ? !!(mySnapshot.data() as Record<string, unknown>).isAdmin : false
				meta.current.isAdmin = isAdmin
				setMeIsAdmin(isAdmin)
				perfMark('自分のユーザー情報の取得（Firestore）')

				// ---- 暗記カードの読み込み（既存の loadDeckData） ----
				setStage('暗記カードの情報を読み込んでいます｡', 55, 95)
				const deckSnap = await deckSnapshotPromise
				if (cancelled) return
				perfMark('暗記カードの到着待ち（Firestore）')

				if (!deckSnap.exists()) {
					await dialog.alert('暗記カードが見つかりません。')
					if (cancelled) return
					navigate('/cards')
					updateLastChecked() // 既存は、画面を移したあとも、loadDeckData の後ろの updateLastChecked() が走る
					return
				}

				const deckData = deckSnap.data() as Record<string, unknown>

				if (deckData.madeBy !== myUserId && !isAdmin) {
					setOverlayHidden(true)
					setNoPermission(true)
				} else {
					const publicBefore = !deckData.isPrivate
					meta.current.wasPublic = publicBefore
					setWasAlreadyPublic(publicBefore)

					const rawCards = (deckData.cards as Array<Record<string, unknown>>) || []
					const cards: CardDraft[] = rawCards.map((c) => cardFromPrefill({ front: c.front || '', back: c.back || '' }, ids.current))
					if (cards.length === 0) cards.push(newCardDraft(ids.current))

					const loadedForm: DeckFormState = {
						title: (deckData.title as string) || '',
						description: (deckData.description as string) || '',
						madeBy: isAdmin ? (deckData.madeBy as string) || '' : '',
						subjectId: normalizeSelectValue(String(deckData.subjectId || 0), SUBJECT_OPTIONS),
						gradeId: normalizeSelectValue(String(deckData.gradeId || 0), GRADE_OPTIONS),
						allowFlip: !!deckData.allowFlip,
						isPrivate: !!deckData.isPrivate,
						cards,
					}
					formRef.current = loadedForm
					setForm(loadedForm)
					perfMark('カードフォームの構築')

					// ---- 読み込み完了（既存の finishLoading。管理者にだけ、計測結果を表示） ----
					setStage('読み込みが完了しました｡', 100)
					setOverlayHidden(true)
					setInitialLoadDone(true)
					perfMark('オーバーレイを閉じて表示')
					notifyPageLoadFinished()
					perfNotifyReportAvailable({ isAdmin, page: 'editCard.html（暗記カードの編集）', diagnostics: () => runFirestoreDiagnostics(myUserId) })

					// ★ 前回の作業データが残っていれば復元するか確認する（この暗記カード専用のバックアップ枠）。待たない
					void checkForBackup()
				}
				if (cancelled) return
				updateLastChecked() // 既存は、権限がない場合も含めて、loadDeckData のあとに必ず呼ぶ
			} catch (error) {
				console.error(error)
				if (cancelled) return
				await dialog.alert('暗記カードの読み込みに失敗しました。\n' + error)
				// ★ 既存は、アラートだけで、読み込み画面が止まったままだった（指示による修正）。
				//   空の入力欄を出すと、保存で、既存の暗記カードを空で上書きしてしまうため、一覧へ戻る【仮】
				if (cancelled) return
				navigate('/cards')
				updateLastChecked()
			}
		})()
		return () => {
			cancelled = true
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [myUserId, deckId])

	// ---- 下書き（既存の checkForBackup / 自動保存） ----
	const checkForBackup = async () => {
		const data = loadBackup(backupKey)
		if (!data) return
		if (await dialog.confirm('前回の作業データが残っています。復元しますか？')) {
			// 一度公開された暗記カードは、非公開に戻せないため、復元のときも、公開設定を変えない
			setForm(applyDeckBackupSnapshot(formRef.current, data, ids.current, { keepVisibility: meta.current.wasPublic, isAdmin: meta.current.isAdmin }))
		} else {
			clearBackup(backupKey)
		}
	}

	// 入力欄の input / change のたびに、800ミリ秒後に、そのときの最新の内容を保存する
	useDraftBackupScheduler(containerRef, () => saveBackup(backupKey, snapshot(formRef.current)))

	// ---- カードの追加・削除・更新 ----
	const updateCard = (uid: number, patch: Partial<CardDraft>) =>
		setForm((cur) => ({ ...cur, cards: cur.cards.map((c) => (c.uid === uid ? { ...c, ...patch } : c)) }))
	const removeCard = (uid: number) => setForm((cur) => ({ ...cur, cards: cur.cards.filter((c) => c.uid !== uid) }))
	const addCard = () => setForm((cur) => ({ ...cur, cards: [...cur.cards, newCardDraft(ids.current)] }))

	// ---- JSONの書き出し・読み込み ----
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
		input.value = ''
	}

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const importDeckJson = async (data: any) => {
		const checked = checkImportedDeckJson(data)
		if ('error' in checked) {
			await dialog.alert(checked.error)
			return
		}
		const isConfirmed = await dialog.confirm(`${checked.count}枚を読み込みます。現在のカードはすべて置き換えられますがよろしいですか？`)
		if (!isConfirmed) return

		const next = applyImportedDeckJson(formRef.current, data, ids.current)
		formRef.current = next
		setForm(next)
		saveBackup(backupKey, snapshot(next)) // 既存の saveBackupNow()
	}

	// ---- 更新（既存の validateAndCollectPayload + handleUpdate） ----
	const handleUpdate = async () => {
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
		// 一度公開された暗記カードは、UIを迂回されても非公開に戻せないようにする(ただし管理者は戻せる)
		// ★ 既存は、管理者も戻せなかった（wasAlreadyPublic ? false : …）。問題集の編集に合わせた（指示による変更）
		const isPrivate = meta.current.wasPublic && !meta.current.isAdmin ? false : f.isPrivate

		let madeBy: string | null = null
		if (meta.current.isAdmin) {
			madeBy = f.madeBy.trim()
			if (!madeBy) {
				await dialog.alert('作成者のユーザーIDを入力してください。')
				return
			}
		}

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

		setBusy(true)
		setOverlayHidden(false)
		setStage('暗記カードを更新しています｡', 40, 95)

		try {
			const deckRef = doc(db, 'ProblemPosting', 'cards', 'data', deckId)
			const updateData: Record<string, unknown> = {
				title,
				description,
				subjectId,
				gradeId,
				allowFlip,
				isPrivate,
				cardCount: cardsPayload.length,
				cards: cardsPayload,
				updatedAt: serverTimestamp(),
			}
			if (meta.current.isAdmin && madeBy) updateData.madeBy = madeBy
			await updateDoc(deckRef, updateData)

			// ★ 非公開→公開に変わった場合のみ、他のユーザーに通知する。結果は待たない
			//   ※ url は旧URLの形のまま（public/ のリダイレクトが、新しいルートに変換する）
			if (!meta.current.wasPublic && !isPrivate) {
				void sendPushToAllOthers(db, {
					senderId: myUserId,
					title: '新しい暗記カードが公開されました',
					body: `「${title}」が公開されました。`,
					url: `./answerCard.html?id=${deckId}`,
					topic: `card-published-${deckId}`,
				})
			}

			setStage('読み込みが完了しました｡', 100)
			await dialog.alert('暗記カードを更新しました！')
			clearBackup(backupKey)
			navigate('/cards') // 既存は ./app.html#cards
		} catch (error) {
			console.error(error)
			await dialog.alert('更新に失敗しました。\n' + error)
			setBusy(false)
			setOverlayHidden(true)
		}
	}

	// ---- 削除（既存の handleDeleteDeck） ----
	const handleDeleteDeck = async () => {
		const isConfirmed = await dialog.confirm('本当にこの暗記カードを削除しますか？この操作は取り消せません。', {
			okText: '削除する',
			danger: true,
		})
		if (!isConfirmed) return

		setBusy(true)
		setOverlayHidden(false)
		setStage('暗記カードを削除しています｡', 40, 95)

		try {
			await deleteDoc(doc(db, 'ProblemPosting', 'cards', 'data', deckId))
			setStage('読み込みが完了しました｡', 100)
			await dialog.alert('削除しました。')
			clearBackup(backupKey)
			navigate('/cards') // 既存は ./app.html#cards
		} catch (error) {
			console.error(error)
			await dialog.alert('削除に失敗しました。\n' + error)
			setBusy(false)
			setOverlayHidden(true)
		}
	}

	return (
		<PageShell name="editCard">
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall={!initialLoadDone && !noPermission} />

			<div id="no-permission-overlay" className={noPermission ? '' : 'hidden'}>
				<h1>編集できません</h1>
				<p>この暗記カードを編集する権限がありません。</p>
				<button id="no-permission-home-button" className="answer-next-button" onClick={() => navigate('/cards')}>
					ホームにもどる
				</button>
			</div>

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
					<p id="header-title">暗記カードを編集</p>
				</div>
			</header>

			<main>
				<DeckEditorForm
					mode="edit"
					containerRef={containerRef}
					form={form}
					setForm={setForm}
					ids={ids.current}
					showMadeBy={meIsAdmin}
					visibilityLocked={wasAlreadyPublic && !meIsAdmin}
					updateCard={updateCard}
					removeCard={removeCard}
					addCard={addCard}
					jsonInputRef={jsonInputRef}
					onImportJsonFile={handleImportJsonFile}
					onExportJson={handleExportJson}
					busy={busy}
					onSubmit={handleUpdate}
					onDelete={handleDeleteDeck}
				/>
			</main>
		</PageShell>
	)
}
