// 온라인 대전 규칙만 담당 (DOM·통신 없음)
import { CONFIG, type Rng } from './game';

export const DUEL = {
  /** 먼저 이만큼 이기면 끝 */
  winScore: 3,
  /** 무승부가 이어져도 여기서 끝 */
  maxRounds: 7,
  /** 한 판 제한 시간(초). 끝나면 그 크기로 자동 챙기기 */
  roundTime: 30,
  countdown: 3,
};

/** 한 판 결과: 터졌는지, 몇 배까지 갔는지 */
export interface RoundResult { popped: boolean; m: number }
/** 내 기준: 1 이김, 0 비김, -1 짐 */
export type Outcome = 1 | 0 | -1;

/** 화면에 보이는 소수 둘째 자리까지만 비교 */
export const trimX = (m: number): number => Math.floor(m * 100 + 1e-6) / 100;

/** 터지면 짐. 둘 다 챙겼으면 더 크게 분 쪽이 이김. 둘 다 터지면 비김 */
export function judge(me: RoundResult, opp: RoundResult): Outcome {
  if (me.popped || opp.popped) return me.popped === opp.popped ? 0 : me.popped ? -1 : 1;
  const d = trimX(me.m) - trimX(opp.m);
  return d > 0 ? 1 : d < 0 ? -1 : 0;
}

export interface Score { me: number; opp: number }

/** 양쪽 다 끝낸 판까지의 점수 */
export function scoreOf(mine: RoundResult[], theirs: RoundResult[]): Score {
  const sc = { me: 0, opp: 0 };
  for (let i = 0; i < Math.min(mine.length, theirs.length); i++) {
    const o = judge(mine[i], theirs[i]);
    if (o > 0) sc.me++;
    if (o < 0) sc.opp++;
  }
  return sc;
}

export function isMatchOver(sc: Score, rounds: number): boolean {
  return sc.me >= DUEL.winScore || sc.opp >= DUEL.winScore || rounds >= DUEL.maxRounds;
}

/** 시드 난수 (mulberry32): 같은 시드·판이면 두 사람의 안전지대가 똑같음 */
export function duelRng(seed: number, round: number): Rng {
  let a = (seed + Math.imul(round, 0x9e3779b9)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 두 사람이 주고받는 유일한 메시지. 바뀔 때마다 + 1초마다 '지금 상태 전체'를 보냄.
 * 중간에 몇 개가 유실돼도 다음 것 하나로 다 맞춰짐.
 */
export interface DuelState {
  /** 몇 번째 매치(한 판 더 누를 때마다 +1), 그 안의 판 번호, 난수 시드 */
  game: number;
  round: number;
  seed: number;
  /** 이번 매치에서 내가 끝낸 판들 */
  log: RoundResult[];
  /** 지금 불고 있는지 */
  blowing: boolean;
  /** 한 판 더 하자고 했는지 */
  again: boolean;
}

/** 남이 보낸 값이라 하나라도 이상하면 버림 */
export function parseState(d: Record<string, unknown>): DuelState | null {
  const int = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if (!int(d.game, 0, 1e6) || !int(d.round, 0, DUEL.maxRounds) || !int(d.seed, 0, 0xffffffff)) return null;
  if (!Array.isArray(d.log) || d.log.length > d.round) return null;
  const log: RoundResult[] = [];
  for (const e of d.log as unknown[]) {
    const { popped, m } = (e ?? {}) as Partial<RoundResult>;
    if (typeof popped !== 'boolean' || typeof m !== 'number' || !(m >= 1 && m <= CONFIG.maxPop * 1000)) return null;
    log.push({ popped, m });
  }
  return { game: d.game, round: d.round, seed: d.seed, log, blowing: d.blowing === true, again: d.again === true };
}
