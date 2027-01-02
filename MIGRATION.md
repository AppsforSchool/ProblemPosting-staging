# 問題投稿 SPA移行 — 現在地（会話をまたいで引き継ぐための記録）

最終更新：フェーズ3f（本番への切り替え）

## 方針（確定）
| 項目 | 決定 |
| --- | --- |
| 構成 | サイトごとに別々のSPA。高校見学の土台（`KokoKengaku-modern-staging`）をコピーして、問題投稿用に直した。共通部品はコピーして持つ |
| 深さ | **同じ挙動の移植のみ。UI・機能は一切変更しない**。例外は、下の「挙動の変更点」の1件だけ |
| 旧UI | **問題投稿には、旧UIがない**（`uiMode` を使う箇所がゼロ）。`<html class="ui-new">` を固定し、`src/styles/new/` だけを使う。ドロワーのトグル・`UiModeProvider`・`UiSwitchSection` は、持たない |
| CSS | 中身は書き換えず、ビルド時に、ページごとに限定（`build/scopeCss.ts`。高校見学と同じ仕組み） |
| 検証 | 別リポジトリ `ProblemPosting-staging` で確認してから、本番 `ProblemPosting` へ反映 |
| 診断・計測 | すべて移植。ただし `?fs=` と `?cache=` は移さず、**常にロングポーリング・永続キャッシュなし** |
| APIキーのWorker化 | 移植が終わったあとの別作業（フェーズ4）。それまでは `system_keys/*` を取得して直接呼ぶ現状のまま。呼び出しは `lib/imageUpload.ts`・`lib/push.ts`、Geminiの1か所にまとめる |
| 旧URL | リダイレクト用ファイルを、無期限に残す（`public/*.html`）。共有・QR・通知に入っている `app.html#<ID>`・`answer.html?id=…` などが、動き続ける |
| ルート（確定） | 下の「ルート」のとおり |

## 公開先
| | リポジトリ | 公開URL | `base` |
| --- | --- | --- | --- |
| 検証用 | `ProblemPosting-staging` | `https://appsforschool.github.io/ProblemPosting-staging/` | `/ProblemPosting-staging/`（既定） |
| 本番 | `ProblemPosting` | `https://appsforschool.github.io/ProblemPosting/` | `/ProblemPosting/`（Actions が、リポジトリ名から自動で決める） |

バックアップ：本番リポジトリに、`pre-spa` タグと `legacy` ブランチを作成済み（元の最新コミットは `b2bd9dd…`）。戻すときは、Settings → Pages の配信元を `legacy` ブランチにする。

## ルート（確定）
| 新しいルート | 旧URL |
| --- | --- |
| `#/login` | `index.html` |
| `#/`（`#/books` に置き換え） | `app.html`（ハッシュなし） |
| `#/books`、`#/cards` | `app.html#books`、`#cards` |
| `#/books/:id`、`#/cards/:id`（一覧を出して、出題設定のモーダルを開く） | `app.html#<ID>` |
| `#/open/:id`（IDを調べて、上の2つのどちらかへ） | `app.html#<ID>`（旧URLの変換先） |
| `#/books/new`、`#/cards/new` | `make.html`、`makeCard.html` |
| `#/books/:id/edit`、`#/cards/:id/edit` | `edit.html?id=`、`editCard.html?id=` |
| `#/books/:id/answer`、`#/cards/:id/answer`（`?shuffle=1`・`?favoritesOnly=1`・`?flip=1`） | `answer.html?id=…`、`answerCard.html?id=…` |
| `#/live/:id`、`#/live/:id/host` | `liveAnswer.html?id=`、`liveHost.html?id=` |
| `*` | 存在しないパス：「指定されたページは見つかりませんでした。」のアラート → OKでホーム |

## 挙動の変更点（現行と違う点。いずれも、ユーザーの了承・指示によるもの）
- **出題設定のモーダルの、戻るボタン**：現行は、開くとハッシュだけが `#<ID>` になり、戻るボタンを押すと、ハッシュだけが戻って、**モーダルは開いたまま**。新サイトは、開くと `#/books/:id`（暗記カードは `#/cards/:id`）に移り、閉じると `#/books` に置き換える。**戻るボタンで、モーダルが閉じる**。（ユーザー了承済み。実装は、ホームの段階）
- 共有・QRのURLは、現行と同じ `…/ProblemPosting/app.html#<ID>` の形のまま（変えない）。
- **記述式の採点中の表示（ユーザーの指示）**：「採点中...」の下に、「○○で試行中...（n/4）」を出す（`features/answer/gemini.ts` の `onAttempt`）。採点の中身・モデルの順序・結果は、現行と同じ。
- **暗記カードのスワイプ（互換のため）**：現行は、`pointerdown` で、無条件にポインターをキャプチャしていた。最新のChromeでは、これで、カード内のボタン（「答えをみる」「次へ」）の `click` が、ボタンに届かず、マウスで押せなくなる（動作確認で再現）。**横に動き始めたとき（10px以上）だけ**キャプチャする形にした。タップ・スワイプの判定（60px以上・横が優位）は、現行と同じ。

- **【3c-④で実装済み】暗記カードの編集の「公開の固定」を、問題集に合わせる（ユーザーの指示）**：現行は、問題集の編集では、一度公開すると非公開に戻せないが**管理者だけは戻せる**。暗記カードの編集（`editCardScript.js`）は、**管理者も戻せない**。新サイトでは、暗記カードも、問題集と同じ（管理者は戻せる。固定のメッセージも、管理者には出さない）にする。
- **【3c-②で実装済み】編集で、下書きを復元しても、既存の画像が消えないようにする（ユーザーの指示。現行の不具合の修正）**（暗記カードには画像がないので、対象外）：現行は、下書き（`problemBookBackup_edit_<ID>`・`cardDeckBackup_edit_<ID>` の問題）に画像のURLが入らないため、復元して保存すると、既存の画像が外れる。新サイトでは、**編集の下書きの問題に、`imageUrl` を足す**（任意の項目。旧サイトが読んでも、そのまま `prefill.imageUrl` として使われるので、互換）。JSONの書き出し・読み込みの形は、変えない（JSONの読み込みで、画像が引き継がれないのは、現行どおり）。新しく選んだ（まだアップロードしていない）画像は、下書きに入らない。
- **【3c-②（問題集）・3c-④（暗記カード）で実装済み】編集の読み込みに失敗したとき、読み込み画面が止まったままにならないようにする（ユーザーの指示。現行の不具合の修正）**：現行は、アラートを出すだけで、読み込み画面が残り続ける。**【仮】アラートのあと、一覧へ戻る**（「問題集が見つかりません。」のときと同じ動き）。自分のユーザー情報の取得に失敗したときも、同じ（現行は、アラートも出ずに、止まっていた）。空の入力欄を出すと、そのまま保存して、既存の問題集を空で上書きしてしまうため、入力欄は出さない。
- **【3c-①】小さな違い（いずれも、不正なデータを読み込んだときなど、ふだんは起きない場面）**
  - 教科・学年に、選択肢にない値（JSON・下書きの `99` など）が入っているとき、現行は、選択欄が**空白**になる。新サイトは「**不明**」が選ばれた表示になる（保存される値は、どちらも `0`）。
  - JSONの読み込み中に、形が違う問題（`answer` が数値など）で例外が出たとき、現行は、途中まで反映された状態になる。新サイトは、**何も反映されない**（アラートは、同じ）。
  - 下書きの復元の確認は、現行は、ログイン状態の確定を待たずに出る（読み込み画面の最中）。新サイトは、確定後に出る。
  - 画面を離れた（ホームへ戻る・戻るボタン）とき、保存待ち（最後の入力から800ミリ秒以内）の下書きは、捨てる。現行も、ページごと消えるので、保存されない。

## 守ること
- `src/firebase.ts` の Auth の初期化は、全サイト一字一句同じ（SDK `12.14.0` 固定、アプリ名なし、`initializeAuth`、保存先 local→session→memory）。**高校見学の `firebase.ts` との差は、「追加」だけ**（`firebase/database` の `rtdb` と `rtdb〜` の別名、`deleteDoc`・`deleteField`・`increment` の書き出し）。
- `src/firebaseConfig.ts` は、問題投稿の既存の `firebase.js` から機械的に写した値。**`appId` だけが、高校見学と違う**（`…a1363adbab57f1ceec60e5`）。手で書き換えない。
- 既存のCSSは書き換えない（`src/styles/new/*.css` は、元のファイルのコピー。`login.css` ← `style.css`、`dialog.css` ← `appDialogStyle.css`）。
- Firestore・RTDBへの書き込みの形は変えない（`ProblemPosting_確認チェックリスト_現行版.md` の「付録A」）。
- `localStorage` のキー（`liveAudioMuted`、`problemBookBackup_*`、`cardDeckBackup_*`）は、名前も中身も変えない（同じオリジンの旧サイトと共有される。付録B）。
- `package.json` と `package-lock.json` の両方をコミットする（`npm ci` を使うため）。
- 秘密のファイル（`.dev.vars`、`key.json`）は、コミットしない。

