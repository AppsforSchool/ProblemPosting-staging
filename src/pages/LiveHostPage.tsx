import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { PageShell } from '../components/PageShell'
import { LiveHostController } from '../features/live/LiveHostController'
import { LiveHostView } from '../features/live/LiveHostView'
import { getLiveAudio } from '../features/live/liveAudio'
import { createLiveDialog, type LiveDialogApi } from '../features/live/liveDialog'
import { createLiveShareModal, loadQrCodeStyling } from '../features/live/qrShare'
import { runFirestoreDiagnostics } from '../lib/diag'
import { useGlobalErrorAlerts } from '../lib/errorAlerts'
import { useLoadingStage } from '../lib/loadingStage'
import { perfMark, perfNotifyReportAvailable } from '../lib/perf'
import { notifyPageLoadFinished } from '../lib/push'
import { resetUserCache } from '../lib/userCache'

// ★ ライブの主催者の画面（既存の liveHost.html + liveHostScript.js）。ルートは #/live/<問題集ID>/host。
//   ・作りは、参加者の画面（LiveHostPage）と同じ：骨組み（LiveHostView）を一度だけ描き、動きは LiveHostController。
//   ・主催者（問題集の作成者）以外には、「アクセスできません」を出す。
//   ・このページは、ユーザー文書の管理者判定をしない（計測レポートも、管理者でないものとして扱う＝既存と同じ）。

export default function LiveHostPage() {
	const { id: bookId = '' } = useParams()
	const { userId } = useAuth()
	const myUserId = userId ?? ''
	const navigate = useNavigate()
	const stage = useLoadingStage('読み込んでいます｡', 0)
	const { setStage, createReadTracker } = stage

	const [overlayHidden, setOverlayHidden] = useState(false)
	const [initialLoadDone, setInitialLoadDone] = useState(false)
	const rootRef = useRef<HTMLDivElement>(null)
	const dialogRef = useRef<LiveDialogApi | null>(null)

	// ★ 想定外のエラーは、ライブの独自ダイアログで表示する（既存は、ページの冒頭で登録していた）
	useGlobalErrorAlerts((message) => {
		if (dialogRef.current) void dialogRef.current.alert(message)
		else alert(message)
	})

	useEffect(() => {
		const root = rootRef.current
		if (!root || !myUserId || !bookId) return

		// ★ 既存は、ページごとに、ユーザー情報の記憶が空から始まった
		resetUserCache()

		const audio = getLiveAudio()
		const dialog = createLiveDialog(root)
		dialogRef.current = dialog
		const share = createLiveShareModal(root)
		// ★ 既存は、QRコードの部品を、ページの読み込みと一緒に読み込んでいた
		loadQrCodeStyling().catch(() => {})

		const controller = new LiveHostController({
			root,
			myUserId,
			bookId,
			audio,
			dialog,
			share,
			ui: {
				setStage,
				createReadTracker,
				hideLoading: () => setOverlayHidden(true),
				finishLoading: () => {
					setStage('読み込みが完了しました｡', 100)
					setOverlayHidden(true)
					setInitialLoadDone(true)
					perfMark('オーバーレイを閉じて表示')
					notifyPageLoadFinished()
					perfNotifyReportAvailable({ isAdmin: false, page: 'liveHost.html（みんなで解く・主催者）', diagnostics: () => runFirestoreDiagnostics(myUserId) })
				},
				goHome: () => navigate('/books'), // 既存は ./app.html
			},
		})
		controller.start()

		return () => {
			controller.destroy()
			share.destroy()
			dialog.destroy()
			dialogRef.current = null
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [myUserId, bookId])

	return (
		<PageShell name="live" plain rootRef={rootRef}>
			<LoadingOverlay text={stage.text} percent={stage.percent} hidden={overlayHidden} watchStall={!initialLoadDone} />
			<LiveHostView />
		</PageShell>
	)
}
