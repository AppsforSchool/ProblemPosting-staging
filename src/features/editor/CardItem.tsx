import type { CardDraft } from './cardDraft'

// ★ カード1枚分の入力欄（既存の makeCard.html / editCard.html の <template id="card-template"> と同じHTML構造・クラス）。
//   作成（makeCard）と編集（editCard）で共用する。

interface Props {
	index: number
	card: CardDraft
	update: (uid: number, patch: Partial<CardDraft>) => void
	remove: (uid: number) => void
}

export function CardItem({ index, card, update, remove }: Props) {
	return (
		<div className="problem-card">
			<div className="problem-card-header">
				<p className="problem-card-title">{`カード ${index + 1}`}</p>
				<button type="button" className="remove-problem-button" aria-label="このカードを削除" onClick={() => remove(card.uid)}>
					&times;
				</button>
			</div>

			<label className="make-label">表面</label>
			<textarea
				className="card-front-input"
				placeholder="表面に表示する文字列を入力"
				value={card.front}
				onChange={(e) => update(card.uid, { front: e.target.value })}
			></textarea>

			<label className="make-label">裏面</label>
			<textarea
				className="card-back-input"
				placeholder="裏面に表示する文字列を入力"
				value={card.back}
				onChange={(e) => update(card.uid, { back: e.target.value })}
			></textarea>
		</div>
	)
}
