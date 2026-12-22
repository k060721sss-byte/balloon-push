import { describe, expect, it } from 'vitest';
import {
  DUEL, applyBall, earn, earnOf, holderOf, isMatchOver, newBall, packBall, parseState, pay, popCost, quotaOf, takeOver, turnLimit,
} from './duel';
import { needleSpeed, tick } from './game';

const mid = () => 0.5;

describe('번갈아 불기', () => {
  it('차례가 번갈아 돌고 제한 시간은 줄다가 멈춘다', () => {
    expect([0, 1, 2].map((t) => holderOf(1, t))).toEqual([1, 0, 1]);
    expect(turnLimit(1)).toBeLessThan(turnLimit(0));
    expect(quotaOf(5)).toBeGreaterThan(quotaOf(0));
    expect(turnLimit(999)).toBe(DUEL.lock + DUEL.turnTimeMin);
  });
  it('키운 만큼 벌고, 풍선이 클수록 같은 숨에 더 번다', () => {
    const at = (x: number) => Math.log(x) / (Math.LN2 / 2);
    expect(earnOf(at(2), at(3))).toBe(DUEL.stake);
    expect(earnOf(3, 3.5)).toBeGreaterThan(earnOf(1, 1.5));
    expect(earnOf(3, 3)).toBe(0);
  });
  it('터뜨리면 풍선 값을 상대에게 주되 가진 돈까지만', () => {
    expect(popCost(2.5, 10000)).toBe(2500);
    expect(popCost(9, 4000)).toBe(4000);
    expect(pay([4000, 100], 0, 4000)).toEqual([0, 4100]);
    expect(earn([1, 2], 1, 5)).toEqual([1, 7]);
  });
  it('파산하거나 마지막 판이면 끝', () => {
    expect(isMatchOver([5000, 9000], 2)).toBe(false);
    expect(isMatchOver([DUEL.stake - 1, 9000], 1)).toBe(true);
    expect(isMatchOver([5000, 9000], DUEL.maxRounds)).toBe(true);
  });
  it('새 풍선은 시작 배수에서 바로 불 수 있고, 넘겨받으면 단계에 맞는 칸이 나온다', () => {
    const s = newBall(mid);
    expect(s.phase).toBe('playing');
    expect(s.multiplier).toBe(DUEL.startX);
    s.multiplier = 5.5;
    s.holding = true;
    takeOver(s, mid);
    expect(s.holding).toBe(false);
    expect(s.zones).toHaveLength(3);
  });
  it('훼방은 잠깐 예고한 뒤 바늘을 빠르게 하고 저절로 풀린다', () => {
    const s = newBall(mid);
    const v = needleSpeed(s.multiplier);
    const move = () => { s.needle = 0.2; s.needleDir = 1; tick(s, 0.1); return (s.needle - 0.2) / 0.1; };
    s.rush = DUEL.rush;
    expect(move()).toBeCloseTo(v);
    for (let i = 0; i < 3; i++) move();
    expect(move()).toBeGreaterThan(v * 1.5);
    for (let i = 0; i < 15; i++) move();
    expect(s.rush).toBe(0);
    expect(move()).toBeCloseTo(v);
  });
});

describe('대전 동기화', () => {
  const state = () => ({
    game: 1, round: 2, turn: 3, first: 0, log: [1], money: [9000, 11000], ball: packBall(newBall(mid)), turnHold: 1, left: 5, sabs: 1, again: false, timeUp: false,
  });
  it('보낸 풍선이 상대에게 그대로 옮겨진다', () => {
    const a = newBall(mid);
    a.holdTime = 3; a.needle = 0.7; a.needleDir = -1;
    const st = parseState(JSON.parse(JSON.stringify({ ...state(), ball: packBall(a) })))!;
    const b = newBall(mid);
    applyBall(b, st.ball, false);
    expect(packBall(b)).toEqual(packBall(a));
    expect(b.multiplier).toBeCloseTo(Math.exp((Math.LN2 / 2) * 3));
  });
  it('구경 중엔 작은 차이를 부드럽게 좁힌다', () => {
    const b = newBall(mid);
    b.needle = 0.4;
    applyBall(b, { ...packBall(b), needle: 0.5 }, true);
    expect(b.needle).toBeCloseTo(0.43);
    applyBall(b, { ...packBall(b), needle: 0.9 }, true);
    expect(b.needle).toBe(0.9);
  });
  it('이상한 상태는 버린다', () => {
    expect(parseState(state())).toEqual(state());
    const bad = [
      {}, { ...state(), first: 2 }, { ...state(), log: [0, 1, 0] }, { ...state(), log: ['x'] }, { ...state(), money: [1] }, { ...state(), money: [1, -5] }, { ...state(), sabs: 99 },
      { ...state(), ball: null }, { ...state(), ball: { ...state().ball, zones: [] } },
      { ...state(), ball: { ...state().ball, needle: 7 } }, { ...state(), ball: { ...state().ball, zones: [null] } },
    ];
    for (const b of bad) expect(parseState(b)).toBeNull();
  });
});
