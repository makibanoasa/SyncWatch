# 基本設計書（アーキテクチャ・プロトコル・データ仕様）

- **バージョン**: 1.0
- **作成日**: 2026-11-29
- **関連文書**: [requirements.md](./requirements.md)

---

## 1. 確定技術スタック

| レイヤー | 採用技術 | 選定理由 |
| :--- | :--- | :--- |
| **共通言語** | **TypeScript** | 拡張機能とサーバー間でWebSocket通信型・JSONログ型を完全共有し、同期バグを防ぐ。 |
| **リポジトリ構成** | **npm workspaces（モノレポ）** | 追加のパッケージマネージャ導入なしで、`shared` / `server` / `extension` を一括管理できる。 |
| **ブラウザ拡張機能** | **WXT**（Manifest V3 / Viteベース） | Shadow DOMによるCSS隔離UIが標準装備されており、YouTube/Prime Videoのデザインと干渉しない。 |
| **UI / スタイリング** | **React + Tailwind CSS** | 開発速度・安定性が高く、将来のPWA（コンパニオンWebアプリ）へのUI流用も容易。 |
| **バックエンド** | **Cloudflare Workers + Durable Objects + Hono** | 無料枠で常時稼働・低遅延のWebSocket同期が可能。1ルーム＝1 Durable Objectで状態を簡潔に管理できる。 |
| **ローカル設定保存** | **chrome.storage.local** | ユーザーごとのチャット表示モード（オーバーレイ／サイドバー）やニックネーム等を永続化。 |

---

## 2. ディレクトリ構成（モノレポ）

```text
teamviewer/
├── package.json                 # npm workspaces ルート設定
├── tsconfig.base.json           # 共通TypeScript設定
├── docs/
│   ├── requirements.md          # 要件定義書
│   └── architecture.md          # 基本設計書（本ファイル）
└── packages/
    ├── shared/                  # クライアント・サーバー共通パッケージ
    │   └── src/
    │       ├── protocol.ts      # WebSocketメッセージ型定義
    │       ├── chatLog.ts       # ローカルJSONログのスキーマ・バリデーション
    │       └── syncMath.ts      # 理想再生位置の計算・ドリフト補正ロジック
    ├── server/                  # Cloudflare Workers + Durable Objects (Hono)
    │   ├── wrangler.toml        # Cloudflareデプロイ設定
    │   └── src/
    │       ├── index.ts         # Honoルーティング（ルーム作成・WS接続受付）
    │       └── roomObject.ts    # Durable Object（ルーム単位の同期・チャット中継）
    └── extension/               # WXT Chrome拡張機能
        ├── wxt.config.ts
        └── entrypoints/
            ├── background.ts    # 拡張機能のバックグラウンド処理
            ├── popup/           # ツールバーのポップアップ（ルーム作成・参加・設定）
            └── content/         # YouTube / Prime Video ページ内スクリプト
                ├── adapters/    # サイト別プレイヤーアダプタ
                │   ├── base.ts        # VideoAdapter共通インターフェース
                │   ├── youtube.ts     # YouTube用アダプタ
                │   └── primevideo.ts  # Prime Video用アダプタ
                ├── sync/        # WebSocketクライアント・時刻同期・再生制御
                └── ui/          # Shadow DOM内に描画するReact UI
                    ├── OverlayChat.tsx    # オーバーレイ（弾幕風）チャット
                    ├── SidebarChat.tsx    # サイドバーチャット＋ログ読込/保存
                    └── ControlPanel.tsx   # 表示切替・同期ステータス表示
```

---

## 3. 高精度リアルタイム同期プロトコル設計

「ほぼ完全一致（目標：±100〜300ms以内）」と「全員操作権限」を両立するため、**権威状態（Authoritative State）＋ 時刻オフセット補正 ＋ 2段階ドリフト補正** を採用する。

### 3.1 ルームの権威状態（Server State）
CloudflareのDurable Object（各ルームに1つ存在）が、唯一の正しい基準状態（`RoomSyncState`）を保持する。

```ts
export interface RoomSyncState {
  seq: number;               // 状態更新の連番（古いパケットの無視に使用）
  isPlaying: boolean;        // 再生中かどうか
  anchorVideoTime: number;   // 基準時点での動画再生位置（秒）
  anchorServerTime: number;  // 基準時点のサーバーUNIX時刻（ミリ秒）
  playbackRate: number;      // 再生速度（通常 1.0）
  updatedBy: string;         // 最後に操作したユーザー名
}
```

任意のサーバー時刻 $T_{\text{server}}$ における「本来の再生位置」は以下で一意に計算できる。
- 再生中の場合：`expectedTime = anchorVideoTime + ((T_server - anchorServerTime) / 1000) * playbackRate`
- 一時停止中の場合：`expectedTime = anchorVideoTime`

