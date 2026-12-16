# 問題投稿 SPA移行 — 現在地（会話をまたいで引き継ぐための記録）

最終更新：フェーズ3b-②（暗記カードの学習）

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
| 3c | 作成・編集（問題集・暗記カード）、JSON、下書きバックアップ、削除 | 未着手 |
| 3d | ライブ（主催者・参加者、RTDB、時刻補正、音） | 未着手 |
| 3e | 旧URLの互換確認（全ページ分のリダイレクト） | 未着手 |
| 3f | 本番への切り替え | 未着手 |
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
