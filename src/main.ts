import {
  type GameState, type LastResult, type Mode,
  abortRound, canCashOut, canStartRound, cashOut, createGame, gauge, inZone, isBroke, payout,
  pressEnd, pressStart, resetGame, stagePending, startRound, tension, tick,
} from './game';
import { loadSave, snapshot, writeSave } from './save';
import * as sound from './sound';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

const el = {
  app: $('app'),
  round: $('round'),
  bank: $('bank'),
  amountLabel: $('amountLabel'),
  amountValue: $('amountValue'),
  balloon: $<SVGGElement>('balloon'),
  body: $<SVGEllipseElement>('body'),
  shine: $<SVGEllipseElement>('shine'),
  limit: $<SVGCircleElement>('limit'),
  knot: $<SVGPolygonElement>('knot'),
  string: $<SVGPathElement>('string'),
  shards: $<SVGGElement>('shards'),
  mult: $('mult'),
  meterLabel: $('meterLabel'),
  gaugePct: $('gaugePct'),
  gaugeBar: $('gaugeBar'),
  gaugeFill: $('gaugeFill'),
  zoneBar: $('zoneBar'),
  needle: $('needle'),
  last: $('last'),
  pump: $<HTMLButtonElement>('pump'),
  cash: $<HTMLButtonElement>('cash'),
  modeBtn: $<HTMLButtonElement>('modeBtn'),
  soundBtn: $<HTMLButtonElement>('soundBtn'),
  modeDesc: $('modeDesc'),
  best: $('best'),
  broke: $('broke'),
  brokeStat: $('brokeStat'),
  brokeQuip: $('brokeQuip'),
};

// ---------- 모드 ----------
const MODE_KEY = 'balloon.mode';
const MODE_NAME: Record<Mode, string> = { random: '랜덤', zone: '타이밍' };
const MODE_DESC: Record<Mode, string> = {
  random: '어디서 터질지 아무도 모름. 욕심 조절 게임',
  zone: '바늘이 검은 칸일 때만 불 것. 갈수록 칸이 갈라짐',
};

function loadMode(): Mode {
  const q = new URLSearchParams(location.search).get('mode');
  if (q === 'zone' || q === 'random') return q;
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === 'zone' || v === 'random') return v;
  } catch { /* 저장소 막힘 */ }
  return 'random';
}

/** 다음 판부터 적용될 모드 */
let wantMode: Mode = loadMode();

const s: GameState = createGame(wantMode);

// ---------- 저장된 기록 ----------
const saved = loadSave();
/** 챙겨서 성공한 최고 배수 (파산해도 유지) */
let best = saved?.best ?? 0;
if (saved) {
  s.bank = saved.bank;
  s.round = saved.round;
}
/** 이번 판을 시작할 때의 '지난 판' 결과 */
let prev: LastResult | null = null;
/** 가장 최근에 터진 배수 → 점선 원 크기 */
let lastPopAt: number | null = null;

el.modeBtn.addEventListener('click', () => {
  el.modeBtn.blur(); // 스페이스·엔터가 버튼을 누르지 않게
  wantMode = wantMode === 'random' ? 'zone' : 'random';
  try { localStorage.setItem(MODE_KEY, wantMode); } catch { /* 무시 */ }
  // 아직 안 불었으면 바로 새 모드로 다시 시작
  if (s.mode !== wantMode && abortRound(s)) newRound();
});

const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
const fmtX = (m: number) => (Math.floor(m * 10 + 1e-9) / 10).toFixed(1);

function newRound() {
  prev = s.last;
  if (prev?.kind === 'popped' && prev.popAt) lastPopAt = prev.popAt;
  s.mode = wantMode;
  startRound(s, Math.random);
  el.shards.replaceChildren();
  // 새 풍선이 0에서 툭 튀어나오게
  vis.r = 0;
  vis.v = 0;
}

el.soundBtn.addEventListener('click', () => {
  el.soundBtn.blur();
  sound.unlock();
  sound.setMuted(!sound.muted);
});

