import { DurableObject } from 'cloudflare:workers';
import type {
  ChatMessage,
  ClientMessage,
  Platform,
  RoomMember,
  RoomSyncState,
  ServerMessage,
} from '@syncwatch/shared';

/** 各WebSocket接続にシリアライズして紐づけるセッション情報（Hibernation復帰用） */
interface SessionAttachment {
  id: string;
  name: string;
  platform: Platform;
  videoId: string;
  videoUrl?: string;
  joinedAt: number;
  joined: boolean;
}

/** ストレージに永続化するルーム内部状態 */
interface StoredRoomData {
  roomId: string;
  password?: string;
  syncState: RoomSyncState;
  recentChats: ChatMessage[];
}

const MAX_RECENT_CHATS = 200;

/**
 * 1ルーム＝1インスタンスとして動作する Durable Object。
 * WebSocket Hibernation API を利用し、2〜4人規模のリアルタイム同期を低遅延・低コストで中継する。
 */
export class SyncRoomObject extends DurableObject {
  private roomData: StoredRoomData | null = null;

  private async ensureRoomData(roomIdHint?: string): Promise<StoredRoomData> {
    if (this.roomData) {
      return this.roomData;
    }

    const stored = await this.ctx.storage.get<StoredRoomData>('roomData');
    if (stored) {
      this.roomData = stored;
      return stored;
    }

    const initial: StoredRoomData = {
      roomId: roomIdHint ?? 'unknown',
      syncState: {
        seq: 0,
        isPlaying: false,
        anchorVideoTime: 0,
        anchorServerTime: Date.now(),
        playbackRate: 1.0,
        updatedBy: 'system',
      },
      recentChats: [],
    };
    this.roomData = initial;
    await this.ctx.storage.put('roomData', initial);
    return initial;
  }

  private async persistRoomData(): Promise<void> {
    if (this.roomData) {
      await this.ctx.storage.put('roomData', this.roomData);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const roomId = url.searchParams.get('roomId') ?? 'default';

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required', { status: 426 });
    }

    await this.ensureRoomData(roomId);

    const pair = new WebSocketPair();
    const [clientSocket, serverSocket] = Object.values(pair);

    this.ctx.acceptWebSocket(serverSocket);

    const initialSession: SessionAttachment = {
      id: crypto.randomUUID(),
      name: 'Guest',
      platform: 'youtube',
      videoId: '',
      joinedAt: Date.now(),
      joined: false,
    };
    serverSocket.serializeAttachment(initialSession);

    return new Response(null, { status: 101, webSocket: clientSocket });
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    if (typeof rawMessage !== 'string') {
      return;
    }

    let msg: ClientMessage;
    try {
      msg = JSON.parse(rawMessage) as ClientMessage;
    } catch {
      this.sendTo(ws, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'JSONの解析に失敗しました',
      });
      return;
    }

    if (msg.type === 'ping') {
      this.sendTo(ws, {
        type: 'pong',
        clientTime: msg.clientTime,
        serverTime: Date.now(),
      });
      return;
    }

    const room = await this.ensureRoomData();
    const session = this.getSession(ws);

    if (msg.type === 'join') {
      await this.handleJoin(ws, room, session, msg);
      return;
    }

    if (!session.joined) {
      this.sendTo(ws, {
        type: 'error',
        code: 'NOT_JOINED',
        message: 'ルームに入室していません',
      });
      return;
    }

    if (msg.type === 'video_change') {
      const updated: SessionAttachment = {
        ...session,
        videoId: msg.videoId,
        videoUrl: msg.videoUrl,
      };
      ws.serializeAttachment(updated);
      this.broadcastMembers();
      return;
    }

    if (msg.type === 'sync_action') {
      await this.handleSyncAction(room, session, msg);
      return;
    }

    if (msg.type === 'chat_send') {
      await this.handleChatSend(room, session, msg);
      return;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const session = this.getSession(ws);
    if (session.joined) {
      this.broadcastMembers(ws);
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // 既に閉じている場合は無視
    }
    this.broadcastMembers(ws);
  }

