// 게임 규칙만 담당 (DOM 없음). 시간·난수는 밖에서 주입.

export type Rng = () => number;

// 바늘이 안전지대에 있을 때만 불 수 있음 (타이밍 + 욕심)

export const CONFIG = {
  startBank: 50_000,
  stake: 1_200,
  /** 배수 = e^(GROWTH * 누른 초). 1.0x → 2.0x 약 2초 */
  growth: Math.LN2 / 2,
  /** 저장된 최고 배수 상한 */
  maxPop: 1000,
};

export interface ZoneStage {
  /** 이 배수부터 */
  minX: number;
  /** 안전지대 개수 */
  count: number;
  /** 각 안전지대 폭 (바 전체 = 1) */
  width: number;
}

export const ZONE = {
  /** 단계별 안전지대 구성. 폭은 줄이지 않고 '갈라지게' 해서 어렵게 */
  stages: [
    { minX: 1, count: 1, width: 0.34 },
    { minX: 2.5, count: 2, width: 0.2 },
    { minX: 5, count: 3, width: 0.15 },
  ] as ZoneStage[],
  /** 안전지대 사이 최소 간격 */
  gap: 0.07,
  /** 바늘 속도 (초당 바 길이) = base * m^pow, 최대 max. 풍선이 커질수록 빨라짐 */
  baseSpeed: 0.45,
  speedPow: 0.5,
  maxSpeed: 2.2,
  /** 훼방(온라인 대전): 남은 시간이 rushOn 이하일 때 바늘이 rushMul배, 최대 rushMax */
  rushOn: 1.2,
  rushMul: 1.8,
  rushMax: 3,
  /** 밖에 나가도 이 시간까지는 봐줌 (입력 지연 보정) */
  grace: 0.06,
};

export interface Zone {
  /** 중심 (0~1) */
  c: number;
  /** 폭 */
  w: number;
}

export type Phase = 'playing' | 'popped' | 'cashed' | 'gameover';

export interface LastResult {
  kind: 'popped' | 'cashed';
  /** 터진 배수 */
  popAt?: number;
  /** 챙긴 배수 */
  cashedAt?: number;
}

export interface GameState {
  round: number;
  bank: number;
  stake: number;
  phase: Phase;
  holding: boolean;
  holdTime: number;
  multiplier: number;
  /** 바늘 위치 0~1, 방향 ±1, 밖에 있던 시간 */
  needle: number;
  needleDir: 1 | -1;
  outsideTime: number;
  /** 훼방 남은 시간(초). 혼자 할 땐 항상 0 */
  rush: number;
  /** 현재 적용된 단계와 안전지대 (누르는 동안엔 절대 안 바뀜) */
  stage: number;
  zones: Zone[];
  last: LastResult | null;
}

export function createGame(): GameState {
  return {
    round: 0,
    bank: CONFIG.startBank,
    stake: CONFIG.stake,
    phase: 'gameover',
    holding: false,
    holdTime: 0,
    multiplier: 1,
    needle: 0,
    needleDir: 1,
    outsideTime: 0,
    rush: 0,
    stage: 0,
    zones: [{ c: 0.5, w: ZONE.stages[0].width }],
    last: null,
  };
}

export function canStartRound(s: GameState): boolean {
  return s.phase !== 'playing' && s.bank >= s.stake;
}

export function startRound(s: GameState, rng: Rng): void {
  if (!canStartRound(s)) return;
  s.round += 1;
  s.bank -= s.stake;
  s.phase = 'playing';
  s.holding = false;
  s.holdTime = 0;
  s.multiplier = 1;
  s.outsideTime = 0;
  s.stage = 0;
  s.zones = layoutZones(ZONE.stages[0], rng);
  s.needle = 0;
  s.needleDir = 1;
}

export function pressStart(s: GameState): void {
  if (s.phase === 'playing') s.holding = true;
}

/**
 * 손을 뗌. 단계가 올라갔으면 이때 안전지대를 새로 배치.
 * @returns 단계가 바뀌었으면 true
 */
export function pressEnd(s: GameState, rng: Rng = Math.random): boolean {
  s.holding = false;
  return applyStage(s, rng);
}

// ---------- 안전지대 ----------
/** 배수 m에서 도달한 단계 */
export function stageFor(m: number): number {
  let i = 0;
  ZONE.stages.forEach((st, k) => { if (m >= st.minX) i = k; });
  return i;
}

