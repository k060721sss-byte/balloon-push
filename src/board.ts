// 풍선 크기 랭킹: 터뜨리지 않고 챙긴 최고 크기(배수)를 Supabase에 올리고 순위를 보여줌. 혼자 하기 기록만.
// 서버 표·함수는 supabase/board.sql.
import { CONFIG } from './game';
import { LANG, tr, trf } from './lang';

// 개발 서버에서는 실제 랭킹에 안 올라가게 ?board=http://localhost:... 를 붙였을 때만 켜짐
const URL_BASE = import.meta.env.DEV
  ? new URLSearchParams(location.search).get('board') ?? ''
  : 'https://ggmfpxghefqoidxmfshr.supabase.co';
const KEY = 'sb_publishable_gz6UzBNDq4B6FNfLDlUsEg_V0ocdHpn'; // 공개돼도 되는 publishable 키
const STORE = 'balloon.board';

export interface Row { rank: number; nick: string; size: number; me?: boolean }
interface Top { top: Row[]; me: Row | null; total: number }
interface Saved { ok: boolean; err?: string }
/** sent: 서버에 올라간 최고 크기 */
interface Me { id: string; secret: string; nick: string; sent: number }

export interface BoardHooks {
  best(): number;
  /** 순위가 올랐을 때 */
  onRankUp(from: number, to: number, passed: string | null): void;
}

const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
  (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

function loadMe(): Me {
  try {
    const m = JSON.parse(localStorage.getItem(STORE) ?? '') as Me;
    if (m.id && m.secret) return { id: m.id, secret: m.secret, nick: m.nick || '', sent: Number(m.sent) || 0 };
  } catch { /* 처음이거나 깨진 값 */ }
  return { id: uuid(), secret: uuid(), nick: '', sent: 0 };
}

/** 같은 사이트의 '누르지 마시오'에서 쓰던 닉네임 */
function otherNick(): string {
  try { return String(JSON.parse(localStorage.getItem('dont-push-board') ?? '').nick || ''); } catch { return ''; }
}

const NICK_A = LANG === 'en' ? ['Puffy', 'Greedy', 'Airy', 'Bouncy', 'Windy', 'Floaty', 'Dizzy', 'Breezy'] : ['숨찬', '욕심많은', '빵빵한', '바람든', '한번만더', '폐활량큰', '겁없는', '둥둥뜬'];
const NICK_B = LANG === 'en' ? ['Otter', 'Panda', 'Duck', 'Goat', 'Toad', 'Whale', 'Mole', 'Llama'] : ['복어', '너구리', '오리', '고래', '수달', '두더지', '펭귄', '햄스터'];
const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)];
const randomNick = () => (pick(NICK_A) + pick(NICK_B)).slice(0, 12);

/** 0.01 단위로 버림. 서버와 같은 값 */
export const cut = (m: number) => Math.min(CONFIG.maxPop, Math.floor(m * 100 + 1e-6) / 100);
const fmtSize = (m: number) => `x ${Number(m).toFixed(2)}`;

const ERR: Record<string, string> = {
  nick: '닉네임은 1~12글자',
  banned: '쓸 수 없는 말이 들어 있어요. 다른 닉네임을 써주세요',
  taken: '이미 있는 닉네임이에요',
};