// ---------- 파산 ----------
const QUIPS = [
  '풍선은 죄가 없다.',
  '욕심은 공기보다 가볍지 않았다.',
  '폐활량만큼은 인정합니다.',
  '숨은 쉬셨죠? 그럼 됐습니다.',
  '이 정도면 풍선이 당신을 불었다.',
];
/** 파산 화면이 뜬 시각. 뜨자마자 손가락이 닿아 바로 재시작되는 걸 막음 */
let brokeAt = 0;
function showBroke() {
  brokeAt = performance.now();
  el.brokeStat.textContent = `${s.round}판 버팀 · ${best > 0 ? `최고 x ${fmtX(best)}` : '한 번도 못 챙김'}`;
  el.brokeQuip.textContent = QUIPS[Math.floor(Math.random() * QUIPS.length)];
  window.setTimeout(sound.broke, 450);
}

function doCash() {
  const m = s.multiplier;
  const won = cashOut(s);
  if (won <= 0) return;
  best = Math.max(best, m);
  sound.cash();
  navigator.vibrate?.(20);
}

// ---------- 풍선 물리 (스프링) ----------
const vis = { r: 40, v: 0, punch: 0, time: 0, limitR: 145 };
const SPRING_K = 260; // 강성
const SPRING_C = 11;  // 감쇠 (낮을수록 출렁임)

function kick(speed: number, punch = 0.6) {
  vis.v += speed;
  vis.punch = Math.min(1, vis.punch + punch);
}

function danger(): number {
  return tension(s);
}

// ---------- 입력 ----------
let activePointer: number | null = null;

function release() {
  if (activePointer === null && !s.holding) return;
  activePointer = null;
  const wasHolding = s.holding;
  const staged = pressEnd(s);
  sound.stopInflate();
  el.pump.classList.remove('pressed');
  if (wasHolding) kick(-70, 0); // 바람 멈추면 살짝 쪼그라들었다 출렁
  if (staged) {
    // 단계 상승: 안전지대가 새로 갈라짐
    el.zoneBar.classList.remove('reshuffle');
    void el.zoneBar.offsetWidth;
    el.zoneBar.classList.add('reshuffle');
    navigator.vibrate?.([15, 40, 15]);
    sound.stageUp();
  }
}

function primaryDown() {
  sound.unlock();
  if (s.phase === 'playing') {
    pressStart(s);
    sound.startInflate();
    kick(110); // 첫 숨
    el.pump.classList.add('pressed');
    return true;
  }
  if (isBroke(s)) {
    if (performance.now() - brokeAt < 700) return false;
    resetGame(s);
    prev = null;
    lastPopAt = null;
  }
  if (canStartRound(s)) newRound();
  return false;
}

el.pump.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (activePointer !== null) return; // 다른 손가락 무시
  e.preventDefault();
  if (primaryDown()) {
    activePointer = e.pointerId;
    try { el.pump.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 등 */ }
  }
});
const onUp = (e: PointerEvent) => { if (e.pointerId === activePointer) release(); };
el.pump.addEventListener('pointerup', onUp);
el.pump.addEventListener('pointercancel', onUp);
el.pump.addEventListener('lostpointercapture', onUp);

el.cash.addEventListener('click', doCash);

// 데스크톱: 스페이스 꾹 = 불기, Enter = 챙기기
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) primaryDown();
  } else if (e.code === 'Enter') {
    e.preventDefault();
    doCash();
  }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') release(); });

window.addEventListener('blur', release);
document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
document.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- 연출 ----------
function flash(cls: string, ms: number) {
  el.app.classList.remove(cls);
  void el.app.offsetWidth; // 애니메이션 재시작
  el.app.classList.add(cls);
  window.setTimeout(() => el.app.classList.remove(cls), ms);
}

