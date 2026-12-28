import {
  type GameState, type LastResult,
  canCashOut, canStartRound, cashOut, createGame, inZone, isBroke, payout,
  pressEnd, pressStart, resetGame, stagePending, startRound, tension, tick,
  CONFIG,
} from './game';
import { loadSave, snapshot, writeSave } from './save';
import type { Kind } from './emoji-rig';
import { createEmoteFx } from './emote-fx';
import * as sound from './sound';
import { DUEL } from './duel';
import { EMOTES, createOnline } from './online';
import { createBoard } from './board';
import { applyStaticLang, tr, trf } from './lang';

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
  zoneBar: $('zoneBar'),
  needle: $('needle'),
  last: $('last'),
  pump: $<HTMLButtonElement>('pump'),
  cash: $<HTMLButtonElement>('cash'),
  soundBtn: $<HTMLButtonElement>('soundBtn'),
  best: $('best'),
  broke: $('broke'),
  brokeStat: $('brokeStat'),
  brokeQuip: $('brokeQuip'),
  onlineBtn: $<HTMLButtonElement>('onlineBtn'),
  onlinePanel: $('onlinePanel'),
  rankBtn: $<HTMLButtonElement>('rankBtn'),
  rankPanel: $('rankPanel'),
  rankUp: $('rankUp'),
  rankUpTo: $('rankUpTo'),
  rankUpText: $('rankUpText'),
  duelBar: $('duelBar'),
  duelClock: $('duelClock'),
  duelOpp: $('duelOpp'),
  myMoney: $('myMoney'),
  oppMoney: $('oppMoney'),
  duelCard: $('duelCard'),
  duelTitle: $('duelTitle'),
  duelStat: $('duelStat'),
  duelQuip: $('duelQuip'),
  emotes: $('emotes'),
  emoteMine: $('emoteMine'),
  emoteOpp: $('emoteOpp'),
  stage: $('stage'),
  fx: $<HTMLCanvasElement>('emoteFx'),
};

/** 혼자 하는 판. 대전 중엔 그대로 멈춰 둠 */
const solo: GameState = createGame();
/** 지금 화면에 보이는 판 (혼자 하기 또는 대전) */
let s: GameState = solo;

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

const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
const fmtX = (m: number) => (Math.floor(m * 10 + 1e-9) / 10).toFixed(1);

function newRound() {
  prev = s.last;
  if (prev?.kind === 'popped' && prev.popAt) lastPopAt = prev.popAt;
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
  el.brokeStat.textContent = trf('{n}판 버팀 · {b}', { n: s.round, b: best > 0 ? trf('최고 x {x}', { x: fmtX(best) }) : tr('한 번도 못 챙김') });
  el.brokeQuip.textContent = tr(QUIPS[Math.floor(Math.random() * QUIPS.length)]);
  window.setTimeout(sound.broke, 450);
}

// ---------- 크기 랭킹 ----------
let rankUpTimer = 0;
const board = createBoard(el.rankPanel, {
  best: () => best,
  onRankUp(from, to, passed) {
    if (online.active || board.panelOpen || s.holding) return;
    el.rankUpTo.textContent = trf('{a}위 → {b}위', { a: fmt(from), b: fmt(to) });
    el.rankUpText.textContent = to === 1 ? tr('세상에서 제일 큰 풍선') : passed ? trf('{who} 제침', { who: passed }) : '';
    el.rankUp.hidden = false;
    sound.stageUp();
    navigator.vibrate?.([20, 40, 60]);
    window.clearTimeout(rankUpTimer);
    rankUpTimer = window.setTimeout(hideRankUp, 2600);
  },
});
function hideRankUp() { el.rankUp.hidden = true; }

function openBoard() {
  release();
  hideRankUp();
  board.open();
}
el.rankBtn.hidden = !board.on;
el.rankBtn.addEventListener('click', () => { el.rankBtn.blur(); openBoard(); });

/** 판이 끝난 시각. 챙기기를 두 번 눌러 같은 자리의 랭킹 버튼이 눌리는 걸 막음 */
let endedAt = 0;

/** 둘째 버튼: 부는 중엔 챙기기, 판이 끝나면 랭킹 */
function secondClick() {
  if (!online.active && s.phase !== 'playing') {
    if (board.on && performance.now() - endedAt > 600) { el.cash.blur(); openBoard(); }
    return;
  }
  doCash();
}