## 既存の仕様書と食い違った点（コードを正とした）
- URLのパラメータは、`favorites` ではなく **`favoritesOnly=1`**（`answer.html`・`answerCard.html`）。`shuffle=1`・`flip=1` は、仕様書のとおり。
- 作成・編集の下書きバックアップが `localStorage` にある（仕様書の表にない）：`problemBookBackup_create`・`problemBookBackup_edit_<ID>`・`cardDeckBackup_create`・`cardDeckBackup_edit_<ID>`。
- ログアウトの「ログアウトしました。」のアラートは、問題投稿では**実際に見える**（OKを押すと、ログイン画面へ）。高校見学のように消さず、そのまま移す（ホームの段階）。
- `appId` が、高校見学と違う。`push.ts` の `KEY_DOC_ID` は、`onesignal_ProblemPosting`。

## 進み具合
| フェーズ | 内容 | 状態 |
| --- | --- | --- |
| 3前 | コードの調査、確認チェックリスト、ルートの確定、バックアップ、検証用リポジトリ | **完了** |
| 3a-① | 土台（Vite+React+TS、`firebase.ts`＋`rtdb`、認証、ダイアログ、読み込み画面と進捗、診断・計測、通知の部品）、**ログイン画面**、CSSの限定、公開設定、`app.html`・`404.html` の変換 | **完了（このzip）**。ブラウザ検証済み。**あなたの環境での動作確認は、これから** |
| 3a-② | ホームの一覧、並べ替え・絞り込み、募集中の表示（RTDB）、ドロワー、プロフィール、ユーザー一覧、「解いた人」、通知の初期化、`#/open/:id`、ログアウト | **完了（このzip）**。ブラウザ検証済み。**あなたの環境での動作確認は、これから** |
| 3a-③ | 出題設定のモーダル（`#/books/:id`・`#/cards/:id`）、募集の開始・参加・募集コメントの編集、問題集の共有、感想の閲覧・編集 | **完了（このzip）**。ブラウザ検証済み。**あなたの環境での動作確認は、これから**（⚠️ 本番とRTDB・通知を共有しているので、募集の確認は注意） |
| 3b-① | 共通の枠（`AppFrame`）の取り出し、解答（問題集）：4形式、AI採点（Gemini）、スキップ、お気に入り、結果、感想 | **完了（このzip）**。ブラウザ検証済み。**あなたの環境での動作確認は、これから** |
| 3b-② | 暗記カードの学習（`answerCard`）：裏返し・切り替え・スワイプ・お気に入り・感想。あわせて、3b-①の訂正（ドロワーのプロフィール）と、採点中のモデル表示の追加 | **完了（このzip）**。ブラウザ検証済み。**あなたの環境での動作確認は、これから** |
| 3c-① | 問題集の作成（`make`）：問題エディタ（4形式・選択肢・画像・JSON読み書き・下書き・入力チェック）、`prompts/`、`/books/new`。あわせて、**既存との見た目の差（互換モード）の補正** | **完了**（あなたの環境で確認済み） |
| 3c-② | 問題集の編集・削除（`edit`）。①の部品を共通のフォーム部品に切り出して使う。あわせて、**3a・3bの新旧比較（互換モードの差）と背景色の補正** | **完了**（あなたの環境で確認済み） |
| 3c-③ | 暗記カードの作成（`makeCard`）。基本情報の欄を、問題集と暗記カードで共通の部品に切り出した | **完了**。ブラウザ検証済み（現行の `makeCard.html` との新旧比較）。**あなたの環境での動作確認は、3c-④と、まとめて行う** |
| 3c-④ | 暗記カードの編集・削除（`editCard`）。③の共通部品を、編集に対応させた | **完了（このzip）**。ブラウザ検証済み（現行の `editCard.html` との新旧比較）。**あなたの環境での動作確認は、これから（3c-③とまとめて）** |
| 3d-① | ライブの**共通基盤 + 参加者（`liveAnswer`）**：RTDB購読・時刻の補正・音声・ダイアログ・ランキング・表彰台・景品・共有モーダル（QR）・`/live/:id`・`BGM/`・`live.css` | **完了（このzip）**。ブラウザ検証済み（現行の主催者＋現行／新サイトの参加者を、同じ台本で比較）。**あなたの環境での動作確認は、まとめて後ほど** |
| 3d-② | ライブの**主催者の進行（`liveHost`）**：待機・開始・出題・回答状況・締め切り・自動採点（選択式・単語）・結果・次へ・終了・中止 | **完了（このzip）**。ブラウザ検証済み。**あなたの環境での動作確認は、まとめて後ほど** |
| 3d-③ | ライブの**記述式の採点**（Geminiの一括採点・手動採点・AI結果の保留） | **完了（このzip）**。ブラウザ検証済み（Geminiは擬似の応答）。**あなたの環境での動作確認は、まとめて後ほど** |
| 3e | 旧URLの互換確認（全ページ分のリダイレクト） | **完了（このzip）**。ビルドしたアプリで検証済み。**あなたの環境での確認は、まとめて後ほど** |
| 3f | 本番への切り替え | **手順を用意（このzip）**。切り替えの実行は、ユーザー。テストは、実際の利用で確かめる（ユーザーの判断） |
| 4 | 後片付け、APIキーのWorker化 | 未着手 |

## 3a-①で作った部品
| 部品 | 場所 |
| --- | --- |
| 認証（`login`・`logout`、ログイン状態） | `auth/AuthProvider.tsx`（`logout` は、`logoutPush()` → `signOut()` の順） |
| 未ログインのとき、ログイン画面へ送る（元の場所を覚える） | `auth/RequireAuth.tsx`（`loadingText` で、ページごとの読み込み文言を渡せる） |
| ログイン画面 | `pages/LoginPage.tsx`（既存の `index.html` + `script.js`） |
| 読み込み画面・進捗 | `components/LoadingOverlay.tsx`、`lib/loadingStage.ts`（`useLoadingStage`：既存の `setLoadingStage` の「ゆっくり進める」動き、`createReadTracker`） |
| ダイアログ | `ui/DialogProvider.tsx`（`useDialog().alert / confirm`。既存の `AppDialog` と同じHTML構造・ID） |
| ページの外枠 | `components/PageShell.tsx`（`<div class="ui-page page-◯◯">`。**既存の `<body>` の役割**） |
| 通知の部品 | `lib/push.ts`（`startPush`・`logoutPush`・`sendPushToUsers`・`getAllOtherUserIds`・`sendPushToAllOthers`）、`components/PushButton.tsx` |
| 診断・計測 | `lib/perf.ts`、`lib/diag.ts`、`lib/recover.ts`、`lib/statusBadge.ts`（`#live-header` にも対応）、`components/PerfRouteWatcher.tsx` |
| 旧URLの変換 | `public/app.html`（`#books`・`#cards`・`#<ID>` → 新ルート。検索パラメータは引き継ぐ）、`public/404.html` |

### 既存との違い（意図したもの）
- 診断の「通信方式」の表示は、`long`（固定）と出す。
- ログイン画面の読み込み画面の文言は、既存と同じ段階で進む（「Firebaseに接続しています｡」25→60％ → 「ログイン状態を確認しています｡」65→95％ → 「ページを移動しています｡」100％）。
- QR読み取り（`html5-qrcode`）は、`unpkg` の `<script>` ではなく、使うときだけ読み込む（npmの部品）。
- ログイン画面のドロワー（高校見学の「アカウント情報」）は、問題投稿にはない。

## ページ間の読み込み（無駄の調査。コードを読んだ結果）
着手時の約束：ページ間の無駄な読み込み（毎回の全件取得、キャッシュの破棄）を、そのまま持ち込むかを、ホームの段階で決める。
- 既存のホームは、開くたびに、**自分の情報・問題集の全件・暗記カードの全件・`users_random` の全件**を、4本同時に取得する（`hedged` で、4秒で再送）。
- 画面を移ると、SPAでも、**同じ取得をやり直す**ことになる（既存と同じ挙動のため）。
- 改善の候補（記録のみ。実装しない。実装するなら、ユーザーの判断が要る）：一覧とユーザー情報を、画面を移っても使い回す。

