import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { RequireAuth } from './auth/RequireAuth'
import { PerfRouteWatcher } from './components/PerfRouteWatcher'
import { parseHomeRoute } from './lib/homeRoute'
import AnswerCardPage from './pages/AnswerCardPage'
import AnswerPage from './pages/AnswerPage'
import HomePage from './pages/HomePage'
import EditCardPage from './pages/EditCardPage'
import EditPage from './pages/EditPage'
import LiveAnswerPage from './pages/LiveAnswerPage'
import LiveHostPage from './pages/LiveHostPage'
import LoginPage from './pages/LoginPage'
import MakeCardPage from './pages/MakeCardPage'
import MakePage from './pages/MakePage'
import NotFoundPage from './pages/NotFoundPage'

// ★ ルート（合意済み）。旧URLとの対応：
//   index.html → #/login（ログインしていれば #/ へ）  /  app.html → #/（→ #/books）  /  app.html#books・#cards → #/books・#/cards
//   app.html#<ID> → #/open/<ID>（問題集か暗記カードかを調べて、#/books/<ID> か #/cards/<ID> へ）
//   make.html・makeCard.html → #/books/new・#/cards/new  /  edit.html?id= → #/books/<ID>/edit  ほか
//   旧URLは、public/ の小さなリダイレクト用ファイルが、新しいルートに変換する。
//
// ★ ホームの画面（#/books・#/cards・#/books/<ID>・#/cards/<ID>・#/open/<ID>）は、<Routes> の外で判定する。
//   カードをタップして、モーダルを開く（#/books/<ID> に移る）とき、ホームの画面を作り直さない（一覧のデータ・絞り込みを保つ）ため。
//   ルートごとに別の <Route> にすると、ルーターの内部の作りによっては、画面が作り直されて、一覧を取り直してしまう。
export default function App() {
	const location = useLocation()
	const home = parseHomeRoute(location.pathname)
	return (
		<>
			<PerfRouteWatcher />
			{home ? (
				<RequireAuth page="app">
					<HomePage route={home} />
				</RequireAuth>
			) : (
				<Routes>
					<Route path="/login" element={<LoginPage />} />
					<Route path="/" element={<Navigate to="/books" replace />} />
					<Route
						path="/books/:id/edit"
						element={
							<RequireAuth page="edit">
								<EditPage />
							</RequireAuth>
						}
					/>
					<Route
						path="/live/:id/host"
						element={
							<RequireAuth page="live">
								<LiveHostPage />
							</RequireAuth>
						}
					/>
					<Route
						path="/live/:id"
						element={
							<RequireAuth page="live">
								<LiveAnswerPage />
							</RequireAuth>
						}
					/>
					<Route
						path="/cards/:id/edit"
						element={
							<RequireAuth page="editCard">
								<EditCardPage />
							</RequireAuth>
						}
					/>
					<Route
						path="/cards/new"
						element={
							<RequireAuth page="makeCard" loadingText="Firebaseに接続しています｡">
								<MakeCardPage />
							</RequireAuth>
						}
					/>
					<Route
						path="/books/new"
						element={
							<RequireAuth page="make" loadingText="Firebaseに接続しています｡">
								<MakePage />
							</RequireAuth>
						}
					/>
					<Route
						path="/cards/:id/answer"
						element={
							<RequireAuth page="answerCard" loadingText="カードを読み込んでいます｡">
								<AnswerCardPage />
							</RequireAuth>
						}
					/>
					<Route
						path="/books/:id/answer"
						element={
							<RequireAuth page="answer" loadingText="問題を読み込んでいます｡">
								<AnswerPage />
							</RequireAuth>
						}
					/>
					<Route path="*" element={<NotFoundPage />} />
				</Routes>
			)}
		</>
	)
}
