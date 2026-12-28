import type { ReactNode, Ref } from 'react'
import { DialogHost } from '../ui/DialogProvider'

/**
 * 各ページの外枠。既存のHTMLでは <body> が担っていた役割（背景・文字色・縦並びなど）を、ここに移した。
 * ・ui-page   … 全ページ共通の印（ダイアログのCSSが、これに限定される）
 * ・page-◯◯  … ページごとの印（そのページのCSSが、これに限定される。build/scopeCss.ts）
 * ダイアログの表示部分も、この枠の中に置く（ページのCSS .modal-overlay などが、効くようにするため）。
 *
 * ★ plain（ライブの画面用）：
 *   ・ui-page を付けない（共通のダイアログCSSを、当てない。ライブは、liveStyle.css だけを読み込んでいた＝既存と同じ）。
 *   ・共通の DialogHost を置かない（ライブは、独自のダイアログを、骨組みの中に持っている。features/live/liveDialog.ts）。
 *   ・rootRef … ライブの動き（コントローラー）が、この枠の中の要素を操作するために使う。
 */
export function PageShell({
	name,
	children,
	plain = false,
	rootRef,
}: {
	name: string
	children: ReactNode
	plain?: boolean
	rootRef?: Ref<HTMLDivElement>
}) {
	return (
		<div className={plain ? `page-${name}` : `ui-page page-${name}`} ref={rootRef}>
			{children}
			{plain ? null : <DialogHost />}
		</div>
	)
}
