// 온라인 대전 규칙만 담당 (DOM·통신 없음)
// 풍선 하나를 번갈아 분다. 키운 만큼 벌고 넘기고, 자기 차례에 터뜨리거나 시간을 넘기면 풍선 값을 상대에게 준다.
import { CONFIG, type GameState, type Rng, type Zone, ZONE, createGame, layoutZones, stageFor } from './game';

export const DUEL = {
  /** 대전용 시작 돈 (혼자 하는 돈과 별개), 풍선 x1.0의 값. 이 값도 없으면 파산 */
  money: 10_000,
  stake: 1_000,
  /** 파산이 없어도 이 판까지만. 돈 많은 쪽이 이김 */
  maxRounds: 5,
  countdown: 3,
  /** 시작 배수. x1부터면 초반이 심심함 */
  startX: 1.5,
  /** 넘기기 전에 꼭 불어야 하는 시간(초). 차례가 돌 때마다 늘어나서 판이 끝없이 이어지지 않음 */
  quota: 0.4,
  quotaStep: 0.03,
  /** 차례가 막 바뀐 뒤 버튼을 무시하는 시간(초). 연타하다 바로 터지는 것 방지 */
  lock: 0.7,
  /** 차례 제한 시간(초): 차례가 돌 때마다 줄어듦 */
  turnTime: 8,
  turnTimeStep: 0.3,
  turnTimeMin: 5,
  /** 한 판에 놓을 수 있는 훼방 횟수, 훼방이 이어지는 시간(초, 예고 포함) */
  sabotages: 2,
  rush: 1.5,
};

/** 0 = 방장, 1 = 손님 */
export type Side = 0 | 1;

/** first가 시작한 판에서 turn번째(0부터) 차례의 주인 */
export const holderOf = (first: Side, turn: number): Side => ((first + turn) % 2) as Side;

export const turnLimit = (turn: number): number =>
  DUEL.lock + Math.max(DUEL.turnTimeMin, DUEL.turnTime - DUEL.turnTimeStep * turn);

export const quotaOf = (turn: number): number => DUEL.quota + DUEL.quotaStep * turn;

/** 방장 돈, 손님 돈 */
export type Money = readonly [number, number];

export const other = (side: Side): Side => (side === 0 ? 1 : 0);
export const holdToX = (holdTime: number): number => Math.exp(CONFIG.growth * holdTime);

/** 이번 차례에 풍선을 키워서 번 돈 */
export const earnOf = (holdFrom: number, holdTo: number): number =>
  Math.max(0, Math.floor(DUEL.stake * (holdToX(holdTo) - holdToX(holdFrom)) + 1e-6));

/** 터뜨리면 물어줄 풍선 값 (가진 돈까지만) */
export const popCost = (m: number, have: number): number => Math.min(have, Math.floor(DUEL.stake * m + 1e-6));

const withMoney = (money: Money, side: Side, v: number): Money => (side === 0 ? [v, money[1]] : [money[0], v]);
export const earn = (money: Money, side: Side, n: number): Money => withMoney(money, side, money[side] + n);
export const pay = (money: Money, from: Side, n: number): Money => earn(withMoney(money, from, money[from] - n), other(from), n);

export const isBrokeIn = (money: Money, side: Side): boolean => money[side] < DUEL.stake;
export const isMatchOver = (money: Money, rounds: number): boolean =>
  isBrokeIn(money, 0) || isBrokeIn(money, 1) || rounds >= DUEL.maxRounds;

/** 대전용 새 풍선 */
export function newBall(rng: Rng): GameState {
  const s = createGame();
  s.phase = 'playing';
  s.holdTime = Math.log(DUEL.startX) / CONFIG.growth;
  s.multiplier = DUEL.startX;
  s.zones = layoutZones(ZONE.stages[0], rng);
  return s;
}

/** 차례가 넘어옴: 단계를 맞추고 칸을 새로 섞음 */
export function takeOver(s: GameState, rng: Rng): void {
  s.holding = false;
  s.outsideTime = 0;
  s.rush = 0;
  s.stage = stageFor(s.multiplier);
  s.zones = layoutZones(ZONE.stages[s.stage], rng);
}

// ---------- 주고받는 값 ----------
export interface Ball {
  holdTime: number;
  needle: number;
  needleDir: 1 | -1;
  stage: number;
  zones: Zone[];
  holding: boolean;
  rush: number;
}