## 検証の手順（毎回の納品のあと）
1. `npm install`（初回のみ。`package-lock.json` ができる）→ `npm run typecheck` → `npm run build`。
2. 検証用リポジトリに、コミット → プッシュ → Actionsが緑になるのを待つ。
3. 検証用のURLで、`ProblemPosting_確認チェックリスト_現行版.md` の、該当する項目を確認する（`Ctrl` + `Shift` + `R`）。

## 3a-②で作った部品
| 部品 | 場所 |
| --- | --- |
| ホームの画面 | `pages/HomePage.tsx`（既存の `app.html` + `appScript.js`）。ドロワー・シェア・並べ替え・絞り込み・ログアウト・プロフィール・ユーザー一覧・「解いた人」 |
| ホームの判定（ルート） | `lib/homeRoute.ts`（`parseHomeRoute`）。**`App.tsx` で、`<Routes>` の外で判定する**（ホームの画面を、ルートが変わっても作り直さないため） |
| データの取得・募集中の監視 | `features/home/useHomeData.ts`（既存の `onAuthStateChanged` の中身、`attachLiveSessionsListener` など。読み込みの順序・並行取得・`hedged` は、既存と同じ） |
| データの形・並べ方・絞り込み | `features/home/homeData.ts`（既存の `bookCache` / `deckCache` の配列に、名前を付けた。`[0]`=title … `[10]`=isPrivate） |
| カード・吹き出し・「解いた人」 | `features/home/ContentCards.tsx`（HTML構造・クラスは既存と同じ） |
| 「解いた人」のモーダル・ユーザー一覧（管理者） | `features/home/SolvedModal.tsx`、`features/home/UserListModal.tsx` |
| プロフィール | `features/ProfileModal.tsx`（`name`・`profileText`・`imageUrl` だけを `merge` で保存。**変更の通知は送らない**＝既存どおり） |
| ユーザーのキャッシュ・アバター・画像アップロード・日付 | `lib/userCache.ts`、`components/Avatar.tsx`、`lib/imageUpload.ts`、`lib/dateFormat.ts` |
| 想定外のエラーをアラートで表示 | `lib/errorAlerts.ts`（既存は、ホームとライブの2画面だけ。**その画面にいる間だけ**登録し、離れると外す） |
| CSS | `styles/new/app.css` ← `appStyle.css`（書き換えなし） |

### 3a-②の既存との違い（意図したもの）
- **ログアウトの「ログアウトしました。」のアラート**：既存は、ホームの上に出て、OKでログイン画面へ移る。新サイトは、ログアウトで、ログイン状態が変わるため、**ログイン画面の上に出る**（OKで閉じる）。見える文言と、OKを押す必要があることは、同じ。
- **ホームのカードをタップ**：アドレスが `#/books/<ID>`（暗記カードは `#/cards/<ID>`）になる。**出題設定のモーダルは、3a-③で接続する**（今は、アドレスが変わるだけ）。
- **「問題集を作成」「暗記カードを作成」**：作成の画面は3cで作る。それまでは、タップすると、「指定されたページは見つかりませんでした。」のアラートが出る。
- **ユーザーのアイコンの読み込み状況の数え方**：既存は、絞り込みで隠れるカードのアイコンも数えていた。新サイトは、表示されるカードだけを数える（最初は、絞り込みがないので、同じ）。
- 一覧の作り直し：既存は、絞り込み・並べ替え・募集の変化のたびに、一覧を作り直していた。新サイトも、そのたびに、カードを作り直す（強調の光の動きが、同じ条件で出るため）。

### 3a-②の確認の観点（チェックリストの該当）
`ProblemPosting_確認チェックリスト_現行版.md` の、2.（ホーム:一覧）と、5.（ドロワー・プロフィール・ユーザー一覧）、4.のうち「募集中の表示」だけ。出題設定・募集の開始・参加（3.の後半・4.の操作）は、3a-③。

## 3a-③で作った部品
| 部品 | 場所 |
| --- | --- |
| 出題設定のモーダル | `features/home/SettingModal.tsx`。ボタンの出し分け（編集・参加・スタート・一人で解く・募集コメント・感想）は、既存の `applyRecruitModeToSettingModal` と同じ条件。**「問題集のデータ」と「募集の状況」から、毎回、表示を決める**（既存は `classList` を、その都度、書き換えていた）。開くたびに、トグル・編集中の状態は、初期化される |
| 募集の開始 | `features/home/RecruitStartModal.tsx`（`liveSessions/<ID>` に、**既存と同じ14項目**を書く。成功したら、`sendPushToAllOthers`。待たない） |
| 共有 | `features/home/BookShareModal.tsx`（共有URLは、既存と同じ `…/app.html#<ID>`。QRは `api.qrserver.com`） |
| 感想 | `features/home/ImpressionModals.tsx`（一覧・編集。保存は `impressions.<ユーザーID>` の1項目だけ） |
| 補助 | `features/home/contentRef.ts`（ドキュメントの参照・URLの検索パラメータの組み立て）、`features/home/ensureUserCached.ts` |

### 3a-③の遷移先（**まだ無い画面**。タップすると、「指定されたページは見つかりませんでした。」→ OKでホーム）
| ボタン | 遷移先 | 作る段階 |
| --- | --- | --- |
| スタート（問題集）／一人で解く | `#/books/<ID>/answer?shuffle=1&favoritesOnly=1`（付けるのは、オンのものだけ） | 3b |
| スタート（暗記カード） | `#/cards/<ID>/answer?flip=1&favoritesOnly=1` | 3b |
| 編集 | `#/books/<ID>/edit`、`#/cards/<ID>/edit` | 3c |
| 待機画面へ（主催者） | `#/live/<ID>/host` | 3d |
| 参加する／待機画面へ（参加者） | `#/live/<ID>`（参加する場合は、`participants/<自分>` を書いてから） | 3d |

### 3a-③の既存との違い
- **戻るボタンで、モーダルが閉じる**（合意済みの、唯一の意図した違い）。モーダルの上に開いていた、募集開始・共有・感想のモーダルも、一緒に閉じる。
- 既存どおり（直さない）：募集中のあいだに隠した「編集」ボタンは、**募集が終わっても、開いたままのモーダルでは戻らない**（開き直すと戻る）。
- 既存どおり：お気に入りのトグルは、無効にならない（隠れることはある）。

### ⚠️ 確認するときの注意（本番と共有しているもの）
- 検証用サイトも、本番と**同じFirestore・RTDB・通知**を使う。**「募集を開始」すると、本番の一覧にも募集中が出て、全員（自分以外）に通知が飛ぶ**。確認するときは、事前に周知するか、静かな時間帯に、自分の非公開の問題集で行い、終わったら、**既存のサイトの待機画面から、「中止」する**（新サイトの待機画面は、3dで作る）。

## 3b-①で作った部品
| 部品 | 場所 |
| --- | --- |
| **共通の枠** | `components/AppFrame.tsx`（ヘッダー・シェア・ドロワー・ユーザー一覧・プロフィール。ホームと解答で共用。ページ固有のモーダルと本文は、関数で渡す）。ホームは、この枠に載せ替え済み（**載せ替え前後で、ホームの検証の出力が一致**） |
| 解答の画面 | `pages/AnswerPage.tsx`（既存の `answer.html` + `answerScript.js`）。ルートは `#/books/:id/answer`（`?shuffle=1&favoritesOnly=1`） |
| データ・判定・並べ替え | `features/answer/answerData.ts`（問題の形、`isSameIndexSet`、`shuffleArray`、`FavoriteEntry`、月間カウントのキー） |
| AI採点 | `features/answer/gemini.ts`（候補のモデルを順に試す。**キーの取得とモデル名は、既存のまま**。Worker化は、フェーズ4で、このファイルの中だけを変える） |
| CSS | `styles/new/answer.css` ← `answerStyle.css`（書き換えなし） |

### 3b-①の既存との違い
- 既存と同じ挙動のため、解答の画面は、ドロワー・シェア・プロフィール・ユーザー一覧を、ホームと同じものにした（枠の共通化のみ。見た目・動作は同じ）。
- 解答中の状態（選択・入力・採点の状態）は、画面の部品の状態として持つ（既存は、画面の要素を直接書き換えていた）。表示の条件は、既存の分岐と同じ。

