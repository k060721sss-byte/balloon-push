// 온라인 매칭: 방 코드 / 아무나 매칭. 공개 MQTT 브로커를 우체국처럼 씀. (What If Wars의 src/net/match.js를 옮긴 것)
//  - 각자 자기 우편함 토픽(p/<내 id>)을 구독하고, 상대 우편함에 JSON을 보냄
//  - 방 코드: room/<코드> 에 방장 id를 남겨둠(retained) → 손님이 읽고 방장 우편함에 join
//    브로커가 retained를 보관해주지 않을 때도 있어서, 손님은 room에 ask를 보내 방장에게 직접 물어봄 → 방장이 id를 다시 보냄
//  - 아무나: lobby 에 기다리는 사람 id를 남겨둠(retained) → 다음 사람이 읽고 join, 응답 없으면 자기가 대기자가 됨
import { createRelay } from './mqtt';

const NS = '5bunman-balloon/v1';
const rid = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('');

export type Msg = Record<string, unknown> & { t: string };
export type Role = 'host' | 'guest';
/** bye: 나가기 누름 / suspect: 브로커 한 곳에서 끊김 (다른 쪽은 살아 있을 수 있음) */
export type GoneKind = 'bye' | 'suspect';

export interface MatcherHooks {
  onMatch(role: Role): void;
  onFail(reason: string): void;
  onMsg(m: Msg): void;
  onGone(kind: GoneKind): void;
  onCount(n: number): void;
}

export interface Matcher {
  random(): void;
  /** 방을 만들고 코드를 돌려줌. 도중에 닫히면 null */
  host(): Promise<string | null>;
  join(code: string): void;
  send(m: Msg): void;
  close(): void;
}

