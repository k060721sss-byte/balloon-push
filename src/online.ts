// 온라인 대전 진행: 메뉴 창 → 매칭 → (카운트다운 → 불기 → 결과 공개) 반복 → 최종 결과
//  - 풍선 하나를 번갈아 분다. 풍선·바늘·터짐은 '지금 차례인 쪽' 기기가 정하고, 구경하는 쪽은 받은 상태를 이어서 그린다.
//  - 새 판을 여는 건 방장(host)만. 손님은 방장이 보낸 판 번호를 따라간다.
import {
  DUEL, type DuelState, type Money, type Side, applyBall, earn, earnOf, holderOf, isBrokeIn, isMatchOver, newBall, other, packBall,
  parseState, pay, popCost, quotaOf, takeOver, turnLimit,
} from './duel';
import { type GameState, type TickEvent, tick } from './game';
import { tr, trf } from './lang';
import { type GoneKind, type Matcher, type Msg, type Role, createMatcher } from './net/match';

/** 규칙이 바뀌어 옛 버전과 못 붙으면 올릴 것 */
const VERSION = 2;
/** 상태를 보내는 간격(ms): 불고 있을 때 / 그 밖 */
const BEAT_PLAY = 250;
const BEAT = 1000;
const GONE_AFTER = 15000;
/** 터진 뒤 결과 화면(ms). 앞 2.5초는 이모지가 화면 가득 비웃음 */
const REVEAL_TIME = 4300;
export const EMOTES = ['😂', '😱', '🥱', '👏'];
const EMOTE_GAP = 500;

export type Stage = 'off' | 'menu' | 'search' | 'ready' | 'count' | 'play' | 'reveal' | 'final';

export interface OnlineHooks {
  /** 매칭 성공: 혼자 하던 판을 치워두고 대전 화면으로 */
  onEnter(): void;
  onExit(): void;
  /** 새 판 카운트다운 시작. ball은 대전 내내 화면에 그릴 풍선 */
  onPrepare(ball: GameState): void;
  /** 차례가 시작됨 (첫 차례 포함) */
  onTurn(mine: boolean): void;
  /** 내 차례가 강제로 끝나기 직전: 누르고 있던 손 떼기 */
  onRelease(): void;
  /** 상대가 불기 시작/멈춤 */
  onRivalBlow(on: boolean): void;
  /** 상대가 내 바늘에 훼방 */
  onSabotaged(): void;
  /** i: EMOTES 번호 */
  onEmote(i: number, mine: boolean): void;
  /** 풍선을 키우고 넘겨서 돈을 벎 */
  onEarn(amount: number, mine: boolean): void;
  /** paid: 터뜨린 쪽이 상대에게 준 돈 */
  onPop(byMe: boolean, timeUp: boolean, paid: number): void;
  onFinal(): void;
}

const gtag = (name: string) => (window as unknown as { gtag?: (...a: unknown[]) => void }).gtag?.('event', name);