### 3b-①で確定した現行の挙動（チェックリストにも反映）
- 単語記述：**前後の空白を除いた文字列**が、正解のどれかと**完全一致**（大文字小文字・全角半角は区別する）なら正解。
- 記述式：**6点以上**を、結果の「正解数」に数える。採点中は、閉じる手段を出さない。失敗したら、アラート →「もう一度」。やり直しでは、月間解答数を増やさない。
- スキップ：不正解扱いで、解答数（月間カウント）には数えない。
- 月間解答数（`users_random.monthlyProblemCounts.<年月>`）：答えたとき（スキップ以外）に、`increment(1)`。
- お気に入り：`users_random.favorites` に `{type:'problem', bookId, index}`（**index は、シャッフル・絞り込みの前の元の番号**）。
- 結果の表示のとき：問題集の `solvedBy` に、自分を `arrayUnion`。
- 画像の先読み：1枚8秒、全体3秒で打ち切る（超えた分は、裏で読み込みを続け、読み込み画面は先に閉じる）。

## 3b-②で作った部品
| 部品 | 場所 |
| --- | --- |
| 暗記カードの学習 | `pages/AnswerCardPage.tsx`（既存の `answerCard.html` + `answerCardScript.js`）。ルートは `#/cards/:id/answer`（`?flip=1&favoritesOnly=1`） |
| 感想を書くモーダル（解答の2画面で共通） | `features/answer/ImpressionWriteModal.tsx`（`AnswerPage` も、これを使うように直した） |
| CSS | `styles/new/answerCard.css` ← `answerCardStyle.css`（書き換えなし） |
| 共通の枠への追加 | `AppFrame` に、`hideShare`（暗記カードの画面には、シェアがない）と `drawerProfileStartsInEditMode`（ホームは編集の状態、解答の2画面は閲覧の状態で、プロフィールを開く）を追加 |

### 3b-②の実装の方針
- **裏返し・切り替え・スワイプは、既存と同じ順序で、CSSの class を直接付け外しする**（React の再描画に任せない）。`transitionend` の待ち、強制リフロー（`offsetWidth`）、`requestAnimationFrame` の順序に、見た目が依存するため。これらの要素の `className` は、Reactから変えない。
- 文言（カードの表・裏・覗き見）も、既存と同じく、要素に直接書き込む。ゲージ・「n/m」・お気に入り・ボタンの有効無効は、Reactの状態。
- 画面を離れるときは、アニメーションのタイマーを止める。

### 3b-①の訂正（今回、直した）
- 解答の2画面（問題集・暗記カード）のドロワーの「プロフィールを編集」は、現行では、**閲覧の状態で開く**（`openProfileModal(myUserId)`）。編集の状態で開くのは、ホームだけ。3b-①では、共通の枠が、どの画面でも、編集の状態で開いていたので、直した。

### 3b-②で確定した現行の挙動（チェックリストにも反映）
- 出題順は、**常にシャッフル**（シャッフルの指定・許可は、ない）。「シャッフルして最初から」でも、シャッフルし直す。
- 暗記カードの画面の**ヘッダーには、シェアのボタン・モーダルがない**。感想のモーダルは、本文のあとにある（重なり順が、解答の画面と違う）。
- `solvedBy` は、最後のカードが抜けて、「終了！」を出すとき（500ms後）に書く。
- 「ホームにもどる」は、暗記カードの一覧（`#/cards`）へ。

## 3c-①で作った部品
| 部品 | 場所 |
| --- | --- |
| 問題集の作成 | `pages/MakePage.tsx`（既存の `make.html` + `makeScript.js`）。ルートは `#/books/new`（`RequireAuth page="make"`）。共通の枠（`AppFrame`）は使わない |
| 問題1つ分の入力欄 | `features/editor/ProblemCard.tsx`（既存の `<template id="problem-template">` と同じHTML・クラス）。**編集（②）でも使う**：保存済みの画像（`image.existingUrl`）が、最初からプレビューに出る作りにしてある |
| 入力中の問題のデータと操作 | `features/editor/bookDraft.ts`：`ProblemDraft`、`problemFromPrefill`（既存の `addProblemBlock(prefill)`）、`collectProblemForExport`、`enforceSingleCorrect`、`validateProblems`（入力チェック。順番・文言は既存と同じ） |
| 下書き（localStorage） | `features/editor/draftBackup.ts`：`loadBackup`・`saveBackup`・`clearBackup`、`useDraftBackupScheduler`（暗記カード③④でも使う） |
| JSONの書き出し | `features/editor/jsonFile.ts`：`downloadJsonFile`・`safeFileName`（暗記カードでも使う） |
| 教科・学年の選択肢 | `features/editor/constants.ts`（`SUBJECT_OPTIONS`・`GRADE_OPTIONS`、`normalizeSelectValue`） |
| CSS | `styles/new/make.css` ← `makeStyle.css`（**書き換えなし**。`cmp` で一致を確認済み）。**補正は、別ファイル `styles/parity.css`** |
| AI用プロンプト | `public/prompts/book-prompt.md`・`card-prompt.md`（既存の `prompts/` から、そのままコピー。`hoge.txt` は、どのページからも参照されていないので、持ち込まない） |

### 3c-①の実装の方針
- 既存は、入力欄（DOM）が状態を持っていた。新サイトは、**データ（`ProblemDraft`）で持つ**。HTMLの構造・クラスは、既存と同じ（CSSを無改変で使うため）。
- **下書きの保存のきっかけは、既存と同じ**：`.make-container` の `input`・`change` だけ（800ミリ秒の遅延）。React の状態の変化ではなく、**ネイティブのイベント**で受ける。そのため、「問題を追加」「選択肢を削除」などのボタンだけでは、保存されない（既存と同じ）。JSONファイルの選択（`change`）でも、保存の予約が入る（既存と同じ）。
- 保存する内容は、保存の瞬間の最新の状態（`formRef`）。JSONの読み込みの直後だけは、新しい状態を直接渡して、すぐ保存する（既存の `saveBackupNow()`）。
- 作成に成功したあとの遷移は、`navigate('/books')`（履歴に積む。既存の `location.href` と同じ）。

### ⚠️ 既存との見た目の差（補正）— 3c-①で見つけた、プロジェクト全体の前提
**現行のページは、ログイン（`index.html`）を除いて、`<!DOCTYPE html>` が無く、ブラウザの「互換モード（quirks）」で描かれている。新サイトは標準モード。** CSSを無改変でコピーしても、次の2つの差が出る。

| 差 | 現れ方 | 補正（`styles/parity.css`） |
| --- | --- | --- |
| 互換モードでは、文字を含まない行に、ストラット（文字の高さ分の余白）が付かない | 空の `<textarea>` の下に、約8pxの隙間ができる（作成画面で、問題カード1つが15px高くなった） | `.page-make textarea { vertical-align: top }` |
| 現行は、`<body>` の背景色が、画面全体（キャンバス）に広がる | 内容が画面より短いと、下が白く残る | `html.ui-new:has(.page-make) { background-color: #eef1f5 }`（塗りだけ。レイアウトは変えない） |

- **確認の方法**：現行の `make.html` + `makeScript.js` を、そのまま、擬似のFirestoreで動かして、新サイトと**同じ操作を行い、全要素の位置・大きさ・色（スマホ幅・PC幅）を比べる**（`pp-test-harness/make/testMake.py`）。補正の前は、問題カードの高さが違い、補正のあとは、全要素が一致した。
- **3a・3b（ホーム・解答・暗記カードの学習）の確認（3c-②で実施）**：現行のページを、そのまま動かすのは、データの用意が大きいため、次の方法にした。**同じ新サイトのページを、標準モードと互換モード（`<!DOCTYPE html>` なし＝現行と同じ描画）で描き、全要素の位置・大きさ・色を比べる**。この方法は、作成画面で**「新サイトを互換モードで描くと、現行の `make.html` と署名が完全に一致する」ことを確かめて**から使った（`pp-test-harness/parity/`）。
  - ホーム（一覧・設定モーダル・ライブ募集・ドロワー・暗記カード一覧とモーダル）、解答（単数・複数・単語・記述・各モーダル）、暗記カード（表・裏・次のカード）を、スマホ幅とPC幅で比較。**位置・大きさは、小数まで一致**（署名の1px差は、アニメーション途中の丸め）。**空の `textarea` の隙間のような、互換モードの差は、作成・編集の画面だけ**だった。
  - **背景色の差は、3a・3bのページにも出ていた**（画面が内容より高いと、下が白く残る。解答は696px、暗記カードは651pxの高さ）。**`parity.css` で、`app`・`answer`・`answerCard`・`make`・`edit` に補正した**。補正後、キャンバスの背景色は、4ページとも、ページの背景色（`#eef1f5`）と一致。
  - **この比較の限界**：現行のホーム・解答・暗記カードを、実際に動かして比べたものではない（DOMが現行と同じことは、各段階の機能テストで確認している）。**比べた状態以外（ユーザー一覧・プロフィールの編集・共有・感想のモーダル、解答の結果画面など）は、未確認**。気づいたときは、`parity.css` に足す。