function doCash() {
  if (online.active) { duelSecond(); return; }
  const m = s.multiplier;
  const won = cashOut(s);
  if (won <= 0) return;
  endedAt = performance.now();
  if (m > best) { best = m; void board.submit(); }
  sound.cash();
  navigator.vibrate?.(20);
}

// ---------- 온라인 대전 ----------
let soloLastPopAt: number | null = null;

const DUEL_QUIPS = {
  win: ['폐활량으로 이겼습니다.', '적당히를 아는 사람.', '이 기세로 퇴근까지.'],
  lose: ['풍선 탓을 해봅시다.', '상대가 숨을 더 잘 쉬었을 뿐.', '한 번만 더 불걸. 아니, 덜 불걸.'],
};
const POP_QUIPS = {
  win: ['상대가 욕심냈습니다.', '넘기길 잘했습니다.', '훼방은 정정당당한 전략입니다.'],
  lose: ['욕심이 과했습니다.', '그냥 넘길걸.', '상대가 지금 웃고 있습니다.'],
};
const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)];
const fmtX2 = (m: number) => (Math.floor(m * 100 + 1e-6) / 100).toFixed(2);

/** EMOTES와 같은 순서 */
const EMOTE_KINDS: Kind[] = ['laugh', 'scream', 'yawn', 'clap'];
const fx = createEmoteFx(el.fx, el.stage);

/** 내 쪽(왼쪽)이나 상대 쪽(오른쪽) 위로 떠올랐다 사라지는 글자 */
function floatUp(text: string, mine: boolean, cls = '') {
  const e = document.createElement('span');
  e.className = cls;
  e.textContent = text;
  e.addEventListener('animationend', () => e.remove());
  (mine ? el.emoteMine : el.emoteOpp).replaceChildren(e);
}

function duelCard(win: boolean, title: string, stat: string, quip: string) {
  el.duelCard.dataset.kind = win ? 'win' : 'lose';
  el.duelTitle.textContent = tr(title);
  el.duelStat.textContent = stat;
  el.duelQuip.textContent = tr(quip);
  el.duelCard.hidden = false;
}

const online = createOnline(el.onlinePanel, {
  onEnter() {
    hideRankUp();
    release();
    sound.loadEmotes();
    soloLastPopAt = lastPopAt;
    prev = null;
  },
  onExit() {
    dropPointer();
    fx.stop();
    s = solo;
    lastPopAt = soloLastPopAt;
    prev = null;
    el.duelCard.hidden = true;
    el.shards.replaceChildren();
  },
  onPrepare(ball) {
    dropPointer();
    s = ball;
    lastPopAt = null;
    el.duelCard.hidden = true;
    el.shards.replaceChildren();
    vis.r = 0;
    vis.v = 0;
  },
  onTurn(mine) {
    dropPointer();
    kick(60);
    if (!mine) return;
    sound.stageUp();
    navigator.vibrate?.([20, 40, 20]);
  },
  onRelease: () => release(),
  onRivalBlow(on) {
    if (on) { sound.startInflate(); kick(110); } else { sound.stopInflate(); kick(-70, 0); }
  },
  onSabotaged() {
    flash('shake', 400);
    navigator.vibrate?.([30, 30, 30, 30, 30]);
  },
  onEmote(i, mine) {
    fx.emote(EMOTE_KINDS[i], mine, mine ? el.emotes.children[i] : el.oppMoney);
  },
  onEarn(amount, mine) {
    floatUp(`+${fmt(amount)}`, mine, 'earn');
    if (mine) sound.cash();
  },
  onPop(byMe, timeUp, paid) {
    dropPointer();
    popFx();
    const stat = trf(byMe ? '내가 x {x}에서 {how}' : '상대가 x {x}에서 {how}', { x: fmtX2(s.multiplier), how: tr(timeUp ? '시간 초과' : '터뜨림') });
    duelCard(!byMe, byMe ? `-${fmt(paid)}` : `+${fmt(paid)}`, stat, pick(byMe ? POP_QUIPS.lose : POP_QUIPS.win));
    // 내가 터뜨리면 상대가 비웃고, 상대가 터뜨리면 상대가 비명
    fx.takeover(byMe ? 'laugh' : 'scream', 0.45);
    if (!byMe) window.setTimeout(sound.cash, 350);
  },
  onFinal() {
    dropPointer();
    const left = online.oppGone;
    const me = online.myMoney;
    const opp = online.oppMoney;
    const win = left || me > opp;
    const title = left ? '승리' : online.oppBroke ? '상대 파산' : online.myBroke ? '파산' : win ? '승리' : me === opp ? '무승부' : '패배';
    duelCard(win, title, trf('나 {a} · 상대 {b}', { a: fmt(me), b: fmt(opp) }), left ? '상대가 나갔어요. 이긴 걸로 칩시다.' : pick(win ? DUEL_QUIPS.win : DUEL_QUIPS.lose));
    if (win) sound.cash();
    else sound.broke();
  },
});

