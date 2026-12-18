import { useRef } from 'react'
import {
	enforceSingleCorrect,
	MAX_CHOICES,
	MAX_TEXT_ANSWERS,
	MIN_CHOICES,
	MIN_TEXT_ANSWERS,
	type AnswerType,
	type IdSource,
	type ProblemDraft,
} from './bookDraft'

// ★ 問題1つ分の入力欄（既存の make.html / edit.html の <template id="problem-template"> と同じHTML構造・クラス）。
//   作成（make）と編集（edit）で共用する。編集のときは、保存済みの画像（image.existingUrl）が、最初からプレビューに出る。

const ANSWER_TYPE_LABELS: ReadonlyArray<{ value: AnswerType; label: string }> = [
	{ value: 'single', label: '単数選択' },
	{ value: 'multiple', label: '複数選択' },
	{ value: 'text', label: '単語記述' },
	{ value: 'descriptive', label: '記述' },
]

interface Props {
	index: number
	problem: ProblemDraft
	ids: IdSource
	/** この問題を、更新する（updater は、いまの問題から、次の問題を返す）。 */
	update: (uid: number, updater: (p: ProblemDraft) => ProblemDraft) => void
	remove: (uid: number) => void
}

export function ProblemCard({ index, problem: p, ids, update, remove }: Props) {
	const fileInputRef = useRef<HTMLInputElement>(null)
	const set = (patch: Partial<ProblemDraft>) => update(p.uid, (cur) => ({ ...cur, ...patch }))

	// ---- 画像（既存の setupImageControls） ----
	const handleSelectFile = (file: File | undefined) => {
		if (!file) return
		// 既存と同じ：ファイルは、すぐに覚える。プレビューは、読み込めてから切り替える。
		update(p.uid, (cur) => ({ ...cur, image: { ...cur.image, file, removed: false } }))
		const reader = new FileReader()
		reader.onload = (event) => {
			const src = String(event.target?.result ?? '')
			update(p.uid, (cur) => ({ ...cur, image: { ...cur.image, previewSrc: src } }))
		}
		reader.readAsDataURL(file)
	}
	const handleRemoveImage = () => {
		if (fileInputRef.current) fileInputRef.current.value = ''
		update(p.uid, (cur) => ({ ...cur, image: { ...cur.image, file: null, previewSrc: '', removed: true } }))
	}
	const hasPreview = p.image.previewSrc !== ''

	// ---- 回答形式（既存の setupAnswerTypeControls） ----
	const handleAnswerType = (value: AnswerType) => {
		update(p.uid, (cur) => ({
			...cur,
			answerType: value,
			choices: value === 'single' ? enforceSingleCorrect(cur.choices) : cur.choices,
		}))
	}

	// ---- 選択肢（既存の addChoiceRow / updateChoiceButtonsState） ----
	const addChoice = () =>
		update(p.uid, (cur) =>
			cur.choices.length >= MAX_CHOICES ? cur : { ...cur, choices: [...cur.choices, { key: ids.next(), text: '', correct: false }] },
		)
	const removeChoice = (key: number) => update(p.uid, (cur) => ({ ...cur, choices: cur.choices.filter((c) => c.key !== key) }))
	const setChoiceText = (key: number, text: string) =>
		update(p.uid, (cur) => ({ ...cur, choices: cur.choices.map((c) => (c.key === key ? { ...c, text } : c)) }))
	const setChoiceCorrect = (key: number, checked: boolean) =>
		update(p.uid, (cur) => {
			let choices = cur.choices.map((c) => (c.key === key ? { ...c, correct: checked } : c))
			if (checked && cur.answerType === 'single') choices = enforceSingleCorrect(choices, key)
			return { ...cur, choices }
		})
	const choiceCount = p.choices.length

	// ---- 単語記述の正解（既存の addTextAnswerRow / updateTextAnswerButtonsState） ----
	const addTextAnswer = () =>
		update(p.uid, (cur) =>
			cur.textAnswers.length >= MAX_TEXT_ANSWERS ? cur : { ...cur, textAnswers: [...cur.textAnswers, { key: ids.next(), text: '' }] },
		)
	const removeTextAnswer = (key: number) => update(p.uid, (cur) => ({ ...cur, textAnswers: cur.textAnswers.filter((r) => r.key !== key) }))
	const setTextAnswer = (key: number, text: string) =>
		update(p.uid, (cur) => ({ ...cur, textAnswers: cur.textAnswers.map((r) => (r.key === key ? { ...r, text } : r)) }))
	const textAnswerCount = p.textAnswers.length

	const isChoiceType = p.answerType === 'single' || p.answerType === 'multiple'

	return (
		<div className="problem-card" data-uid={p.uid}>
			<div className="problem-card-header">
				<p className="problem-card-title">{`問題 ${index + 1}`}</p>
				<button type="button" className="remove-problem-button" aria-label="この問題を削除" onClick={() => remove(p.uid)}>
					&times;
				</button>
			</div>

			<label className="make-label">問題文</label>
			<textarea className="problem-text-input" placeholder="問題文を入力" value={p.problem} onChange={(e) => set({ problem: e.target.value })}></textarea>

			<label className="make-label">画像（任意）</label>
			<div className="problem-image-area">
				<div className={'problem-image-preview-wrap' + (hasPreview ? '' : ' hidden')}>
					<img className="problem-image-preview" alt="プレビュー画像" src={p.image.previewSrc || undefined} />
					<button type="button" className="remove-image-button" onClick={handleRemoveImage}>
						画像を削除
					</button>
				</div>
				<button
					type="button"
					className={'select-image-button' + (hasPreview ? ' hidden' : '')}
					onClick={() => fileInputRef.current?.click()}
				>
					＋ 画像を選択
				</button>
				<input
					ref={fileInputRef}
					type="file"
					className="image-file-input hidden"
					accept="image/*"
					onChange={(e) => handleSelectFile(e.target.files?.[0])}
				/>
			</div>

			<label className="make-label">回答形式</label>
			<div className="answer-type-selector">
				{ANSWER_TYPE_LABELS.map((t) => (
					<label className="answer-type-option" key={t.value}>
						<input
							type="radio"
							className="answer-type-radio"
							name={`answer-type-${p.uid}`}
							value={t.value}
							checked={p.answerType === t.value}
							onChange={() => handleAnswerType(t.value)}
						/>
						<span>{t.label}</span>
					</label>
				))}
			</div>

			<div className={'choices-area-wrap' + (isChoiceType ? '' : ' hidden')}>
				<label className="make-label">選択肢（正解にはチェックを入れてください）</label>
				<div className="choices-list">
					{p.choices.map((c) => (
						<div className="choice-row" key={c.key}>
							<label className="choice-correct-label">
								<input
									type="checkbox"
									className="choice-correct-checkbox"
									checked={c.correct}
									onChange={(e) => setChoiceCorrect(c.key, e.target.checked)}
								/>
								<span>正解</span>
							</label>
							<input
								type="text"
								className="choice-text-input"
								placeholder="選択肢を入力"
								value={c.text}
								onChange={(e) => setChoiceText(c.key, e.target.value)}
							/>
							<button
								type="button"
								className="remove-choice-button"
								aria-label="この選択肢を削除"
								disabled={choiceCount <= MIN_CHOICES}
								onClick={() => removeChoice(c.key)}
							>
								&times;
							</button>
						</div>
					))}
				</div>
				<button type="button" className="add-choice-button" disabled={choiceCount >= MAX_CHOICES} onClick={addChoice}>
					＋ 選択肢を追加
				</button>
				<label className="shuffle-choices-option">
					<input
						type="checkbox"
						className="shuffle-choices-checkbox"
						checked={p.shuffleChoices}
						onChange={(e) => set({ shuffleChoices: e.target.checked })}
					/>
					<span>選択肢のシャッフルを許可する</span>
				</label>
			</div>

			<div className={'text-answers-area' + (p.answerType === 'text' ? '' : ' hidden')}>
				<label className="make-label">正解となる文字列（表記ゆれ・ひらがな/カタカナなど複数設定できます）</label>
				<div className="text-answers-list">
					{p.textAnswers.map((r) => (
						<div className="text-answer-row" key={r.key}>
							<input
								type="text"
								className="text-answer-input"
								placeholder="正解の文字列を入力"
								value={r.text}
								onChange={(e) => setTextAnswer(r.key, e.target.value)}
							/>
							<button
								type="button"
								className="remove-text-answer-button"
								aria-label="この正解を削除"
								disabled={textAnswerCount <= MIN_TEXT_ANSWERS}
								onClick={() => removeTextAnswer(r.key)}
							>
								&times;
							</button>
						</div>
					))}
				</div>
				<button type="button" className="add-text-answer-button" disabled={textAnswerCount >= MAX_TEXT_ANSWERS} onClick={addTextAnswer}>
					＋ 正解を追加
				</button>
			</div>

			<div className={'descriptive-answer-area' + (p.answerType === 'descriptive' ? '' : ' hidden')}>
				<label className="make-label">模範解答</label>
				<textarea
					className="model-answer-input"
					placeholder="模範解答を入力"
					value={p.modelAnswer}
					onChange={(e) => set({ modelAnswer: e.target.value })}
				></textarea>

				<label className="make-label">採点基準（任意）</label>
				<textarea
					className="grading-criteria-input"
					placeholder="AIが採点する際の基準を書きましょう（省略可）"
					value={p.gradingCriteria}
					onChange={(e) => set({ gradingCriteria: e.target.value })}
				></textarea>
			</div>

			<label className="make-label">解説（任意）</label>
			<textarea
				className="explanation-input"
				placeholder="正解の理由などを書きましょう（省略可）"
				value={p.explanation}
				onChange={(e) => set({ explanation: e.target.value })}
			></textarea>
		</div>
	)
}
