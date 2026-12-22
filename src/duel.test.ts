import { describe, expect, it } from 'vitest';
import { DUEL, duelRng, isMatchOver, judge, parseState, scoreOf } from './duel';

const cash = (m: number) => ({ popped: false, m });
const pop = (m: number) => ({ popped: true, m });

describe('대전 판정', () => {
  it('더 크게 불고 챙긴 쪽이 이긴다', () => {
    expect(judge(cash(3.2), cash(2.1))).toBe(1);
    expect(judge(cash(2.1), cash(3.2))).toBe(-1);
  });
  it('터지면 아무리 커도 진다. 둘 다 터지면 비긴다', () => {
    expect(judge(pop(9), cash(1))).toBe(-1);
    expect(judge(cash(1), pop(9))).toBe(1);
    expect(judge(pop(9), pop(2))).toBe(0);
  });
  it('화면에 같은 숫자로 보이면 비긴다', () => {
    expect(judge(cash(2.311), cash(2.319))).toBe(0);
  });
  it('점수는 양쪽 다 끝낸 판만 센다', () => {
    expect(scoreOf([cash(3), pop(2), cash(5)], [cash(2), cash(1)])).toEqual({ me: 1, opp: 1 });
  });
  it('먼저 3점이거나 최대 판수면 끝', () => {
    expect(isMatchOver({ me: 2, opp: 2 }, 4)).toBe(false);
    expect(isMatchOver({ me: DUEL.winScore, opp: 0 }, 3)).toBe(true);
    expect(isMatchOver({ me: 0, opp: 0 }, DUEL.maxRounds)).toBe(true);
  });
});

describe('대전 동기화', () => {
  it('같은 시드·판이면 난수가 같고 판이 다르면 다르다', () => {
    const seq = (r: number) => { const f = duelRng(123, r); return [f(), f(), f()]; };
    expect(seq(1)).toEqual(seq(1));
    expect(seq(1)).not.toEqual(seq(2));
    for (const v of seq(3)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
  });
  it('이상한 상태는 버린다', () => {
    const good = { game: 1, round: 2, seed: 7, log: [cash(2)], blowing: true, again: false };
    expect(parseState({ ...good })).toEqual(good);
    expect(parseState({})).toBeNull();
    expect(parseState({ ...good, seed: -1 })).toBeNull();
    expect(parseState({ ...good, log: [cash(1), cash(1), cash(1)] })).toBeNull();
    expect(parseState({ ...good, log: [{ popped: false, m: '<b>' }] })).toBeNull();
    expect(parseState({ ...good, log: [null] })).toBeNull();
  });
});
