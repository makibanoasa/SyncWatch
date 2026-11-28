import React from 'react';
import ReactDOM from 'react-dom/client';
import { ContentApp } from './App';
import './style.css';

/**
 * YouTube / Amazon Prime Video 上で動作する Content Script。
 * WXT の createShadowRootUi を使ってサイト側のCSSから完全に隔離してマウントする。
 * YouTube の <body> (ytd-app) 配下の特殊なスタッキングコンテキストを回避するため、
 * 通常時は <html> 直下にビューポート全体の透過レイヤーとして配置する。
 */
export default defineContentScript({
  matches: [
    'https://*.youtube.com/*',
    'https://www.amazon.co.jp/*',
    'https://www.amazon.com/*',
    'https://www.primevideo.com/*',
  ],
  cssInjectionMode: 'ui',

  async main(ctx) {
    console.info('[SyncWatch] Content script 起動:', window.location.href);

    try {
      const ui = await createShadowRootUi(ctx, {
        name: 'syncwatch-overlay-ui',
        position: 'modal',
        anchor: 'html',
        zIndex: 2147483647,
        onMount: (container) => {
          const wrapper = document.createElement('div');
          wrapper.style.pointerEvents = 'none';
          container.append(wrapper);
          const root = ReactDOM.createRoot(wrapper);
          root.render(
            <React.StrictMode>
              <ContentApp />
            </React.StrictMode>,
          );
          return root;
        },
        onRemove: (root) => {
          root?.unmount();
        },
      });

      ui.mount();
      console.info('[SyncWatch] UI マウント完了');

      // Shadow Host 自体をビューポート全体の最前面透過レイヤーとして強制固定する
      const enforceHostStyle = () => {
        const host = ui.shadowHost;
        if (!host) return;
        host.style.setProperty('position', 'fixed', 'important');
        host.style.setProperty('inset', '0', 'important');
        host.style.setProperty('width', '100vw', 'important');
        host.style.setProperty('height', '100vh', 'important');
        host.style.setProperty('z-index', '2147483647', 'important');
        host.style.setProperty('pointer-events', 'none', 'important');
        host.style.setProperty('display', 'block', 'important');
        host.style.setProperty('visibility', 'visible', 'important');
        host.style.setProperty('opacity', '1', 'important');
        host.style.setProperty('overflow', 'visible', 'important');
      };
      enforceHostStyle();

      // フルスクリーン切替時にもオーバーレイが表示され続けるよう、Shadow Host を移動する
      const ensureHostAttached = () => {
        const host = ui.shadowHost;
        if (!host) return;
        const fsEl = document.fullscreenElement;
        if (fsEl && host.parentElement !== fsEl) {
          fsEl.appendChild(host);
        } else if (!fsEl && !host.isConnected) {
          document.documentElement.appendChild(host);
        } else if (!fsEl && host.parentElement !== document.documentElement) {
          document.documentElement.appendChild(host);
        }
        enforceHostStyle();
      };

      document.addEventListener('fullscreenchange', ensureHostAttached);
      // サイト側のSPA描画で万が一ホスト要素が外されても自動復元する
      const guardTimer = window.setInterval(ensureHostAttached, 2000);

      ctx.onInvalidated(() => {
        document.removeEventListener('fullscreenchange', ensureHostAttached);
        window.clearInterval(guardTimer);
      });
    } catch (err) {
      console.error('[SyncWatch] UI マウント中にエラーが発生しました:', err);
    }
  },
});
