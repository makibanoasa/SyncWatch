import type { VideoAdapter, VideoMetadata } from './base';

/**
 * Amazon Prime Video 向けプレイヤーアダプタ
 * 広告やプレビュー用の複数 <video> が存在するため、表示サイズが最大の再生可能要素を本編として選択する
 */
export class PrimeVideoAdapter implements VideoAdapter {
  readonly platform = 'primevideo' as const;

  getVideoElement(): HTMLVideoElement | null {
    const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'));
    if (videos.length === 0) return null;

    // 表示されている最大の video 要素を優先的に選択
    let best: HTMLVideoElement | null = null;
    let bestArea = -1;

    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (rect.width >= 200 && area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best ?? videos[0];
  }

  getVideoMetadata(): VideoMetadata | null {
    const url = new URL(window.location.href);
    // /detail/<ASIN>/ または /dp/<ASIN>/ からID抽出を試みる
    const match = url.pathname.match(/\/(?:detail|dp)\/([A-Z0-9]+)/i);
    const videoId = match?.[1] ?? url.pathname.replace(/[^a-zA-Z0-9_-]/g, '_');

    const titleEl =
      document.querySelector<HTMLElement>('.atvwebplayersdk-title-text') ??
      document.querySelector<HTMLElement>('h1[data-automation-id="title"]');
    const title = titleEl?.textContent?.trim() || document.title.trim();

    return { videoId, title };
  }

  onNavigate(callback: () => void): () => void {
    let lastHref = window.location.href;
    const timer = window.setInterval(() => {
      if (window.location.href !== lastHref) {
        lastHref = window.location.href;
        callback();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }
}
