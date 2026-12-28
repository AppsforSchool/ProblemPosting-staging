// ★ ライブの独自ダイアログ（既存の liveDialog.js と同じ）。ブラウザ標準の confirm()/alert() の代わりに使う、テーマに合わせたモーダル。
//   ・既存は、グローバルの LiveDialog が、ページの #app-dialog-modal などを、はじめて使うときに結びつけていた。
//     SPAでは、ライブの画面の骨組み（LiveShell）の中にある同じ要素に、画面に入ったときに結びつけ、離れるときに外す。
//   ・通常の画面の DialogHost とは、ボタンのクラス（live-next-button など）が違うため、別に持っている。

export interface LiveDialogOptions {
	title?: string
	okText?: string
	cancelText?: string
	danger?: boolean
}

export interface LiveDialogApi {
	confirm: (message: string, options?: LiveDialogOptions) => Promise<boolean>
	alert: (message: string, options?: LiveDialogOptions) => Promise<void>
	destroy: () => void
}

export function createLiveDialog(root: ParentNode): LiveDialogApi {
	const modal = root.querySelector('#app-dialog-modal') as HTMLElement
	const titleEl = root.querySelector('#app-dialog-title') as HTMLElement
	const messageEl = root.querySelector('#app-dialog-message') as HTMLElement
	const okButton = root.querySelector('#app-dialog-ok-button') as HTMLButtonElement
	const cancelButton = root.querySelector('#app-dialog-cancel-button') as HTMLButtonElement
	let resolver: ((result: boolean) => void) | null = null

	function finish(result: boolean) {
		modal.classList.add('hidden')
		if (resolver) {
			const resolve = resolver
			resolver = null
			resolve(result)
		}
	}

	const onOk = () => finish(true)
	const onCancel = () => finish(false)
	const onBackdrop = (event: Event) => {
		if (event.target === modal) finish(false)
	}
	okButton.addEventListener('click', onOk)
	cancelButton.addEventListener('click', onCancel)
	modal.addEventListener('click', onBackdrop)

	function show({ title, message, okText, cancelText, showCancel, danger }: LiveDialogOptions & { message: string; showCancel: boolean }) {
		titleEl.textContent = title || ''
		titleEl.classList.toggle('hidden', !title)
		messageEl.textContent = message || ''
		okButton.textContent = okText || 'OK'
		okButton.classList.toggle('app-dialog-danger', !!danger)
		cancelButton.textContent = cancelText || 'キャンセル'
		cancelButton.classList.toggle('hidden', !showCancel)
		modal.classList.remove('hidden')
		return new Promise<boolean>((resolve) => {
			resolver = resolve
		})
	}

	return {
		// ★ confirm()の代替。OKなら true、キャンセル/背景クリックなら false を返す
		confirm: (message, options) => show({ message, showCancel: true, ...options }),
		// ★ alert()の代替。閉じられたら解決する
		alert: (message, options) => show({ message, showCancel: false, ...options }).then(() => {}),
		destroy: () => {
			okButton.removeEventListener('click', onOk)
			cancelButton.removeEventListener('click', onCancel)
			modal.removeEventListener('click', onBackdrop)
		},
	}
}