- 全ページを互換モードにする（`index.html` の `<!DOCTYPE html>` を消す）案もあるが、ログイン画面（現行が標準モード）の見た目が変わるので、採っていない。

### 3c-①で確定した現行の挙動（チェックリストにも反映）
- **通知（作成）**：**公開で作成したときだけ**、自分以外の全員へ。件名「新しい問題集が公開されました」、本文「「<タイトル>」が公開されました。」、`topic` は `book-published-<ID>`、URLは `./answer.html?id=<ID>`。非公開なら送らない。
- 書き込みの形：`addDoc`（`ProblemPosting/books/data`：`title, description, subjectId, gradeId, madeBy, problemCount, shuffleProblems, isPrivate, createdAt, updatedAt`）→ `writeBatch` で `problems`（`no, problem, choices, answer, answerType, modelAnswer, gradingCriteria, shuffleChoices, explanation, imageUrl`）。**新旧で、書き込みの中身が一致することを確認済み**。
- 下書きに、**画像は入らない**。JSONの書き出しにも、画像は入らない。JSONの書き出しの項目は、`title, description, subjectId, gradeId, shuffleProblems, problems`（`isPrivate` は含まない）。JSONの読み込みも、`isPrivate` は変えない。
- 選択肢・単語記述の正解は、**最大6つ**（JSON・下書きから、7つ以上を読み込んでも、6つまで）。問題は、**0問にもできる**（作成時に「問題を1問以上追加してください。」）。
- このページは、ユーザー文書を読まない。読み込み完了の計測レポートは、管理者でも出ない。

### 3c-②〜④への申し送り（②は実装済み。③④の参考として残す）
**`make` と `edit` は、ほぼ同じではない**（差分を読んだ結果）。編集は、次を足す。①の部品の上に、足すこと。

| 編集で足すもの（`edit`） | 内容 |
| --- | --- |
| 読み込み | ユーザー情報・問題集・問題を同時に取得（暗記カードは2本）。`updateLastChecked` は、**`loadBookData` のあと、必ず呼ぶ**（見つからない・権限がない場合も。※3c-①の申し送りに「早期の `return` では呼ばれない」と書いたのは、誤り） |
| 権限 | `madeBy` が自分でなく、管理者でもない →「編集できません」「この問題集を編集する権限がありません。」「ホームにもどる」（`#/books` へ）。**一般には、作成者IDの欄が出ない** |
| 公開の固定 | `wasAlreadyPublic && !meIsAdmin` で、公開・非公開のラジオを無効にし、メッセージを出す。保存のとき、`isPrivate = wasAlreadyPublic && !meIsAdmin ? false : …`。**暗記カードも、これに合わせる**（上の決定） |
| 作成者ID | 管理者だけ。空だと「作成者のユーザーIDを入力してください。」。下書きに `madeBy` も入る（管理者のとき） |
| 画像 | 既存のURLを保持・削除・差し替え（`ProblemImage` に対応済み） |
| 保存 | `writeBatch` で、問題集を更新 + **既存の `problems` を全部消して、新しいIDで作り直す**。通知は、`!wasAlreadyPublic && !isPrivate`（**非公開から公開に変わったときだけ**）。成功→「問題集を更新しました！」→ 一覧へ |
| 削除 | 確認（`danger`）→ `problems` と問題集を `writeBatch` で削除 →「削除しました。」→ 一覧へ |
| 下書き | キー `problemBookBackup_edit_<ID>`。復元は、**公開の固定のときは、`isPrivate` を復元しない**（`if (!wasAlreadyPublic)`）。**【決定】問題に `imageUrl` を足す** |
| JSON | 確認の文言が違う：「…現在の問題はすべて置き換えられますが…（画像は引き継がれません）」 |
| ルート | `#/books/:id/edit`。`id` は、必ずある（現行の「問題集が指定されていません。」は、新サイトでは起きない） |

- **暗記カード（③④）**：`makeCard`↔`make`、`makeCard`↔`editCard` を、差分で読んでから、共通化する（`make`↔`edit` が、見た目より違ったため）。CSSは、`make`↔`makeCard`、`edit`↔`editCard` が、それぞれ5行差（無改変でコピーできる）。
- **新旧比較**：③④も、`pp-test-harness/make/` の方式（現行のHTML+JSを、擬似Firestoreで動かして、新サイトと、同じ操作・同じ出力を比べる）で確認する。

## 3c-②で作った部品
| 部品 | 場所 |
| --- | --- |
| 問題集の編集・削除 | `pages/EditPage.tsx`（既存の `edit.html` + `editScript.js`）。ルートは `#/books/:id/edit`（`RequireAuth page="edit"`）。ホームの設定モーダルの「編集」から、すでにつながっている |
| 作成・編集で共通の入力フォーム | `features/editor/BookEditorForm.tsx`（`mode="make"|"edit"`）。編集のときだけ、作成者ID欄（管理者にだけ表示）・公開の固定メッセージ・削除ボタン・説明文の違いが出る。**`MakePage` も、これを使う形に書き直した**（書き直したあと、作成画面の新旧比較をやり直して、退行がないことを確認） |
| フォーム全体のデータと下書き・JSON | `features/editor/bookForm.ts`：`BookFormState`、`collectBackupSnapshot`・`applyBackupSnapshot`（`keepVisibility`・`isAdmin`）、`exportBookData`、`checkImportedBookJson`・`applyImportedBookJson` |
| CSS | `styles/new/edit.css` ← `editStyle.css`（**書き換えなし**。`cmp` で一致を確認済み）。補正は `styles/parity.css`（`.page-edit textarea`、背景色） |

### 3c-②で確定した現行の挙動（チェックリストにも反映）
- **読み込み**：ユーザー情報・問題集・問題（`orderBy('no')`）を同時に取得。ユーザー文書がなくても、止まらない（一般として扱う。解答画面とは違う）。問題の `answerType` がなければ、正解が1つなら単数選択、それ以外は複数選択として扱う。
- **権限**：作成者でも管理者でもないと、全面に「編集できません」。このとき、読み込み画面は閉じる（`finishLoading` は呼ばない＝計測レポートなし、下書きの確認もなし）。
- **作成者ID（管理者のみ）**：下書きにも入る。更新で、空だと「作成者のユーザーIDを入力してください。」（**タイトルの確認の次、問題数の確認の前**）。
- **公開の固定**：`wasAlreadyPublic && !meIsAdmin`。保存のとき、画面を迂回して非公開にしても、`isPrivate = false`。下書きを復元しても、公開設定は変えない。
- **更新**：問題集を `update`（`madeBy` は、管理者のときだけ）+ 既存の `problems` を全部 `delete` + 新しいIDで `set` を、1つの `writeBatch`。**通知は、非公開から公開に変わったときだけ**（URL `./answer.html?id=<ID>`、`topic` は `book-published-<ID>`）。画像は、新しく選んだものだけアップロードし、保存済みの画像は、そのまま保持、削除したものは空にする。
- **削除**：確認（「削除する」・`danger`）→ `problems` と問題集を `writeBatch` で削除 →「削除しました。」→ 一覧へ。
- **新旧比較の結果**：80項目中70項目が一致。差の10項目は、すべて想定どおり（遷移先の表記5項目、読み込み失敗の修正1項目、下書きの `imageUrl` 2項目、下書きを復元して保存したときの画像2項目）。
- **読み込み前の状態**：問題は0件で始まる（作成画面のように、空の問題を1つ用意しない）。「権限なし」の全面表示の下に、空のカードが透けないように、現行に合わせた。

### 3c-②の既存との違い（意図したもの。付録Cにも記載）
- 読み込み失敗で、一覧へ戻る（現行は、止まったまま）【仮】。
- 下書きの問題に `imageUrl` が入る。**旧サイト（現行の `edit.html`）が、新サイトで保存した下書きを読んでも、そのまま画像として使う**（互換）。新サイトが、旧サイトの下書き（`imageUrl` なし）を読むと、画像は外れる（現行と同じ）。

