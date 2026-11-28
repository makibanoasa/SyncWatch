import {
  calculateExpectedVideoTime,
  computeClockSample,
  decideDriftCorrection,
  type ChatMessage,
  type ClientMessage,
  type Platform,
  type RoomMember,
  type RoomSyncState,
  type ServerMessage,
  type SyncActionType,
} from '@syncwatch/shared';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'reconnecting' | 'connected' | 'error';

export interface ConnectParams {
  wsUrl: string;
  userName: string;
  password?: string;
  platform: Platform;
  videoId: string;
  videoUrl?: string;
}

export interface SyncClientCallbacks {
  onStatusChange: (status: ConnectionStatus, errorMessage?: string) => void;
  onMembersChange: (members: RoomMember[]) => void;
  onRoomVideoChange: (video: { videoId?: string; videoUrl?: string }) => void;
  onChatReceived: (message: ChatMessage) => void;
  onInitialChats: (messages: ChatMessage[]) => void;
  onActionToast: (text: string) => void;
  onMetricsUpdate: (metrics: { rttMs: number; driftMs: number }) => void;
}

/**
 * WebSocketによる高精度リアルタイム同期クライアント。
 * - NTP的なRTT計測による時刻オフセット補正
 * - 2段階ドリフト補正（再生速度微調整＋ハードシーク）
 * - エコーバック（同期適用による再送信ループ）防止
 * - 指数バックオフによる自動再接続
 * - 観戦モード（誤操作送信ブロック）＆今すぐ同期
 */
export class SyncClient {
  private ws: WebSocket | null = null;
  private video: HTMLVideoElement | null = null;
  private latestState: RoomSyncState | null = null;
  private selfId = '';

  /** サーバー時刻 - クライアント時刻（ms） */
  private clockOffsetMs = 0;
  private bestRttMs = Number.POSITIVE_INFINITY;
  private currentRttMs = 0;

  /** リモート同期適用中のループ防止タイムスタンプ（ms） */
  private suppressLocalEventsUntil = 0;
  private driftTimerId: number | null = null;
  private pingTimerId: number | null = null;

  /** 自動再接続管理 */
  private lastConnectParams: ConnectParams | null = null;
  private manualDisconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimerId: number | null = null;

  /** 観戦モード（true時は自分の再生・シーク操作を他メンバーへ送信しない） */
  private spectatorMode = false;

  /** 現在の動画情報 */
  private currentVideoId = '';
  private currentVideoUrl = '';

  private detachVideoListeners: (() => void) | null = null;

  constructor(private readonly callbacks: SyncClientCallbacks) {}

  /**
   * 観戦モード（操作ロック）を切り替える
   */
  setSpectatorMode(enabled: boolean): void {
    this.spectatorMode = enabled;
  }

  /**
   * 現在の動画ID/URLが切り替わったことをサーバーへ通知する
   */
  notifyVideoChange(videoId: string, videoUrl?: string): void {
    this.currentVideoId = videoId;
    this.currentVideoUrl = videoUrl ?? window.location.href;
    if (this.lastConnectParams) {
      this.lastConnectParams = {
        ...this.lastConnectParams,
        videoId: this.currentVideoId,
        videoUrl: this.currentVideoUrl,
      };
    }
    this.send({
      type: 'video_change',
      videoId: this.currentVideoId,
      videoUrl: this.currentVideoUrl,
    });
  }

