import type { RoomSyncState } from './protocol';

/** ドリフト補正のしきい値定数（秒） */
export const SYNC_THRESHOLDS = {
  /** このズレ未満は補正せず自然な再生を維持（150ms） */
  IGNORE_SEC: 0.15,
  /** このズレ以上はハードシークで即座に合わせる（1.5秒） */
  HARD_SEEK_SEC: 1.5,
  /** ソフト補正時の再生速度増減幅（±5%） */
  SOFT_RATE_DELTA: 0.05,
} as const;

/** 同期補正の判定結果 */
export type DriftCorrectionAction =
  | { type: 'none'; diffSec: number; expectedTime: number }
  | { type: 'adjust_rate'; targetRate: number; diffSec: number; expectedTime: number }
  | { type: 'hard_seek'; targetTime: number; diffSec: number; expectedTime: number };

/**
 * 権威状態と推定サーバー時刻（ms）から、現在の理想再生位置（秒）を算出する
 */
export function calculateExpectedVideoTime(state: RoomSyncState, estimatedServerTimeMs: number): number {
  if (!state.isPlaying) {
    return Math.max(0, state.anchorVideoTime);
  }
  const elapsedSec = (estimatedServerTimeMs - state.anchorServerTime) / 1000;
  return Math.max(0, state.anchorVideoTime + elapsedSec * state.playbackRate);
}

/**
 * 現在の再生位置と理想再生位置を比較し、2段階ドリフト補正アクションを決定する
 */
export function decideDriftCorrection(
  state: RoomSyncState,
  currentVideoTimeSec: number,
  estimatedServerTimeMs: number,
): DriftCorrectionAction {
  const expectedTime = calculateExpectedVideoTime(state, estimatedServerTimeMs);
  // diff > 0 ならローカルが遅れている、diff < 0 ならローカルが進みすぎている
  const diffSec = expectedTime - currentVideoTimeSec;
  const absDiff = Math.abs(diffSec);

  if (absDiff < SYNC_THRESHOLDS.IGNORE_SEC) {
    return { type: 'none', diffSec, expectedTime };
  }

  if (absDiff >= SYNC_THRESHOLDS.HARD_SEEK_SEC || !state.isPlaying) {
    return { type: 'hard_seek', targetTime: expectedTime, diffSec, expectedTime };
  }

  // 150ms 〜 1.5s のズレは再生速度の微調整で滑らかに追従する
  const direction = diffSec > 0 ? 1 : -1;
  const targetRate = Number((state.playbackRate * (1 + direction * SYNC_THRESHOLDS.SOFT_RATE_DELTA)).toFixed(3));
  return { type: 'adjust_rate', targetRate, diffSec, expectedTime };
}

/**
 * Ping/Pong 計測結果から時刻オフセット（serverTime - clientTime）とRTTを算出する
 */
export function computeClockSample(clientSendTimeMs: number, serverTimeMs: number, clientRecvTimeMs: number): {
  rttMs: number;
  offsetMs: number;
} {
  const rttMs = Math.max(0, clientRecvTimeMs - clientSendTimeMs);
  const oneWayLatencyMs = rttMs / 2;
  const offsetMs = serverTimeMs + oneWayLatencyMs - clientRecvTimeMs;
  return { rttMs, offsetMs };
}