## 3c-③で作った部品
| 部品 | 場所 |
| --- | --- |
| 暗記カードの作成 | `pages/MakeCardPage.tsx`（既存の `makeCard.html` + `makeCardScript.js`）。ルートは `#/cards/new`（`RequireAuth page="makeCard"`）。共通の枠（`AppFrame`）は使わない |
| 暗記カードの入力フォーム全体 | `features/editor/DeckEditorForm.tsx`（`mode="make"|"edit"`。**編集（3c-④）でも使う**） |
| カード1枚分の入力欄 | `features/editor/CardItem.tsx`（既存の `<template id="card-template">` と同じHTML・クラス。作成・編集で共用） |
| カード・フォーム全体のデータと下書き・JSON | `features/editor/cardDraft.ts`：`DeckFormState`、`cardFromPrefill`、`collectDeckBackupSnapshot`・`applyDeckBackupSnapshot`、`exportDeckData`、`checkImportedDeckJson`・`applyImportedDeckJson`、`validateCards` |
| **基本情報の欄（問題集・暗記カードで共通）** | `features/editor/BasicInfoFields.tsx`（`kind="book"|"deck"`。ID・クラスの接頭辞、文言、チェックボックス、作成者ID欄・固定メッセージの差し込み口）。**`BookEditorForm` も、これを使う形に書き直した**（書き直したあと、作成・編集の新旧比較をやり直して、退行がないことを確認：作成4件・編集10件の差のまま） |
| CSS | `styles/new/makeCard.css` ← `makeCardStyle.css`（**書き換えなし**。`cmp` で一致を確認済み）。補正は `styles/parity.css`（`.page-makeCard textarea`、背景色） |
| 下書き・JSONの共通部品 | 3c-①の `draftBackup.ts`・`jsonFile.ts` を、そのまま使う |

### 3c-③で確定した現行の挙動（チェックリストにも反映）
- **最初に、カードの入力欄が2枚**（問題集は1問）。カードは「表面」「裏面」だけ（画像・回答形式はない）。題は「カード N」。0枚にもできる（作成時に「カードを1枚以上追加してください。」）。`MAX_CARDS = 100` は、定義だけで、使われていない（**枚数の上限はない**）。
- **入力チェックの順番**：タイトル → カードが0枚 → 各カードの表面 →（同じカードの）裏面。文言は「〇枚目の表面を入力してください。」「〇枚目の裏面を入力してください。」。
- **作成**：`ProblemPosting/cards/data` に `addDoc` を**1回**（`title, description, subjectId, gradeId, madeBy, allowFlip, isPrivate, cardCount, cards:[{front, back}], createdAt, updatedAt`）。**サブコレクション・`writeBatch` は使わない**。保存中の表示は「暗記カードを保存しています｡」（50→95%）。
- **通知**：**公開で作成したときだけ**。件名「新しい暗記カードが公開されました」、本文「「<タイトル>」が公開されました。」、`topic` は `card-published-<ID>`、URLは `./answerCard.html?id=<ID>`。
- **作成のあと**：「暗記カードを作成しました！」→ 下書きを消す → **暗記カードの一覧**（`#/cards`。既存は `./app.html#cards`）。**左上の←は、問題集の一覧**（`#/books`。既存は `./app.html`。暗記カードの一覧ではない）。
- **下書き**：キー `cardDeckBackup_create`。**入力のまま（trimしない）**保存。保存のきっかけ・復元の確認は、問題集の作成と同じ。**カードの要素が `null`・空の場合は、空のカードになる**。
- **JSON**：書き出しは `title, description, subjectId, gradeId, allowFlip, cards`（`isPrivate` は含まない。前後の空白は取り除く。ファイル名は、タイトル。空なら `card-deck.json`）。読み込みの確認は「〇枚を読み込みます。現在入力中のカードはすべて置き換えられますがよろしいですか？」。エラーの文言は「JSONの形式が正しくありません。」「cards配列が見つからないか、中身が空です。」。読み込むと、すぐ下書きに保存する。
- **新旧比較の結果**：49項目中45項目が一致。差の4項目は、遷移先の表記（2項目）と、不正な学年ID（99）を読み込んだときの選択欄の表示（2項目：現行は空白、新サイトは「不明」）。

### 3c-④への申し送り
- `editCard` は、`makeCard` との差分を読んでから作る（作成と編集で、読み込み・権限・公開の固定・削除が違う）。上記の「3c-②で確定した現行の挙動」の表を、暗記カードに読み替える。**暗記カードは、`updateDoc` と `deleteDoc`**（`writeBatch` ではない。`cards` が文書の中の配列のため）。
- 決定済み：**公開の固定は、問題集に合わせる（管理者は戻せる）**。**下書きの復元で画像の問題はない**（暗記カードに画像はない）。**読み込み失敗は、一覧（`#/cards`）へ戻す**【仮】。
- 作成者ID欄の有無・位置は、`editCard.html` で確認する（`BasicInfoFields` の `afterDescription` に入れる）。

## 3c-④で作った部品
| 部品 | 場所 |
| --- | --- |
| 暗記カードの編集・削除 | `pages/EditCardPage.tsx`（既存の `editCard.html` + `editCardScript.js`）。ルートは `#/cards/:id/edit`（`RequireAuth page="editCard"`）。ホームの設定モーダルの「編集」から、すでにつながっている |
| 入力フォーム全体 | `features/editor/DeckEditorForm.tsx`（`mode="edit"` に対応：作成者ID欄・公開の固定メッセージ・削除ボタン・説明文の違い・ボタンの文言） |
| データ・下書き | `features/editor/cardDraft.ts`：`DeckFormState` に `madeBy` を追加。`collectDeckBackupSnapshot`（`includeMadeBy`）・`applyDeckBackupSnapshot`（`keepVisibility`・`isAdmin`） |
| CSS | `styles/new/editCard.css` ← `editCardStyle.css`（**書き換えなし**。`cmp` で一致を確認済み）。補正は `styles/parity.css`（`.page-editCard textarea`、背景色） |

### 3c-④で確定した現行の挙動（チェックリストにも反映）
- **読み込み**：ユーザー情報と暗記カードを同時に取得（問題の一覧はない）。ユーザー文書がなくても止まらない（一般として扱う）。カードが0枚なら、空のカードを1枚用意する。読み込みが終わるまでは、カードは0枚（作成画面のように、空のカードを2枚用意しない）。
- **権限**：作成者でも管理者でもないと、全面に「編集できません」「この暗記カードを編集する権限がありません。」。「ホームにもどる」は、**暗記カードの一覧**（`#/cards`）へ。このとき、読み込み画面は閉じる（`finishLoading` は呼ばない＝計測レポートなし、下書きの確認もなし）。見つからないときは「暗記カードが見つかりません。」→ 暗記カードの一覧へ。
- **作成者ID（管理者のみ）**：下書きにも入る。更新で、空だと「作成者のユーザーIDを入力してください。」（**タイトルの確認の次、カード数の確認の前**）。
- **更新**：`updateDoc` を**1回**（`title, description, subjectId, gradeId, allowFlip, isPrivate, cardCount, cards, updatedAt`。`madeBy` は、管理者のときだけ）。`writeBatch` は使わない。**通知は、非公開から公開に変わったときだけ**（URL `./answerCard.html?id=<ID>`、`topic` は `card-published-<ID>`）。保存中の表示は「暗記カードを更新しています｡」（40→95%）。
- **削除**：確認（「削除する」・`danger`）→ `deleteDoc` を1回 →「削除しました。」→ 暗記カードの一覧へ。保存中の表示は「暗記カードを削除しています｡」。
- **下書き**：キー `cardDeckBackup_edit_<ID>`。管理者のとき、`madeBy` も入る。復元は、公開済みなら、公開設定を変えない（問題集と同じ）。
- **左上の←**：**問題集の一覧**（`#/books`。作成画面と同じ）。
- **新旧比較の結果**：70項目中57項目が一致。差の13項目は、すべて想定どおり：遷移先の表記（5項目）、**管理者の公開固定（6項目：ご指示による変更）**、読み込み失敗の修正（2項目）。一般ユーザーの公開固定（UIを迂回しても非公開にならない）、更新・削除の失敗、権限なし、通知の条件は、新旧で一致。

