import { useEffect } from 'react'

// ★ iPadなどコンソールが見られない環境向けに、想定外のエラーをアラートで表示する。
//   既存は、ホーム（appScript.js）とライブ（liveHostScript.js・liveAnswerScript.js）の、ページの冒頭で登録していた
//   （ログイン・解答・作成・編集の画面にはない）。SPAでは、その画面にいる間だけ登録し、離れるときに外す。
export function useGlobalErrorAlerts(): void {
	useEffect(() => {
		const onError = (event: ErrorEvent) => {
			const message = (event.error && event.error.message) || event.message || '不明なエラー'
			console.error('Uncaught error:', event.error || event.message)
			alert('予期しないエラーが発生しました:\n' + message)
		}
		const onRejection = (event: PromiseRejectionEvent) => {
			const reason = event.reason as { message?: string } | string | undefined
			const message = (reason && typeof reason === 'object' && reason.message) || String(reason)
			console.error('Unhandled promise rejection:', reason)
			alert('予期しないエラーが発生しました:\n' + message)
		}
		window.addEventListener('error', onError)
		window.addEventListener('unhandledrejection', onRejection)
		return () => {
			window.removeEventListener('error', onError)
			window.removeEventListener('unhandledrejection', onRejection)
		}
	}, [])
}
