// 대전 이모지 연출: 이모지가 날아와 확 커지면서 사람처럼 웃고·하품하고·비명 지르고·박수 친다.
//  - emote: 풍선 자리에서만 그림. 바늘과 버튼은 가리지 않아 부는 사람이 불리하지 않음
//  - '동작 줄이기' 설정(윈도우에서 애니메이션을 꺼둔 PC 포함)이면 날아오기·확대·회전 없이 제자리에서 나타남. 표정과 소리는 그대로
//  - takeover: 풍선이 터진 뒤(조작 없는 시간)에만 쓰는 화면 가득 연출
import { type Kind, POSE, type Pose, back, face, hand, hands, lerp, ss } from './emoji-rig';
import { LANG } from './lang';
import * as sound from './sound';

/** 음원의 소리 크기(초당 30칸, 0~9). 입·손이 소리에 맞춰 움직임 */
const LOUD: Partial<Record<Kind, string>> = {
  laugh: '0048400049930000474100166200026620004630000450000',
  clap: '071000070060022910006211500093421003681020170',
};
/** 날아와 커진 뒤 소리가 나기까지, 전체 길이(초) */
const VOICE_AT = 0.38;
const LIFE = 1.9;
const TAKEOVER = 2;

function loud(kind: Kind, t: number): number {
  const s = LOUD[kind];
  if (!s || t < 0) return 0;
  const x = t * 30;
  const at = (i: number) => Number(s[i] ?? 0) / 9;
  return lerp(at(Math.floor(x)), at(Math.floor(x) + 1), x % 1);
}
/** 입이 파르르 떨리지 않게 조금 뭉갠 크기 */
const smooth = (kind: Kind, t: number) => Math.min(1, [-2, -1, 0, 1, 2].reduce((a, i) => a + loud(kind, t + i / 30), 0) / 3);

function draw(c: CanvasRenderingContext2D, kind: Kind, x: number, y: number, R: number, t: number) {
  const v = t - VOICE_AT;
  if (kind === 'laugh') {
    // 멈춘 이모지 → 눈을 뜨고 쳐다봄 → 빵 터짐
    const wake = ss(0.12, 0.2, t);
    if (v < 0) {
      face(c, x, y, R, {
        happy: 1 - wake, open: 0.62 * (1 - wake), mouth: wake > 0.5 ? 'line' : 'laugh', mc: 1 - 1.2 * wake, mw: lerp(46, 24, wake),
        tear: 1 - wake, cheek: 0.3 + 0.4 * wake, browOp: wake, brow: 0.6, puff: ss(0.22, 0.36, t), pupil: 0.9,
      });
      return;
    }
    const e = Math.max(smooth(kind, v), Math.exp(-v * 9));
    face(c, x, y - e * R * 0.06, R, {
      happy: 1, open: 0.34 + 0.6 * e, mw: 47 + 5 * e, mc: 1.1, tear: 1 + 0.12 * Math.sin(t * 23), tearW: 0.4 + 0.7 * e,
      cheek: 0.6 + 0.4 * e, browOp: 1, brow: 0.3 + 0.7 * e, browA: -5, uv: 0.2 + t, tongue: Math.sin(t * 31) * e,
      pitch: -5 - 9 * e, roll: -8 * Math.sin(v * 5), yaw: 10 * Math.sin(v * 3.4), sq: 0.02 - 0.05 * e, blush: 0.35 + 0.3 * e,
    });
    return;
  }
  if (kind === 'yawn') {
    const o = ss(-0.1, 0.25, v) * (1 - ss(0.9, 1.3, v));
    face(c, x, y, R, { ...POSE.yawn, open: 0.2 + 0.75 * o, mw: 24 + 6 * o, brow: 0.2 + 0.9 * o, pitch: -8 * o, sq: -0.05 * o, roll: 5 * Math.sin(t * 2.2), tear: 0.5 * o });
    hands(c, x, y, R, kind, o * 0.6);
    return;
  }
  if (kind === 'clap') {
    const e = loud(kind, v);
    face(c, x, y, R, { ...POSE.clap, roll: 5 * Math.sin(t * 6), brow: 0.2 + 0.4 * e });
    hands(c, x, y + R * 0.06, R, kind, v < 0 ? 0 : e);
    return;
  }
  const e = ss(-0.05, 0.05, v) * (1 - 0.5 * ss(0.8, 1.4, v));
  const jit = Math.sin(t * 70) * 1.4 * e;
  const pose: Pose = { ...POSE.scream, eyeS: 1.05 + 0.25 * e, pupil: 0.45 - 0.05 * e, open: 0.35 + 0.6 * e, mw: 25 + 10 * e, browOp: e, brow: 1.4, roll: jit, sq: -0.06 * e, uv: 0.2 + t };
  face(c, x, y, R, pose);
  hands(c, x + jit, y, R, kind);
}