/** 대전 중 둘째 버튼: 넘기기 / 끝난 뒤엔 나가기 */
function duelSecond() {
  if (online.stage === 'final') online.close();
  else if (online.canPass) { navigator.vibrate?.(20); online.pass(); }
}

EMOTES.forEach((e, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn';
  b.textContent = e;
  b.addEventListener('click', () => { b.blur(); online.emote(i); });
  el.emotes.append(b);
});

el.onlineBtn.addEventListener('click', () => {
  el.onlineBtn.blur();
  sound.unlock();
  if (online.active) online.close();
  else { release(); online.open(); }
});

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

/** 누르고 있던 손가락만 잊음 (풍선은 안 건드림) */
function dropPointer() {
  activePointer = null;
  el.pump.classList.remove('pressed');
  sound.stopInflate();
}

function release() {
  if (online.active && !online.myTurn) return; // 상대가 불고 있는 풍선
  if (activePointer === null && !s.holding) return;
  activePointer = null;
  const wasHolding = s.holding;
  const staged = pressEnd(s);
  online.sync();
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
  if (online.active) {
    if (online.stage === 'final') online.rematch();
    else if (online.sabotage()) navigator.vibrate?.(20);
    if (!online.canPump) return false;
  }
  if (s.phase === 'playing') {
    pressStart(s);
    sound.startInflate();
    kick(110); // 첫 숨
    el.pump.classList.add('pressed');
    online.sync();
    return true;
  }
  if (isBroke(s)) {
    if (performance.now() - brokeAt < 700) return false;
    resetGame(s);
    prev = null;
    lastPopAt = null;
  }
  hideRankUp();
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

el.cash.addEventListener('click', secondClick);

// 데스크톱: 스페이스 꾹 = 불기, Enter = 챙기기
window.addEventListener('keydown', (e) => {
  if (online.panelOpen || board.panelOpen) return; // 방 코드·닉네임 입력 중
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

function popFx() {
  burst(Math.max(40, vis.r));
  flash('shake', 400);
  navigator.vibrate?.([40, 30, 80]);
  sound.pop();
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
  if (online.active) {
    if (online.stage === 'count') return tr('불어서 키운 만큼 내 돈. 터뜨리면 풍선 값을 물어줍니다');
    if (online.stage !== 'play') return '';
    return trf(online.myTurn ? '터뜨리면 상대에게 {n}' : '상대가 터뜨리면 나에게 {n}', { n: fmt(online.turnRisk) });
  }
  if (s.phase === 'popped' && L?.popAt) {
    return trf('x {x}에서 터짐 · 안전지대를 벗어남', { x: fmtX(L.popAt) });
  }
  if (s.phase === 'cashed' && L?.cashedAt) {
    return trf('x {x}에서 챙김', { x: fmtX(L.cashedAt) });
  }
  if (s.phase === 'gameover') return trf('판돈 {n}도 없음. 처음부터 다시 하세요', { n: fmt(s.stake) });
  if (!prev) return tr('빨간 바늘이 검은 칸에 있을 때만 누르세요');
  if (prev.kind === 'popped' && prev.popAt) {
    const diff = Math.abs(prev.popAt - s.multiplier);
    return trf('지난 판: x {x}에서 터짐 · {d} 차이', { x: fmtX(prev.popAt), d: fmtX(diff) });
  }
  return trf('지난 판: x {x}에서 챙김', { x: fmtX(prev.cashedAt!) });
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
  const r = vis.r;

  el.app.dataset.phase = s.phase;
  el.app.classList.toggle('holding', s.holding);
  el.round.textContent = `ROUND ${String(Math.max(1, s.round)).padStart(2, '0')}`;
  el.bank.textContent = `BANK ${fmt(s.bank)}`;

  if (s.phase === 'gameover') {
    el.amountLabel.textContent = tr('남은 돈');
    el.amountValue.textContent = fmt(s.bank);
  } else if (s.phase === 'popped') {
    el.amountLabel.textContent = tr('터졌다');
    el.amountValue.textContent = '0';
  } else if (s.phase === 'cashed') {
    el.amountLabel.textContent = tr('챙겼다');
    el.amountValue.textContent = `+${fmt(payout(s))}`;
  } else {
    el.amountLabel.textContent = tr('지금 멈추면');
    el.amountValue.textContent = fmt(payout(s));
  }

  el.mult.textContent = `x ${fmtX(s.multiplier)}`;
  el.mult.style.fontSize = `${Math.round(22 + (Math.max(40, r) - 40) * 0.14)}px`;

  const safe = inZone(s);
  el.meterLabel.textContent = stagePending(s)
    ? trf('STAGE {n} · 손 떼면 다음 단계', { n: s.stage + 1 })
    : trf('STAGE {n} · 안전지대에서만 불기', { n: s.stage + 1 });
  syncZones();
  el.needle.style.left = `${(s.needle * 100).toFixed(2)}%`;
  el.needle.classList.toggle('out', !safe);
  el.gaugePct.textContent = s.phase !== 'playing' ? '' : safe ? 'SAFE' : 'OUT';
  el.gaugePct.classList.toggle('hot', s.phase === 'playing' && !safe);

  el.last.textContent = lastText();

  el.best.textContent = best > 0 ? trf('최고 x {x}', { x: fmtX(best) }) : '';
  el.soundBtn.textContent = sound.muted ? '🔇' : '🔊';
  el.soundBtn.classList.toggle('off', sound.muted);
  el.soundBtn.setAttribute('aria-label', tr(sound.muted ? '소리 켜기' : '소리 끄기'));
  const broke = !online.active && isBroke(s);
  el.broke.hidden = !broke;
  el.app.classList.toggle('is-broke', broke || !el.duelCard.hidden);
  el.app.classList.toggle('is-duel', online.active);
  el.duelBar.hidden = !online.active;
  el.onlineBtn.textContent = tr(online.active ? '나가기' : '온라인 대전');

  el.pump.disabled = false;
  if (s.phase === 'playing') {
    el.pump.textContent = tr(s.holding ? '부는 중…' : '꾹 눌러서 불기');
    el.cash.hidden = false;
    el.cash.disabled = !canCashOut(s);
    el.cash.textContent = trf('{n} 챙기고 멈추기', { n: fmt(payout(s)) });
  } else {
    el.pump.textContent = tr(isBroke(s) ? '처음부터 다시' : '다음 판');
    el.cash.hidden = !board.on;
    el.cash.disabled = false;
    el.cash.textContent = board.nick
      ? board.rank ? trf('내 순위 {n}위 · 랭킹 보기', { n: fmt(board.rank) }) : tr('랭킹 보기')
      : tr(best > 0 ? '내 풍선 랭킹에 올리기' : '크기 랭킹 보기');
  }
  if (online.active) { renderDuel(); return; }
  el.app.dataset.turn = '';
  el.emotes.hidden = true;
  el.pump.classList.remove('btn-sabotage');
  el.zoneBar.classList.remove('rush');
}

function oppText(): string {
  if (online.oppGone) return '상대가 나갔어요';
  if (online.stage === 'final') return online.oppAgain ? '상대가 한 판 더 하자는데요' : '';
  if (online.stage !== 'play') return '';
  if (s.rush > 0) return online.myTurn ? '상대가 훼방 놓는 중!' : '훼방 성공!';
  if (online.myTurn) return '';
  return s.holding ? '상대 부는 중…' : '상대 눈치 보는 중';
}

/** 대전 화면에서 혼자 하기와 다른 부분만 덮어씀 */
function renderDuel() {
  const st = online.stage;
  const playing = st === 'play';
  const mine = online.myTurn;
  el.myMoney.textContent = fmt(online.myMoney);
  el.oppMoney.textContent = fmt(online.oppMoney);
  // 풍선이 차례인 사람 쪽으로 넘어감
  el.app.dataset.turn = playing || st === 'count' ? (mine ? 'me' : 'opp') : '';
  el.zoneBar.classList.toggle('rush', playing && s.rush > 0);
  el.bank.textContent = '';
  el.best.textContent = '';
  el.round.textContent = `ROUND ${Math.max(1, online.round)}/${DUEL.maxRounds}`;
  el.duelOpp.textContent = tr(oppText());
  el.duelClock.textContent = playing ? String(online.secondsLeft) : st === 'final' ? '' : 'VS';
  el.duelClock.classList.toggle('hot', playing && online.secondsLeft <= 3);

  if (st === 'count' || st === 'ready') {
    el.amountLabel.textContent = tr(st === 'ready' ? '곧 시작' : mine ? '내가 먼저' : '상대가 먼저');
    el.amountValue.textContent = st === 'count' ? String(online.secondsLeft) : '…';
  } else if (playing) {
    el.amountLabel.textContent = tr(mine ? '내 차례 · 지금 넘기면' : '상대 차례 · 지금 넘기면 상대가');
    el.amountValue.textContent = `+${fmt(online.turnEarn)}`;
  } else {
    el.amountLabel.textContent = tr('터졌다');
    el.amountValue.textContent = `x ${fmtX2(s.multiplier)}`;
  }

  const watching = playing && !mine;
  el.emotes.hidden = !watching;
  el.pump.classList.toggle('btn-sabotage', watching);
  if (st === 'final') {
    const gone = online.oppGone;
    el.pump.textContent = tr(gone ? '상대가 나갔어요' : online.again ? '상대 기다리는 중…' : '한 판 더');
    el.pump.disabled = gone || online.again;
    el.cash.hidden = false;
    el.cash.disabled = false;
    el.cash.textContent = tr('나가기');
    return;
  }
  if (watching) {
    el.pump.textContent = trf('훼방 놓기 ({n}번 남음)', { n: online.sabotagesLeft });
    el.pump.disabled = !online.canSabotage;
  } else {
    el.pump.disabled = !online.canPump;
    if (!playing) el.pump.textContent = tr(st === 'reveal' ? '다음 판 준비 중…' : '준비…');
    else if (!online.canPump) el.pump.textContent = tr('내 차례!');
  }
  el.cash.hidden = !playing || watching;
  el.cash.disabled = !online.canPass;
  el.cash.textContent = online.quotaMet ? trf('{n} 벌고 넘기기', { n: fmt(online.turnEarn) }) : trf('넘기려면 더 불기 {p}%', { p: Math.floor(online.quotaRatio * 100) });
}

// ---------- 루프 ----------
let lastT = performance.now();
function frame(t: number) {
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  online.update();
  // 대전 중 터짐은 online이 onPop으로 알려줌
  for (const ev of online.active ? online.step(dt) : tick(s, dt)) {
    if (ev.type === 'pop') {
      if (online.active) continue;
      endedAt = performance.now();
      dropPointer();
      popFx();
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
  writeSave(snapshot(solo, best));
  requestAnimationFrame(frame);
}

// 5분만 계정에서 다른 기기 기록을 받아 오면 (홈 레포의 account.js가 localStorage를 바꾼 뒤 보냄)
document.addEventListener('acct:changed', () => {
  const d = loadSave() ?? { bank: CONFIG.startBank, round: 0, best: 0 };
  const now = snapshot(solo, best);
  best = d.best;
  // 불고 있거나 대전 중이면 돈·판은 하던 대로 두고 최고 기록만 받음
  if ((d.bank !== now.bank || d.round !== now.round) && !online.active && !(solo.phase === 'playing' && solo.holdTime > 0)) {
    resetGame(solo);
    solo.bank = d.bank;
    solo.round = d.round;
    newRound();
    if (isBroke(solo)) showBroke();
  }
  board.reload();
});

applyStaticLang();
newRound();
// 저장된 돈이 판돈보다 적은 채로 들어오면 바로 파산 화면
if (isBroke(s)) showBroke();
online.joinFromLink();
requestAnimationFrame(frame);

// 개발 중 콘솔에서 상태 확인/조작용
if (import.meta.env.DEV) Object.defineProperty(window, '__game', { get: () => s });
