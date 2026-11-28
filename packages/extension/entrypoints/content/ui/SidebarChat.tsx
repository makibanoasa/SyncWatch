import React, { useEffect, useRef, useState } from 'react';
import {
  formatTimestamp,
  type ChatDisplayMode,
  type ChatMessage,
  type OverlayArea,
  type OverlayFontSize,
  type OverlaySettings,
  type RoomMember,
} from '@syncwatch/shared';
import type { ConnectionStatus } from '../sync/syncClient';

interface SidebarChatProps {
  open: boolean;
  onClose: () => void;
  status: ConnectionStatus;
  errorMessage?: string;
  userName: string;
  roomId: string;
  password: string;
  displayMode: ChatDisplayMode;
  overlaySettings: OverlaySettings;
  spectatorMode: boolean;
  videoMismatch: { targetVideoId: string; targetVideoUrl?: string } | null;
  members: RoomMember[];
  messages: ChatMessage[];
  replayMessagesCount: number;
  replayEnabled: boolean;
  metrics: { rttMs: number; driftMs: number };
  onChangeUserName: (name: string) => void;
  onChangeRoomId: (roomId: string) => void;
  onChangePassword: (password: string) => void;
  onChangeDisplayMode: (mode: ChatDisplayMode) => void;
  onChangeOverlaySettings: (partial: Partial<OverlaySettings>) => void;
  onToggleSpectatorMode: (enabled: boolean) => void;
  onCreateRoom: () => void;
  onCopyInviteLink: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onForceSyncNow: () => void;
  onSendChat: (text: string, color: string) => void;
  onJumpToTimestamp: (sec: number) => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onToggleReplay: (enabled: boolean) => void;
}

const COLOR_PRESETS = ['#ffffff', '#38bdf8', '#facc15', '#4ade80', '#fb7185', '#c084fc'];

/**
 * 画面右端にドッキングするサイドバーUI
 * ルーム接続・招待リンク・動画一致警告・観戦モード・見た目カスタマイズ・チャット・JSON保存/読込を統合
 */