interface Fly { kind: Kind; mine: boolean; at: number; x0: number; y0: number }
interface Takeover { kind: 'laugh' | 'scream'; at: number }

/** @param area 이모지가 놀 수 있는 자리(풍선 칸) */
export function createEmoteFx(canvas: HTMLCanvasElement, area: HTMLElement) {
  const ctx = canvas.getContext('2d')!;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let flies: Fly[] = [];
  let big: Takeover | null = null;
  let raf = 0, W = 0, H = 0;
  let box = { x: 0, y: 0, w: 0, h: 0 };

  /** 캔버스 해상도 배율. 폰이 버거워하면 낮춤 */
  let quality = 2;
  let slow = 0, last = 0;

  function measure() {
    W = window.innerWidth;
    H = window.innerHeight;
    const r = area.getBoundingClientRect();
    box = { x: r.left, y: r.top, w: r.width, h: r.height };
    // 이모지만 있을 땐 풍선 칸 둘레만 덮음 (그릴 면적이 작을수록 가벼움). 아래쪽은 바늘을 가리지 않게 딱 맞춤
    const top = Math.max(0, box.y - 50);
    const left = Math.max(0, box.x - 24);
    const v = big ? { x: 0, y: 0, w: W, h: H } : { x: left, y: top, w: Math.min(W, box.x + box.w + 24) - left, h: box.y + box.h - top };
    // 화면 가득일 땐 면적이 커서 1.5배까지만
    const scale = Math.min(big ? 1.5 : 2, quality, window.devicePixelRatio || 1);
    canvas.style.left = `${v.x}px`;
    canvas.style.top = `${v.y}px`;
    canvas.style.width = `${v.w}px`;
    canvas.style.height = `${v.h}px`;
    canvas.width = Math.round(v.w * scale);
    canvas.height = Math.round(v.h * scale);
    ctx.setTransform(scale, 0, 0, scale, -v.x * scale, -v.y * scale);
  }
  /** 프레임이 계속 밀리면 해상도를 낮춤 */
  function adapt(now: number) {
    const gap = now - last;
    last = now;
    if (gap > 200) return;
    slow = gap > 24 ? slow + 1 : Math.max(0, slow - 1);
    if (slow < 6 || quality <= 0.75) return;
    slow = 0;
    quality *= 0.7;
    measure();
  }

  function letter(t: string, x: number, y: number, size: number, rot: number, color: string) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.font = `900 ${size}px Pretendard, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(t, 0, 0);
    ctx.restore();
  }
  const HA = LANG === 'en' ? 'HA' : 'ㅋ';

  function drawFly(f: Fly, now: number) {
    const t = Math.max(0, (now - f.at) / 1000);
    const handy = f.kind !== 'laugh';
    const R = Math.min(box.w * 0.36, box.h * (handy ? 0.33 : 0.4));
    const x1 = box.x + box.w * (f.mine ? 0.42 : 0.58);
    const y1 = box.y + box.h * (handy ? 0.42 : 0.5);
    const k = calm.matches ? 1 : Math.min(1, t / 0.26);
    const out = ss(LIFE - 0.22, LIFE, t);
    const x = lerp(f.x0, x1, ss(0, 1, k));
    const y = lerp(f.y0, y1, ss(0, 1, k)) - Math.sin(k * Math.PI) * 40;
    const size = R * lerp(0.16, 1, back(k)) * (calm.matches ? 1 : 1 - out);
    if (size < 1) return;
    canvas.style.opacity = String(calm.matches ? Math.min(ss(0, 0.2, t), 1 - out) : 1);
    if (f.kind === 'laugh') {
      for (let i = 0; i < 6; i++) {
        const q = t - VOICE_AT - i * 0.17;
        if (q <= 0 || q > 0.8 || out > 0) continue;
        const side = i % 2 ? 1 : -1;
        ctx.globalAlpha = 1 - ss(0.45, 0.8, q);
        letter(HA, x1 + side * R * (0.95 + 0.25 * q), y1 - R * (0.35 + 0.8 * q), R * 0.34 * back(Math.min(1, q / 0.15)), side * 0.25, '#e5332a');
        ctx.globalAlpha = 1;
      }
    }
    draw(ctx, f.kind, x, y, size, t);
  }

  function drawBig(b: Takeover, now: number) {
    const t = (now - b.at) / 1000;
    const cx = W / 2, cy = H * 0.48;
    const full = Math.hypot(W, H) * 0.56;
    const shown = ss(0, 0.22, t) * (1 - ss(TAKEOVER - 0.24, TAKEOVER, t));
    const r = calm.matches ? full : full * shown;
    canvas.style.opacity = String(calm.matches ? shown : 1);
    if (r < 1) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 7);
    ctx.clip();
    ctx.fillStyle = b.kind === 'laugh' ? '#e5332a' : '#3a35c0';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.1)';
    for (let i = 0; i < 12; i++) {
      const a = (calm.matches ? 0 : t * 0.5) + (i * Math.PI) / 6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, full, a, a + Math.PI / 12);
      ctx.fill();
    }
    const R = Math.min(W * 0.36, H * 0.27);
    const v = t - VOICE_AT;
    if (b.kind === 'laugh') {
      for (let i = 0; i < 12; i++) {
        const q = v - i * 0.07;
        if (q <= 0) continue;
        const a = i * 2.4;
        const d = R * (1.25 + 0.22 * (i % 3));
        letter(HA, cx + Math.cos(a) * d * 0.95, cy + Math.sin(a) * d * 1.25, R * (0.36 + 0.12 * (i % 3)) * back(Math.min(1, q / 0.14)), Math.sin(i * 5 + t * 6) * 0.3, '#fff');
      }
    } else if (v > 0) {
      const s = back(Math.min(1, v / 0.14));
      const word = LANG === 'en' ? ['NO', 'OO'] : ['으', '악'];
      word.forEach((w, i) => letter(w, cx + (i ? 1 : -1) * R * 0.5, cy - R * 1.45 + Math.sin(t * 50 + i) * 3, R * 0.62 * s, (i ? 1 : -1) * 0.12, '#fff'));
    }
    const zoom = calm.matches ? 1 : lerp(0.5, 1, back(Math.min(1, t / 0.3))) * (1 + 0.06 * ss(0.3, TAKEOVER, t));
    draw(ctx, b.kind, cx, cy, R * zoom, t);
    if (b.kind === 'laugh' && v > 0.15) {
      // 화면 밖의 나를 가리킴
      hand(ctx, cx + R * 0.72, cy + R * (1.75 - 0.75 * back(Math.min(1, (v - 0.15) / 0.2))), (R / 100) * 1.15, 0.12 + 0.08 * Math.sin(t * 14), 'you', -1);
    }
    ctx.restore();
  }

  function frame(now: number) {
    flies = flies.filter((f) => now - f.at < LIFE * 1000);
    if (big && now - big.at >= TAKEOVER * 1000) big = null;
    adapt(now);
    ctx.clearRect(0, 0, W, H);
    for (const f of flies) drawFly(f, now);
    if (big && now >= big.at) drawBig(big, now);
    if (flies.length || big) raf = requestAnimationFrame(frame);
    else stop();
  }
  function run() {
    measure();
    canvas.hidden = false;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    flies = [];
    big = null;
    canvas.hidden = true;
  }
  window.addEventListener('resize', () => { if (raf) measure(); });

  return {
    /** from: 날아오기 시작하는 요소 (보낸 버튼, 상대 이름표) */
    emote(kind: Kind, mine: boolean, from: Element) {
      const now = performance.now();
      const r = from.getBoundingClientRect();
      const same = flies.find((f) => f.mine === mine && f.kind === kind);
      flies = flies.filter((f) => f.mine !== mine);
      // 같은 걸 연타하면 다시 날아오지 않고 그 자리에서 또 웃음
      flies.push({ kind, mine, at: same && now - same.at > 260 ? now - 260 : now, x0: r.left + r.width / 2, y0: r.top + r.height / 2 });
      sound.emote(kind, VOICE_AT - (same ? 0.26 : 0));
      run();
    },
    takeover(kind: 'laugh' | 'scream', delay: number) {
      flies = [];
      big = { kind, at: performance.now() + delay * 1000 };
      sound.emote(kind === 'scream' ? 'scream-big' : kind, delay + VOICE_AT);
      run();
    },
    stop() { stop(); sound.stopEmote(); },
  };
}
