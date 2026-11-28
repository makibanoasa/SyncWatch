import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildChatLogFile,
  findReplayStartIndex,
  parseChatLogFile,
  type ChatDisplayMode,
  type ChatMessage,
  type OverlaySettings,
  type RoomMember,
} from '@syncwatch/shared';
import {
  buildInviteUrl,
  buildWebSocketUrl,
  consumeInviteParamsFromUrl,
  DEFAULT_OVERLAY_SETTINGS,
  DEFAULT_SETTINGS,
  loadUserSettings,
  saveUserSettings,
} from '../../utils/storage';
import { detectVideoAdapter } from './adapters';
import type { VideoAdapter } from './adapters/base';
import { SyncClient, type ConnectionStatus } from './sync/syncClient';
import { OverlayChat, type OverlayCommentItem } from './ui/OverlayChat';
import { SidebarChat } from './ui/SidebarChat';

const OVERLAY_LANES = 8;

/**
 * 動画ページ（YouTube / Prime Video）上にマウントされる SyncWatch ルートUI
 */
export const ContentApp: React.FC = () => {
  const adapterRef = useRef<VideoAdapter | null>(detectVideoAdapter());
  const syncClientRef = useRef<SyncClient | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastVideoIdRef = useRef<string>('');

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [serverUrl, setServerUrl] = useState(DEFAULT_SETTINGS.serverUrl);
  const [userName, setUserName] = useState(DEFAULT_SETTINGS.userName);
  const [roomId, setRoomId] = useState(DEFAULT_SETTINGS.lastRoomId);
  const [password, setPassword] = useState('');
  const [displayMode, setDisplayMode] = useState<ChatDisplayMode>(DEFAULT_SETTINGS.displayMode);
  const [overlaySettings, setOverlaySettings] = useState<OverlaySettings>(DEFAULT_OVERLAY_SETTINGS);
  const [spectatorMode, setSpectatorMode] = useState(false);

  const [currentVideoId, setCurrentVideoId] = useState('');
  const [roomVideo, setRoomVideo] = useState<{ videoId?: string; videoUrl?: string }>({});

  const [members, setMembers] = useState<RoomMember[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [metrics, setMetrics] = useState({ rttMs: 0, driftMs: 0 });
  const [toastText, setToastText] = useState<string | null>(null);
  const [videoRect, setVideoRect] = useState<DOMRect | null>(null);

  // オーバーレイ弾幕コメント
  const [overlayComments, setOverlayComments] = useState<OverlayCommentItem[]>([]);
  const nextLaneRef = useRef(0);

  // JSONアーカイブ同期再生用の状態
  const [replayMessages, setReplayMessages] = useState<ChatMessage[]>([]);
  const [replayEnabled, setReplayEnabled] = useState(true);
  const replayIndexRef = useRef(0);
  const lastVideoTimeRef = useRef(0);

  const pushToast = useCallback((text: string) => {
    setToastText(text);
    window.setTimeout(() => {
      setToastText((prev) => (prev === text ? null : prev));
    }, 2800);
  }, []);

  const pushOverlayComment = useCallback((msg: ChatMessage, isReplay = false) => {
    const lane = nextLaneRef.current % OVERLAY_LANES;
    nextLaneRef.current += 1;
    const item: OverlayCommentItem = {
      key: `${msg.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      author: msg.author,
      text: msg.text,
      color: msg.color || '#ffffff',
      lane,
      isReplay,
    };
    setOverlayComments((prev) => [...prev.slice(-40), item]);
    window.setTimeout(() => {
      setOverlayComments((prev) => prev.filter((c) => c.key !== item.key));
    }, 8000);
  }, []);

  // SyncClient の初期化
  useEffect(() => {
    const client = new SyncClient({
      onStatusChange: (nextStatus, err) => {
        setStatus(nextStatus);
        setErrorMessage(err);
      },
      onMembersChange: setMembers,
      onRoomVideoChange: setRoomVideo,
      onInitialChats: (initial) => {
        setMessages((prev) => {
          const map = new Map<string, ChatMessage>();
          for (const m of prev) map.set(m.id, m);
          for (const m of initial) map.set(m.id, m);
          return Array.from(map.values()).sort((a, b) => a.timestampSec - b.timestampSec);
        });
      },
      onChatReceived: (message) => {
        setMessages((prev) => [...prev, message]);
        pushOverlayComment(message, false);
      },
      onActionToast: pushToast,
      onMetricsUpdate: setMetrics,
    });
    syncClientRef.current = client;

    return () => {
      client.dispose();
      syncClientRef.current = null;
    };
  }, [pushOverlayComment, pushToast]);

  // 初期設定の読み込み・招待リンクからの自動入室・ポップアップからの開閉メッセージ受信
  useEffect(() => {
    let mounted = true;
    void loadUserSettings().then((s) => {
      if (!mounted) return;
      setServerUrl(s.serverUrl);
      setUserName(s.userName);
      setDisplayMode(s.displayMode);
      setOverlaySettings(s.overlay);
      setSpectatorMode(s.spectatorMode);
      syncClientRef.current?.setSpectatorMode(s.spectatorMode);

      // URLに招待パラメータ（sw_room）が含まれていれば自動でルーム参加する
      const invite = consumeInviteParamsFromUrl();
      if (invite) {
        setRoomId(invite.roomId);
        if (invite.password) setPassword(invite.password);
        setSidebarOpen(true);

        const adapter = adapterRef.current;
        if (adapter && syncClientRef.current) {
          const meta = adapter.getVideoMetadata();
          const wsUrl = buildWebSocketUrl(s.serverUrl, invite.roomId);
          syncClientRef.current.connect({
            wsUrl,
            userName: s.userName.trim() || 'Guest',
            password: invite.password,
            platform: adapter.platform,
            videoId: meta?.videoId ?? 'unknown',
            videoUrl: window.location.href,
          });
          pushToast(`招待リンクからルーム ${invite.roomId} へ接続します`);
        }
      } else {
        setRoomId(s.lastRoomId);
      }
    });

    const onChromeMessage = (msg: { type?: string }) => {
      if (msg?.type === 'SYNCWATCH_TOGGLE_PANEL') {
        setSidebarOpen((v) => !v);
      }
    };
    chrome.runtime.onMessage.addListener(onChromeMessage);
    return () => {
      mounted = false;
      chrome.runtime.onMessage.removeListener(onChromeMessage);
    };
  }, [pushToast]);

  // 動画要素の検出・バインド・矩形追従・動画ID切替通知
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter) return;

    const syncVideoTarget = () => {
      const video = adapter.getVideoElement();
      if (video !== videoRef.current) {
        videoRef.current = video;
        syncClientRef.current?.attachVideo(video);
      }
      if (video) {
        setVideoRect(video.getBoundingClientRect());
      } else {
        setVideoRect(null);
      }

      const meta = adapter.getVideoMetadata();
      const nextVideoId = meta?.videoId ?? '';
      if (nextVideoId !== lastVideoIdRef.current) {
        lastVideoIdRef.current = nextVideoId;
        setCurrentVideoId(nextVideoId);
        if (nextVideoId) {
          syncClientRef.current?.notifyVideoChange(nextVideoId, window.location.href);
        }
      }
    };

    syncVideoTarget();
    const pollId = window.setInterval(syncVideoTarget, 500);
    const unsubNav = adapter.onNavigate(syncVideoTarget);
    window.addEventListener('resize', syncVideoTarget);
    window.addEventListener('scroll', syncVideoTarget, true);
    document.addEventListener('fullscreenchange', syncVideoTarget);

    return () => {
      window.clearInterval(pollId);
      unsubNav();
      window.removeEventListener('resize', syncVideoTarget);
      window.removeEventListener('scroll', syncVideoTarget, true);
      document.removeEventListener('fullscreenchange', syncVideoTarget);
    };
  }, []);

  // アーカイブJSON（タイムスタンプ同期リプレイ）の再生エンジン
  useEffect(() => {
    if (!replayEnabled || replayMessages.length === 0) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused) return;

      const currentTime = video.currentTime;
      const lastTime = lastVideoTimeRef.current;

      if (currentTime < lastTime || currentTime - lastTime > 3.0) {
        replayIndexRef.current = findReplayStartIndex(replayMessages, currentTime);
        lastVideoTimeRef.current = currentTime;
        return;
      }

      let idx = replayIndexRef.current;
      while (idx < replayMessages.length && replayMessages[idx].timestampSec <= currentTime) {
        const msg = replayMessages[idx];
        if (msg.timestampSec >= lastTime - 0.2) {
          pushOverlayComment(msg, true);
        }
        idx += 1;
      }

      replayIndexRef.current = idx;
      lastVideoTimeRef.current = currentTime;
    }, 120);

    return () => window.clearInterval(timer);
  }, [replayEnabled, replayMessages, pushOverlayComment]);

  // 動画不一致の判定（ルーム基準動画と現在の動画IDが異なる場合に警告）
  const videoMismatch = useMemo(() => {
    if (!roomVideo.videoId || !currentVideoId) return null;
    if (roomVideo.videoId === 'unknown' || currentVideoId === 'unknown') return null;
    if (roomVideo.videoId !== currentVideoId) {
      return {
        targetVideoId: roomVideo.videoId,
        targetVideoUrl: roomVideo.videoUrl,
      };
    }
    return null;
  }, [roomVideo, currentVideoId]);

  const handleCreateRoom = async () => {
    try {
      const base = serverUrl.trim().replace(/\/+$/, '');
      const res = await fetch(`${base}/api/rooms`, { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { roomId: string };
      setRoomId(data.roomId);
      await saveUserSettings({ lastRoomId: data.roomId });
      pushToast(`ルーム ${data.roomId} を発行しました`);
    } catch {
      setErrorMessage('ルームID発行に失敗しました（サーバー起動状態を確認してください）');
    }
  };

  const handleCopyInviteLink = async () => {
    if (!roomId.trim()) return;
    try {
      const inviteUrl = buildInviteUrl(window.location.href, roomId.trim(), password.trim() || undefined);
      await navigator.clipboard.writeText(inviteUrl);
      pushToast('招待リンクをコピーしました！友人に送ってください');
    } catch {
      setErrorMessage('クリップボードへのコピーに失敗しました');
    }
  };

  const handleConnect = async () => {
    const adapter = adapterRef.current;
    if (!adapter || !roomId.trim()) return;
    await saveUserSettings({ userName, lastRoomId: roomId.trim() });

    const meta = adapter.getVideoMetadata();
    const wsUrl = buildWebSocketUrl(serverUrl, roomId.trim());
    syncClientRef.current?.connect({
      wsUrl,
      userName: userName.trim() || 'Guest',
      password: password.trim() || undefined,
      platform: adapter.platform,
      videoId: meta?.videoId ?? 'unknown',
      videoUrl: window.location.href,
    });
  };

  const handleSendChat = (text: string, color: string) => {
    if (status === 'connected') {
      syncClientRef.current?.sendChat(text, color);
      return;
    }
    const localMsg: ChatMessage = {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestampSec: Number((videoRef.current?.currentTime ?? 0).toFixed(2)),
      sentAt: new Date().toISOString(),
      author: userName.trim() || 'Guest',
      text,
      color,
    };
    setMessages((prev) => [...prev, localMsg]);
    pushOverlayComment(localMsg, false);
  };

  const handleJumpToTimestamp = (sec: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = sec;
    }
  };

  const handleExportJson = () => {
    const adapter = adapterRef.current;
    const meta = adapter?.getVideoMetadata();
    const logObj = buildChatLogFile({
      platform: adapter?.platform ?? 'youtube',
      videoId: meta?.videoId ?? 'unknown',
      videoTitle: meta?.title ?? document.title,
      messages,
    });

    const blob = new Blob([JSON.stringify(logObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeId = (meta?.videoId || 'chatlog').replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `syncwatch_${safeId}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast(`チャットログ(${logObj.messages.length}件)をJSON保存しました`);
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseChatLogFile(text);
      setReplayMessages(parsed.messages);
      setMessages(parsed.messages);
      setReplayEnabled(true);
      const current = videoRef.current?.currentTime ?? 0;
      replayIndexRef.current = findReplayStartIndex(parsed.messages, current);
      lastVideoTimeRef.current = current;
      pushToast(`ログ(${parsed.messages.length}件)を読み込みました`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'JSONの読み込みに失敗しました');
    }
  };

  const handleDisplayModeChange = async (mode: ChatDisplayMode) => {
    setDisplayMode(mode);
    await saveUserSettings({ displayMode: mode });
  };

  const handleOverlaySettingsChange = async (partial: Partial<OverlaySettings>) => {
    const next: OverlaySettings = { ...overlaySettings, ...partial };
    setOverlaySettings(next);
    await saveUserSettings({ overlay: next });
  };

  const handleToggleSpectatorMode = async (enabled: boolean) => {
    setSpectatorMode(enabled);
    syncClientRef.current?.setSpectatorMode(enabled);
    await saveUserSettings({ spectatorMode: enabled });
    pushToast(enabled ? '操作ロック（観戦モード）をONにしました' : '操作ロックを解除しました');
  };

  const showOverlay = displayMode === 'overlay' || displayMode === 'both';
  const showSidebar = sidebarOpen && (displayMode === 'sidebar' || displayMode === 'both' || status !== 'connected');

  return (
    <>
      {/* 動画上オーバーレイ（弾幕チャット＋操作通知） */}
      <OverlayChat
        videoRect={videoRect}
        comments={overlayComments}
        toastText={toastText}
        visible={showOverlay}
        settings={overlaySettings}
      />

      {/* パネルが閉じている時のフローティング起動ボタン */}
      {!showSidebar && (
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className="pointer-events-auto fixed top-[72px] right-5 z-[2147483646] flex items-center gap-2 rounded-full bg-slate-900/95 hover:bg-slate-800 border-2 border-sky-400/70 px-4 py-2.5 text-sm font-bold text-sky-200 shadow-2xl backdrop-blur-md transition hover:scale-105 cursor-pointer"
        >
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              status === 'connected'
                ? 'bg-emerald-400'
                : status === 'reconnecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-sky-400'
            }`}
          />
          SyncWatch
        </button>
      )}

      {/* サイドバーチャット＆コントロール */}
      <SidebarChat
        open={showSidebar}
        onClose={() => setSidebarOpen(false)}
        status={status}
        errorMessage={errorMessage}
        userName={userName}
        roomId={roomId}
        password={password}
        displayMode={displayMode}
        overlaySettings={overlaySettings}
        spectatorMode={spectatorMode}
        videoMismatch={videoMismatch}
        members={members}
        messages={messages}
        replayMessagesCount={replayMessages.length}
        replayEnabled={replayEnabled}
        metrics={metrics}
        onChangeUserName={setUserName}
        onChangeRoomId={setRoomId}
        onChangePassword={setPassword}
        onChangeDisplayMode={handleDisplayModeChange}
        onChangeOverlaySettings={handleOverlaySettingsChange}
        onToggleSpectatorMode={handleToggleSpectatorMode}
        onCreateRoom={handleCreateRoom}
        onCopyInviteLink={handleCopyInviteLink}
        onConnect={handleConnect}
        onDisconnect={() => syncClientRef.current?.disconnect()}
        onForceSyncNow={() => syncClientRef.current?.forceSyncNow()}
        onSendChat={handleSendChat}
        onJumpToTimestamp={handleJumpToTimestamp}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
        onToggleReplay={setReplayEnabled}
      />
    </>
  );
};
