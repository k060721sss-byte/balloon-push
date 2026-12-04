import { describe, expect, it } from 'vitest';
import { CONFIG, createGame, pressStart, startRound, tick } from './game';
import { parseSave, snapshot } from './save';

const rng = () => 0.9;

describe('저장', () => {
  it('아직 안 불었으면 이번 판은 없던 일 (판돈 환불)', () => {
    const s = createGame();
    startRound(s, rng);
    expect(snapshot(s, 0)).toEqual({ bank: CONFIG.startBank, round: 0, best: 0 });
  });

  it('불기 시작했으면 판돈은 이미 걸린 것', () => {
    const s = createGame();
    startRound(s, rng);
    pressStart(s);
    tick(s, 0.1);
    expect(snapshot(s, 2.5)).toEqual({ bank: CONFIG.startBank - CONFIG.stake, round: 1, best: 2.5 });
  });

  it('깨진 값은 무시', () => {
    expect(parseSave(null)).toBeNull();
    expect(parseSave('{')).toBeNull();
    expect(parseSave('{"bank":-5,"round":1}')).toBeNull();
    expect(parseSave('{"bank":"1","round":1}')).toBeNull();
    expect(parseSave('{"bank":100.7,"round":3}')).toEqual({ bank: 100, round: 3, best: 0 });
    expect(parseSave('{"bank":100,"round":3,"best":9999}')?.best).toBe(CONFIG.maxPop);
  });
});