  private async handleJoin(
    ws: WebSocket,
    room: StoredRoomData,
    session: SessionAttachment,
    msg: Extract<ClientMessage, { type: 'join' }>,
  ): Promise<void> {
    const activeMembers = this.collectMembers();

    // 誰もいないルームへの初回入室時はパスワードと基準動画を設定可能にする
    if (activeMembers.length === 0) {
      room.password = msg.password || undefined;
      if (msg.videoId) {
        room.syncState.videoId = msg.videoId;
        room.syncState.videoUrl = msg.videoUrl;
      }
    } else if (room.password && room.password !== (msg.password ?? '')) {
      this.sendTo(ws, {
        type: 'error',
        code: 'AUTH_FAILED',
        message: '合言葉（パスワード）が一致しません',
      });
      ws.close(4001, 'Auth failed');
      return;
    }

    const updatedSession: SessionAttachment = {
      ...session,
      name: msg.userName.trim().slice(0, 32) || 'Guest',
      platform: msg.platform,
      videoId: msg.videoId,
      videoUrl: msg.videoUrl,
      joinedAt: Date.now(),
      joined: true,
    };
    ws.serializeAttachment(updatedSession);
    await this.persistRoomData();

    const members = this.collectMembers();

    this.sendTo(ws, {
      type: 'room_state',
      roomId: room.roomId,
      selfId: updatedSession.id,
      state: room.syncState,
      members,
      recentChats: room.recentChats,
    });

    this.broadcast(
      {
        type: 'member_update',
        members,
      },
      ws,
    );
  }

  private async handleSyncAction(
    room: StoredRoomData,
    session: SessionAttachment,
    msg: Extract<ClientMessage, { type: 'sync_action' }>,
  ): Promise<void> {
    const now = Date.now();
    const safeTime = Number.isFinite(msg.videoTime) ? Math.max(0, msg.videoTime) : 0;
    const safeRate =
      Number.isFinite(msg.playbackRate) && msg.playbackRate >= 0.25 && msg.playbackRate <= 4
        ? msg.playbackRate
        : 1.0;

    let isPlaying = room.syncState.isPlaying;
    if (msg.action === 'play') {
      isPlaying = true;
    } else if (msg.action === 'pause') {
      isPlaying = false;
    }

    room.syncState = {
      seq: room.syncState.seq + 1,
      isPlaying,
      anchorVideoTime: safeTime,
      anchorServerTime: now,
      playbackRate: safeRate,
      updatedBy: session.name,
      videoId: msg.videoId || session.videoId || room.syncState.videoId,
      videoUrl: msg.videoUrl || session.videoUrl || room.syncState.videoUrl,
    };

    await this.persistRoomData();

    this.broadcast({
      type: 'sync_broadcast',
      state: room.syncState,
      action: msg.action,
      actorId: session.id,
      actorName: session.name,
    });
  }

  private async handleChatSend(
    room: StoredRoomData,
    session: SessionAttachment,
    msg: Extract<ClientMessage, { type: 'chat_send' }>,
  ): Promise<void> {
    const trimmed = msg.text.trim().slice(0, 300);
    if (!trimmed) {
      return;
    }

    const chatMessage: ChatMessage = {
      id: `msg_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
      timestampSec: Number.isFinite(msg.videoTime) ? Math.max(0, Number(msg.videoTime.toFixed(2))) : 0,
      sentAt: new Date().toISOString(),
      author: session.name,
      text: trimmed,
      color: msg.color,
    };

    room.recentChats.push(chatMessage);
    if (room.recentChats.length > MAX_RECENT_CHATS) {
      room.recentChats = room.recentChats.slice(-MAX_RECENT_CHATS);
    }

    await this.persistRoomData();

    this.broadcast({
      type: 'chat_broadcast',
      message: chatMessage,
    });
  }

  private collectMembers(excludeWs?: WebSocket): RoomMember[] {
    const members: RoomMember[] = [];
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excludeWs) continue;
      const session = this.getSession(socket);
      if (session.joined) {
        members.push({
          id: session.id,
          name: session.name,
          platform: session.platform,
          videoId: session.videoId,
          videoUrl: session.videoUrl,
          joinedAt: session.joinedAt,
        });
      }
    }
    return members;
  }

  private broadcastMembers(excludeWs?: WebSocket): void {
    const members = this.collectMembers(excludeWs);
    this.broadcast(
      {
        type: 'member_update',
        members,
      },
      excludeWs,
    );
  }

  private getSession(ws: WebSocket): SessionAttachment {
    const attached = ws.deserializeAttachment() as SessionAttachment | null;
    if (attached) return attached;
    return {
      id: crypto.randomUUID(),
      name: 'Guest',
      platform: 'youtube',
      videoId: '',
      joinedAt: Date.now(),
      joined: false,
    };
  }

  private sendTo(ws: WebSocket, payload: ServerMessage): void {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // 送信失敗（切断済み等）は無視
    }
  }

  private broadcast(payload: ServerMessage, excludeWs?: WebSocket): void {
    const serialized = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excludeWs) continue;
      const session = this.getSession(socket);
      if (!session.joined) continue;
      try {
        socket.send(serialized);
      } catch {
        // 切断済みソケットは無視
      }
    }
  }
}
