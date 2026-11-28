import React from 'react';
import type { OverlayFontSize, OverlaySettings } from '@syncwatch/shared';

export interface OverlayCommentItem {
  key: string;
  author: string;
  text: string;
  color: string;
  /** 縦方向のレーン番号（0〜7） */
  lane: number;
  /** リプレイ（アーカイブ読み込み）由来のコメントかどうか */
  isReplay?: boolean;
}

interface OverlayChatProps {
  /** 動画要素の画面上での矩形 */
  videoRect: DOMRect | null;
  comments: OverlayCommentItem[];
  toastText: string | null;
  visible: boolean;
  settings: OverlaySettings;
}

const FONT_SIZE_PX: Record<OverlayFontSize, string> = {
  sm: '16px',
  md: '22px',
  lg: '30px',
};

/**
 * 動画領域の上に重ねて表示する透過オーバーレイ（弾幕風チャット＋操作通知トースト）
 */
export const OverlayChat: React.FC<OverlayChatProps> = ({
  videoRect,
  comments,
  toastText,
  visible,
  settings,
}) => {
  if (!videoRect || videoRect.width < 100 || videoRect.height < 100) {
    return null;
  }

  // 上半分表示（字幕回避）時は4レーンに収め、全体表示時は8レーンに配置する
  const maxLanes = settings.area === 'top' ? 4 : 8;
  const laneStepPercent = settings.area === 'top' ? 10 : 10;

  return (
    <div
      className="fixed pointer-events-none overflow-hidden z-[2147483640]"
      style={{
        left: `${videoRect.left}px`,
        top: `${videoRect.top}px`,
        width: `${videoRect.width}px`,
        height: `${videoRect.height}px`,
      }}
    >
      {/* 操作通知トースト（再生・シーク等） */}
      {toastText && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/85 border border-sky-400/50 px-4 py-1.5 text-xs font-medium text-sky-100 shadow-lg backdrop-blur-sm whitespace-nowrap">
          {toastText}
        </div>
      )}

      {/* 弾幕チャット */}
      {visible &&
        comments.map((item) => {
          const laneIndex = item.lane % maxLanes;
          const baseOpacity = Math.min(1, Math.max(0.3, settings.opacity));
          return (
            <div
              key={item.key}
              className="syncwatch-danmaku-item select-none"
              style={{
                top: `${7 + laneIndex * laneStepPercent}%`,
                color: item.color || '#ffffff',
                fontSize: FONT_SIZE_PX[settings.fontSize],
                opacity: item.isReplay ? baseOpacity * 0.9 : baseOpacity,
              }}
            >
              <span className="text-xs align-middle mr-1.5 opacity-80 font-normal">[{item.author}]</span>
              {item.text}
            </div>
          );
        })}
    </div>
  );
};