function burst(r: number) {
  const NS = 'http://www.w3.org/2000/svg';
  el.shards.replaceChildren();
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const x = 160 + Math.cos(a) * r * 0.8;
    const y = 150 + Math.sin(a) * r * 0.8;
    const p = document.createElementNS(NS, 'polygon');
    const sz = 6 + Math.random() * 10;
    p.setAttribute('points', `${x},${y} ${x + sz},${y + sz * 0.3} ${x + sz * 0.2},${y + sz}`);
    p.setAttribute('class', 'shard');
    const d = 60 + Math.random() * 80;
    p.style.setProperty('--dx', `${Math.cos(a) * d}px`);
    p.style.setProperty('--dy', `${Math.sin(a) * d + 30}px`);
    p.style.setProperty('--rot', `${(Math.random() - 0.5) * 360}deg`);
    p.style.transformOrigin = `${x}px ${y}px`;
    el.shards.appendChild(p);
  }
}

/** 배수 → 풍선 반지름. 터지는 지점과 무관하게 배수만 따라감 (x1 → 40, 점점 145에 수렴) */
function radiusFor(m: number): number {
  return 40 + 105 * (1 - 1 / Math.max(1, m));
}

function balloonRadius(): number {
  return radiusFor(s.multiplier);
}

function lastText(): string {
  const L = s.last;
  if (s.phase === 'popped' && L?.popAt) {
    const why = L.mode === 'zone' ? '안전지대를 벗어남' : `판돈 ${fmt(s.stake)} 잃음`;
    return `x ${fmtX(L.popAt)}에서 터짐 · ${why}`;
  }
  if (s.phase === 'cashed' && L?.cashedAt) {
    return L.popAt
      ? `x ${fmtX(L.cashedAt)}에서 챙김 · x ${fmtX(L.popAt)}까지 버틸 수 있었음`
      : `x ${fmtX(L.cashedAt)}에서 챙김`;
  }
  if (s.phase === 'gameover') return `판돈 ${fmt(s.stake)}도 없음. 처음부터 다시 하세요`;
  if (!prev) return s.mode === 'zone' ? '빨간 바늘이 검은 칸에 있을 때만 누르세요' : '첫 판입니다';
  if (prev.kind === 'popped' && prev.popAt) {
    const diff = Math.abs(prev.popAt - s.multiplier);
    return `지난 판: x ${fmtX(prev.popAt)}에서 터짐 · ${fmtX(diff)} 차이`;
  }
  return prev.popAt
    ? `지난 판: x ${fmtX(prev.cashedAt!)}에서 챙김 (터짐 x ${fmtX(prev.popAt)})`
    : `지난 판: x ${fmtX(prev.cashedAt!)}에서 챙김`;
}

