// 기록 저장 (localStorage). 저장소가 막혀 있어도 게임은 돌아가야 함.
import { type GameState, CONFIG } from './game';

export interface SaveData {
  bank: number;
  round: number;
  /** 챙겨서 성공한 최고 배수 */
  best: number;
}

export const SAVE_KEY = 'balloon.save';

/** 지금 상태를 저장할 값으로. 아직 안 불었으면 이번 판은 없던 일 (판돈 환불) */
export function snapshot(s: GameState, best: number): SaveData {
  const fresh = s.phase === 'playing' && s.holdTime === 0;
  return {
    bank: fresh ? s.bank + s.stake : s.bank,
    round: fresh ? s.round - 1 : s.round,
    best,
  };
}

export function parseSave(raw: string | null): SaveData | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<SaveData>;
    const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
    if (!ok(d.bank) || !ok(d.round)) return null;
    return {
      bank: Math.floor(d.bank),
      round: Math.floor(d.round),
      best: ok(d.best) ? Math.min(d.best, CONFIG.maxPop) : 0,
    };
  } catch {
    return null;
  }
}

export function loadSave(): SaveData | null {
  try { return parseSave(localStorage.getItem(SAVE_KEY)); } catch { return null; }
}

let lastWritten = '';
export function writeSave(d: SaveData): void {
  const v = JSON.stringify(d);
  if (v === lastWritten) return;
  lastWritten = v;
  try { localStorage.setItem(SAVE_KEY, v); } catch { /* 무시 */ }
}