### 3.2 時刻オフセット計測（NTP方式）
クライアントとサーバーの時計のズレおよび通信遅延（RTT）を補正するため、接続直後および30秒ごとに `ping` / `pong` を送受信する。

1. クライアントが送信時刻 `t0 = Date.now()` を付けて `ping` を送信。
2. サーバーが受信時のサーバー時刻 `tServer = Date.now()` を付けて `pong` を返却。
3. クライアントが受信時刻 `t1 = Date.now()` を記録し、以下を算出：
   - 片道遅延推定値：`latency = (t1 - t0) / 2`
   - 時刻オフセット：`clockOffset = (tServer + latency) - t1`
   - 推定サーバー時刻：`nowServer() = Date.now() + clockOffset`

※複数回計測の中央値（または最小RTT時の値）を採用することで、一時的な回線スパイクの影響を排除する。

### 3.3 2段階のズレ補正（ドリフト補正）
再生中、クライアントは一定間隔（例：500msごと）で自分の `video.currentTime` と `expectedTime` の差分 `diff = expectedTime - currentTime` を確認する。

| ズレの大きさ（`\|diff\|`） | 対応アクション | 狙い |
| :--- | :--- | :--- |
| **150ms 未満** | 何もしない（基準速度 `playbackRate` に戻す） | 音声・映像の違和感をなくす |
| **150ms 〜 1.5秒** | **再生速度を一時的に微調整**（遅れていれば `1.05x`、進んでいれば `0.95x` 等） | シークによる音飛び・バッファリングを発生させずに滑らかに一致させる |
| **1.5秒 以上** | **ハードシーク**（`video.currentTime = expectedTime`） | 大きくズレた場合やシーク操作時に即座に合わせる |

### 3.4 全員操作権限とループ（エコーバック）防止
全員が自由に再生・一時停止・シークできるため、「他人の操作を受信して自分のプレイヤーを動かした結果、それが再び自分の操作イベントとしてサーバーに送信されてしまう無限ループ」を防ぐ必要がある。

- **対策**：
  - リモートからの同期適用中は `isApplyingRemote = true` フラグを立て、適用完了後もしばらく（例：300ms）ローカルからの `play` / `pause` / `seeked` イベント送信を抑制する。
  - サーバー側では `seq` を採番して全員へブロードキャストし、操作元ユーザー名をUI上に簡易通知（例：「〇〇さんが 12:34 へシークしました」）する。

---

## 4. WebSocket メッセージ仕様（プロトコル）

クライアント ⇔ Durable Object 間のJSONメッセージ定義（`packages/shared/src/protocol.ts`）。

### クライアント → サーバー
| `type` | ペイロード | 用途 |
| :--- | :--- | :--- |
| `ping` | `{ clientTime: number }` | RTT・時刻オフセット計測 |
| `join` | `{ userName: string; password?: string; platform: Platform; videoId: string }` | ルーム入室・初期状態要求 |
| `sync_action` | `{ action: 'play' \| 'pause' \| 'seek' \| 'rate'; videoTime: number; playbackRate: number }` | 再生操作の通知 |
| `chat_send` | `{ text: string; videoTime: number; color?: string }` | タイムスタンプ付きチャット送信 |

### サーバー → クライアント
| `type` | ペイロード | 用途 |
| :--- | :--- | :--- |
| `pong` | `{ clientTime: number; serverTime: number }` | 時刻同期応答 |
| `room_state` | `{ state: RoomSyncState; members: Member[]; recentChats: ChatMessage[] }` | 入室時の初期状態同期 |
| `sync_broadcast` | `{ state: RoomSyncState; action: string }` | 再生状態の変更配信 |
| `chat_broadcast` | `{ message: ChatMessage }` | チャットメッセージ配信 |
| `member_update` | `{ members: Member[] }` | 入退室メンバー一覧更新 |
| `error` | `{ code: string; message: string }` | パスワード不一致等のエラー通知 |

---

## 5. サイト別プレイヤーアダプタ設計

サイトごとのDOM構造やSPA（ページ遷移なしの画面切替）の違いを吸収するため、共通の `VideoAdapter` インターフェースを定義する。

```ts
export interface VideoAdapter {
  readonly platform: 'youtube' | 'primevideo';
  getVideoElement(): HTMLVideoElement | null;
  getOverlayContainer(): HTMLElement | null; // フルスクリーン対応を含むオーバーレイ配置先
  getVideoMetadata(): { videoId: string; title: string } | null;
  onNavigate(callback: () => void): () => void; // 動画切替の検知
}
```