const h = (tag: string, cls = '', text = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const button = (cls: string, text: string, run: () => void) => {
  const b = h('button', cls, text) as HTMLButtonElement;
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
};

export function createBoard(panel: HTMLElement, hooks: BoardHooks) {
  const on = !!URL_BASE;
  const me = loadMe();
  let rank = 0;
  let editing = false;
  let openId = 0;

  const persist = () => { try { localStorage.setItem(STORE, JSON.stringify(me)); } catch { /* 저장소 막힘 */ } };

  async function call<T>(fn: string, body: object): Promise<T | null> {
    try {
      const r = await fetch(`${URL_BASE}/rest/v1/rpc/${fn}`, {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout?.(10000),
        headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return r.ok ? await r.json() as T : null;
    } catch { return null; }
  }

  async function save(nick: string): Promise<Saved | null> {
    const size = cut(Math.max(hooks.best(), me.sent));
    const r = await call<Saved>('balloon_save', { p_id: me.id, p_secret: me.secret, p_nick: nick, p_size: size });
    if (r?.ok) { me.nick = nick; me.sent = Math.max(me.sent, size); persist(); }
    return r;
  }

  async function top(): Promise<Top | null> {
    const d = await call<Top>('balloon_top', { p_id: me.id });
    if (d) rank = d.me?.rank ?? 0;
    return d;
  }

  /** 새 최고 기록이면 올리고, 순위가 올랐으면 알림. 닉네임이 없으면 아무것도 안 보냄 */
  async function submit() {
    if (!on || !me.nick || cut(hooks.best()) <= me.sent) return;
    const before = rank;
    if (!(await save(me.nick))?.ok) return; // 실패하면 다음 챙길 때나 다음 접속 때 다시
    const d = await top();
    if (d && before && rank && rank < before) hooks.onRankUp(before, rank, d.top.find((r) => r.rank === rank + 1)?.nick ?? null);
  }

  // ---------- 화면 ----------
  function balloon(size: number, biggest: number) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 40 54');
    svg.innerHTML = '<path class="string" d="M20 46 q3 4 0 8"/><polygon class="knot" points="17,42 23,42 20,47"/><ellipse class="body" cx="20" cy="22" rx="19" ry="21"/><ellipse class="shine" cx="12" cy="13" rx="2.5" ry="5" transform="rotate(35 12 13)" opacity=".35"/>';
    svg.style.width = `${Math.round(28 + 44 * Math.sqrt(size / biggest))}px`;
    return svg;
  }

  function podium(rows: Row[]) {
    const box = h('div', 'pod');
    for (const i of [1, 0, 2]) {
      const r = rows[i];
      const c = h('div', `pod-spot${r?.me ? ' me' : ''}`);
      if (r) c.append(balloon(r.size, rows[0].size), h('b', 'pod-nick', r.nick), h('span', 'pod-size', fmtSize(r.size)));
      else c.append(h('span', 'pod-nick empty', tr('비어 있음')));
      c.append(h('div', `pod-step p${i + 1}`, String(i + 1)));
      box.append(c);
    }
    return box;
  }

  function line(r: Row, mine = r.me) {
    const li = h('li', mine ? 'me' : '');
    li.append(h('span', 'rk', String(r.rank)), h('span', 'nk', r.nick), h('span', 'sz', fmtSize(r.size)));
    return li;
  }

  function nickForm() {
    const form = h('form', 'board-form') as HTMLFormElement;
    const row = h('div', 'online-join');
    const input = h('input') as HTMLInputElement;
    input.maxLength = 12;
    input.autocomplete = 'off';
    input.value = (me.nick || otherNick() || randomNick()).slice(0, 12);
    input.setAttribute('aria-label', tr('닉네임'));
    const dice = button('btn board-dice', '🎲', () => { input.value = randomNick(); });
    dice.setAttribute('aria-label', tr('다른 닉네임 추천'));
    const go = h('button', 'btn btn-primary', tr(me.nick ? '바꾸기' : '올리기')) as HTMLButtonElement;
    go.type = 'submit';
    const err = h('p', 'online-err');
    row.append(input, dice, go);
    form.append(row, err);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      const nick = input.value.replace(/\s+/g, ' ').trim();
      if (!nick) { err.textContent = tr(ERR.nick); return; }
      go.disabled = true;
      err.textContent = '';
      const r = await save(nick);
      go.disabled = false;
      if (r?.ok) { editing = false; if (!panel.hidden) void draw(); return; }
      err.textContent = tr(r?.err && ERR[r.err] ? ERR[r.err] : '지금은 등록이 안 돼요. 잠시 뒤 다시 해보세요');
    });
    return form;
  }

  function mineBox() {
    const best = hooks.best();
    if (cut(Math.max(best, me.sent)) <= 1) return h('p', 'online-desc', tr('터뜨리지 않고 한 번 챙기면 올릴 수 있어요'));
    const box = h('div', 'board-mine');
    if (!me.nick || editing) {
      box.append(h('p', 'online-desc', trf('내 최고 {x}', { x: fmtSize(cut(Math.max(best, me.sent))) })), nickForm());
    } else {
      box.append(button('btn online-ghost', trf('{n} · 닉네임 바꾸기', { n: me.nick }), () => { editing = true; box.replaceWith(mineBox()); }));
    }
    return box;
  }

  async function draw() {
    const id = ++openId;
    const card = h('div', 'online-card board-card');
    const body = h('div', 'board-body');
    body.append(h('p', 'online-desc', tr('불러오는 중…')));
    card.append(h('p', 'online-title', tr('풍선 크기 랭킹')), body, mineBox(), button('btn btn-secondary', tr('닫기'), close));
    panel.replaceChildren(card);
    await submit();
    const d = await top();
    if (id !== openId || panel.hidden) return;
    if (!d) { body.replaceChildren(h('p', 'online-desc', tr('순위를 못 불러왔어요. 잠시 뒤 다시 열어주세요'))); return; }
    const list = h('ol', 'board-list');
    list.append(...d.top.slice(3).map((r) => line(r)));
    if (d.me && !d.top.some((r) => r.me)) list.append(h('li', 'gap', '⋯'), line(d.me, true));
    body.replaceChildren(podium(d.top));
    if (list.childElementCount) body.append(list);
    body.append(h('p', 'board-total', trf('지금까지 {n}명', { n: d.total.toLocaleString('en-US') })));
  }

  function open() {
    if (!on) return;
    editing = false;
    panel.hidden = false;
    void draw();
  }
  function close() { panel.hidden = true; openId++; }

  panel.addEventListener('click', (e) => { if (e.target === panel) close(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) close(); });

  // 지난번에 못 올린 기록이 있으면 올리고, 내 순위를 알아둠
  if (on && me.nick) void submit().then(() => { if (!rank) void top(); });

  /** 계정에서 다른 기기 기록을 받아 왔을 때: 저장된 닉네임·번호를 다시 읽음 */
  function reload() {
    Object.assign(me, loadMe());
    rank = 0;
    if (on && me.nick) void submit().then(() => { if (!rank) void top(); });
    if (!panel.hidden) void draw();
  }

  return {
    on, open, submit, reload,
    get panelOpen() { return !panel.hidden; },
    get rank() { return rank; },
    get nick() { return me.nick; },
  };
}
