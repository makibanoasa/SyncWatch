/**
 * クライアント（Chrome拡張機能 / Webアプリ）と同期サーバー間の
 * WebSocket通信プロトコル型定義
 */

/** 対応動画プラットフォーム */
export type Platform = 'youtube' | 'primevideo' | 'companion';

/** 再生操作の種別 */
export type SyncActionType = 'play' | 'pause' | 'seek' | 'rate';

/** チャットの表示モード（ユーザー個別設定） */
export type ChatDisplayMode = 'overlay' | 'sidebar' | 'both';

/** オーバーレイ（弾幕）の文字サイズ */
export type OverlayFontSize = 'sm' | 'md' | 'lg';

/** オーバーレイ（弾幕）の表示エリア（top は字幕回避用の上半分表示） */
export type OverlayArea = 'full' | 'top';

/** オーバーレイの見た目設定 */
export interface OverlaySettings {
  fontSize: OverlayFontSize;
  /** 不透明度（0.3 〜 1.0） */
  opacity: number;
  area: OverlayArea;
}

/** ルーム内の権威再生状態（Durable Object が保持する唯一の基準） */
export interface RoomSyncState {
  /** 状態更新の連番（古いパケットを破棄するために使用） */
  seq: number;
  /** 再生中かどうか */
  isPlaying: boolean;
  /** 基準時点での動画再生位置（秒） */
  anchorVideoTime: number;
  /** 基準時点のサーバーUNIX時刻（ミリ秒） */
  anchorServerTime: number;
  /** 再生速度（通常 1.0） */
  playbackRate: number;
  /** 最後に操作したユーザー名 */
  updatedBy: string;
  /** ルームの基準となっている動画ID（動画一致チェック用） */
  videoId?: string;
  /** ルームの基準となっている動画URL（移動ボタン用） */
  videoUrl?: string;
}

/** ルーム参加メンバー情報 */
export interface RoomMember {
  id: string;
  name: string;
  platform: Platform;
  videoId: string;
  videoUrl?: string;
  joinedAt: number;
}

/** タイムスタンプ付きチャットメッセージ */
export interface ChatMessage {
  id: string;
  /** 動画の再生位置（秒） */
  timestampSec: number;
  /** 送信時のISO8601日時文字列 */
  sentAt: string;
  /** 投稿者名 */
  author: string;
  /** 本文 */
  text: string;
  /** オーバーレイ表示時の文字色（任意・デフォルト白） */
  color?: string;
}

/** クライアント → サーバー 送信メッセージ */
export type ClientMessage =
  | {
      type: 'ping';
      clientTime: number;
    }
  | {
      type: 'join';
      userName: string;
      password?: string;
      platform: Platform;
      videoId: string;
      videoUrl?: string;
    }
  | {
      type: 'video_change';
      videoId: string;
      videoUrl?: string;
    }
  | {
      type: 'sync_action';
      action: SyncActionType;
      videoTime: number;
      playbackRate: number;
      videoId?: string;
      videoUrl?: string;
    }
  | {
      type: 'chat_send';
      text: string;
      videoTime: number;
      color?: string;
    };

/** サーバー → クライアント 配信メッセージ */
export type ServerMessage =
  | {
      type: 'pong';
      clientTime: number;
      serverTime: number;
    }
  | {
      type: 'room_state';
      roomId: string;
      selfId: string;
      state: RoomSyncState;
      members: RoomMember[];
      recentChats: ChatMessage[];
    }
  | {
      type: 'sync_broadcast';
      state: RoomSyncState;
      action: SyncActionType;
      actorId: string;
      actorName: string;
    }
  | {
      type: 'chat_broadcast';
      message: ChatMessage;
    }
  | {
      type: 'member_update';
      members: RoomMember[];
    }
  | {
      type: 'error';
      code: 'AUTH_FAILED' | 'INVALID_MESSAGE' | 'NOT_JOINED' | 'INTERNAL_ERROR';
      message: string;
    };