### 5.1 YouTube アダプタ
- **動画要素**: `document.querySelector('video.html5-main-video')`
- **動画ID**: URLクエリ `v` パラメータ（または `/shorts/` 等）から抽出
- **画面遷移検知**: YouTube固有のカスタムイベント `yt-navigate-finish` を監視
- **フルスクリーン対応**: `document.fullscreenElement` または `#movie_player` 内にオーバーレイ要素を配置することで、全画面表示中もチャットを表示可能にする

### 5.2 Amazon Prime Video アダプタ
- **動画要素**: Prime Videoはページ読み込み後に動的に `<video>` 要素を生成し、広告用・本編用など複数の `<video>` が存在する場合がある。`MutationObserver` で監視し、`readyState >= 1` かつ表示サイズ（`clientWidth > 300`）が最大の `<video>` をメインプレイヤーとして特定する。
- **動画ID**: URLパス（例：`/detail/B0XXXXXX/`）またはDOM上のタイトル情報から抽出
- **フルスクリーン対応**: Prime Videoのプレイヤーコンテナ（`.webPlayerUIContainer` 等）または `document.fullscreenElement` へ追従してオーバーレイを配置する

---

## 6. タイムスタンプ同期チャット＆JSONログ仕様

### 6.1 ローカルJSONログのフォーマット（スキーマ）
将来のクラウドDB移行（Phase 2）も見据え、自己完結した扱いやすいJSON構造とする。

```json
{
  "schemaVersion": 1,
  "platform": "youtube",
  "videoId": "dQw4w9WgXcQ",
  "videoTitle": "サンプル動画タイトル",
  "exportedAt": "2026-11-29T01:00:00.000Z",
  "messages": [
    {
      "id": "msg_01J...",
      "timestampSec": 124.52,
      "sentAt": "2026-11-29T00:45:12.345Z",
      "author": "Taro",
      "text": "ここ好き！",
      "color": "#ffffff"
    }
  ]
}
```

### 6.2 アーカイブ同期再生（リプレイ）ロジック
1. JSONファイルをインポートすると、`messages` を `timestampSec` の昇順にソートして保持する。
2. 動画の再生に合わせて100ms間隔（または `timeupdate` イベント）で現在の再生位置 `currentTime` をチェックする。
3. 前回チェック時刻 `lastTime` と `currentTime` の間に存在するメッセージ（`lastTime <= msg.timestampSec < currentTime`）を抽出し、**オーバーレイ表示** および **サイドバー履歴** に流す。
4. ユーザーがシークバーで大きく移動（巻き戻し・早送り）した場合は、二分探索で現在の `currentTime` に対応するインデックスへポインタをリセットする（大量の過去メッセージが一気に画面に溢れるのを防ぐ）。

### 6.3 表示モード（個人設定）
- **オーバーレイモード（弾幕風）**:
  - 動画領域に重ねた `pointer-events: none` の透過レイヤーに、右から左へ流れる（または下部にフェード表示する）形式でチャットを描画。
  - CSSアニメーション（`transform: translateX(...)`）を使いGPUアクセラレーションで滑らかに描画する。
- **サイドバーモード**:
  - 画面右端に固定幅（例：320px）の開閉可能なパネルを配置。
  - リアルタイムチャット入力欄、タイムスタンプ付きログ一覧、JSONエクスポート／インポートボタン、表示モード切替トグル、同期ステータス（ズレms表示）を集約する。

---

## 7. MVP 開発ロードマップ

まずは **「動く最小構成（YouTubeで2人同時視聴＋タイムスタンプ同期チャット＋JSON保存/読込）」** を最速で完成させ、その後に Prime Video 対応と本番デプロイを行う。

1. **Step 1：プロジェクト初期構築**
   - モノレポ（`shared` / `server` / `extension`）のセットアップとビルド確認
2. **Step 2：同期サーバー実装（Cloudflare Workers + Durable Objects）**
   - ルーム管理・WebSocket中継・RTT計測（`ping`/`pong`）・ローカル開発サーバー（`wrangler dev`）での動作確認
3. **Step 3：Chrome拡張機能ベース＆YouTube同期実装**
   - WXT + React + Tailwind の導入、YouTubeアダプタ、高精度同期エンジン（2段階ドリフト補正）の実装
4. **Step 4：タイムスタンプ同期チャット＆JSONアーカイブ実装**
   - オーバーレイ／サイドバー切替UI、リアルタイム投稿、JSONエクスポート／インポート＆リプレイ再生
5. **Step 5：Amazon Prime Video アダプタ実装**
   - Prime Videoの動的プレイヤー検知・同期・フルスクリーンオーバーレイの動作確認
6. **Step 6：Cloudflare無料枠へのデプロイ＆実戦テスト**
   - 本番デプロイ、Windows / Ubuntu のChromeでの動作検証