export function createOnline(panel: HTMLElement, hooks: OnlineHooks) {
  let stage: Stage = 'off';
  let matcher: Matcher | null = null;
  let role: Role = 'host';
  let links = 0;
  /** 메뉴를 닫거나 새로 시작하면 올라감. 늦게 끝난 연결을 버리는 용도 */
  let attempt = 0;

  let game = 0, round = 0, turn = 0;
  let first: Side = 0;
  let log: Side[] = [];
  let money: Money = [DUEL.money, DUEL.money];
  let ball: GameState = newBall(Math.random);
  /** 이번 차례가 시작될 때의 holdTime, 시작 시각 */
  let turnHold = 0, turnAt = 0;
  /** 이번 판에서 내가 쓴 훼방, 상대가 쓴 것 중 이미 처리한 수 */
  let sabs = 0, sabsSeen = 0;
  let lastTimeUp = false;
  let emoteAt = 0, rivalEmoteAt = 0;
  let again = false, oppAgain = false;
  /** 상대가 나감: 최종 화면에서 한 판 더 못 함 */
  let oppGone = false;
  /** 현재 단계가 끝나는 시각 */
  let until = 0;
  let lastPeer = 0, lastBeat = 0, lastUpdate = 0, sleptAt = -Infinity;
  let loop = 0;

  const me = (): Side => (role === 'host' ? 0 : 1);
  const myTurn = () => holderOf(first, turn) === me();
  const quotaMet = () => ball.holdTime - turnHold >= quotaOf(turn) - 1e-6;
  const unlocked = () => performance.now() - turnAt >= DUEL.lock * 1000;
  const active = () => stage !== 'off' && stage !== 'menu' && stage !== 'search';

  // ---------- 메뉴 창 ----------
  function show(...nodes: (Node | null)[]) {
    const card = document.createElement('div');
    card.className = 'online-card';
    card.append(...nodes.filter((n): n is Node => n !== null));
    panel.replaceChildren(card);
    panel.hidden = false;
  }
  function hide() {
    panel.hidden = true;
    panel.replaceChildren();
  }
  function text(tag: string, cls: string, t: string) {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = t;
    return e;
  }
  function button(cls: string, t: string, fn: () => void) {
    const b = text('button', `btn ${cls}`, t) as HTMLButtonElement;
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }

  function menu(err = '') {
    disconnect();
    stage = 'menu';
    const form = document.createElement('form');
    form.className = 'online-join';
    const input = document.createElement('input');
    input.inputMode = 'numeric';
    input.maxLength = 4;
    input.autocomplete = 'off';
    input.placeholder = tr('코드 4자리');
    input.setAttribute('aria-label', tr('방 코드'));
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, ''); });
    const enter = text('button', 'btn btn-secondary', tr('입장'));
    form.append(input, enter);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (input.value.length === 4) void join(input.value);
      else input.focus();
    });
    show(
      text('p', 'online-title', tr('온라인 대전')),
      text('p', 'online-desc', trf('풍선 하나를 번갈아 붑니다. 키운 만큼 벌고 넘기세요. 터뜨리면 풍선 값을 상대에게 줍니다. {n}판 뒤 돈 많은 쪽이 승리.', { n: DUEL.maxRounds })),
      err ? text('p', 'online-err', tr(err)) : null,
      button('btn-primary', tr('아무나랑 붙기'), () => void random()),
      button('btn-secondary', tr('방 만들기'), () => void host()),
      form,
      button('online-ghost', tr('닫기'), close),
    );
  }
  function waiting(title: string, desc = '', ...extra: Node[]) {
    show(
      text('div', 'online-spin', ''),
      text('p', 'online-title', title),
      desc ? text('p', 'online-desc', desc) : null,
      ...extra,
      button('online-ghost', tr('취소'), () => menu()),
    );
  }

  // ---------- 매칭 ----------
  function disconnect() {
    attempt++;
    matcher?.close();
    matcher = null;
  }
  /** 연결. 그사이 취소했으면 null */
  async function connect(): Promise<Matcher | null> {
    disconnect();
    const my = attempt;
    stage = 'search';
    waiting(tr('연결 중…'));
    const live = () => my === attempt;
    try {
      const m = await createMatcher({
        onMatch: (r) => { if (live()) onMatch(r); },
        onFail: (reason) => { if (live()) menu(reason); },
        onMsg: (msg) => { if (live()) onMsg(msg); },
        onGone: (kind) => { if (live()) onGone(kind); },
        onCount: (n) => { if (live()) links = n; },
      });
      if (!live()) { m.close(); return null; }
      matcher = m;
      return m;
    } catch {
      if (live()) menu('서버에 연결하지 못했어요. 잠시 후 다시 해보세요');
      return null;
    }
  }

  async function random() {
    const m = await connect();
    if (!m) return;
    const my = attempt;
    waiting(tr('상대 찾는 중…'), tr('누가 들어오면 바로 시작해요'));
    m.random();
    gtag('online_search');
    window.setTimeout(() => {
      if (my === attempt && stage === 'search') {
        waiting(tr('상대 찾는 중…'), tr('지금은 다들 일하나 봐요. 방을 만들어 친구를 부르는 게 빠를 수도 있어요'), button('btn-secondary', tr('방 만들기'), () => void host()));
      }
    }, 20000);
  }

  async function host() {
    const m = await connect();
    if (!m) return;
    const my = attempt;
    const code = await m.host();
    if (!code || my !== attempt || stage !== 'search') return;
    const url = `${location.origin}${location.pathname}#room=${code}`;
    const share = button('btn-primary', tr('초대 링크 보내기'), () => void (async () => {
      if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
        try {
          await navigator.share({ title: tr('풍선 한 번 더'), text: trf('풍선으로 한판 붙자. 방 코드 {c}', { c: code }), url });
          return;
        } catch (e) { if ((e as Error).name === 'AbortError') return; }
      }
      try {
        await navigator.clipboard.writeText(url);
        share.textContent = tr('링크 복사됨');
      } catch { share.textContent = url; }
    })());
    waiting(tr('친구 기다리는 중'), tr('이 코드를 알려주세요. 이 화면은 켜두고요'), text('p', 'online-code', code), share);
    gtag('online_host');
  }

  async function join(code: string) {
    const m = await connect();
    if (!m) return;
    waiting(trf('방 {c} 들어가는 중…', { c: code }));
    m.join(code);
    gtag('online_join');
  }

  function onMatch(r: Role) {
    role = r;
    game = 0; round = 0; turn = 0;
    log = [];
    money = [DUEL.money, DUEL.money];
    again = oppAgain = oppGone = false;
    lastPeer = lastUpdate = performance.now();
    lastBeat = 0;
    sleptAt = -Infinity;
    hide();
    stage = 'ready';
    hooks.onEnter();
    // 탭이 가려지면 화면 루프가 멈추므로 진행·신호는 타이머로도 돌림
    loop = window.setInterval(update, 200);
    if (role === 'host') beginRound(1, 1, Math.random() < 0.5 ? 0 : 1);
    gtag('online_match');
  }

  // ---------- 판 진행 ----------
  function beginRound(g: number, r: number, f: Side) {
    if (g !== game) {
      log = [];
      money = [DUEL.money, DUEL.money];
      again = oppAgain = false;
    }
    game = g; round = r; first = f; turn = 0;
    sabs = sabsSeen = 0;
    ball = newBall(Math.random);
    turnHold = ball.holdTime;
    stage = 'count';
    until = performance.now() + DUEL.countdown * 1000;
    hooks.onPrepare(ball);
    send();
  }

  function startTurn() {
    stage = 'play';
    turnHold = ball.holdTime;
    turnAt = performance.now();
    until = turnAt + turnLimit(turn) * 1000;
    if (myTurn()) takeOver(ball, Math.random);
    hooks.onTurn(myTurn());
    send();
  }

  /** 상대에게 넘기기. 최소한은 불었고 손을 뗀 상태여야 함 */
  function pass() {
    if (stage !== 'play' || !myTurn() || ball.holding || !quotaMet()) return;
    const won = earnOf(turnHold, ball.holdTime);
    money = earn(money, me(), won);
    turn++;
    hooks.onEarn(won, true);
    startTurn();
  }

  /** 풍선이 터짐 (또는 시간 초과) */
  function popped(loser: Side, timeUp: boolean, paid: number) {
    ball.phase = 'popped';
    ball.holding = false;
    ball.last = { kind: 'popped', popAt: ball.multiplier };
    stage = 'reveal';
    until = performance.now() + REVEAL_TIME;
    hooks.onPop(loser === me(), timeUp, paid);
  }
  function popMine(timeUp: boolean) {
    const cost = popCost(ball.multiplier, money[me()]);
    money = pay(money, me(), cost);
    log = [...log, me()];
    lastTimeUp = timeUp;
    popped(me(), timeUp, cost);
    send();
  }

  function toFinal() {
    stage = 'final';
    hooks.onFinal();
    gtag('online_finish');
  }

  function rematchIfBoth() {
    if (role === 'host' && stage === 'final' && again && oppAgain && !oppGone) {
      beginRound(game + 1, 1, Math.random() < 0.5 ? 0 : 1);
    }
  }

  function update() {
    if (!active()) return;
    const now = performance.now();
    if (now - lastUpdate > 5000) {
      // 내 기기가 잠들었다 깸 → 상대 신호를 다시 받을 시간을 줌
      sleptAt = now;
      lastPeer = Math.max(lastPeer, now - GONE_AFTER + 6000);
    }
    lastUpdate = now;

    if (stage === 'count' && now >= until) startTurn();
    else if (stage === 'play' && myTurn() && now >= until) {
      hooks.onRelease();
      if (quotaMet()) pass();
      else popMine(true);
    } else if (stage === 'reveal' && now >= until) {
      if (isMatchOver(money, log.length)) toFinal();
      else if (role === 'host') beginRound(game, round + 1, log[log.length - 1]);   // 터뜨린 쪽이 먼저
    }
    if (oppGone) return;
    if (now - lastBeat >= (stage === 'play' ? BEAT_PLAY : BEAT)) send();
    if (now - lastPeer > GONE_AFTER) onGone('lost');
  }

  /** 화면 한 프레임만큼 풍선 진행 */
  function step(dt: number): TickEvent[] {
    if (stage !== 'play') return [];
    // 상대 차례면 여기서 터뜨리지 않음: 터졌는지는 상대 기기가 알려줌
    if (!myTurn()) ball.outsideTime = -1;
    const events = tick(ball, dt);
    if (events.some((e) => e.type === 'pop')) popMine(false);
    return events;
  }

  // ---------- 주고받기 ----------
  function send() {
    lastBeat = performance.now();
    const st: DuelState = {
      game, round, turn, first, log, money, ball: packBall(ball), turnHold,
      left: stage === 'play' ? Math.max(0, (until - lastBeat) / 1000) : 0, sabs, again, timeUp: lastTimeUp,
    };
    matcher?.send({ t: 's', v: VERSION, ...st });
  }

  function onMsg(m: Msg) {
    if (!active()) return;
    if (m.t === 'e') {
      const now = performance.now();
      if (typeof m.i === 'number' && m.i in EMOTES && now - rivalEmoteAt > EMOTE_GAP / 2) {
        rivalEmoteAt = now;
        hooks.onEmote(m.i, false);
      }
      return;
    }
    if (m.t !== 's') return;
    if (m.v !== VERSION) {
      send();   // 상대도 버전이 다른 걸 알게
      exit();
      menu('상대와 게임 버전이 달라요. 둘 다 새로고침하고 다시 해보세요');
      return;
    }
    const st = parseState(m);
    if (!st) return;
    lastPeer = performance.now();
    if (role === 'guest' && (st.game > game || (st.game === game && st.round > round))) {
      beginRound(st.game, st.round, st.first);
    }
    if (st.game !== game) return;
    if (st.again) oppAgain = true;
    if (st.round === round && (stage === 'play' || stage === 'count')) syncRound(st);
    rematchIfBoth();
  }

  /** 같은 판에서 온 상대 상태 반영 */
  function syncRound(st: DuelState) {
    if (myTurn()) {
      // 상대는 구경 중: 훼방만 봄
      if (stage === 'play' && st.turn === turn && st.sabs > sabsSeen) {
        ball.rush = DUEL.rush;
        hooks.onSabotaged();
        send();
      }
      sabsSeen = Math.max(sabsSeen, st.sabs);
      return;
    }
    if (st.turn !== turn && st.turn !== turn + 1) return;   // 늦게 온 옛 상태
    const wasBlowing = ball.holding;
    const passed = st.turn === turn + 1;
    applyBall(ball, st.ball, !passed);
    if (st.log.length > log.length) {
      log = st.log;
      const paid = st.money[me()] - money[me()];
      money = st.money;
      if (wasBlowing) hooks.onRivalBlow(false);
      popped(holderOf(first, turn), st.timeUp, paid);
      return;
    }
    if (passed) ball.holding = false;
    if (ball.holding !== wasBlowing) hooks.onRivalBlow(ball.holding);
    if (passed) {
      const won = st.money[other(me())] - money[other(me())];
      money = st.money;
      turn = st.turn;
      hooks.onEarn(won, false);
      startTurn();
    } else if (stage === 'play') {
      turnHold = st.turnHold;
      if (st.left > 0) until = performance.now() + st.left * 1000;
    }
  }

  function onGone(kind: GoneKind | 'lost') {
    if (!active() || oppGone) return;
    if (kind === 'suspect') {   // 중계 서버 한 곳만 끊겼을 수도 있음 → 신호를 조금 더 기다려봄
      lastPeer = Math.min(lastPeer, performance.now() - GONE_AFTER + 6000);
      return;
    }
    // 끊긴 게 상대가 아니라 나일 때
    if (kind === 'lost' && stage !== 'final' && (links === 0 || performance.now() - sleptAt < 30000)) {
      exit();
      menu('연결이 끊겼어요');
      return;
    }
    oppGone = true;
    disconnect();
    if (stage !== 'final') toFinal();
  }

  function exit() {
    disconnect();
    if (!active()) return;
    window.clearInterval(loop);
    stage = 'off';
    hooks.onExit();
  }
  /** 대전 중이면 나가고, 메뉴면 닫기 */
  function close() {
    exit();
    disconnect();
    stage = 'off';
    hide();
  }

  // 탭을 닫으면 상대에게 바로 알리고 대기 표시도 치움
  window.addEventListener('pagehide', () => { if (stage !== 'off') close(); });

  // 초대 링크(#room=1234)로 들어오면 바로 입장
  function joinFromLink() {
    const code = /^#room=(\d{4})$/.exec(location.hash)?.[1];
    if (!code) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (!active()) void join(code);
  }
  window.addEventListener('hashchange', joinFromLink);

  return {
    get stage() { return stage; },
    get active() { return active(); },
    get panelOpen() { return !panel.hidden; },
    get round() { return round; },
    get turn() { return turn; },
    get myMoney() { return money[me()]; },
    get oppMoney() { return money[other(me())]; },
    get myBroke() { return isBrokeIn(money, me()); },
    get oppBroke() { return isBrokeIn(money, other(me())); },
    /** 지금 넘기면 차례인 쪽이 버는 돈, 지금 터지면 물어줄 돈 */
    get turnEarn() { return earnOf(turnHold, ball.holdTime); },
    get turnRisk() { return popCost(ball.multiplier, money[holderOf(first, turn)]); },
    get secondsLeft() { return Math.max(0, Math.ceil((until - performance.now()) / 1000)); },
    get myTurn() { return myTurn(); },
    /** 지금 눌러서 불 수 있는지 */
    get canPump() { return stage === 'play' && myTurn() && unlocked(); },
    get canPass() { return stage === 'play' && myTurn() && !ball.holding && quotaMet(); },
    get quotaMet() { return quotaMet(); },
    /** 넘기기까지 채운 정도 0~1 */
    get quotaRatio() { return Math.min(1, (ball.holdTime - turnHold) / quotaOf(turn)); },
    get sabotagesLeft() { return DUEL.sabotages - sabs; },
    get canSabotage() { return stage === 'play' && !myTurn() && unlocked() && sabs < DUEL.sabotages && ball.rush <= 0; },
    get oppGone() { return oppGone; },
    get again() { return again; },
    get oppAgain() { return oppAgain; },
    open: () => { if (stage === 'off') menu(); },
    close, update, step, pass, joinFromLink,
    /** 불기 시작/멈춤을 상대에게 바로 알림 */
    sync() { if (stage === 'play') send(); },
    sabotage(): boolean {
      if (stage !== 'play' || myTurn() || !unlocked() || sabs >= DUEL.sabotages || ball.rush > 0) return false;
      sabs++;
      ball.rush = DUEL.rush;   // 상대 답이 오기 전에도 바로 보이게
      send();
      return true;
    },
    emote(i: number) {
      const now = performance.now();
      if (!active() || oppGone || now - emoteAt < EMOTE_GAP) return;
      emoteAt = now;
      matcher?.send({ t: 'e', i });
      hooks.onEmote(i, true);
    },
    rematch() {
      if (stage !== 'final' || oppGone || again) return;
      again = true;
      send();
      rematchIfBoth();
    },
  };
}