export async function createMatcher(hooks: MatcherHooks): Promise<Matcher> {
  const me = rid(10);
  const client = await createRelay({
    clientId: 'blp-' + me,
    will: { topic: `${NS}/gone/${me}`, payload: '1' },
    onCount: hooks.onCount,
  });
  const inbox = `${NS}/p/${me}`;
  const lobby = `${NS}/lobby`;
  const roomTopic = (code: string) => `${NS}/room/${code}`;
  client.subscribe(inbox);

  let mode: 'random' | 'host' | 'join' | null = null;
  let peer: string | null = null;
  let closed = false;
  let lobbyNow: string | null = null;   // 로비에 지금 남아 있는 대기자 id
  let pending: string | null = null;    // join 보내고 답 기다리는 상대
  let roomCode: string | null = null;
  let roomTaken = false;
  let putRoom: (() => void) | null = null;   // 방 표시 (다시) 남기기
  let joinT = 0, refreshT = 0, resendT = 0, seq = 0;
  const tried = new Set<string>();
  const timers = new Set<number>();
  const later = (ms: number, fn: () => void) => {
    const t = window.setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  };

  const sendTo = (id: string, m: Msg) => client.publish(`${NS}/p/${id}`, JSON.stringify({ ...m, from: me, mid: me + ++seq }));
  // join은 답이 올 때까지 몇 번 더 보냄 (QoS 0이라 드물게 유실)
  function sendJoin(id: string) {
    const m: Msg = { t: 'join', code: roomCode };
    let n = 0;
    window.clearInterval(resendT);
    sendTo(id, m);
    resendT = window.setInterval(() => { if (++n >= 3) window.clearInterval(resendT); else sendTo(id, m); }, 1100);
  }

  /** 매칭용 타이머·표시(로비, 방)를 모두 치움 */
  function stopSearch() {
    timers.forEach((t) => window.clearTimeout(t));
    timers.clear();
    window.clearInterval(refreshT);
    window.clearInterval(resendT);
    if (mode === 'random') {
      if (lobbyNow === me) client.publish(lobby, '', true);
      client.unsubscribe(lobby);
    }
    if (roomCode) {
      if (mode === 'host') client.publish(roomTopic(roomCode), '', true);
      client.unsubscribe(roomTopic(roomCode));
    }
    mode = null;
    putRoom = null;
    roomCode = null;
    pending = null;
  }

  function matchWith(id: string, role: Role) {
    peer = id;
    stopSearch();
    client.subscribe(`${NS}/gone/${id}`);
    hooks.onMatch(role);
  }
  function fail(reason: string) {
    stopSearch();
    hooks.onFail(reason);
  }

  function tryJoin(id: string) {
    if (peer || pending || tried.has(id) || id === me) return;
    tried.add(id);
    pending = id;
    sendJoin(id);
    window.clearTimeout(joinT);
    joinT = later(4500, () => { pending = null; becomeWaiter(); });   // 응답 없음 → 이미 떠난 사람
  }
  function becomeWaiter() {
    if (peer || mode !== 'random' || pending) return;
    if (lobbyNow && lobbyNow !== me && !tried.has(lobbyNow)) { tryJoin(lobbyNow); return; }
    lobbyNow = me;
    client.publish(lobby, JSON.stringify({ id: me }), true);
  }

  const idOf = (msg: string): string | null => {
    try {
      const id: unknown = msg ? JSON.parse(msg).id : null;
      return typeof id === 'string' && /^[a-z0-9]{10}$/.test(id) ? id : null;
    } catch { return null; }
  };

  client.onMessage((topic, msg) => {
    if (closed) return;
    if (topic === lobby) {
      lobbyNow = idOf(msg);
      if (mode === 'random' && lobbyNow) tryJoin(lobbyNow);
      return;
    }
    if (roomCode && topic === roomTopic(roomCode)) {
      if (mode === 'host' && putRoom && msg.startsWith('{"ask"')) { putRoom(); return; }
      const id = idOf(msg);
      if (peer || !id || id === me) return;
      if (mode === 'host') roomTaken = true;
      if (mode === 'join' && !tried.has(id)) {
        tried.add(id);
        sendJoin(id);
        window.clearTimeout(joinT);
        joinT = later(5000, () => fail('방을 찾을 수 없어요'));
      }
      return;
    }
    if (peer && topic === `${NS}/gone/${peer}`) { if (msg) hooks.onGone('suspect'); return; }
    if (topic !== inbox) return;

    let m: Msg & { from: string };
    try { m = JSON.parse(msg); } catch { return; }
    if (!m || typeof m.from !== 'string' || typeof m.t !== 'string') return;

    if (peer) {
      if (m.from !== peer) {
        if (m.t === 'join') sendTo(m.from, { t: 'busy' });
        else if (m.t === 'welcome') sendTo(m.from, { t: 'bye' });
      } else if (m.t === 'join') sendTo(peer, { t: 'welcome' });   // 내 welcome이 유실돼 다시 온 join
      else if (m.t === 'bye') hooks.onGone('bye');
      else if (m.t !== 'welcome') hooks.onMsg(m);
      return;
    }
    if (m.t === 'join') {
      // 서로 동시에 join을 보냈으면 id 작은 쪽이 방장, 다른 사람 답을 기다리는 중이면 거절
      if (mode === 'random' && pending && !(pending === m.from && me < m.from)) {
        if (pending !== m.from) sendTo(m.from, { t: 'busy' });
        return;
      }
      if (!(mode === 'random' || (mode === 'host' && m.code === roomCode))) { sendTo(m.from, { t: 'busy' }); return; }
      sendTo(m.from, { t: 'welcome' });
      matchWith(m.from, 'host');
    } else if (m.t === 'welcome') {
      if ((mode === 'random' || mode === 'join') && tried.has(m.from)) matchWith(m.from, 'guest');
    } else if (m.t === 'busy') {
      if (mode === 'random' && m.from === pending) {
        window.clearTimeout(joinT);
        window.clearInterval(resendT);
        pending = null;
        becomeWaiter();
      } else if (mode === 'join') fail('방이 이미 찼어요');
    }
  });

  return {
    random() {
      mode = 'random';
      client.subscribe(lobby);
      later(1500, becomeWaiter);   // 남아 있던 대기자가 없으면 내가 대기
      // 내 대기 표시가 지워졌으면 다시 남김
      refreshT = window.setInterval(() => { if (lobbyNow !== me) becomeWaiter(); }, 12000);
    },
    async host() {
      mode = 'host';
      for (let i = 0; i < 6; i++) {
        const code = String(1000 + Math.floor(Math.random() * 9000));
        roomCode = code;
        roomTaken = false;
        client.subscribe(roomTopic(code));
        await new Promise<void>((r) => window.setTimeout(r, 900));
        if (closed) return null;
        if (!roomTaken) break;
        client.unsubscribe(roomTopic(code));
        roomCode = null;
      }
      if (!roomCode) { fail('서버에 연결하지 못했어요. 잠시 후 다시 해보세요'); return null; }
      const topic = roomTopic(roomCode);
      putRoom = () => client.publish(topic, JSON.stringify({ id: me }), true);
      putRoom();
      refreshT = window.setInterval(putRoom, 20000);
      return roomCode;
    },
    join(code) {
      mode = 'join';
      roomCode = code;
      client.subscribe(roomTopic(code));
      const ask = () => { if (!tried.size) client.publish(roomTopic(code), JSON.stringify({ ask: me })); };
      ask();
      refreshT = window.setInterval(ask, 1000);
      later(7000, () => { if (!tried.size) fail('방을 찾을 수 없어요'); });
    },
    send(m) { if (peer) sendTo(peer, m); },
    close() {
      if (closed) return;
      if (peer) sendTo(peer, { t: 'bye' });
      stopSearch();
      closed = true;
      window.setTimeout(() => client.end(), 150);
    },
  };
}