/** 바를 count칸으로 나누고 각 칸 안에 안전지대를 무작위 배치 (서로 안 겹침) */
export function layoutZones(st: ZoneStage, rng: Rng): Zone[] {
  const margin = 0.03;
  const slot = (1 - margin * 2) / st.count;
  const zones: Zone[] = [];
  for (let i = 0; i < st.count; i++) {
    const start = margin + slot * i;
    const slack = Math.max(0, slot - st.width - ZONE.gap);
    zones.push({ c: start + ZONE.gap / 2 + st.width / 2 + slack * rng(), w: st.width });
  }
  return zones;
}

/** 누르고 있지 않을 때만 단계 반영 */
function applyStage(s: GameState, rng: Rng): boolean {
  if (s.phase !== 'playing' || s.holding) return false;
  const next = stageFor(s.multiplier);
  if (next <= s.stage) return false;
  s.stage = next;
  s.zones = layoutZones(ZONE.stages[next], rng);
  return true;
}

/** 손 떼면 적용될 단계가 남아 있는지 */
export function stagePending(s: GameState): boolean {
  return s.phase === 'playing' && stageFor(s.multiplier) > s.stage;
}

export function needleSpeed(m: number): number {
  return Math.min(ZONE.maxSpeed, ZONE.baseSpeed * Math.pow(Math.max(1, m), ZONE.speedPow));
}

/** 바늘이 들어가 있는 안전지대 (없으면 null) */
export function zoneAtNeedle(s: GameState): Zone | null {
  return s.zones.find((z) => Math.abs(s.needle - z.c) <= z.w / 2) ?? null;
}

export function inZone(s: GameState): boolean {
  return zoneAtNeedle(s) !== null;
}

function moveNeedle(s: GameState, dt: number): void {
  let v = needleSpeed(s.multiplier);
  if (s.rush > 0) {
    if (s.rush <= ZONE.rushOn) v = Math.min(ZONE.rushMax, v * ZONE.rushMul);
    s.rush = Math.max(0, s.rush - dt);
  }
  let p = s.needle + s.needleDir * v * dt;
  // 양 끝에서 튕김
  while (p < 0 || p > 1) {
    if (p > 1) { p = 2 - p; s.needleDir = -1; }
    if (p < 0) { p = -p; s.needleDir = 1; }
  }
  s.needle = p;
}

// ---------- 진행 ----------
export type TickEvent = { type: 'pop' } | { type: 'step'; tenth: number };

function pop(s: GameState): void {
  s.holding = false;
  s.phase = 'popped';
  s.last = { kind: 'popped', popAt: s.multiplier };
}

/** dt 초만큼 시간 진행. 발생한 이벤트 반환 */
export function tick(s: GameState, dt: number): TickEvent[] {
  if (s.phase !== 'playing' || dt <= 0) return [];
  moveNeedle(s, dt);
  if (!s.holding) {
    s.outsideTime = 0;
    return [];
  }

  const events: TickEvent[] = [];
  const beforeTenth = Math.floor(s.multiplier * 10);
  s.holdTime += dt;
  s.multiplier = Math.exp(CONFIG.growth * s.holdTime);

  if (inZone(s)) s.outsideTime = 0;
  else {
    s.outsideTime += dt;
    if (s.outsideTime >= ZONE.grace) {
      pop(s);
      return [{ type: 'pop' }];
    }
  }

  const afterTenth = Math.floor(s.multiplier * 10);
  if (afterTenth > beforeTenth) events.push({ type: 'step', tenth: afterTenth });
  return events;
}

export function payout(s: GameState): number {
  return Math.floor(s.stake * s.multiplier);
}

export function canCashOut(s: GameState): boolean {
  return s.phase === 'playing' && !s.holding && s.holdTime > 0;
}

export function cashOut(s: GameState): number {
  if (!canCashOut(s)) return 0;
  const won = payout(s);
  s.bank += won;
  s.phase = 'cashed';
  s.last = { kind: 'cashed', cashedAt: s.multiplier };
  return won;
}

/** 연출용 긴장도 0~1: 바늘이 안전지대 가장자리에 가까울수록 1 */
export function tension(s: GameState): number {
  if (s.phase !== 'playing') return 0;
  const z = zoneAtNeedle(s);
  if (!z) return 1;
  return Math.min(1, Math.abs(s.needle - z.c) / (z.w / 2));
}

export function isBroke(s: GameState): boolean {
  return s.phase !== 'playing' && s.bank < s.stake;
}

export function resetGame(s: GameState): void {
  Object.assign(s, createGame());
}
