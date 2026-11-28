import { defineConfig } from 'wxt';

/**
 * WXT Chrome拡張機能設定（Manifest V3）
 */
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'SyncWatch - 同時視聴＆タイムスタンプ同期チャット',
    description: 'YouTube・Prime Videoを友人同士で高精度に同時視聴し、タイムスタンプ同期チャットを楽しめる拡張機能',
    version: '0.1.0',
    permissions: ['storage', 'activeTab'],
    host_permissions: [
      'https://www.youtube.com/*',
      'https://www.amazon.co.jp/*',
      'https://www.amazon.com/*',
      'https://www.primevideo.com/*',
    ],
  },
});
