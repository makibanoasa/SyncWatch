# SyncWatch - 少数メンバー向け 同時視聴＆タイムスタンプ同期チャット

YouTube や Amazon Prime Video を友人同士（2〜4人）で高精度に同時視聴し、動画の再生時間（タイムスタンプ）に同期したチャットやアーカイブ再生を楽しめる Chrome 拡張機能＆同期サーバーです。

- 要件定義書: [docs/requirements.md](./docs/requirements.md)
- 基本設計書: [docs/architecture.md](./docs/architecture.md)

---

## 友人向け：配布ZIPからのインストール手順

1. [releases/syncwatchextension-0.1.0-chrome.zip](./releases/syncwatchextension-0.1.0-chrome.zip) をダウンロードして任意のフォルダに解凍する
2. Chrome で `chrome://extensions/` を開く
3. 右上の **「デベロッパー モード」** をオンにする
4. **「パッケージ化されていない拡張機能を読み込む」** をクリックし、解凍したフォルダ（`manifest.json` が入っているフォルダ）を選択する
5. 共有された招待リンクを開くと、自動でルームに参加できます

---

## ローカルでの動作確認手順

### 1. 同期サーバーの起動（Cloudflare Workers ローカル）
```bash
npm run dev:server
```
`http://localhost:8787` で同期サーバーが起動します（`http://localhost:8787/health` にアクセスして `{"ok":true,...}` が返ればOKです）。

### 2. Chrome 拡張機能のビルド＆読み込み
```bash
npm run build
```
ビルドが完了すると `packages/extension/.output/chrome-mv3` が生成されます。

1. Chrome で `chrome://extensions/` を開く
2. 右上の **「デベロッパー モード」** をオンにする
3. **「パッケージ化されていない拡張機能を読み込む」** をクリック
4. `packages/extension/.output/chrome-mv3` フォルダを選択

### 3. 同時視聴のテスト方法（1台PCの2タブでも確認可能）
1. YouTube または Amazon Prime Video の動画ページを2つのタブ（または別プロファイル）で開く
2. 画面右上に表示される **「SyncWatch」** ボタンをクリックしてサイドバーを開く
3. 1つ目のタブで **「新規発行」** → **「ルームに参加」** をクリック
4. 2つ目のタブで同じルームIDを入力して **「ルームに参加」** をクリック
5. どちらかのタブで再生・一時停止・シーク・チャット送信を行うと、もう片方にリアルタイム同期されます
6. **「JSON保存」** でタイムスタンプ付きチャットを保存し、別のタイミングで **「JSON読込」** をすると動画の進行に合わせてコメントがリプレイされます

---

## 本番環境（Cloudflare 無料枠）へのデプロイ＆友人への配布手順

### 1. 同期サーバーを Cloudflare へデプロイ
```bash
cd packages/server
npx wrangler login
npm run deploy
```

### 2. 本番URLを埋め込んだ配布用ZIPを生成
1. `packages/extension/.env.example` をコピーして `packages/extension/.env.production` を作成し、デプロイされた本番URLを記入する
2. ルートディレクトリで以下を実行する：
```bash
npm run zip
```
3. `packages/extension/.output/` 内に生成された `.zip` ファイルを友人へ配布（解凍して `chrome://extensions/` から読み込むだけで本番サーバーに自動接続されます）

### 3. 招待リンクでの同時視聴開始
ホストが動画ページでルームを発行・参加したあと、**「招待コピー」** ボタンを押してURLを友人へ送るだけで、友人はそのリンクを開くだけで自動参加できます。
