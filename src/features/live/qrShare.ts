// ★ 問題集のシェア（QRコードとURLのモーダル）。既存の liveHostScript.js / liveAnswerScript.js の openLiveShareModal と同じ。
//   ・QRコードは、qr-code-styling（unpkg）で、その場で描画する。既存は <script> で読み込んでいた。
//     SPAでは、画面に入ったときに、読み込みを始めておく（loadQrCodeStyling）。使うときに、読み込み済みなら、すぐに描く。
//   ・共有するURLは、既存と同じ「…/app.html#<ID>」の形（ホームのシェアと同じ。開くと、旧URLの変換が新しいルートに移す）。

/* eslint-disable @typescript-eslint/no-explicit-any */
const QR_SCRIPT_SRC = 'https://unpkg.com/qr-code-styling@1.5.0/lib/qr-code-styling.js'
let loadPromise: Promise<any> | null = null

export function loadQrCodeStyling(): Promise<any> {
	const w = window as any
	if (w.QRCodeStyling) return Promise.resolve(w.QRCodeStyling)
	if (!loadPromise) {
		loadPromise = new Promise((resolve, reject) => {
			const script = document.createElement('script')
			script.src = QR_SCRIPT_SRC
			script.onload = () => resolve(w.QRCodeStyling)
			script.onerror = () => {
				loadPromise = null // 次に開いたときに、もう一度試せるようにする
				reject(new Error('QRコードの部品を読み込めませんでした。'))
			}
			document.head.appendChild(script)
		})
	}
	return loadPromise
}

export interface LiveShareModalApi {
	open: (bookId: string) => Promise<void>
	destroy: () => void
}

export function createLiveShareModal(root: ParentNode): LiveShareModalApi {
	const modal = root.querySelector('#live-share-modal') as HTMLElement
	const closeButton = root.querySelector('#live-share-modal-close') as HTMLElement
	const qrEl = root.querySelector('#live-share-qr') as HTMLElement
	const urlEl = root.querySelector('#live-share-url') as HTMLElement
	let qrCode: any = null

	const onClose = () => modal.classList.add('hidden')
	closeButton.addEventListener('click', onClose)

	// ★ テーマカラーのグラデーション・角丸モジュールのQRコードを、qr-code-stylingでその場で描画する
	async function open(targetBookId: string) {
		const QRCodeStyling = await loadQrCodeStyling()
		const targetUrl = new URL(`app.html#${targetBookId}`, window.location.href).href
		urlEl.textContent = targetUrl

		const qrOptions = {
			width: 200,
			height: 200,
			type: 'svg',
			data: targetUrl,
			margin: 4,
			qrOptions: { errorCorrectionLevel: 'M' },
			backgroundOptions: { color: 'rgba(0,0,0,0)' },
			dotsOptions: {
				type: 'rounded',
				gradient: {
					type: 'linear',
					rotation: Math.PI / 4,
					colorStops: [
						{ offset: 0, color: '#CE579B' },
						{ offset: 1, color: '#5b6ee8' },
					],
				},
			},
			cornersSquareOptions: {
				type: 'extra-rounded',
				gradient: {
					type: 'linear',
					rotation: Math.PI / 4,
					colorStops: [
						{ offset: 0, color: '#CE579B' },
						{ offset: 1, color: '#5b6ee8' },
					],
				},
			},
			cornersDotOptions: { type: 'dot', color: '#5b6ee8' },
		}

		if (!qrCode) {
			qrCode = new QRCodeStyling(qrOptions)
			qrEl.innerHTML = ''
			qrCode.append(qrEl)
		} else {
			qrCode.update(qrOptions)
		}

		modal.classList.remove('hidden')
	}

	return { open, destroy: () => closeButton.removeEventListener('click', onClose) }
}