### 3c-④の既存との違い（意図したもの。付録Cにも記載）
- **管理者は、公開済みの暗記カードを、非公開に戻せる**（現行は、管理者も戻せなかった。ご指示により、問題集に合わせた）。固定のメッセージも、管理者には出ない。
- 読み込みに失敗したとき（暗記カードのデータが壊れている・取得の失敗）は、アラートのあと、暗記カードの一覧へ戻る（現行は、止まったまま）【仮】。

### 3cの完了と、次（3d以降）
- 3c（作成・編集）は、これで一通り作った：問題集・暗記カードの、作成・編集・削除。**あなたの環境での動作確認は、3c-③・3c-④を、まとめて行う**（3c-①・3c-②は確認済み）。
- 次は **3d（ライブ：主催者・参加者）**。`liveHost`・`liveAnswer` は、RTDB（`liveSessions/{問題集ID}`）を使うので、書き込みの形（付録A）に特に注意する。**作るときは、新旧比較（現行を動かして比べる）に、互換モードの差・背景色の補正の確認を含める**。
- 残っている確認：3a・3bの比較は、現行を実際に動かしたものではない。比べた状態以外（ユーザー一覧・プロフィール編集・共有・感想のモーダル、解答の結果画面など）は未確認（`parity/parityProbe.py` に足して確認できる）。

## 3d-①で作った部品（ライブ：共通基盤 + 参加者）
| 部品 | 場所 |
| --- | --- |
| 参加者の画面 | `pages/LiveAnswerPage.tsx`（既存の `liveAnswer.html` + `liveAnswerScript.js`）。ルートは `#/live/<問題集ID>`（`RequireAuth page="live"`）。ホームの「参加」から、すでにつながっている |
| 画面の骨組み | `features/live/LiveAnswerView.tsx`：**既存の `liveAnswer.html` の `<body>` の中身を、そのまま写した**（`liveAnswer.html` から生成。内側のHTMLは同じ文字列）。ホームへ戻るリンクだけ、`./app.html` → `#/books`。**props・state を持たず、一度だけ描く**（`memo`） |
| 画面の動き | `features/live/LiveAnswerController.ts`：既存の `liveAnswerScript.js` を、**関数ごとに、そのまま移した**（フィールド＋メソッド）。購読・タイマーは、`destroy()` で、すべて止める |
| ランキング・点数・順位の入れ替え | `features/live/leaderboard.ts`（`LeaderboardEngine`）：順位の入れ替え（FLIP）・点数のカウントアップ・結果発表の3段階。**主催者の画面（3d-②）でも使う** |
| 音声 | `features/live/liveAudio.ts`（既存の `liveAudio.js`）。**画面に入ったときに、はじめて作る**（`getLiveAudio()`。既存は、ページを開いたときに登録）。ミュートは `liveAudioMuted`。BGMは `public/BGM/marbletechno2.mp3`（`BASE_URL` 付き） |
| ダイアログ | `features/live/liveDialog.ts`（既存の `liveDialog.js`）。骨組みの中の `#app-dialog-modal` に結びつける（共通の `DialogHost` とは、ボタンのクラスが違うため、別） |
| QR・シェア | `features/live/qrShare.ts`：`qr-code-styling` を `unpkg` から、画面に入ったときに読み込み始める（既存と同じ。npmの依存は増やさない）。共有するURLは、既存と同じ `…/app.html#<ID>` |
| ユーザー情報・虹色の名前 | `features/live/userInfo.ts`：共通の `userCache` を使う。**画面に入るとき、`resetUserCache()`**（既存は、ページごとに空から始まった） |
| 共通の枠の拡張 | `components/PageShell.tsx`：`plain`（`ui-page` を付けない＝共通のダイアログCSSを当てない／共通の `DialogHost` を置かない）と `rootRef`。`lib/errorAlerts.ts`：表示のしかたを差し替えられる（ライブは独自ダイアログ） |
| CSS | `styles/new/live.css` ← `liveStyle.css`（**書き換えなし**。`cmp` で一致を確認済み。**主催者の画面（3d-②）も、同じCSSを使う**）。補正は `styles/parity.css`（`.page-live textarea`） |

### ⚠️ ライブだけ、書き方を変えた（設計の判断）
- これまでの画面は、入力欄・表示を、Reactの状態で持って描いた。**ライブは、現行のスクリプトを、ほぼそのまま、コントローラーに移した**（骨組みを一度だけ描き、コントローラーが、要素を直接操作する）。
- **理由**：ランキングの順位の入れ替え（FLIP）、点数のカウントアップ、結果発表・表彰台の演出、タイマー、モジュール全体の状態（`resultsSequencePlayedIndex`・`finishedRevealStarted` など）が、DOM操作と強く結びついている。Reactの状態に直すと、動きの細部がずれやすい。「同じ挙動の移植のみ」を優先した。
- **代償**：Reactらしい作りではない。あとから機能を足すときは、`LiveAnswerController` の中に足す。主催者の画面（3d-②・③）も、同じ作りにする。

### 3d-①の検証（ライブ用の新旧比較）：`pp-test-harness/live/`
- **共有の擬似RTDB**：Pythonが、RTDBの「サーバー」になり、全ページに状態を配る（`harness.py`）。`.sv` の時刻・空のオブジェクトの消去・配列への変換など、RTDBの挙動を再現。
- **時計の固定**：`context.clock` を、止めて（`pause_at`）、歩幅（100ミリ秒）ずつ進める。**時計は、ページごとではなく、コンテキストで共有される**（ページごとに進めると、ページの数だけ進んでしまう）。`install` のあとは、止めないと、実時間でも進む。
- **乱数**：選択肢のシャッフルは `Math.random`。ページごとに、固定の乱数列にする。**Reactが、読み込み時に乱数を1回使う**ので、新サイトは、読み込み後に、乱数列を振り直す。
- **CSSのアニメーション・トランジション**は、止める（時計で進まないため）。画面の比較は、**署名（位置・大きさ・色）と、ピクセル**の両方。
- **シナリオA**（`testLive1.py`）：**現行の主催者のページに、画面操作で進行**させ、参加者2人（現行／新サイト）が、3問（単数・複数・単語）を、最後まで解く。待機・参加の取り消し・共有・ミュート・開始・カウントダウン・出題・回答・締め切り・時間切れ・正解発表・結果・次へ・最終結果（表彰台）・感想・終了・途中参加の拒否。**主催者が現行なので、「現行の主催者 ＋ 新サイトの参加者」の組み合わせの確認でもある**（チェックリスト15章）。
- **シナリオB**（`testLive2.py`）：主催者の役をPythonが演じる。記述式（入力・採点中・点数の発表・採点待ち）、スペシャルライブの景品モーダル、4位以下の順位表示、中止、セッションの消失、回答済みで再読み込み（復元）、開始後の途中参加の拒否。
- **シナリオC**（`testLive3.py`）：想定外のエラーの表示（独自ダイアログ・新旧）、画面を離れたときの後始末（新サイトのみ：購読1→0・BGM停止・離れたあとの書き込みなし）。
- **音声**（`testAudio.py`）：偽の `AudioContext`・`Audio` で、効果音・BGM・ミュートの実コードを、現行と同じ入力で動かし、作られる音の記録（404件）を比較。
- **結果**：RTDBの最終状態・書き込みの内容・音声の呼び出し・Firestoreへの書き込み・エラーは、すべて一致。画面は、**シナリオA 60枚、シナリオB 42枚が、署名もピクセルも一致**。差は、遷移先の表記（`app.html` と `#/books`）だけ。
- **時刻のぶれ**：ページの読み込みが、100ミリ秒ずれると、250ミリ秒ごとに更新されるタイマーの棒が、数px違って見える。同時に参加した人の書き込みの順序も、入れ替わる。コードの差ではない（比較は、これを許す）。

### 3d-①で確定した現行の挙動（チェックリストにも反映）
- **参加**：未参加で、すでに開始済み（`waiting` 以外）のセッションには、参加できない（「参加できません」「すでに開始済みのため、この問題集には参加できません。」）。**セッションが存在しないときでも、`participants/{自分}` は書く**（現行のまま）。
- **書き込み**：参加 `participants/{自分}`（`name`・`joinedAt`）、回答 `answers/{問題番号}/{自分}`（`raw`・`submittedAt`・`graded: false`。複数選択の `raw` は、**選んだ順の配列**）。`monthlyProblemCounts.{yyyymm}` を、`increment(1)`（Firestore）。感想は `impressions.{自分}`。
- **0点の人は、ランキングに載らない**。最終結果は、3位→2位→（ため）→1位の順に発表。4位以下の人には、「あなたの順位: n 位 (点)」。スペシャルライブで1位なら、景品モーダルを一度だけ。
- **画面のタイマー**：回答ボタンは、残り0秒になると、押せなくなる。無制限なら、「無制限」と表示。
- **想定外のエラー**は、独自ダイアログで、「予期しないエラーが発生しました:」＋内容。

