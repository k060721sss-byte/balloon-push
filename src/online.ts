// 온라인 대전 진행: 메뉴 창 → 매칭 → (카운트다운 → 불기 → 결과 공개) 반복 → 최종 결과
//  - 두 사람은 같은 시드로 똑같은 안전지대에서 동시에 분다. 상대 배수는 둘 다 끝날 때까지 숨긴다.
//  - 판을 넘기는 건 방장(host)만. 손님은 방장이 보낸 판 번호·시드를 따라간다.
import { DUEL, type DuelState, type RoundResult, type Score, duelRng, isMatchOver, parseState, scoreOf } from './duel';
import type { Rng } from './game';
import { tr, trf } from './lang';
import { type GoneKind, type Matcher, type Msg, type Role, createMatcher } from './net/match';

/** 규칙이 바뀌어 옛 버전과 못 붙으면 올릴 것 */
const VERSION = 1;
const BEAT = 1000;
const GONE_AFTER = 15000;
const REVEAL_TIME = 3500;

export type Stage = 'off' | 'menu' | 'search' | 'ready' | 'count' | 'play' | 'reveal' | 'final';

export interface OnlineHooks {
  /** 매칭 성공: 혼자 하던 판을 치워두고 대전 화면으로 */
  onEnter(): void;
  onExit(): void;
  /** 새 판 카운트다운 시작 */
  onPrepare(): void;
  onGo(rng: Rng): void;
  /** 시간 끝: 지금 크기로 챙기기 */
  onTimeUp(): void;
  onReveal(mine: RoundResult, theirs: RoundResult): void;
  onFinal(score: Score): void;
}

const gtag = (name: string) => (window as unknown as { gtag?: (...a: unknown[]) => void }).gtag?.('event', name);

export function createOnline(panel: HTMLElement, hooks: OnlineHooks) {
  let stage: Stage = 'off';
  let matcher: Matcher | null = null;
  let role: Role = 'host';
  let links = 0;
  /** 메뉴를 닫거나 새로 시작하면 올라감. 늦게 끝난 연결을 버리는 용도 */
  let attempt = 0;

  let game = 0, round = 0, seed = 0;
  let mine: RoundResult[] = [], theirs: RoundResult[] = [];
  let blowing = false, oppBlowing = false;
  let again = false, oppAgain = false;
  /** 상대가 나감: 최종 화면에서 한 판 더 못 함 */
  let oppGone = false;
  /** 현재 단계가 끝나는 시각 */
  let until = 0;
  let lastPeer = 0, lastBeat = 0, lastUpdate = 0, sleptAt = -Infinity;
  let loop = 0;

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
      text('p', 'online-desc', trf('같은 칸에서 동시에 붑니다. 더 크게 불고 챙기면 1점, 터지면 0점. 먼저 {n}점.', { n: DUEL.winScore })),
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
    game = 0; round = 0; seed = 0;
    mine = []; theirs = [];
    again = oppAgain = oppGone = false;
    blowing = oppBlowing = false;
    lastPeer = lastUpdate = performance.now();
    lastBeat = 0;
    sleptAt = -Infinity;
    hide();
    stage = 'ready';
    hooks.onEnter();
    // 탭이 가려지면 화면 루프가 멈추므로 진행·신호는 타이머로도 돌림
    loop = window.setInterval(update, 200);
    if (role === 'host') beginRound(1, 1, crypto.getRandomValues(new Uint32Array(1))[0]);
    gtag('online_match');
  }

  // ---------- 판 진행 ----------
  function beginRound(g: number, r: number, sd: number) {
    if (g !== game) {
      mine = []; theirs = [];
      again = oppAgain = false;
    }
    game = g; round = r; seed = sd;
    blowing = oppBlowing = false;
    stage = 'count';
    until = performance.now() + DUEL.countdown * 1000;
    hooks.onPrepare();
    send();
  }

  /** 내 판이 끝남 (챙김·터짐) */
  function finish(res: RoundResult) {
    if (stage !== 'play' || mine.length >= round) return;
    mine.push(res);
    blowing = false;
    send();
    checkReveal();
  }

  function checkReveal() {
    if (stage !== 'play' || mine.length < round || theirs.length < round) return;
    stage = 'reveal';
    until = performance.now() + REVEAL_TIME;
    hooks.onReveal(mine[round - 1], theirs[round - 1]);
  }

  function toFinal() {
    stage = 'final';
    hooks.onFinal(scoreOf(mine, theirs));
    gtag('online_finish');
  }

  function rematchIfBoth() {
    if (role === 'host' && stage === 'final' && again && oppAgain && !oppGone) {
      beginRound(game + 1, 1, crypto.getRandomValues(new Uint32Array(1))[0]);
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

    if (stage === 'count' && now >= until) {
      stage = 'play';
      until = now + DUEL.roundTime * 1000;
      hooks.onGo(duelRng(seed, round));
    } else if (stage === 'play' && now >= until && mine.length < round) {
      hooks.onTimeUp();
    } else if (stage === 'reveal' && now >= until) {
      if (isMatchOver(scoreOf(mine, theirs), round)) toFinal();
      else if (role === 'host') beginRound(game, round + 1, seed);
    }
    if (oppGone) return;
    if (now - lastBeat >= BEAT) send();
    if (now - lastPeer > GONE_AFTER) onGone('lost');
  }

  // ---------- 주고받기 ----------
  function send() {
    lastBeat = performance.now();
    const st: DuelState = { game, round, seed, log: mine, blowing, again };
    matcher?.send({ t: 's', v: VERSION, ...st });
  }

  function onMsg(m: Msg) {
    if (m.t !== 's' || !active()) return;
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
      beginRound(st.game, st.round, st.seed);
    }
    if (st.game !== game) return;
    if (st.log.length > theirs.length) theirs = st.log;
    if (st.round === round) oppBlowing = st.blowing;
    if (st.again) oppAgain = true;
    checkReveal();
    rematchIfBoth();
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
    get score() { return scoreOf(mine, theirs); },
    get secondsLeft() { return Math.max(0, Math.ceil((until - performance.now()) / 1000)); },
    get myDone() { return mine.length >= round; },
    /** 이번 판에서 상대가 끝냈으면 그 결과. 배수는 공개 전엔 보여주지 말 것 */
    get oppResult(): RoundResult | null { return theirs[round - 1] ?? null; },
    get oppBlowing() { return oppBlowing; },
    get oppGone() { return oppGone; },
    get again() { return again; },
    get oppAgain() { return oppAgain; },
    open: () => { if (stage === 'off') menu(); },
    close, update, finish, joinFromLink,
    setBlowing(b: boolean) {
      if (stage !== 'play' || blowing === b) return;
      blowing = b;
      send();
    },
    rematch() {
      if (stage !== 'final' || oppGone || again) return;
      again = true;
      send();
      rematchIfBoth();
    },
  };
}
