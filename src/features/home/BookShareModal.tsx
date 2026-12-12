// ★ 問題集・暗記カードの共有（既存の appScript.js の openBookShareModal と同じ）。
//   共有するURLは、既存と同じ「…/ProblemPosting/app.html#<ID>」の形のまま（配布済みのものと同じ。開くと、旧URLの変換が新しいルートに移す）。
//   QRコードは、api.qrserver.com で作る。

export function BookShareModal({ bookId, onClose }: { bookId: string | null; onClose: () => void }) {
	const targetUrl = bookId ? new URL(`app.html#${bookId}`, window.location.href).href : ''
	return (
		<div id="book-share-modal" className={'modal-overlay' + (bookId ? '' : ' hidden')}>
			<div className="modal-content">
				<div className="modal-header">
					<p className="title">この問題集をシェア</p>
					<span id="book-share-modal-close" className="close-button" onClick={onClose}>
						&times;
					</span>
				</div>
				<img
					id="book-share-qr"
					src={bookId ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(targetUrl)}` : undefined}
					alt="QRコード"
					className="book-share-qr"
				/>
				<p id="book-share-url" className="book-share-url">
					{targetUrl}
				</p>
			</div>
		</div>
	)
}
