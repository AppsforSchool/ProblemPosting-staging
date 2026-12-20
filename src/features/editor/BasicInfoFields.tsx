import type { ReactNode } from 'react'
import { GRADE_OPTIONS, SUBJECT_OPTIONS } from './constants'

// ★ 作成・編集の「基本情報」の欄（既存の make.html / edit.html / makeCard.html / editCard.html の、最初の <section class="make-section">）。
//   問題集（book）と暗記カード（deck）で、構造は同じで、ID・文言だけが違う。HTMLの構造・クラスは、既存と同じ。
//   ・タイトル、説明、（作成者IDの欄＝編集で、管理者にだけ）、教科・学年、チェックボックス（問題のシャッフル／表と裏の逆転）、公開設定。

export interface BasicInfoValues {
	title: string
	description: string
	subjectId: string
	gradeId: string
	isPrivate: boolean
}

interface Props {
	/** ID・クラスの接頭辞：問題集は 'book'、暗記カードは 'deck'。 */
	kind: 'book' | 'deck'
	titlePlaceholder: string
	descriptionPlaceholder: string
	values: BasicInfoValues
	onChange: (patch: Partial<BasicInfoValues>) => void
	/** 説明欄と教科欄の間に入れるもの（編集の、作成者IDの欄）。 */
	afterDescription?: ReactNode
	/** 教科・学年の下の、チェックボックス（問題のシャッフルを許可／表と裏を逆転することを許可）。 */
	checkbox: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }
	/** 編集のとき：一度公開されたものは、非公開に戻せない（非公開の選択を無効にする）。 */
	visibilityLocked?: boolean
	/** 公開設定の下に入れるもの（編集の、固定のメッセージ）。 */
	afterVisibility?: ReactNode
}

export function BasicInfoFields({ kind, titlePlaceholder, descriptionPlaceholder, values, onChange, afterDescription, checkbox, visibilityLocked, afterVisibility }: Props) {
	return (
		<section className="make-section">
			<p className="make-section-title">基本情報</p>

			<label className="make-label" htmlFor={`${kind}-title-input`}>
				タイトル
			</label>
			<input
				type="text"
				id={`${kind}-title-input`}
				placeholder={titlePlaceholder}
				maxLength={60}
				value={values.title}
				onChange={(e) => onChange({ title: e.target.value })}
			/>

			<label className="make-label" htmlFor={`${kind}-description-input`}>
				説明
			</label>
			<textarea
				id={`${kind}-description-input`}
				placeholder={descriptionPlaceholder}
				maxLength={200}
				value={values.description}
				onChange={(e) => onChange({ description: e.target.value })}
			></textarea>

			{afterDescription}

			<div className="make-inline-fields">
				<div className="make-inline-field">
					<label className="make-label" htmlFor={`${kind}-subject-select`}>
						教科
					</label>
					<select id={`${kind}-subject-select`} value={values.subjectId} onChange={(e) => onChange({ subjectId: e.target.value })}>
						{SUBJECT_OPTIONS.map((o) => (
							<option key={o.value} value={o.value}>
								{o.label}
							</option>
						))}
					</select>
				</div>
				<div className="make-inline-field">
					<label className="make-label" htmlFor={`${kind}-grade-select`}>
						学年
					</label>
					<select id={`${kind}-grade-select`} value={values.gradeId} onChange={(e) => onChange({ gradeId: e.target.value })}>
						{GRADE_OPTIONS.map((o) => (
							<option key={o.value} value={o.value}>
								{o.label}
							</option>
						))}
					</select>
				</div>
			</div>

			<label className="shuffle-choices-option">
				<input type="checkbox" id={checkbox.id} checked={checkbox.checked} onChange={(e) => checkbox.onChange(e.target.checked)} />
				<span>{checkbox.label}</span>
			</label>

			<label className="make-label">公開設定</label>
			<div className="answer-type-selector">
				<label className="answer-type-option">
					<input
						type="radio"
						className={`${kind}-visibility-radio`}
						name={`${kind}-visibility`}
						value="public"
						checked={!values.isPrivate}
						onChange={() => onChange({ isPrivate: false })}
					/>
					<span>公開</span>
				</label>
				<label className="answer-type-option">
					<input
						type="radio"
						className={`${kind}-visibility-radio`}
						name={`${kind}-visibility`}
						value="private"
						checked={values.isPrivate}
						disabled={!!visibilityLocked}
						onChange={() => onChange({ isPrivate: true })}
					/>
					<span>非公開</span>
				</label>
			</div>
			{afterVisibility}
		</section>
	)
}
