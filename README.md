# Tintory 筋トレ記録（PWA版）

旧PHP版（index / detail / log_edit / preset_edit / settings）をそのまま移植した、サーバー不要のスマホ用Webアプリです。

- 記録はまずスマホの中に保存され、Google Drive の「Tintory」フォルダにある `tintory-data.json` に自動で同期されます
- オフラインでも記録でき、電波が戻ったら同期します
- 複数の端末で使っても、記録ごとに新しい方が残るように結合されます
- Drive の権限は `drive.file`（このアプリが作ったファイルだけ触れる）なので、ほかのファイルは見えません

## ファイル構成

| ファイル | 役割 |
|---|---|
| index.html | 入口 |
| app.js | 画面（旧 index / detail / log_edit / preset_edit / settings） |
| store.js | スマホ内のデータ保存、結合、旧データの取り込み |
| drive.js | Google ログインと Drive 同期 |
| config.js | Google のクライアントIDを書く場所 |
| sw.js / manifest.webmanifest / icons | ホーム画面に追加してアプリとして動かすためのもの |
| vendor/chart.umd.min.js | グラフ（Chart.js 4.6.3）。オフラインでも動くように同梱 |

旧DBの接続情報（db.php）はこのアプリには含めていません。

## セットアップ手順

全体の流れは「(1) GitHub Pages で公開 → (2) Google Cloud でクライアントIDを作る → (3) config.js に貼る → (4) スマホで開いて旧データを取り込む」です。

### 1. GitHub Pages で公開する（無料）

スマホからアクセスするには https の置き場所が必要です。GitHub Pages は静的ファイルを置くだけなので、自分でサーバーを管理する必要はありません。

1. GitHub で新しいリポジトリを作る（例: `tintory`、Public）
   - 無料プランの GitHub Pages は Public リポジトリのみです。アプリのコードだけを置くので、記録データは公開されません
   - **移行データの JSON はリポジトリに入れないでください**
2. このフォルダの中身を全部アップロード（README.md は任意）
3. リポジトリの Settings → Pages → Branch を `main` / `(root)` にして Save
4. 数分後に `https://<GitHubユーザー名>.github.io/tintory/` で開けるようになります

### 2. Google Cloud で OAuth クライアントIDを作る（無料）

1. https://console.cloud.google.com/ を開き、新しいプロジェクトを作る（名前は例えば `tintory`）
2. 「API とサービス」→「ライブラリ」で **Google Drive API** を検索して「有効にする」
3. 「Google Auth Platform」（または「OAuth 同意画面」）を開いて設定
   - アプリ名: Tintory、ユーザーサポートメール: 自分
   - 対象（ユーザーの種類）: **外部**
   - 「データアクセス」でスコープ `.../auth/drive.file` を追加
   - 「対象」で自分の Gmail アドレスを**テストユーザー**に追加
   - テスト中のままでも自分は使えますが、しばらくすると再ログインを求められることがあります。気になる場合は「アプリを公開」で本番にしてください（drive.file は審査不要のスコープです）
4. 「クライアント」→「クライアントを作成」
   - アプリケーションの種類: **ウェブ アプリケーション**
   - 承認済みの JavaScript 生成元: `https://<GitHubユーザー名>.github.io`
   - 承認済みのリダイレクト URI: `https://<GitHubユーザー名>.github.io/tintory/`（末尾の `/` まで完全一致）
5. 表示された「クライアントID」（`xxxx.apps.googleusercontent.com`）をコピー。クライアントシークレットは使いません

### 3. config.js にクライアントIDを書く

```js
GOOGLE_CLIENT_ID: 'xxxx.apps.googleusercontent.com',
```

GitHub 上で config.js を編集して保存すれば反映されます。クライアントIDは公開されても問題ない値です。

### 4. スマホで使い始める

1. スマホのブラウザで `https://<GitHubユーザー名>.github.io/tintory/` を開く
2. 設定 → 「ファイルから追加」で、旧データの JSON（`tintory-移行データ.json`）を選ぶ
3. 設定 → 「Google Drive に接続」→ Google アカウントを選んで許可
   - Drive の「マイドライブ / Tintory / tintory-data.json」に保存されます
4. ホーム画面に追加
   - iPhone: Safari の共有ボタン →「ホーム画面に追加」
   - Android: Chrome のメニュー →「ホーム画面に追加」または「アプリをインストール」

## 同期のしくみ

- 記録を保存すると、約1.5秒後に Drive へ送ります
- アプリを開いたときや、画面に戻ってきたときにも Drive の内容と結合します
- Google のログインは1時間で切れます。切れていたら、アプリを開いたときに自動でログインし直します（画面が一瞬切り替わります）
- 右上のボタンで状態が分かります（緑: 同期済み / 黄: 未同期 / 赤: エラー）。押すと今すぐ同期します
- 「バックアップを書き出す」で、いつでも JSON をスマホに保存できます

## 旧版から変えたところ

- 記録の編集画面の RPE 上限を 1〜10 から 1〜5 にそろえました（記録画面とグラフの「余裕度 = 6 − RPE」が 1〜5 前提のため）
- 旧DBにあった `hiit_sessions`（2件）と `hiit_bike_tests`（0件）は、今回のPHPソースのどの画面でも使われていなかったので移していません
- 使われていなかった exercise_edit.php / exercise_delete.php の機能は設定画面に含まれています

## 更新するとき

ファイルを書き換えたら、`sw.js` の `CACHE_VERSION` の数字を上げてください（スマホに古い版が残らないようにするため）。