// ---------- 렌더 ----------
function updateBalloon(dt: number) {
  vis.time += dt;
  const d = danger();

  // 스프링 적분 (작은 스텝으로 쪼개 안정적으로)
  if (s.phase !== 'popped') {
    const target = balloonRadius();
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = SPRING_K * (target - vis.r) - SPRING_C * vis.v;
      vis.v += a * h;
      vis.r += vis.v * h;
    }
  }
  vis.punch = Math.max(0, vis.punch - dt * 5);

  const r = Math.max(0, vis.r);
  // 스쿼시 & 스트레치: 부풀 땐 옆으로 퍼지고, 줄어들 땐 세로로 길쭉
  const st = Math.max(-0.14, Math.min(0.14, vis.v / 380));
  // 위험 구간엔 표면이 미세하게 일렁임
  const ripple = s.holding ? Math.sin(vis.time * 38) * 0.018 * d : 0;
  // 출렁여도 위쪽 숫자를 덮지 않게 상한
  const rx = Math.min(162, r * (1 + st + ripple));
  const ry = Math.min(158, r * (1.05 - st * 0.7 - ripple));

  el.body.setAttribute('rx', rx.toFixed(2));
  el.body.setAttribute('ry', ry.toFixed(2));

  // 고무가 얇아지는 느낌: 위험할수록 밝아짐
  const mix = (a: number, b: number) => Math.round(a + (b - a) * d);
  el.body.style.fill = `rgb(${mix(229, 255)},${mix(51, 96)},${mix(42, 82)})`;

  // 하이라이트
  const shx = 160 - rx * 0.4;
  const shy = 150 - ry * 0.42;
  el.shine.setAttribute('cx', shx.toFixed(2));
  el.shine.setAttribute('cy', shy.toFixed(2));
  el.shine.setAttribute('rx', (rx * 0.13).toFixed(2));
  el.shine.setAttribute('ry', (ry * 0.24).toFixed(2));
  el.shine.setAttribute('transform', `rotate(35 ${shx.toFixed(1)} ${shy.toFixed(1)})`);
  el.shine.style.opacity = String(0.16 + d * 0.22);

  // 꼭지 + 흔들리는 줄
  const ky = 150 + ry;
  el.knot.setAttribute('points', `${160 - 7},${ky - 2} ${160 + 7},${ky - 2} 160,${ky + 10}`);
  const sway = Math.max(-14, Math.min(14, -vis.v * 0.06)) + Math.sin(vis.time * 3.2) * 2;
  el.string.setAttribute('d', `M160 ${ky + 10} Q ${160 + sway} ${ky + 30} ${160 - sway * 0.3} ${ky + 50}`);

  // 덜덜 떨림
  const jit = s.holding ? d * 3.2 : 0;
  const jx = (Math.random() - 0.5) * 2 * jit;
  const jy = (Math.random() - 0.5) * 2 * jit;
  el.balloon.setAttribute('transform', `translate(${jx.toFixed(2)} ${jy.toFixed(2)})`);

  // 점선 원 = 지난번에 터진 크기. 위험할수록 빨리 돌고 깜빡임
  const limitTarget = lastPopAt ? radiusFor(lastPopAt) : 145;
  vis.limitR += (limitTarget - vis.limitR) * Math.min(1, dt * 6);
  el.limit.setAttribute('r', vis.limitR.toFixed(2));
  el.limit.style.strokeDashoffset = String(-(vis.time * (8 + d * 70)));
  el.limit.style.opacity = String(0.55 + 0.45 * d * (0.5 + 0.5 * Math.sin(vis.time * (6 + d * 14))));
  el.limit.style.strokeWidth = String(1.2 + d * 1.3);

  // 숫자 펀치
  el.mult.style.setProperty('--punch', (1 + vis.punch * 0.16).toFixed(3));
  el.amountValue.style.transform = `scale(${(1 + vis.punch * 0.04).toFixed(3)})`;
}

/** 안전지대 개수만큼 div를 맞추고 위치 반영 */
function syncZones() {
  const divs = el.zoneBar.querySelectorAll<HTMLElement>('.zone');
  for (let i = divs.length; i < s.zones.length; i++) {
    const d = document.createElement('div');
    d.className = 'zone';
    el.zoneBar.insertBefore(d, el.needle);
  }
  for (let i = s.zones.length; i < divs.length; i++) divs[i].remove();
  el.zoneBar.querySelectorAll<HTMLElement>('.zone').forEach((d, i) => {
    const z = s.zones[i];
    d.style.left = `${((z.c - z.w / 2) * 100).toFixed(2)}%`;
    d.style.width = `${(z.w * 100).toFixed(2)}%`;
  });
}

