import type { Platform } from '@syncwatch/shared';

/** 再生中動画のメタ情報 */
export interface VideoMetadata {
  videoId: string;
  title: string;
}

/**
 * 動画サイトごとのDOM差異を吸収する共通アダプタインターフェース
 */
export interface VideoAdapter {
  readonly platform: Platform;
  /** メインの HTMLVideoElement を取得する */
  getVideoElement(): HTMLVideoElement | null;
  /** 現在の動画IDとタイトルを取得する */
  getVideoMetadata(): VideoMetadata | null;
  /** SPA遷移や動画切替を監視し、解除関数を返す */
  onNavigate(callback: () => void): () => void;
}