### 3d-②への申し送り
- **主催者の画面も、同じ作り**（骨組み＋コントローラー）。`LeaderboardEngine`（主催者用の差は、`is-me` の有無など。`diff` で確認）・`userInfo`・`liveAudio`・`liveDialog`・`qrShare` を、そのまま使う。主催者のHTMLの骨組みは、`liveHost.html` から生成する。
- **検証**：新しい主催者 ＋ 現行の参加者（逆の組み合わせ）を、同じ台本（シナリオA）で比べる。基準は、「現行の主催者 ＋ 現行の参加者」。`harness.py` の `open()` は、`role='host'` で、現行／新サイトを切り替えられるようにする。
- **主催者の読み込み**：Firestoreの `system_keys/gemini`（キー）は、記述式の採点（3d-③）で使う。待機中の「募集コメント」の編集・制限時間の選択・「募集を中止する」は、②。

## 3d-②で作った部品（ライブ：主催者の進行）
| 部品 | 場所 |
| --- | --- |
| 主催者の画面 | `pages/LiveHostPage.tsx`。ルートは `#/live/<問題集ID>/host` |
| 骨組み | `features/live/LiveHostView.tsx`（`liveHost.html` から生成。ホームへのリンクだけ `#/books`） |
| 動き | `features/live/LiveHostController.ts`：`liveHostScript.js` の関数を、機械的に変換して写した（書式は、現行のセミコロン・二重引用符が残っている） |
| 共通部品 | `LeaderboardEngine`（主催者は `is-me` なし＝ユーザーIDに空文字を渡す）・`userInfo`・`liveAudio`・`liveDialog`・`qrShare` は、変更なし |

### 3d-②で確定した現行の挙動（そのまま移した）
- **募集コメントの保存の不具合は、直した**（ユーザーの指示）。現行は `rtdbRef(sessionRef, 'recruitComment')` で、SDK 12.14.0 では必ず `TypeError`。新サイトは `rtdbRef(rtdb, `liveSessions/<ID>/recruitComment`)`。**現行サイトは直していない。**
- カウントダウン中に再読み込みすると、カウントダウン画面のまま進まない（「中止」はできる）。
- 出題中に再読み込みすると、時間切れの自動締め切りと、時間バーの更新が動かない（手動の締め切りはできる）。
- 終了（`ended`）の書き込みの直後に、描画が `startBgm` を呼ぶ。SPAでは、画面を離れるときの `stopBgm` で止まる。

### 3d-②の検証
- `live/testHost1.py`（主催者を切り替え、参加者2人は現行。430px）・`testHost1w.py`（1280px）・`testHost2.py`＋`cmpHost2.py`（権限なし・問題集なし・セッションなし・中止・ホームへ戻る・記述式の採点画面・景品・再読み込み・後始末）。
- RTDB・Firestoreへの書き込み・画面の署名は一致。差は、時刻の100msのずれ、HOSTバッジのグラデーションの描画（数十ピクセル）、再読み込み直後の時間バー2px、遷移先の表記。
- **擬似 `rtdbRef` が実物より緩く、上の不具合を見逃していた**ため、直した。
- このサンドボックスで `npm ci` が使えたので、本物の依存で `npm run typecheck` と `vite build` が通ることを確認した。

## 3d-③で作った部品（ライブ：記述式の採点）
- 一括採点の呼び出しは、`features/answer/gemini.ts` の `gradeDescriptiveBatch`（追加のみ。Geminiの呼び出しは、引き続きこの1か所）。モデルの候補・依頼文・応答の形は、現行の主催者と同じ。
- 手動採点・AI結果の保留・確定の書き込みは、`LiveHostController`。
- `parity.css`：手動採点のつまみを `display: block`（`liveHost.html` は互換モードで、下に余白が出ないため）。
- 現行との違い：採点中に画面を離れた場合は、何も書き込まない（現行はページ移動で処理が止まるので、同じ結果になる）。
- 現行の挙動（そのまま）：採点の画面は、データが変わるたびに描き直すので、AIの採点中でもボタンが「AIに一括採点を依頼」に戻ることがある（コードを読んだ範囲。解答の追加などがあると起きる）。
- 検証：`live/testHost3.py`＋`cmpHost3.py`。Geminiへの送信内容・RTDBの最終状態・画面のピクセルが一致（募集コメントの場面は、直したので違う。つまみの `display` の指定だけ署名が違う）。実際のGeminiは呼んでいない。

## 3e：旧URLの互換
- `public/` に変換ファイルを8つ追加した（`make`・`makeCard`・`edit`・`editCard`・`answer`・`answerCard`・`liveAnswer`・`liveHost`）。それまでは `app.html` と `404.html` だけだった。
- パラメータ名は、現行のコードのとおり `shuffle`・`flip`・`favoritesOnly`（仕様書の `favorites` は古い）。`id` とこれら以外（`authdebug` など）は、そのまま引き継ぐ。
- **現行との違い**：`id` のないURLは「指定されたページは見つかりませんでした。」→ホーム（現行は、ページごとに別の文言のアラート）。サイトが作るURLには、必ず `id` がある。
- `manifest.json` は `start_url` だけ `./`（仕様どおり）。`scope` と `OneSignalSDKWorker.js` は、現行と同じ。
- 検証：`pp-test-harness/urls/urltest.py`（`vite build` の出力を、GitHub Pagesと同じ配置で配り、未ログインで19件のURLを開いて、ログイン後の戻り先を確認）。
- **3fで確認すること**：本番で、過去の通知・共有リンク・QR・ホーム画面のアイコンから開く。

## 3f：本番への切り替え
- ユーザーの判断で、事前の動作確認はせず、切り替えて、実際の利用で確かめる。3c-③以降は、ユーザーの環境では未確認のまま。
- 手順：本番の Settings → Pages の Source を「GitHub Actions」に → 本番のフォルダの追跡ファイルを `git rm -r` → 検証用の `git archive HEAD` を展開 → commit・push。
- 戻し方：Settings → Pages の Source を「Deploy from a branch」→ `legacy` / (root)。**戻るのは画面のコードだけで、書き込んだデータは戻らない。**
- 切り替え後の不具合の修正は、引き続き検証用に入れてから、同じ手順で本番へ反映する。


## お知らせ機能（T-eachから移植）と、問題投稿のWorker
- **新しい機能**（移行ではなく、ユーザーの指示による追加）。管理者が「全員」か「選んだ人」に送る。未読はホームでアラート（一度だけ・一度に5件まで）。メニューから履歴。管理者は送信・送信済み一覧・閲覧状況・削除。
- **Worker `problemposting-api`**：`worker/`・`wrangler.toml`・`shared/notices.ts`。認証とFirestore接続は、T-eachのコードと同じ。Secretは `FIREBASE_SERVICE_ACCOUNT` だけ。反映は手動（`npm run deploy:worker`）。GitHub Actionsは、画面だけを反映する。
- 保存先は `pp_notices`・`pp_notice_seen`（T-eachとは別）。**Firestoreのルールは変えていない**（ブラウザから読み書きできないことが前提。ルールに全体の許可がないかは未確認）。
- 自動のアラートは、ホームだけ。固定文の「ゲームモード公開」のお知らせは削除した。
- 画面：`features/notices/`・`lib/api.ts`・`lib/reload.ts`・`styles/notices.css`。
- 検証：`pp-test-harness/notices/`（実物のWorkerをNodeで動かし、Firestoreとログイン鍵は擬似）。Cloudflare・実際のFirestoreでは未確認。
- 検証用サイトと本番は、同じWorker・同じお知らせを使う。
- Geminiなどのキーを Worker に移す作業は、含まない。

## T-each連携（追加した機能）
- 解答モーダルの「T-eachで教えてもらう」（記述式の採点中は出さない）と、ホームの「T-eachはこちらから →」。`lib/teach.ts`・`AnswerPage.tsx`・`HomePage.tsx`・`styles/siteLinks.css`。
- リンク先は、`/ProblemPosting-staging/` では `T-each-staging`、それ以外は `T-each`（仕様書の一時的な書き換えはしない）。
- `n` は `originalIndex + 1`、`c` は提出した答え（500文字まで）。T-each側の受け口は、未確認。
