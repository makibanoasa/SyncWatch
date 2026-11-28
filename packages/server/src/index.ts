import { Hono } from 'hono';
import { cors } from 'hono/cors';

export { SyncRoomObject } from './roomObject';

interface Env {
  ROOMS: DurableObjectNamespace;
}

const app = new Hono<{ Bindings: Env }>();

// Chrome拡張機能やWebアプリからのアクセスを許可
app.use('*', cors());

/** ルートアクセス時の簡易ステータス応答（ブラウザ直アクセス時の404防止） */
app.get('/', (c) => {
  return c.json({
    service: 'SyncWatch Sync Server',
    status: 'ok',
    serverTime: Date.now(),
  });
});

/** ヘルスチェック */
app.get('/health', (c) => {
  return c.json({ ok: true, serverTime: Date.now() });
});

/** 新規ルームID発行 */
app.post('/api/rooms', (c) => {
  // 推測しにくく読みやすい8文字のランダムルームIDを生成
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let roomId = '';
  for (const b of bytes) {
    roomId += chars[b % chars.length];
  }
  return c.json({ roomId });
});

/** ルーム単位のWebSocket接続エンドポイント */
app.get('/rooms/:roomId/ws', async (c) => {
  const roomId = c.req.param('roomId').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!roomId || roomId.length < 3 || roomId.length > 32) {
    return c.text('Invalid roomId', 400);
  }

  const doId = c.env.ROOMS.idFromName(roomId);
  const stub = c.env.ROOMS.get(doId);

  const forwardUrl = new URL(c.req.url);
  forwardUrl.searchParams.set('roomId', roomId);

  return stub.fetch(new Request(forwardUrl.toString(), c.req.raw));
});

export default app;
