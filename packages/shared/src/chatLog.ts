import type { ChatMessage, Platform } from './protocol';

/** ローカルJSONチャットログの現行スキーマバージョン */
export const CHAT_LOG_SCHEMA_VERSION = 1 as const;

/** ローカル保存・読込用のJSONログ構造 */
export interface ChatLogFile {
  schemaVersion: typeof CHAT_LOG_SCHEMA_VERSION;
  platform: Platform;
  videoId: string;
  videoTitle: string;
  exportedAt: string;
  messages: ChatMessage[];
}

/**
 * チャットメッセージ配列をエクスポート用JSONオブジェクトに変換する
 */
export function buildChatLogFile(params: {
  platform: Platform;
  videoId: string;
  videoTitle: string;
  messages: ChatMessage[];
}): ChatLogFile {
  // タイムスタンプ昇順に整列し、重複IDを除外して保存する
  const uniqueMap = new Map<string, ChatMessage>();
  for (const msg of params.messages) {
    uniqueMap.set(msg.id, msg);
  }
  const sorted = Array.from(uniqueMap.values()).sort(
    (a, b) => a.timestampSec - b.timestampSec || a.sentAt.localeCompare(b.sentAt),
  );

  return {
    schemaVersion: CHAT_LOG_SCHEMA_VERSION,
    platform: params.platform,
    videoId: params.videoId,
    videoTitle: params.videoTitle,
    exportedAt: new Date().toISOString(),
    messages: sorted,
  };
}

/**
 * 読み込んだJSON文字列を検証して ChatLogFile として返す
 */
export function parseChatLogFile(rawJson: string): ChatLogFile {
  const parsed: unknown = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSONの形式が不正です（オブジェクトではありません）');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== CHAT_LOG_SCHEMA_VERSION) {
    throw new Error(`未対応のログスキーマバージョンです: ${String(obj.schemaVersion)}`);
  }
  if (!Array.isArray(obj.messages)) {
    throw new Error('messages 配列が存在しません');
  }

  const messages: ChatMessage[] = [];
  for (const item of obj.messages) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    if (
      typeof m.id === 'string' &&
      typeof m.timestampSec === 'number' &&
      Number.isFinite(m.timestampSec) &&
      typeof m.author === 'string' &&
      typeof m.text === 'string'
    ) {
      messages.push({
        id: m.id,
        timestampSec: m.timestampSec,
        sentAt: typeof m.sentAt === 'string' ? m.sentAt : new Date().toISOString(),
        author: m.author,
        text: m.text,
        color: typeof m.color === 'string' ? m.color : undefined,
      });
    }
  }

  // タイムスタンプ昇順にソート
  messages.sort((a, b) => a.timestampSec - b.timestampSec);

  return {
    schemaVersion: CHAT_LOG_SCHEMA_VERSION,
    platform:
      obj.platform === 'youtube' || obj.platform === 'primevideo' || obj.platform === 'companion'
        ? obj.platform
        : 'youtube',
    videoId: typeof obj.videoId === 'string' ? obj.videoId : '',
    videoTitle: typeof obj.videoTitle === 'string' ? obj.videoTitle : '',
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    messages,
  };
}

/**
 * 昇順ソート済みのメッセージ配列から、指定時刻以上の最初のインデックスを二分探索で求める
 * （シーク時のリプレイポインタ再計算に使用）
 */
export function findReplayStartIndex(messages: readonly ChatMessage[], currentTimeSec: number): number {
  let low = 0;
  let high = messages.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (messages[mid].timestampSec < currentTimeSec) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

/**
 * 秒数を「MM:SS」または「HH:MM:SS」形式に整形する
 */
export function formatTimestamp(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}
