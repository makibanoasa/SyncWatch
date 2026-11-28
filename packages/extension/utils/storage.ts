import type { ChatDisplayMode, OverlaySettings } from '@syncwatch/shared';

/** ユーザー設定の保存型 */
export interface UserSettings {
  /** 同期サーバーのベースURL（例: http://localhost:8787 または https://xxx.workers.dev） */
  serverUrl: string;
  /** 表示ニックネーム */
  userName: string;
  /** チャット表示モード（個人設定） */
  displayMode: ChatDisplayMode;
  /** 直近のルームID */
  lastRoomId: string;
  /** オーバーレイ（弾幕）の見た目カスタマイズ設定 */
  overlay: OverlaySettings;
  /** 操作ロック（観戦モード：自分の操作を他メンバーへ送信しない） */
  spectatorMode: boolean;
}

/** ビルド時の環境変数から本番デフォルトURLを読み込む（未設定時はローカル開発URL） */
const ENV_DEFAULT_SERVER_URL =
  (import.meta.env.VITE_SYNCWATCH_SERVER_URL as string | undefined)?.trim() || 'http://localhost:8787';

export const DEFAULT_OVERLAY_SETTINGS: OverlaySettings = {
  fontSize: 'md',
  opacity: 0.95,
  area: 'full',
};

export const DEFAULT_SETTINGS: UserSettings = {
  serverUrl: ENV_DEFAULT_SERVER_URL,
  userName: 'Guest',
  displayMode: 'both',
  lastRoomId: '',
  overlay: DEFAULT_OVERLAY_SETTINGS,
  spectatorMode: false,
};

const STORAGE_KEY = 'syncwatch_user_settings';

/**
 * ユーザー設定を chrome.storage.local から読み込む
 */
export async function loadUserSettings(): Promise<UserSettings> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const raw = result[STORAGE_KEY] as Partial<UserSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(raw ?? {}),
    overlay: {
      ...DEFAULT_OVERLAY_SETTINGS,
      ...(raw?.overlay ?? {}),
    },
  };
}

/**
 * ユーザー設定を chrome.storage.local へ保存する
 */
export async function saveUserSettings(partial: Partial<UserSettings>): Promise<UserSettings> {
  const current = await loadUserSettings();
  const next: UserSettings = {
    ...current,
    ...partial,
    overlay: {
      ...current.overlay,
      ...(partial.overlay ?? {}),
    },
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

/**
 * HTTP(S)のベースURLを WebSocket URL (ws / wss) に変換する
 */
export function buildWebSocketUrl(serverBaseUrl: string, roomId: string): string {
  const trimmed = serverBaseUrl.trim().replace(/\/+$/, '');
  const wsBase = trimmed.startsWith('https://')
    ? trimmed.replace(/^https:\/\//, 'wss://')
    : trimmed.startsWith('http://')
      ? trimmed.replace(/^http:\/\//, 'ws://')
      : trimmed;
  return `${wsBase}/rooms/${encodeURIComponent(roomId)}/ws`;
}

/**
 * 現在の動画URLに招待パラメータ（sw_room / 任意で sw_pw）を付与した招待リンクを生成する
 */
export function buildInviteUrl(currentHref: string, roomId: string, password?: string): string {
  const url = new URL(currentHref);
  url.searchParams.set('sw_room', roomId.trim());
  if (password?.trim()) {
    url.searchParams.set('sw_pw', password.trim());
  } else {
    url.searchParams.delete('sw_pw');
  }
  return url.toString();
}

/**
 * URLから招待パラメータ（sw_room / sw_pw）を抽出し、アドレスバーからは綺麗に除去する
 */
export function consumeInviteParamsFromUrl(): { roomId: string; password?: string } | null {
  const url = new URL(window.location.href);
  const roomId = url.searchParams.get('sw_room')?.trim();
  if (!roomId) return null;

  const password = url.searchParams.get('sw_pw')?.trim() || undefined;

  // アドレスバーに招待パラメータが残らないよう履歴をクリーンアップ
  url.searchParams.delete('sw_room');
  url.searchParams.delete('sw_pw');
  window.history.replaceState(null, '', url.toString());

  return { roomId, password };
}
