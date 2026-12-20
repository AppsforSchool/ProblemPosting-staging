import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { IdSource } from './bookDraft'
import { BasicInfoFields } from './BasicInfoFields'
import { CardItem } from './CardItem'
import type { DeckFormState } from './cardDraft'

// ★ 暗記カードの作成・編集の、入力フォーム全体（既存の makeCard.html / editCard.html の <div class="make-container"> の中）。
//   HTMLの構造・クラス・文言は、既存と同じ。
//   編集（mode="edit"）のときだけ、次が増える：作成者IDの欄（管理者にだけ表示）・公開設定の固定メッセージ・削除ボタン・説明文の違い・ボタンの文言。

interface Props {
	mode: 'make' | 'edit'
	containerRef: RefObject<HTMLDivElement | null>
	form: DeckFormState
	setForm: Dispatch<SetStateAction<DeckFormState>>
	ids: IdSource
	/** 編集のとき：管理者にだけ、作成者IDの欄を出す（それ以外は、隠しておく＝既存の class="hidden"）。 */
	showMadeBy?: boolean
	/** 編集のとき：一度公開された暗記カードは、管理者以外は、非公開に戻せない（非公開の選択を無効にして、メッセージを出す）。 */
	visibilityLocked?: boolean
	updateCard: (uid: number, patch: Partial<DeckFormState['cards'][number]>) => void
	removeCard: (uid: number) => void
	addCard: () => void
	jsonInputRef: RefObject<HTMLInputElement | null>
	onImportJsonFile: (file: File | undefined, input: HTMLInputElement) => void
	onExportJson: () => void
	/** 実行中（作成・更新・削除）は、ボタンを押せなくする。 */
	busy: boolean
	onSubmit: () => void
	onDelete?: () => void
}

export function DeckEditorForm(props: Props) {
	const { mode, form, setForm } = props
	const isEdit = mode === 'edit'
	const set = (patch: Partial<DeckFormState>) => setForm((cur) => ({ ...cur, ...patch }))

	return (
		<div className="make-container" ref={props.containerRef}>
			<BasicInfoFields
				kind="deck"
				titlePlaceholder="例: 熟語の読み方"
				descriptionPlaceholder="どんな暗記カードか説明を書きましょう"
				values={form}
				onChange={(patch) => set(patch)}
				afterDescription={
					isEdit && (
						<div id="made-by-area" className={props.showMadeBy ? '' : 'hidden'}>
							<label className="make-label" htmlFor="deck-madeBy-input">
								作成者のユーザーID（管理者のみ変更可）
							</label>
							<input
								type="text"
								id="deck-madeBy-input"
								placeholder="userId"
								value={form.madeBy}
								onChange={(e) => set({ madeBy: e.target.value })}
							/>
						</div>
					)
				}
				checkbox={{
					id: 'deck-allow-flip-checkbox',
					label: '表と裏を逆転することを許可する',
					checked: form.allowFlip,
					onChange: (checked) => set({ allowFlip: checked }),
				}}
				visibilityLocked={props.visibilityLocked}
				afterVisibility={
					isEdit && (
						<p id="visibility-locked-message" className={'visibility-locked-message' + (props.visibilityLocked ? '' : ' hidden')}>
							一度公開した暗記カードは非公開に戻せません。
						</p>
					)
				}
			/>

			<section className="make-section">
				<div className="make-section-header">
					<p className="make-section-title">カード</p>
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
							href={`${import.meta.env.BASE_URL}prompts/card-prompt.md`}
							download="card-prompt.md"
						>
							AI用プロンプト
						</a>
					</div>
				</div>
				<p className="io-hint">
					{isEdit
						? '「AI用プロンプト」をダウンロードしてAIに添付すると、AIにカードを作成してもらいやすくなります。できあがったJSONを「JSON読込」で読み込んだり、現在の内容を「JSON書出」で書き出せます。読み込むと現在のカードリストは置き換わります。'
						: '「AI用プロンプト」をダウンロードしてAIに添付すると、AIにカードを作成してもらいやすくなります。できあがったJSONを「JSON読込」で読み込んだり、入力中の内容を「JSON書出」で書き出せます。'}
				</p>
				<input
					ref={props.jsonInputRef}
					type="file"
					id="import-json-file-input"
					accept="application/json,.json"
					className="hidden"
					onChange={(e) => props.onImportJsonFile(e.target.files?.[0], e.target)}
				/>

				<div id="cards-list">
					{form.cards.map((c, index) => (
						<CardItem key={c.uid} index={index} card={c} update={props.updateCard} remove={props.removeCard} />
					))}
				</div>

				<button id="add-card-button" type="button" className="add-button" onClick={props.addCard}>
					＋ カードを追加
				</button>
			</section>

			<button id="submit-button" type="button" className="submit-button" disabled={props.busy} onClick={props.onSubmit}>
				{isEdit ? 'この内容で更新する' : 'この内容で作成する'}
			</button>
			{isEdit && (
				<button id="delete-deck-button" type="button" className="delete-button" disabled={props.busy} onClick={props.onDelete}>
					この暗記カードを削除する
				</button>
			)}
		</div>
	)
}
