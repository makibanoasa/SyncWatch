import React, { useEffect, useState } from 'react';
import type { ChatDisplayMode } from '@syncwatch/shared';
import { DEFAULT_SETTINGS, loadUserSettings, saveUserSettings, type UserSettings } from '../../utils/storage';

/**
 * ツールバーポップアップ画面：サーバーURL・ニックネーム・デフォルト表示モードの設定とパネル開閉
 */
export const App: React.FC = () => {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [savedNotice, setSavedNotice] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  useEffect(() => {
    void loadUserSettings().then(setSettings);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await saveUserSettings(settings);
    setSettings(updated);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleTogglePanel = async () => {
    setPanelError(null);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'SYNCWATCH_TOGGLE_PANEL' });
    } catch {
      setPanelError('このタブでは未読込です。ページを再読み込み（F5）してお試しください。');
    }
  };

  return (
    <div className="w-80 p-4 text-sm space-y-3">
      <div className="flex items-center justify-between border-b border-slate-700 pb-2">
        <h1 className="font-bold text-base text-sky-400">SyncWatch</h1>
        <span className="text-[11px] text-slate-400">v0.1.0</span>
      </div>

      <form onSubmit={handleSave} className="space-y-3">
        <div>
          <label className="block text-xs text-slate-300 mb-1">ニックネーム</label>
          <input
            type="text"
            value={settings.userName}
            onChange={(e) => setSettings({ ...settings, userName: e.target.value })}
            placeholder="例: Taro"
            className="w-full rounded bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-300 mb-1">同期サーバーURL</label>
          <input
            type="text"
            value={settings.serverUrl}
            onChange={(e) => setSettings({ ...settings, serverUrl: e.target.value })}
            placeholder="http://localhost:8787"
            className="w-full rounded bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-300 mb-1">チャット表示モード</label>
          <select
            value={settings.displayMode}
            onChange={(e) => setSettings({ ...settings, displayMode: e.target.value as ChatDisplayMode })}
            className="w-full rounded bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-sky-500"
          >
            <option value="both">オーバーレイ ＋ サイドバー</option>
            <option value="overlay">オーバーレイ（弾幕風）のみ</option>
            <option value="sidebar">サイドバーのみ</option>
          </select>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            className="flex-1 rounded bg-sky-600 hover:bg-sky-500 py-1.5 font-medium text-white transition"
          >
            {savedNotice ? '保存しました！' : '設定を保存'}
          </button>
          <button
            type="button"
            onClick={handleTogglePanel}
            className="rounded bg-slate-700 hover:bg-slate-600 px-3 py-1.5 text-xs text-slate-100 transition"
          >
            パネル開閉
          </button>
        </div>
      </form>

      {panelError && <p className="text-[11px] text-amber-300 leading-snug">{panelError}</p>}

      <p className="text-[11px] text-slate-400 leading-relaxed">
        YouTube または Amazon Prime Video の再生ページを開くと、画面右上に SyncWatch ボタンが表示されます。
      </p>
    </div>
  );
};
