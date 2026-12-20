import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { BookFormState } from './bookForm'
import type { IdSource, ProblemDraft } from './bookDraft'
import { BasicInfoFields } from './BasicInfoFields'
import { ProblemCard } from './ProblemCard'

// ★ 問題集の作成・編集の、入力フォーム全体（既存の make.html / edit.html の <div class="make-container"> の中）。
//   作成（make）と編集（edit）で共用する。HTMLの構造・クラス・文言は、既存と同じ。
//   編集（mode="edit"）のときだけ、次が増える：作成者IDの欄（管理者にだけ表示）・公開設定の固定メッセージ・削除ボタン・説明文の違い・ボタンの文言。

interface Props {
	mode: 'make' | 'edit'
	containerRef: RefObject<HTMLDivElement | null>
	form: BookFormState
	setForm: Dispatch<SetStateAction<BookFormState>>
	ids: IdSource
	/** 編集のとき：管理者にだけ、作成者IDの欄を出す（それ以外は、隠しておく＝既存の class="hidden"）。 */
	showMadeBy?: boolean
	/** 編集のとき：一度公開された問題集は、管理者以外は、非公開に戻せない（非公開の選択を無効にして、メッセージを出す）。 */
	visibilityLocked?: boolean
	updateProblem: (uid: number, updater: (p: ProblemDraft) => ProblemDraft) => void
	removeProblem: (uid: number) => void
	addProblem: () => void
	jsonInputRef: RefObject<HTMLInputElement | null>
	onImportJsonFile: (file: File | undefined, input: HTMLInputElement) => void
	onExportJson: () => void
	/** 実行中（作成・更新・削除）は、ボタンを押せなくする。 */
	busy: boolean
	onSubmit: () => void
	onDelete?: () => void
}

export function BookEditorForm(props: Props) {
	const { mode, form, setForm, ids } = props
	const isEdit = mode === 'edit'
	const set = (patch: Partial<BookFormState>) => setForm((cur) => ({ ...cur, ...patch }))

	return (
		<div className="make-container" ref={props.containerRef}>
			<BasicInfoFields
				kind="book"
				titlePlaceholder="例: 近世の日本"
				descriptionPlaceholder="どんな問題集か説明を書きましょう"
				values={form}
				onChange={(patch) => set(patch)}
				afterDescription={
					isEdit && (
						<div id="made-by-area" className={props.showMadeBy ? '' : 'hidden'}>
							<label className="make-label" htmlFor="book-madeBy-input">
								作成者のユーザーID（管理者のみ変更可）
							</label>
							<input
								type="text"
								id="book-madeBy-input"
								placeholder="userId"
								value={form.madeBy}
								onChange={(e) => set({ madeBy: e.target.value })}
							/>
						</div>
					)
				}
				checkbox={{
					id: 'book-shuffle-problems-checkbox',
					label: '問題の出題順のシャッフルを許可する',
					checked: form.shuffleProblems,
					onChange: (checked) => set({ shuffleProblems: checked }),
				}}
				visibilityLocked={props.visibilityLocked}
				afterVisibility={
					isEdit && (
						<p id="visibility-locked-message" className={'visibility-locked-message' + (props.visibilityLocked ? '' : ' hidden')}>
							一度公開した問題集は非公開に戻せません。
						</p>
					)
				}
			/>

			<section className="make-section">
				<div className="make-section-header">
					<p className="make-section-title">問題</p>
					<div className="import-export-buttons">
						<button id="import-json-button" type="button" className="io-button" onClick={() => props.jsonInputRef.current?.click()}>
							JSON読込
						</button>
						<button id="export-json-button" type="button" className="io-button" onClick={props.onExportJson}>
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
					{isEdit
						? '「AI用プロンプト」をダウンロードしてAIに添付すると、AIに問題を作成してもらいやすくなります。できあがったJSONを「JSON読込」で読み込んだり、現在の内容を「JSON書出」で書き出せます。読み込むと現在の問題リストは置き換わります。'
						: '「AI用プロンプト」をダウンロードしてAIに添付すると、AIに問題を作成してもらいやすくなります。できあがったJSONを「JSON読込」で読み込んだり、入力中の内容を「JSON書出」で書き出せます。'}
				</p>
				<input
					ref={props.jsonInputRef}
					type="file"
					id="import-json-file-input"
					accept="application/json,.json"
					className="hidden"
					onChange={(e) => props.onImportJsonFile(e.target.files?.[0], e.target)}
				/>

				<div id="problems-list">
					{form.problems.map((p, index) => (
						<ProblemCard key={p.uid} index={index} problem={p} ids={ids} update={props.updateProblem} remove={props.removeProblem} />
					))}
				</div>

				<button id="add-problem-button" type="button" className="add-button" onClick={props.addProblem}>
					＋ 問題を追加
				</button>
			</section>

			<button id="submit-button" type="button" className="submit-button" disabled={props.busy} onClick={props.onSubmit}>
				{isEdit ? 'この内容で更新する' : 'この内容で作成する'}
			</button>
			{isEdit && (
				<button id="delete-book-button" type="button" className="delete-button" disabled={props.busy} onClick={props.onDelete}>
					この問題集を削除する
				</button>
			)}
		</div>
	)
}