function render() {
  const g = gauge(s);
  const r = vis.r;

  el.app.dataset.phase = s.phase;
  el.app.classList.toggle('holding', s.holding);
  el.round.textContent = `ROUND ${String(Math.max(1, s.round)).padStart(2, '0')}`;
  el.bank.textContent = `BANK ${fmt(s.bank)}`;

  if (s.phase === 'gameover') {
    el.amountLabel.textContent = '남은 돈';
    el.amountValue.textContent = fmt(s.bank);
  } else if (s.phase === 'popped') {
    el.amountLabel.textContent = '터졌다';
    el.amountValue.textContent = '0';
  } else if (s.phase === 'cashed') {
    el.amountLabel.textContent = '챙겼다';
    el.amountValue.textContent = `+${fmt(payout(s))}`;
  } else {
    el.amountLabel.textContent = '지금 멈추면';
    el.amountValue.textContent = fmt(payout(s));
  }

  el.mult.textContent = `x ${fmtX(s.multiplier)}`;
  el.mult.style.fontSize = `${Math.round(22 + (Math.max(40, r) - 40) * 0.14)}px`;

  const zoneMode = s.mode === 'zone';
  el.gaugeBar.hidden = zoneMode;
  el.zoneBar.hidden = !zoneMode;
  if (zoneMode) {
    const safe = inZone(s);
    el.meterLabel.textContent = stagePending(s)
      ? `STAGE ${s.stage + 1} · 손 떼면 다음 단계`
      : `STAGE ${s.stage + 1} · 안전지대에서만 불기`;
    syncZones();
    el.needle.style.left = `${(s.needle * 100).toFixed(2)}%`;
    el.needle.classList.toggle('out', !safe);
    el.gaugePct.textContent = s.phase !== 'playing' ? '' : safe ? 'SAFE' : 'OUT';
    el.gaugePct.classList.toggle('hot', s.phase === 'playing' && !safe);
  } else {
    const pct = Math.round(g * 100);
    el.meterLabel.textContent = '한계까지';
    el.gaugePct.textContent = `${pct}%`;
    el.gaugeFill.style.width = `${pct}%`;
    const hot = g >= 0.8;
    el.gaugePct.classList.toggle('hot', hot);
    el.gaugeFill.classList.toggle('hot', hot);
  }

  el.modeBtn.textContent = s.mode === wantMode
    ? MODE_NAME[s.mode]
    : `${MODE_NAME[s.mode]} → ${MODE_NAME[wantMode]}`;
  el.modeBtn.classList.toggle('pending', s.mode !== wantMode);
  el.modeBtn.title = s.mode === wantMode ? '모드 바꾸기' : '다음 판부터 바뀜';

  el.last.textContent = lastText();

  el.modeDesc.textContent = MODE_DESC[wantMode];
  el.best.textContent = best > 0 ? `최고 x ${fmtX(best)}` : '';
  el.soundBtn.textContent = sound.muted ? '🔇' : '🔊';
  el.soundBtn.classList.toggle('off', sound.muted);
  el.soundBtn.setAttribute('aria-label', sound.muted ? '소리 켜기' : '소리 끄기');
  const broke = isBroke(s);
  el.broke.hidden = !broke;
  el.app.classList.toggle('is-broke', broke);

  if (s.phase === 'playing') {
    el.pump.textContent = s.holding ? '부는 중…' : '꾹 눌러서 불기';
    el.cash.hidden = false;
    el.cash.disabled = !canCashOut(s);
    el.cash.textContent = `${fmt(payout(s))} 챙기고 멈추기`;
  } else {
    el.pump.textContent = isBroke(s) ? '처음부터 다시' : '다음 판';
    el.cash.hidden = true;
  }
}

// ---------- 루프 ----------
let lastT = performance.now();
function frame(t: number) {
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  for (const ev of tick(s, dt)) {
    if (ev.type === 'pop') {
      activePointer = null;
      el.pump.classList.remove('pressed');
      burst(Math.max(40, vis.r));
      flash('shake', 400);
      navigator.vibrate?.([40, 30, 80]);
      sound.pop();
      if (isBroke(s)) showBroke();
    } else if (ev.type === 'step') {
      // 0.1 오를 때마다 '훅' 하고 한 번씩 부풀어 오르는 느낌
      kick(45 + 70 * danger(), 0.35);
      navigator.vibrate?.(danger() > 0.5 ? 12 : 4);
    }
  }
  if (s.holding) sound.updateInflate(s.multiplier, danger());
  updateBalloon(dt);
  render();
  writeSave(snapshot(s, best));
  requestAnimationFrame(frame);
}

newRound();
// 저장된 돈이 판돈보다 적은 채로 들어오면 바로 파산 화면
if (isBroke(s)) showBroke();
requestAnimationFrame(frame);

// 개발 중 콘솔에서 상태 확인/조작용
if (import.meta.env.DEV) Object.assign(window, { __game: s, __tick: tick });