export const SidebarChat: React.FC<SidebarChatProps> = ({
  open,
  onClose,
  status,
  errorMessage,
  userName,
  roomId,
  password,
  displayMode,
  overlaySettings,
  spectatorMode,
  videoMismatch,
  members,
  messages,
  replayMessagesCount,
  replayEnabled,
  metrics,
  onChangeUserName,
  onChangeRoomId,
  onChangePassword,
  onChangeDisplayMode,
  onChangeOverlaySettings,
  onToggleSpectatorMode,
  onCreateRoom,
  onCopyInviteLink,
  onConnect,
  onDisconnect,
  onForceSyncNow,
  onSendChat,
  onJumpToTimestamp,
  onExportJson,
  onImportJson,
  onToggleReplay,
}) => {
  const [inputText, setInputText] = useState('');
  const [selectedColor, setSelectedColor] = useState('#ffffff');
  const [showRoomConfig, setShowRoomConfig] = useState(true);
  const [showOverlayConfig, setShowOverlayConfig] = useState(false);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  if (!open) return null;

  const isConnected = status === 'connected';
  const isBusy = status === 'connecting' || status === 'reconnecting';
  const statusBadgeColor =
    status === 'connected'
      ? 'bg-emerald-500'
      : isBusy
        ? 'bg-amber-400 animate-pulse'
        : status === 'error'
          ? 'bg-rose-500'
          : 'bg-slate-500';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) return;
    onSendChat(trimmed, selectedColor);
    setInputText('');
  };

  return (
    <aside className="pointer-events-auto fixed top-0 right-0 h-screen w-[360px] bg-slate-950/95 text-slate-100 border-l border-slate-700 shadow-2xl z-[2147483647] flex flex-col font-sans text-sm backdrop-blur-md">
      {/* ヘッダー */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-800 bg-slate-900/90">
        <div className="flex items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${statusBadgeColor}`} />
          <span className="font-bold text-sky-400 tracking-wide">SyncWatch</span>
          {isConnected && <span className="text-xs text-slate-400">({members.length}人)</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowRoomConfig((v) => !v)}
            className="rounded px-2 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            {showRoomConfig ? '設定を隠す' : 'ルーム設定'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="パネルを閉じる"
          >
            ✕
          </button>
        </div>
      </div>

      {/* 動画不一致の警告バナー */}
      {isConnected && videoMismatch && (
        <div className="px-3 py-2 bg-amber-500/20 border-b border-amber-500/40 text-xs text-amber-200 flex items-center justify-between gap-2">
          <span>⚠️ ルームと別の動画を開いています</span>
          {videoMismatch.targetVideoUrl && (
            <button
              type="button"
              onClick={() => {
                window.location.href = videoMismatch.targetVideoUrl!;
              }}
              className="rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-2 py-1 text-[11px] whitespace-nowrap"
            >
              同じ動画へ移動
            </button>
          )}
        </div>
      )}

      {/* ルーム接続・表示モード設定セクション */}
      {showRoomConfig && (
        <div className="p-3 border-b border-slate-800 space-y-2.5 bg-slate-900/50 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-400 mb-0.5">ニックネーム</label>
              <input
                type="text"
                value={userName}
                disabled={isConnected || isBusy}
                onChange={(e) => onChangeUserName(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                className="w-full rounded bg-slate-800 border border-slate-700 px-2 py-1.5 text-slate-100 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-0.5">合言葉（任意）</label>
              <input
                type="password"
                value={password}
                disabled={isConnected || isBusy}
                onChange={(e) => onChangePassword(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="なしでもOK"
                className="w-full rounded bg-slate-800 border border-slate-700 px-2 py-1.5 text-slate-100 disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-0.5">ルームID</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={roomId}
                disabled={isConnected || isBusy}
                onChange={(e) => onChangeRoomId(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="例: ab12cd34"
                className="flex-1 rounded bg-slate-800 border border-slate-700 px-2 py-1.5 text-slate-100 disabled:opacity-60"
              />
              {!isConnected && !isBusy && (
                <button
                  type="button"
                  onClick={onCreateRoom}
                  className="rounded bg-slate-700 hover:bg-slate-600 px-2.5 py-1.5 text-slate-100 whitespace-nowrap"
                >
                  新規発行
                </button>
              )}
              {roomId.trim() && (
                <button
                  type="button"
                  onClick={onCopyInviteLink}
                  className="rounded bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 text-white whitespace-nowrap"
                  title="動画URL＋ルームID付きの招待リンクをコピー"
                >
                  招待コピー
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isConnected && !isBusy ? (
              <button
                type="button"
                onClick={onConnect}
                disabled={!roomId.trim()}
                className="flex-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-50 py-1.5 font-medium text-white transition"
              >
                ルームに参加
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onForceSyncNow}
                  disabled={!isConnected}
                  className="flex-1 rounded bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 py-1.5 font-medium text-white transition"
                  title="ズレを感じた時に即座に基準位置へ合わせる"
                >
                  今すぐ同期
                </button>
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="rounded bg-rose-600/80 hover:bg-rose-600 px-3 py-1.5 font-medium text-white transition"
                >
                  切断
                </button>
              </>
            )}
          </div>

          {errorMessage && (
            <p className={status === 'reconnecting' ? 'text-amber-300 text-[11px]' : 'text-rose-400 text-[11px]'}>
              {errorMessage}
            </p>
          )}

          {/* 同期ステータス・メンバー一覧・観戦モード */}
          {isConnected && (
            <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  RTT: <strong className="text-slate-200">{metrics.rttMs}ms</strong> / ズレ:{' '}
                  <strong className={Math.abs(metrics.driftMs) > 300 ? 'text-amber-400' : 'text-emerald-400'}>
                    {metrics.driftMs >= 0 ? `+${metrics.driftMs}` : metrics.driftMs}ms
                  </strong>
                </span>
                <span className="truncate max-w-[140px]" title={members.map((m) => m.name).join(', ')}>
                  {members.map((m) => m.name).join(', ')}
                </span>
              </div>

              <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer select-none">
                <span>操作ロック（観戦モード：誤操作防止）</span>
                <input
                  type="checkbox"
                  checked={spectatorMode}
                  onChange={(e) => onToggleSpectatorMode(e.target.checked)}
                  className="accent-sky-500"
                />
              </label>
            </div>
          )}

          {/* 表示モード＆オーバーレイ見た目設定 */}
          <div className="pt-1.5 border-t border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">表示モード</span>
              <div className="flex items-center gap-1.5">
                <select
                  value={displayMode}
                  onChange={(e) => onChangeDisplayMode(e.target.value as ChatDisplayMode)}
                  className="rounded bg-slate-800 border border-slate-700 px-2 py-1 text-xs text-slate-100"
                >
                  <option value="both">オーバーレイ＋サイドバー</option>
                  <option value="overlay">オーバーレイのみ</option>
                  <option value="sidebar">サイドバーのみ</option>
                </select>
                <button
                  type="button"
                  onClick={() => setShowOverlayConfig((v) => !v)}
                  className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-300"
                  title="弾幕の文字サイズ・透過・表示範囲を調整"
                >
                  弾幕調整
                </button>
              </div>
            </div>

            {showOverlayConfig && (
              <div className="rounded bg-slate-900 border border-slate-800 p-2 space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">文字サイズ</span>
                  <div className="flex gap-1">
                    {(['sm', 'md', 'lg'] as OverlayFontSize[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => onChangeOverlaySettings({ fontSize: sz })}
                        className={`px-2 py-0.5 rounded ${
                          overlaySettings.fontSize === sz
                            ? 'bg-sky-600 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {sz === 'sm' ? '小' : sz === 'md' ? '中' : '大'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-400">表示エリア</span>
                  <div className="flex gap-1">
                    {(['full', 'top'] as OverlayArea[]).map((area) => (
                      <button
                        key={area}
                        type="button"
                        onClick={() => onChangeOverlaySettings({ area })}
                        className={`px-2 py-0.5 rounded ${
                          overlaySettings.area === area
                            ? 'bg-sky-600 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {area === 'full' ? '全体' : '上半分(字幕回避)'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400 whitespace-nowrap">
                    不透明度 ({Math.round(overlaySettings.opacity * 100)}%)
                  </span>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.05}
                    value={overlaySettings.opacity}
                    onChange={(e) => onChangeOverlaySettings({ opacity: Number(e.target.value) })}
                    className="w-32 accent-sky-500"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* JSONアーカイブ操作バー */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 bg-slate-900/30 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onExportJson}
            className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200"
            title="現在のタイムスタンプ付きチャットをJSONファイルとして保存"
          >
            JSON保存
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200"
            title="保存したJSONチャットログを読み込んで同期再生"
          >
            JSON読込
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportJson(file);
              e.target.value = '';
            }}
          />
        </div>

        {replayMessagesCount > 0 && (
          <label className="flex items-center gap-1 text-sky-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={replayEnabled}
              onChange={(e) => onToggleReplay(e.target.checked)}
              className="accent-sky-500"
            />
            <span>リプレイ({replayMessagesCount})</span>
          </label>
        )}
      </div>

      {/* チャットログ一覧（タイムスタンプクリックでシーク可能） */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {messages.length === 0 ? (
          <div className="text-center text-xs text-slate-500 mt-8 leading-relaxed">
            チャットはまだありません。
            <br />
            ルームに参加してコメントするか、
            <br />
            JSONログを読み込んで同期再生できます。
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="group rounded bg-slate-900/70 px-2.5 py-1.5 border border-slate-800/70">
              <div className="flex items-center justify-between text-xs mb-0.5">
                <span className="font-semibold text-sky-300 truncate max-w-[180px]">{msg.author}</span>
                <button
                  type="button"
                  onClick={() => onJumpToTimestamp(msg.timestampSec)}
                  className="font-mono text-slate-400 hover:text-sky-400 transition"
                  title="この再生位置へジャンプ"
                >
                  {formatTimestamp(msg.timestampSec)}
                </button>
              </div>
              <p className="text-sm break-words leading-snug" style={{ color: msg.color || '#f1f5f9' }}>
                {msg.text}
              </p>
            </div>
          ))
        )}
        <div ref={listEndRef} />
      </div>

      {/* チャット入力欄 */}
      <form onSubmit={handleSubmit} className="p-2.5 border-t border-slate-800 bg-slate-900/90 space-y-2">
        <div className="flex items-center gap-1.5">
          {COLOR_PRESETS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setSelectedColor(c)}
              className={`w-4 h-4 rounded-full border ${selectedColor === c ? 'border-white scale-110' : 'border-slate-600'}`}
              style={{ backgroundColor: c }}
              title="文字色を選択"
            />
          ))}
          <span className="ml-auto text-[11px] text-slate-400">
            {isConnected ? 'リアルタイム送信' : 'ローカルメモ記録'}
          </span>
        </div>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
            }}
            placeholder="コメントを入力..."
            className="flex-1 rounded bg-slate-800 border border-slate-700 px-2.5 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
          />
          <button
            type="submit"
            className="rounded bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-sm font-medium text-white transition"
          >
            送信
          </button>
        </div>
      </form>
    </aside>
  );
};