/**
 * 진행 메시지는 이것 하나. 바뀔 때마다 + 짧은 간격으로 '지금 상태 전체'를 보냄.
 * 중간에 몇 개가 유실돼도 다음 것 하나로 다 맞춰짐.
 */
export interface DuelState {
  /** 몇 번째 매치(한 판 더 누를 때마다 +1), 그 안의 판 번호, 판 안의 차례 번호 */
  game: number;
  round: number;
  turn: number;
  first: Side;
  /** 판마다 터뜨린 쪽 */
  log: Side[];
  money: Money;
  /** 풍선 상태. 돈과 함께 차례 주인이 보낸 것만 믿음 */
  ball: Ball;
  /** 이번 차례가 시작될 때의 holdTime, 남은 시간(초) */
  turnHold: number;
  left: number;
  /** 이번 판에서 내가 놓은 훼방 수 */
  sabs: number;
  again: boolean;
  /** 마지막 판이 시간 초과로 끝났는지 */
  timeUp: boolean;
}

export const packBall = (s: GameState): Ball => ({
  holdTime: s.holdTime, needle: s.needle, needleDir: s.needleDir, stage: s.stage, zones: s.zones, holding: s.holding, rush: s.rush,
});

/**
 * 받은 풍선 상태를 반영.
 * @param smooth 구경 중: 전송 지연이 들쭉날쭉해도 바늘이 튀지 않게 조금씩 맞춤
 */
export function applyBall(s: GameState, b: Ball, smooth: boolean): void {
  const near = smooth && s.needleDir === b.needleDir && Math.abs(b.needle - s.needle) < 0.15;
  s.needle = near ? s.needle + (b.needle - s.needle) * 0.3 : b.needle;
  s.needleDir = b.needleDir;
  s.holdTime = smooth && b.holding && s.holding ? s.holdTime + (b.holdTime - s.holdTime) * 0.3 : b.holdTime;
  s.multiplier = holdToX(s.holdTime);
  s.stage = b.stage;
  s.zones = b.zones;
  s.holding = b.holding;
  // 구경 중 방금 놓은 훼방은 상대가 받았다는 답이 올 때까지 유지
  if (!(smooth && b.rush === 0 && s.rush > DUEL.rush - 0.6)) s.rush = b.rush;
}

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;
const int = (v: unknown, lo: number, hi: number): v is number => num(v, lo, hi) && Number.isInteger(v);
const side = (v: unknown): v is Side => v === 0 || v === 1;

function parseBall(d: unknown): Ball | null {
  const b = (d ?? {}) as Record<string, unknown>;
  if (!num(b.holdTime, 0, 60) || !num(b.needle, 0, 1) || !num(b.rush, 0, DUEL.rush)) return null;
  if (!int(b.stage, 0, ZONE.stages.length - 1) || !Array.isArray(b.zones)) return null;
  if (b.zones.length !== ZONE.stages[b.stage].count) return null;
  const zones: Zone[] = [];
  for (const z of b.zones as unknown[]) {
    const { c, w } = (z ?? {}) as Record<string, unknown>;
    if (!num(c, 0, 1) || !num(w, 0, 1)) return null;
    zones.push({ c, w });
  }
  return { holdTime: b.holdTime, needle: b.needle, needleDir: b.needleDir === -1 ? -1 : 1, stage: b.stage, zones, holding: b.holding === true, rush: b.rush };
}

/** 남이 보낸 값이라 하나라도 이상하면 버림 */
export function parseState(d: Record<string, unknown>): DuelState | null {
  const ball = parseBall(d.ball);
  if (!ball || !int(d.game, 0, 1e6) || !int(d.round, 0, DUEL.maxRounds) || !int(d.turn, 0, 1e4) || !side(d.first)) return null;
  if (!Array.isArray(d.log) || d.log.length > d.round || !d.log.every(side)) return null;
  if (!Array.isArray(d.money) || d.money.length !== 2 || !d.money.every((v) => int(v, 0, 1e9))) return null;
  if (!num(d.turnHold, 0, 60) || !num(d.left, 0, 60) || !int(d.sabs, 0, DUEL.sabotages)) return null;
  return {
    game: d.game, round: d.round, turn: d.turn, first: d.first, log: d.log as Side[],
    money: [d.money[0], d.money[1]], ball,
    turnHold: d.turnHold, left: d.left, sabs: d.sabs, again: d.again === true, timeUp: d.timeUp === true,
  };
}
