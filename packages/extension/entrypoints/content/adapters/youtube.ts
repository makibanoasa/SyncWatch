import type { VideoAdapter, VideoMetadata } from './base';

/**
 * YouTube 向けプレイヤーアダプタ
 */
export class YouTubeAdapter implements VideoAdapter {
  readonly platform = 'youtube' as const;

  getVideoElement(): HTMLVideoElement | null {
    const main = document.querySelector<HTMLVideoElement>('video.html5-main-video');
    if (main) return main;
    return document.querySelector<HTMLVideoElement>('video');
  }

  getVideoMetadata(): VideoMetadata | null {
    const url = new URL(window.location.href);
    let videoId = url.searchParams.get('v') ?? '';

    if (!videoId && url.pathname.startsWith('/shorts/')) {
      videoId = url.pathname.split('/')[2] ?? '';
    }
    if (!videoId) {
      return null;
    }

    const titleEl =
      document.querySelector<HTMLElement>('h1.ytd-watch-metadata yt-formatted-string') ??
      document.querySelector<HTMLElement>('h1.title yt-formatted-string');
    const title = titleEl?.textContent?.trim() || document.title.replace(/ - YouTube$/, '').trim();

    return { videoId, title };
  }

  onNavigate(callback: () => void): () => void {
    const handler = () => callback();
    window.addEventListener('yt-navigate-finish', handler);
    window.addEventListener('popstate', handler);
    return () => {
      window.removeEventListener('yt-navigate-finish', handler);
      window.removeEventListener('popstate', handler);
    };
  }
}
