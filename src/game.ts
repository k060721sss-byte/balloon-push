// 게임 규칙만 담당 (DOM 없음). 시간·난수는 밖에서 주입.

export type Rng = () => number;

/**
 * random: 터지는 지점이 판마다 무작위 (언제 멈출지 운과 욕심)
 * zone:   바늘이 안전지대에 있을 때만 불 수 있음 (타이밍 + 욕심)
 */
export type Mode = 'random' | 'zone';

export const CONFIG = {
  startBank: 50_000,
  stake: 1_200,
  /** 배수 = e^(GROWTH * 누른 초). 1.0x → 2.0x 약 2초 */
  growth: Math.LN2 / 2,
  /** 하우스 엣지 (크래시 분포) */
  edge: 0.01,
  maxPop: 100,
  /** 게이지 힌트 노이즈 (로그 스케일 표준편차) */
  hintNoise: 0.15,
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
  mode: Mode;
  /** 터진 배수 (random 모드는 챙겼어도 원래 터질 지점이 기록됨) */
  popAt?: number;
  /** 챙긴 배수 */
  cashedAt?: number;
}

export interface GameState {
  mode: Mode;
  round: number;
  bank: number;
  stake: number;
  phase: Phase;
  holding: boolean;
  holdTime: number;
  multiplier: number;
  popPoint: number;
  /** 게이지가 기준으로 삼는 '대략적인' 한계 (random 모드) */
  hintPoint: number;
  /** zone 모드: 바늘 위치 0~1, 방향 ±1, 밖에 있던 시간 */
  needle: number;
  needleDir: 1 | -1;
  outsideTime: number;
  /** zone 모드: 현재 적용된 단계와 안전지대 (누르는 동안엔 절대 안 바뀜) */
  stage: number;
  zones: Zone[];
  last: LastResult | null;
}

/** 크래시 분포: P(터짐 지점 >= x) = (1-edge)/x */
export function rollPopPoint(rng: Rng): number {
  const u = rng();
  const p = (1 - CONFIG.edge) / Math.max(1e-9, 1 - u);
  return Math.min(CONFIG.maxPop, Math.max(1.01, p));
}

/** 정규분포 난수 (Box–Muller) */
function gaussian(rng: Rng): number {
  const u = Math.max(1e-9, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function createGame(mode: Mode = 'random'): GameState {
  return {
    mode,
    round: 0,
    bank: CONFIG.startBank,
    stake: CONFIG.stake,
    phase: 'gameover',
    holding: false,
    holdTime: 0,
    multiplier: 1,
    popPoint: 1,
    hintPoint: 1,
    needle: 0,
    needleDir: 1,
    outsideTime: 0,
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
  if (s.mode === 'random') {
    s.popPoint = rollPopPoint(rng);
    s.hintPoint = Math.max(1.01, s.popPoint * Math.exp(gaussian(rng) * CONFIG.hintNoise));
  } else {
    s.popPoint = Infinity; // 실수해야만 터짐
    s.hintPoint = Infinity;
    s.stage = 0;
    s.zones = layoutZones(ZONE.stages[0], rng);
    s.needle = 0;
    s.needleDir = 1;
  }
}

/** 아직 안 불었으면 판돈 돌려주고 판 취소 (모드 바꿀 때) */
export function abortRound(s: GameState): boolean {
  if (s.phase !== 'playing' || s.holdTime > 0) return false;
  s.bank += s.stake;
  s.round -= 1;
  s.phase = 'gameover';
  s.holding = false;
  return true;
}

export function pressStart(s: GameState): void {
  if (s.phase === 'playing') s.holding = true;
}

/**
 * 손을 뗌. zone 모드에서 단계가 올라갔으면 이때 안전지대를 새로 배치.
 * @returns 단계가 바뀌었으면 true
 */
export function pressEnd(s: GameState, rng: Rng = Math.random): boolean {
  s.holding = false;
  return applyStage(s, rng);
}

// ---------- zone 모드 ----------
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
  if (s.mode !== 'zone' || s.phase !== 'playing' || s.holding) return false;
  const next = stageFor(s.multiplier);
  if (next <= s.stage) return false;
  s.stage = next;
  s.zones = layoutZones(ZONE.stages[next], rng);
  return true;
}

/** 손 떼면 적용될 단계가 남아 있는지 */
export function stagePending(s: GameState): boolean {
  return s.mode === 'zone' && s.phase === 'playing' && stageFor(s.multiplier) > s.stage;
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
  let p = s.needle + s.needleDir * needleSpeed(s.multiplier) * dt;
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
  s.last = { kind: 'popped', mode: s.mode, popAt: s.multiplier };
}

/** dt 초만큼 시간 진행. 발생한 이벤트 반환 */
export function tick(s: GameState, dt: number): TickEvent[] {
  if (s.phase !== 'playing' || dt <= 0) return [];
  if (s.mode === 'zone') moveNeedle(s, dt);
  if (!s.holding) {
    s.outsideTime = 0;
    return [];
  }

  const events: TickEvent[] = [];
  const beforeTenth = Math.floor(s.multiplier * 10);
  s.holdTime += dt;
  s.multiplier = Math.exp(CONFIG.growth * s.holdTime);

  if (s.multiplier >= s.popPoint) {
    s.multiplier = s.popPoint;
    pop(s);
    return [{ type: 'pop' }];
  }
  if (s.mode === 'zone') {
    if (inZone(s)) s.outsideTime = 0;
    else {
      s.outsideTime += dt;
      if (s.outsideTime >= ZONE.grace) {
        pop(s);
        return [{ type: 'pop' }];
      }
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
  s.last = {
    kind: 'cashed',
    mode: s.mode,
    cashedAt: s.multiplier,
    popAt: s.mode === 'random' ? s.popPoint : undefined,
  };
  return won;
}

/** 0~0.99 사이의 '한계까지' 게이지 (random 모드, 노이즈 섞인 힌트 기준) */
export function gauge(s: GameState): number {
  if (s.phase === 'popped') return 1;
  if (s.mode !== 'random' || !(s.hintPoint > 1)) return 0;
  const g = (s.multiplier - 1) / (s.hintPoint - 1);
  return Math.min(0.99, Math.max(0, g));
}

/** 연출용 긴장도 0~1 */
export function tension(s: GameState): number {
  if (s.phase !== 'playing') return 0;
  if (s.mode === 'random') return Math.max(0, (gauge(s) - 0.6) / 0.4);
  // zone: 바늘이 안전지대 가장자리에 가까울수록 1
  const z = zoneAtNeedle(s);
  if (!z) return 1;
  return Math.min(1, Math.abs(s.needle - z.c) / (z.w / 2));
}

export function isBroke(s: GameState): boolean {
  return s.phase !== 'playing' && s.bank < s.stake;
}

export function resetGame(s: GameState): void {
  Object.assign(s, createGame(s.mode));
}
