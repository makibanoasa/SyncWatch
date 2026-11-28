import type { VideoAdapter } from './base';
import { PrimeVideoAdapter } from './primevideo';
import { YouTubeAdapter } from './youtube';

/**
 * 現在のホスト名から適切な VideoAdapter を生成する
 */
export function detectVideoAdapter(): VideoAdapter | null {
  const host = window.location.hostname.toLowerCase();
  if (host.includes('youtube.com')) {
    return new YouTubeAdapter();
  }
  if (host.includes('amazon.co.jp') || host.includes('amazon.com') || host.includes('primevideo.com')) {
    return new PrimeVideoAdapter();
  }
  return null;
}
