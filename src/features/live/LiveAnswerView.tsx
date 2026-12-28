import { memo } from 'react'

// ★ ライブ参加者の画面の骨組み（既存の liveAnswer.html の <body> の中身を、そのまま写したもの。
//   読み込み画面（#loading-overlay）は、共通の LoadingOverlay が描くので、ここにはない）。
//   ・内側のHTMLは、既存と同じ文字列。画面の動き（LiveAnswerController）が、この要素を直接操作する。
//   ・props も state も持たない（再描画で、操作した内容が消えないように、memo にして、一度だけ描く）。
//   ・ホームへ戻るリンクだけは、既存の ./app.html を、#/books に変えている。
//   ・このファイルは、liveAnswer.html から生成した。手で直すときは、既存のHTMLと見比べること。

function LiveAnswerViewImpl() {
	return (
		<>
			<div id="impression-modal" className="modal-overlay top-sheet hidden" dangerouslySetInnerHTML={{ __html: `
    <div class="modal-content top-sheet-content">
      <div class="modal-header">
        <p class="title">感想を書く</p>
        <span id="impression-modal-close" class="close-button">&times;</span>
      </div>
      <textarea id="impression-input" rows="5" placeholder="この問題集の感想を書いてみましょう"></textarea>
      <button id="impression-save-button" class="live-next-button">保存する</button>
    </div>
` }} />
			<header id="live-header" dangerouslySetInnerHTML={{ __html: `
    <a href="#/books" class="home-icon-button" aria-label="ホームに戻る">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">
        <path d="M4 11.5L12 4l8 7.5"/>
        <path d="M6 10v9a1 1 0 0 0 1 1h3v-5h4v5h3a1 1 0 0 0 1-1v-9"/>
      </svg>
    </a>
    <span class="live-header-badge participant-badge">LIVE</span>
    <div id="live-header-titles">
      <p id="host-title-text">loading...</p>
      <p id="host-name-text" class="host-name-text"></p>
    </div>
    <button id="audio-mute-button" class="audio-mute-button" aria-label="音を切り替える"></button>
` }} />
			<div id="answer-reveal-banner" className="answer-reveal-banner hidden" dangerouslySetInnerHTML={{ __html: `
    <p id="answer-reveal-text" class="answer-reveal-text"></p>
` }} />
			<main className="live-main" dangerouslySetInnerHTML={{ __html: `

    <section id="phase-waiting" class="live-phase hidden">
      <p class="live-phase-title">主催者の開始を待っています</p>
      <p id="waiting-comment-text" class="waiting-comment-text"></p>
      <div id="waiting-participants-list" class="participants-list"></div>
      <button id="waiting-share-button" class="live-secondary-button">シェア</button>
      <button id="leave-waiting-button" class="live-secondary-button">参加を取り消す</button>
    </section>

    <section id="phase-countdown" class="live-phase hidden">
      <p class="countdown-label">まもなく開始します</p>
      <p id="countdown-number" class="countdown-number">3</p>
    </section>

    <section id="phase-question" class="live-phase hidden">
      <div class="question-top-row">
        <p id="question-index-text" class="question-index-text"></p>
      </div>
      <div class="timer-bar-track">
        <div id="question-timer-bar" class="timer-bar-fill"></div>
      </div>
      <p id="question-timer-text" class="question-timer-text"></p>

      <p id="answer-type-text" class="answer-type-text"></p>
      <p id="problem-text" class="live-question-text"></p>
      <img id="problem-image" class="live-question-image hidden" alt="問題の画像">
      <div id="choices-area" class="choices-area"></div>
      <input type="text" id="text-answer-input" class="text-answer-input hidden" placeholder="答えを入力してください" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <textarea id="descriptive-answer-input" class="descriptive-answer-input hidden" rows="5" placeholder="ここに解答を記述してください" autocorrect="off" spellcheck="false"></textarea>

      <button id="submit-answer-button" class="live-next-button" disabled>回答する</button>
      <p id="submitted-hint-text" class="waiting-result-hint hidden">解答を送信しました。他の参加者を待っています…</p>
    </section>

    <section id="phase-grading" class="live-phase hidden">
      <p class="live-phase-title">採点中です</p>
      <p class="waiting-result-hint">主催者がAIによる採点を行っています。しばらくお待ちください…</p>
    </section>

    <section id="phase-results" class="live-phase hidden">
      <p class="live-phase-title">この問題の結果</p>
      <p id="result-my-score-text" class="result-my-score-text hidden"></p>
      <p id="result-waiting-hint" class="waiting-result-hint hidden">採点結果を待っています…</p>
      <div id="result-correct-area" class="results-correct-area"></div>
      <p class="leaderboard-heading">現在の順位</p>
      <div id="result-leaderboard-area" class="leaderboard-area"></div>
      <p class="waiting-result-hint">主催者が次の問題に進むのを待っています…</p>
    </section>

    <section id="phase-cancelled" class="live-phase hidden">
      <p class="live-phase-title">ライブが中止されました</p>
      <p class="waiting-result-hint">主催者がこのセッションを終了しました。</p>
      <button id="cancelled-home-button" class="live-next-button">ホームにもどる</button>
    </section>

    <section id="phase-session-ended" class="live-phase hidden">
      <p class="live-phase-title">ホストがライブを終了しました。</p>
      <button id="session-ended-home-button" class="live-next-button">ホームにもどる</button>
    </section>

    <section id="phase-finished" class="live-phase hidden">
      <p class="live-phase-title finished-title">結果発表</p>
      <p id="finished-my-rank-text" class="finished-my-rank-text"></p>
      <div id="finished-leaderboard-area" class="leaderboard-area"></div>
      <div id="finished-buttons-area" class="finished-buttons-area hidden">
        <button id="write-impression-button" class="live-secondary-button">感想を書く</button>
        <button id="finished-home-button" class="live-next-button">ホームにもどる</button>
      </div>
    </section>

` }} />
			<div id="live-share-modal" className="modal-overlay hidden" dangerouslySetInnerHTML={{ __html: `
    <div class="modal-content">
      <div class="modal-header">
        <p class="title">この問題集をシェア</p>
        <span id="live-share-modal-close" class="close-button">&times;</span>
      </div>
      <div class="live-share-qr-wrap">
        <div id="live-share-qr" class="live-share-qr"></div>
      </div>
      <p id="live-share-url" class="live-share-url"></p>
    </div>
` }} />
			<div id="app-dialog-modal" className="modal-overlay hidden" dangerouslySetInnerHTML={{ __html: `
    <div class="modal-content app-dialog-content">
      <p id="app-dialog-title" class="app-dialog-title hidden"></p>
      <p id="app-dialog-message" class="app-dialog-message"></p>
      <div class="app-dialog-actions">
        <button id="app-dialog-ok-button" class="live-next-button">OK</button>
        <button id="app-dialog-cancel-button" class="live-secondary-button hidden">キャンセル</button>
      </div>
    </div>
` }} />
			<div id="prize-modal" className="modal-overlay hidden" dangerouslySetInnerHTML={{ __html: `
    <div class="modal-content">
      <div class="modal-header">
        <p class="title">景品を獲得！</p>
        <span id="prize-modal-close" class="close-button">&times;</span>
      </div>
      <p id="prize-modal-text" class="prize-modal-text"></p>
    </div>
` }} />
		</>
	)
}

export const LiveAnswerView = memo(LiveAnswerViewImpl)
