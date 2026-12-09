import { describe, expect, it } from 'vitest';
import {
  CONFIG, ZONE, cashOut, canCashOut, createGame, layoutZones, needleSpeed, payout,
  pressEnd, pressStart, stageFor, stagePending, startRound, tick,
} from './game';

/** 안전지대 1개, 중심 0.5로 고정한 판 */
function zoneRound() {
  const s = createGame();
  startRound(s, () => 0.5);
  s.zones = [{ c: 0.5, w: 0.34 }];
  return s;
}

describe('라운드', () => {
  it('시작하면 판돈을 빼고 배수는 1', () => {
    const s = zoneRound();
    expect(s.round).toBe(1);
    expect(s.bank).toBe(CONFIG.startBank - CONFIG.stake);
    expect(s.multiplier).toBe(1);
    expect(s.phase).toBe('playing');
  });

  it('누르고 있을 때만 커진다', () => {
    const s = zoneRound();
    s.needle = 0.5;
    tick(s, 0.0001);
    pressStart(s);
    s.holdTime = 0;
    s.multiplier = 1;
    for (let i = 0; i < 100; i++) { s.needle = 0.5; tick(s, 0.02); } // 2초
    expect(s.multiplier).toBeCloseTo(2, 1);
    pressEnd(s);
    const m = s.multiplier;
    tick(s, 5);
    expect(s.multiplier).toBe(m);
  });

  it('0.1 넘을 때마다 step 이벤트', () => {
    const s = zoneRound();
    s.needle = 0.5;
    pressStart(s);
    expect(tick(s, 0.3)).toEqual([{ type: 'step', tenth: 11 }]);
  });

  it('누르는 중엔 못 챙기고, 떼면 판돈×배수를 받는다', () => {
    const s = zoneRound();
    expect(canCashOut(s)).toBe(false);
    s.needle = 0.5;
    pressStart(s);
    for (let i = 0; i < 25; i++) { s.needle = 0.5; tick(s, 0.02); }
    expect(s.phase).toBe('playing');
    expect(canCashOut(s)).toBe(false);
    pressEnd(s);
    const expected = payout(s);
    expect(expected).toBe(Math.floor(CONFIG.stake * s.multiplier));
    const bankBefore = s.bank;
    expect(cashOut(s)).toBe(expected);
    expect(s.bank).toBe(bankBefore + expected);
    expect(s.phase).toBe('cashed');
    expect(cashOut(s)).toBe(0);
  });
});

describe('안전지대 타이밍', () => {
  it('바늘은 안 눌러도 움직이고 배수는 그대로', () => {
    const s = zoneRound();
    tick(s, 0.4);
    expect(s.needle).toBeCloseTo(0.18);
    expect(s.multiplier).toBe(1);
  });

  it('양 끝에서 튕긴다', () => {
    const s = zoneRound();
    s.needle = 0.9;
    tick(s, 0.4); // 0.9 + 0.18 → 1.08 → 튕겨서 0.92
    expect(s.needle).toBeCloseTo(0.92);
    expect(s.needleDir).toBe(-1);
  });

  it('안전지대 안에서 누르면 안전하게 커진다', () => {
    const s = zoneRound();
    s.needle = 0.45;
    pressStart(s);
    tick(s, 0.1);
    expect(s.phase).toBe('playing');
    expect(s.multiplier).toBeGreaterThan(1);
  });

  it('밖에서 누르고 있으면 유예시간 뒤 터지고 판돈을 잃는다', () => {
    const s = zoneRound();
    const bankBefore = s.bank;
    s.needle = 0.95;
    s.needleDir = -1;
    pressStart(s);
    tick(s, 0.03);
    expect(s.phase).toBe('playing');
    tick(s, 0.04);
    expect(s.phase).toBe('popped');
    expect(s.holding).toBe(false);
    expect(s.bank).toBe(bankBefore);
    expect(s.last?.kind).toBe('popped');
  });

  it('프레임 단위로 쪼개도 결과가 같다', () => {
    const a = zoneRound();
    const b = zoneRound();
    pressStart(a); pressStart(b);
    a.needle = b.needle = 0.5;
    // 바늘이 칸 안에 머물도록 고정
    tick(a, 0.1);
    for (let i = 0; i < 6; i++) tick(b, 1 / 60);
    expect(b.multiplier).toBeCloseTo(a.multiplier, 6);
  });

  it('풍선이 커질수록 바늘이 빨라진다', () => {
    expect(needleSpeed(1)).toBeCloseTo(ZONE.baseSpeed);
    expect(needleSpeed(4)).toBeGreaterThan(needleSpeed(2));
    expect(needleSpeed(1000)).toBe(ZONE.maxSpeed);
  });

  it('누르는 동안엔 안전지대가 안 바뀌고, 손 떼면 단계가 올라 갈라진다', () => {
    const s = zoneRound();
    const before = JSON.stringify(s.zones);
    pressStart(s);
    for (let i = 0; i < 200 && s.multiplier < 2.6; i++) {
      s.needle = 0.5;
      tick(s, 0.02);
    }
    expect(s.multiplier).toBeGreaterThan(2.5);
    expect(s.phase).toBe('playing');
    expect(JSON.stringify(s.zones)).toBe(before);
    expect(stagePending(s)).toBe(true);
    expect(pressEnd(s, () => 0.5)).toBe(true);
    expect(s.stage).toBe(1);
    expect(s.zones).toHaveLength(2);
    expect(stagePending(s)).toBe(false);
  });

  it('단계별 안전지대는 서로 안 겹치고 바 안에 있다', () => {
    for (const st of ZONE.stages) {
      for (const u of [0, 0.5, 0.999]) {
        const zs = layoutZones(st, () => u);
        expect(zs).toHaveLength(st.count);
        zs.forEach((z, i) => {
          expect(z.c - z.w / 2).toBeGreaterThanOrEqual(0);
          expect(z.c + z.w / 2).toBeLessThanOrEqual(1);
          if (i > 0) expect(z.c - z.w / 2).toBeGreaterThan(zs[i - 1].c + zs[i - 1].w / 2);
        });
      }
    }
    expect(stageFor(1)).toBe(0);
    expect(stageFor(2.5)).toBe(1);
    expect(stageFor(50)).toBe(ZONE.stages.length - 1);
  });
});