  /**
   * 制御対象の <video> 要素をバインドする
   */
  attachVideo(video: HTMLVideoElement | null): void {
    if (this.video === video) return;
    this.detachVideoListeners?.();
    this.detachVideoListeners = null;
    this.video = video;

    if (!video) return;

    const onPlay = () => this.emitLocalAction('play');
    const onPause = () => this.emitLocalAction('pause');
    const onSeeked = () => this.emitLocalAction('seek');
    const onRateChange = () => this.emitLocalAction('rate');

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ratechange', onRateChange);

    this.detachVideoListeners = () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ratechange', onRateChange);
    };
  }

  /**
   * ルームへ接続する
   */
  connect(params: ConnectParams): void {
    this.clearReconnectTimer();
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.lastConnectParams = { ...params };
    this.currentVideoId = params.videoId;
    this.currentVideoUrl = params.videoUrl ?? window.location.href;
    this.openSocket(params, false);
  }

  /**
   * 現在のルーム基準状態へ即座に強制同期する（「今すぐ同期」ボタン用）
   */
  forceSyncNow(): void {
    if (!this.latestState || this.latestState.seq === 0) {
      this.callbacks.onActionToast('同期対象の再生状態がまだありません');
      return;
    }
    this.applyRemoteState(this.latestState, true);
    this.callbacks.onActionToast('基準位置へ同期しました');
  }

  /**
   * 意図的に切断し、自動再接続も停止する
   */
  disconnect(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.stopTimers();
    if (this.ws) {
      this.ws.close(1000, 'Manual disconnect');
      this.ws = null;
    }
    this.latestState = null;
    this.bestRttMs = Number.POSITIVE_INFINITY;
    if (this.video && this.video.playbackRate !== 1.0) {
      this.runSuppressed(() => {
        if (this.video) this.video.playbackRate = 1.0;
      });
    }
    this.callbacks.onStatusChange('disconnected');
  }

  /**
   * タイムスタンプ付きチャットを送信する
   */
  sendChat(text: string, color?: string): void {
    const videoTime = this.video ? this.video.currentTime : 0;
    this.send({
      type: 'chat_send',
      text,
      videoTime,
      color,
    });
  }

  /**
   * クリーンアップ（アンマウント時）
   */
  dispose(): void {
    this.disconnect();
    this.detachVideoListeners?.();
    this.detachVideoListeners = null;
  }

  private openSocket(params: ConnectParams, isReconnect: boolean): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // 無視
      }
      this.ws = null;
    }

    this.callbacks.onStatusChange(isReconnect ? 'reconnecting' : 'connecting');

    const ws = new WebSocket(params.wsUrl);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;

      // 接続直後に3回素早く ping を打ち、高精度な時刻オフセットを取得する
      this.sendPing();
      window.setTimeout(() => this.sendPing(), 250);
      window.setTimeout(() => this.sendPing(), 600);

      this.send({
        type: 'join',
        userName: params.userName,
        password: params.password || undefined,
        platform: params.platform,
        videoId: this.currentVideoId || params.videoId,
        videoUrl: this.currentVideoUrl || params.videoUrl,
      });

      this.startTimers();
    });

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws || typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data) as ServerMessage;
        this.handleServerMessage(msg);
      } catch {
        // 不正なJSONは無視
      }
    });

    ws.addEventListener('close', (event) => {
      if (this.ws !== ws) return;
      this.stopTimers();
      this.ws = null;

      if (event.code === 4001) {
        this.manualDisconnect = true;
        this.callbacks.onStatusChange('error', '合言葉が一致しません');
        return;
      }

      if (this.manualDisconnect) {
        this.callbacks.onStatusChange('disconnected');
        return;
      }

      // 意図しない切断の場合は指数バックオフで自動再接続する
      this.scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      // closeイベント側で再接続スケジュールを行う
    });
  }

  private scheduleReconnect(): void {
    if (!this.lastConnectParams || this.manualDisconnect) return;
    this.clearReconnectTimer();

    const delayMs = Math.min(15_000, 1000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.callbacks.onStatusChange('reconnecting', `接続が切れました。${Math.round(delayMs / 1000)}秒後に再接続します...`);

    this.reconnectTimerId = window.setTimeout(() => {
      if (this.lastConnectParams && !this.manualDisconnect) {
        this.openSocket(this.lastConnectParams, true);
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimerId !== null) {
      window.clearTimeout(this.reconnectTimerId);
      this.reconnectTimerId = null;
    }
  }

  private estimatedServerTime(): number {
    return Date.now() + this.clockOffsetMs;
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private sendPing(): void {
    this.send({ type: 'ping', clientTime: Date.now() });
  }

  private startTimers(): void {
    this.stopTimers();
    this.pingTimerId = window.setInterval(() => this.sendPing(), 30_000);
    this.driftTimerId = window.setInterval(() => this.checkDrift(), 500);
  }

  private stopTimers(): void {
    if (this.pingTimerId !== null) {
      window.clearInterval(this.pingTimerId);
      this.pingTimerId = null;
    }
    if (this.driftTimerId !== null) {
      window.clearInterval(this.driftTimerId);
      this.driftTimerId = null;
    }
  }

  private emitLocalAction(action: SyncActionType): void {
    if (!this.video || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.spectatorMode) return;
    if (Date.now() < this.suppressLocalEventsUntil) return;

    this.send({
      type: 'sync_action',
      action,
      videoTime: this.video.currentTime,
      playbackRate: this.video.playbackRate,
      videoId: this.currentVideoId || undefined,
      videoUrl: this.currentVideoUrl || undefined,
    });
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'pong': {
        const sample = computeClockSample(msg.clientTime, msg.serverTime, Date.now());
        this.currentRttMs = Math.round(sample.rttMs);
        if (sample.rttMs <= this.bestRttMs * 1.2 || this.bestRttMs === Number.POSITIVE_INFINITY) {
          this.bestRttMs = Math.min(this.bestRttMs, sample.rttMs);
          this.clockOffsetMs = sample.offsetMs;
        } else {
          this.clockOffsetMs = this.clockOffsetMs * 0.8 + sample.offsetMs * 0.2;
        }
        break;
      }

      case 'room_state': {
        this.selfId = msg.selfId;
        this.callbacks.onStatusChange('connected');
        this.callbacks.onMembersChange(msg.members);
        this.callbacks.onRoomVideoChange({ videoId: msg.state.videoId, videoUrl: msg.state.videoUrl });
        this.callbacks.onInitialChats(msg.recentChats);
        if (msg.state.seq > 0) {
          this.latestState = msg.state;
          this.applyRemoteState(msg.state, false);
        }
        break;
      }

      case 'sync_broadcast': {
        if (this.latestState && msg.state.seq < this.latestState.seq) return;
        this.latestState = msg.state;
        this.callbacks.onRoomVideoChange({ videoId: msg.state.videoId, videoUrl: msg.state.videoUrl });

        if (msg.actorId !== this.selfId) {
          this.applyRemoteState(msg.state, false);
          const actionLabel: Record<SyncActionType, string> = {
            play: '再生',
            pause: '一時停止',
            seek: 'シーク',
            rate: `速度変更 (${msg.state.playbackRate}x)`,
          };
          this.callbacks.onActionToast(`${msg.actorName} が ${actionLabel[msg.action]} しました`);
        }
        break;
      }

      case 'chat_broadcast': {
        this.callbacks.onChatReceived(msg.message);
        break;
      }

      case 'member_update': {
        this.callbacks.onMembersChange(msg.members);
        break;
      }

      case 'error': {
        this.callbacks.onStatusChange('error', msg.message);
        break;
      }
    }
  }

  private applyRemoteState(state: RoomSyncState, forceSeek: boolean): void {
    const video = this.video;
    if (!video) return;

    const expectedTime = calculateExpectedVideoTime(state, this.estimatedServerTime());

    this.runSuppressed(() => {
      if (forceSeek || Math.abs(video.currentTime - expectedTime) > 0.25) {
        video.currentTime = expectedTime;
      }
      if (video.playbackRate !== state.playbackRate) {
        video.playbackRate = state.playbackRate;
      }
      if (state.isPlaying && video.paused) {
        void video.play().catch(() => {
          this.callbacks.onActionToast('再生がブロックされました。動画をクリックしてください');
        });
      } else if (!state.isPlaying && !video.paused) {
        video.pause();
      }
    });
  }

  private checkDrift(): void {
    const video = this.video;
    const state = this.latestState;
    if (!video || !state || state.seq === 0) return;

    const correction = decideDriftCorrection(state, video.currentTime, this.estimatedServerTime());
    this.callbacks.onMetricsUpdate({
      rttMs: this.currentRttMs,
      driftMs: Math.round(correction.diffSec * 1000),
    });

    if (correction.type === 'none') {
      if (Math.abs(video.playbackRate - state.playbackRate) > 0.001) {
        this.runSuppressed(() => {
          video.playbackRate = state.playbackRate;
        });
      }
      return;
    }

    if (correction.type === 'adjust_rate') {
      if (Math.abs(video.playbackRate - correction.targetRate) > 0.001) {
        this.runSuppressed(() => {
          video.playbackRate = correction.targetRate;
        });
      }
      return;
    }

    if (correction.type === 'hard_seek') {
      this.runSuppressed(() => {
        video.currentTime = correction.targetTime;
        if (video.playbackRate !== state.playbackRate) {
          video.playbackRate = state.playbackRate;
        }
      });
    }
  }

  private runSuppressed(fn: () => void): void {
    this.suppressLocalEventsUntil = Date.now() + 450;
    fn();
  }
}
