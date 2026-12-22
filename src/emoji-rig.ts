// 살아있는 이모지: 코드로 그린 얼굴·손 (반지름 100 기준 좌표). 홍보 숏폼에 쓴 리그를 옮긴 것.
// 그리기만 담당. 언제 어떤 표정인지는 emote-fx.ts.
type Ctx = CanvasRenderingContext2D;
const D2R = Math.PI / 180;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t,
  cl = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
/** a~b 사이에서 0→1로 부드럽게 */
export const ss = (a: number, b: number, x: number) => {
  x = cl((x - a) / (b - a));
  return x * x * (3 - 2 * x);
};
/** 살짝 넘쳤다 돌아오는 0→1 */
export const back = (x: number, s = 1.9) => {
  x = cl(x) - 1;
  return x * x * ((s + 1) * x + s) + 1;
};
const BR = '#5a2f0e';
export type Kind = 'laugh' | 'scream' | 'yawn' | 'clap';
const DEF = {
  yaw: 0,
  pitch: 0,
  roll: 0,
  sq: 0,
  lidL: 0,
  lidR: 0,
  happy: 0,
  eyeS: 1,
  px: 0,
  py: 0,
  pupil: 1,
  flat: 0,
  brow: 0,
  browA: 0,
  browR: 0,
  squint: 0,
  smirk: 0,
  browOp: 1,
  open: 0.6,
  mw: 46,
  mc: 1,
  mouth: 'laugh' as 'laugh' | 'o' | 'line',
  tongue: 0,
  uv: 0,
  cheek: 0,
  puff: 0,
  tear: 0,
  tearW: 0,
  blush: 0.35,
  blue: 0,
};
export type Pose = Partial<typeof DEF>;
type P = typeof DEF;
function place(c: Ctx, p: P, u: number, v: number, fn: (c: Ctx) => void) {
  const a = (u + p.yaw) * D2R,
    b = (v + p.pitch) * D2R;
  const z = Math.cos(a) * Math.cos(b);
  if (z < 0.05) return;
  c.save();
  c.translate(100 * Math.sin(a) * Math.cos(b), 100 * Math.sin(b));
  c.transform(Math.max(0.15, Math.cos(a)), 0, Math.sin(a) * Math.sin(b) * -0.35, Math.max(0.15, Math.cos(b)), 0, 0);
  fn(c);
  c.restore();
}
function headGrad(c: Ctx) {
  const g = c.createRadialGradient(-28, -42, 8, 0, 4, 112);
  g.addColorStop(0, '#fff08a');
  g.addColorStop(0.32, '#ffdc3f');
  g.addColorStop(0.72, '#ffc020');
  g.addColorStop(1, '#f0880f');
  return g;
}
function eye(c: Ctx, p: P, side: number) {
  const lid = side < 0 ? p.lidL : p.lidR,
    h = p.happy;
  const W = 19 * p.eyeS,
    H = 24 * p.eyeS;
  if (h > 0.5) {
    // 웃느라 꽉 감은 눈
    const k = (h - 0.5) * 2;
    c.strokeStyle = BR;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.lineWidth = 8.5;
    c.beginPath();
    c.moveTo(-20, 9 * k);
    c.quadraticCurveTo(0, -26 * k, 20, 9 * k);
    c.stroke();
    c.lineWidth = 3.2;
    c.globalAlpha *= 0.55 * k;
    c.beginPath();
    c.moveTo(side * 24, -3);
    c.quadraticCurveTo(side * 30, -6, side * 35, -12);
    c.moveTo(side * 25, 4);
    c.quadraticCurveTo(side * 32, 4, side * 37, 1);
    c.stroke();
    return;
  }
  if (p.flat > 0.5) {
    c.fillStyle = BR;
    c.beginPath();
    c.ellipse(0, 0, 10, 14 * (1 - lid * 0.95), 0, 0, 7);
    c.fill();
    return;
  }
  const op = 1 - lid;
  c.save();
  c.beginPath();
  c.ellipse(0, 0, W, H, 0, 0, 7);
  c.clip();
  c.fillStyle = '#fff';
  c.fillRect(-W, -H, 2 * W, 2 * H);
  let g = c.createLinearGradient(0, -H, 0, H);
  g.addColorStop(0, 'rgba(120,70,20,.38)');
  g.addColorStop(0.4, 'rgba(120,70,20,0)');
  c.fillStyle = g;
  c.fillRect(-W, -H, 2 * W, 2 * H);
  const pr = 11.5 * p.pupil * p.eyeS,
    x = p.px * 8,
    y = p.py * 10;
  c.fillStyle = '#3b1d08';
  c.beginPath();
  c.arc(x, y, pr, 0, 7);
  c.fill();
  g = c.createRadialGradient(x, y + pr * 0.4, 0, x, y, pr);
  g.addColorStop(0, 'rgba(170,96,30,.85)');
  g.addColorStop(1, 'rgba(60,30,8,0)');
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, pr, 0, 7);
  c.fill();
  c.fillStyle = '#120700';
  c.beginPath();
  c.arc(x, y, pr * 0.5, 0, 7);
  c.fill();
  c.fillStyle = '#fff';
  c.beginPath();
  c.arc(x - pr * 0.35, y - pr * 0.42, pr * 0.32, 0, 7);
  c.arc(x + pr * 0.4, y + pr * 0.38, pr * 0.14, 0, 7);
  c.fill();
  // 눈꺼풀
  const ly = -H + 2 * H * 0.72 * lid,
    by = H + 6 - (2 * H * 0.28 + 4) * lid - p.squint * (H * 0.7 + 6);
  c.fillStyle = '#ffc62a';
  c.beginPath();
  c.moveTo(-W - 2, -H - 2);
  c.lineTo(W + 2, -H - 2);
  c.lineTo(W + 2, ly);
  c.quadraticCurveTo(0, ly + 9 * (1 - lid) * -1 + 7 * lid, -W - 2, ly);
  c.fill();
  c.beginPath();
  c.moveTo(-W - 2, H + 2);
  c.lineTo(W + 2, H + 2);
  c.lineTo(W + 2, by);
  c.quadraticCurveTo(0, by - 5, -W - 2, by);
  c.fill();
  if (lid > 0.03) {
    c.strokeStyle = BR;
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(-W - 2, ly);
    c.quadraticCurveTo(0, ly + 9 * (1 - lid) * -1 + 7 * lid, W + 2, ly);
    c.stroke();
  }
  c.restore();
  c.strokeStyle = `rgba(120,60,10,${0.55 * (1 - cl((lid - 0.6) / 0.4) * 0.8)})`;
  c.lineWidth = 2.4;
  c.beginPath();
  c.ellipse(0, 0, W, H, 0, 0, 7);
  c.stroke();
}
function mouth(c: Ctx, p: P) {
  const w = p.mw,
    o = p.open;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (p.mouth === 'line' || o < 0.03) {
    c.strokeStyle = BR;
    c.lineWidth = 7;
    c.beginPath();
    c.moveTo(-w * 0.8, -p.mc * 5);
    c.quadraticCurveTo(0, p.mc * 16, w * 0.8, -p.mc * 5 - p.smirk * 13);
    c.stroke();
    return;
  }
  const path = () => {
    c.beginPath();
    if (p.mouth === 'o') {
      const h = w * (0.5 + o * 0.9);
      c.ellipse(0, h * 0.35, w * 0.72 * (1 - 0.12 * o), h, 0, 0, 7);
    } else {
      const top = -12 * p.mc,
        dep = 26 + o * 66;
      c.moveTo(-w, top);
      c.quadraticCurveTo(0, top + 17 * p.mc, w, top);
      c.bezierCurveTo(w * 1.13, top + dep * 0.55, w * 0.62, top + dep, 0, top + dep);
      c.bezierCurveTo(-w * 0.62, top + dep, -w * 1.13, top + dep * 0.55, -w, top);
    }
    c.closePath();
  };
  path();
  c.save();
  c.clip();
  let g = c.createLinearGradient(0, -20, 0, 80);
  g.addColorStop(0, '#3a0708');
  g.addColorStop(1, '#7d1512');
  c.fillStyle = g;
  c.fillRect(-90, -90, 180, 260);
  const bot = p.mouth === 'o' ? w * 0.35 * (0.5 + o * 0.9) + w * (0.5 + o * 0.9) : -12 * p.mc + 26 + o * 66;
  if (p.uv > 0) {
    c.fillStyle = '#a8221d';
    c.beginPath();
    c.ellipse(-26, 14, 30, 30, 0, 0, 7);
    c.ellipse(26, 14, 30, 30, 0, 0, 7);
    c.fill();
    c.fillStyle = '#e8544c';
    c.beginPath();
    c.ellipse(Math.sin(p.uv * 9) * 3, 18, 5.5, 13, Math.sin(p.uv * 9) * 0.25, 0, 7);
    c.fill();
  }
  g = c.createRadialGradient(0, bot - 14, 4, 0, bot, w * 0.95);
  g.addColorStop(0, '#ff8f8c');
  g.addColorStop(1, '#e6424a');
  c.fillStyle = g;
  c.beginPath();
  const ty = bot + 8 - o * 14 + p.tongue * 7;
  c.ellipse(-w * 0.2, ty, w * 0.5, 22 + o * 10, 0.12, 0, 7);
  c.ellipse(w * 0.2, ty, w * 0.5, 22 + o * 10, -0.12, 0, 7);
  c.fill();
  c.strokeStyle = 'rgba(150,20,30,.35)';
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(0, ty - 16 - o * 6);
  c.lineTo(0, bot);
  c.stroke();
  if (p.mouth !== 'o') {
    const top = -12 * p.mc,
      th = 11 + o * 9;
    c.fillStyle = '#fff';
    c.beginPath();
    c.moveTo(-w * 1.1, top - 10);
    c.lineTo(w * 1.1, top - 10);
    c.lineTo(w * 0.93, top + th * 0.75);
    c.quadraticCurveTo(0, top + th + 15 * p.mc, -w * 0.93, top + th * 0.75);
    c.fill();
    c.fillStyle = 'rgba(90,40,20,.13)';
    c.beginPath();
    c.moveTo(-w * 1.1, top - 10);
    c.quadraticCurveTo(0, top + 30 * p.mc - 6, w * 1.1, top - 10);
    c.fill();
    c.strokeStyle = 'rgba(150,110,90,.28)';
    c.lineWidth = 1.4;
    for (let i = -3; i <= 3; i++) {
      const x = i * w * 0.235;
      c.beginPath();
      c.moveTo(x, top - 4);
      c.lineTo(x * 0.97, top + th + 7 * p.mc);
      c.stroke();
    }
  }
  c.restore();
  path();
  c.strokeStyle = 'rgba(122,52,8,.9)';
  c.lineWidth = 4;
  c.stroke();
}
function drop(c: Ctx, x: number, y: number, r: number, a: number) {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  const g = c.createLinearGradient(0, -r * 1.7, 0, r);
  g.addColorStop(0, '#c9f1ff');
  g.addColorStop(0.6, '#4fc3ff');
  g.addColorStop(1, '#1b93ee');
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(0, -r * 1.8);
  c.bezierCurveTo(r * 0.5, -r * 0.9, r, -r * 0.4, r, r * 0.12);
  c.arc(0, r * 0.12, r, 0, Math.PI);
  c.bezierCurveTo(-r, -r * 0.4, -r * 0.5, -r * 0.9, 0, -r * 1.8);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,.75)';
  c.beginPath();
  c.ellipse(-r * 0.35, r * 0.1, r * 0.18, r * 0.36, 0.3, 0, 7);
  c.fill();
  c.restore();
}
export function face(c: Ctx, x: number, y: number, R: number, pose: Pose) {
  const p = { ...DEF, ...pose };
  c.save();
  c.translate(x, y);
  c.scale(R / 100, R / 100);
  c.rotate(p.roll * D2R);
  const s = p.sq;
  c.scale(1 + s * 0.5, 1 - s);
  // 몸통
  c.beginPath();
  if (p.puff > 0) {
    const q = p.puff * 14;
    c.moveTo(0, -100);
    c.bezierCurveTo(56, -100, 100, -56, 102 + q * 0.4, 0);
    c.bezierCurveTo(108 + q, 40, 70 + q * 0.7, 100, 0, 100);
    c.bezierCurveTo(-70 - q * 0.7, 100, -108 - q, 40, -102 - q * 0.4, 0);
    c.bezierCurveTo(-100, -56, -56, -100, 0, -100);
  } else c.arc(0, 0, 100, 0, 7);
  c.fillStyle = headGrad(c);
  c.fill();
  c.save();
  c.clip();
  if (p.blue > 0) {
    const g = c.createLinearGradient(0, -100, 0, 40);
    g.addColorStop(0, `rgba(58,92,235,${0.95 * p.blue})`);
    g.addColorStop(0.55, `rgba(90,130,240,${0.55 * p.blue})`);
    g.addColorStop(1, 'rgba(120,160,240,0)');
    c.fillStyle = g;
    c.fillRect(-120, -120, 240, 240);
  }
  let g = c.createRadialGradient(0, -16, 82, 0, -6, 112);
  g.addColorStop(0, 'rgba(200,80,0,0)');
  g.addColorStop(1, 'rgba(196,72,0,.55)');
  c.fillStyle = g;
  c.fillRect(-130, -130, 260, 260);
  g = c.createRadialGradient(10, 118, 10, 10, 118, 60);
  g.addColorStop(0, 'rgba(255,214,120,.65)');
  g.addColorStop(1, 'rgba(255,200,90,0)');
  c.fillStyle = g;
  c.fillRect(-130, 40, 260, 100);
  for (const sd of [-1, 1]) {
    place(c, p, sd * 46, 18, (c) => {
      const g = c.createRadialGradient(0, 0, 2, 0, 0, 30);
      g.addColorStop(0, `rgba(255,92,52,${p.blush})`);
      g.addColorStop(1, 'rgba(255,92,52,0)');
      c.fillStyle = g;
      c.fillRect(-32, -32, 64, 64);
      if (p.cheek > 0) {
        c.globalAlpha = p.cheek;
        const h = c.createRadialGradient(-4, -10, 1, 0, -2, 24);
        h.addColorStop(0, 'rgba(255,246,170,.95)');
        h.addColorStop(1, 'rgba(255,230,110,0)');
        c.fillStyle = h;
        c.beginPath();
        c.ellipse(0, -4, 24, 17, 0, 0, 7);
        c.fill();
        c.strokeStyle = 'rgba(168,84,8,.5)';
        c.lineWidth = 3;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-sd * 20, 16);
        c.quadraticCurveTo(-sd * 24, 0, -sd * 12, -12);
        c.stroke();
      }
    });
  }
  c.restore();
  c.save();
  c.globalAlpha = 0.8;
  g = c.createRadialGradient(-38, -64, 0, -38, -64, 34);
  g.addColorStop(0, 'rgba(255,255,255,.95)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.translate(-38, -64);
  c.rotate(-0.55);
  c.scale(1, 0.5);
  c.translate(38, 64);
  c.fillRect(-90, -120, 110, 120);
  c.restore();
  const ey = -15 - p.cheek * 4;
  for (const sd of [-1, 1]) place(c, p, sd * 23, ey, (c) => eye(c, p, sd));
  if (p.browOp > 0)
    for (const sd of [-1, 1])
      place(c, p, sd * 24, -38 - p.brow * 9 - (sd > 0 ? p.browR * 9 : 0), (c) => {
        c.globalAlpha *= p.browOp;
        c.rotate(sd * p.browA * D2R);
        c.strokeStyle = BR;
        c.lineWidth = 7;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-17, 3);
        c.quadraticCurveTo(0, -9, 17, 3);
        c.stroke();
      });
  place(c, p, 0, p.mouth === 'line' ? 30 : p.mouth === 'o' ? 24 : 16, (c) => mouth(c, p));
  if (p.tear > 0)
    for (const sd of [-1, 1])
      place(c, p, sd * 48, 2, (c) => {
        const k = p.tear;
        drop(c, sd * (6 + p.tearW * 3), 8, 16 * k + p.tearW * 2, sd * -(52 - p.tearW * 12) * D2R);
      });
  c.restore();
}
type Finger = [number, number, number, number, number];
// 손: 장갑 없는 이모지 손
function cap(c: Ctx, x1: number, y1: number, x2: number, y2: number, w: number) {
  c.lineCap = 'round';
  c.lineWidth = w + 5;
  c.strokeStyle = '#b9620a';
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
}
function capF(c: Ctx, x1: number, y1: number, x2: number, y2: number, w: number) {
  c.lineCap = 'round';
  c.lineWidth = w;
  c.strokeStyle = '#ffc727';
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
  c.lineWidth = w * 0.32;
  c.strokeStyle = 'rgba(255,240,140,.5)';
  c.beginPath();
  c.moveTo(x1 - w * 0.18, y1);
  c.lineTo(x2 - w * 0.18, y2 + w * 0.05);
  c.stroke();
}
export function hand(c: Ctx, x: number, y: number, s: number, rot: number, kind: 'open' | 'you', flip = 1, curl = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.scale(s * flip, s);
  const palm = (st: number) => {
    c.beginPath();
    c.roundRect(-26, -20, 52, 50, 22);
    if (st) {
      c.lineWidth = 5;
      c.strokeStyle = '#b9620a';
      c.stroke();
    } else {
      const g = c.createLinearGradient(0, -24, 0, 34);
      g.addColorStop(0, '#ffd43c');
      g.addColorStop(1, '#ffb01a');
      c.fillStyle = g;
      c.fill();
    }
  };
  if (kind === 'open') {
    const F: Finger[] = [
        [-19, -14, -25, -50 + curl * 14, 13],
        [-6.5, -18, -8, -60 + curl * 16, 13.5],
        [6.5, -18, 9, -58 + curl * 16, 13.5],
        [19, -13, 25, -47 + curl * 14, 12.5],
      ],
      T: Finger = [-20, 14, -44, -8, 14];
    F.forEach((f) => cap(c, ...f));
    cap(c, ...T);
    palm(1);
    palm(0);
    F.forEach((f) => capF(c, ...f));
    capF(c, ...T);
    c.strokeStyle = 'rgba(185,98,10,.45)';
    c.lineWidth = 2.6;
    c.beginPath();
    c.moveTo(-14, 12);
    c.quadraticCurveTo(-2, 2, 14, 6);
    c.stroke();
  } else {
    // 화면 밖(보는 사람)을 가리키는 손: 검지가 카메라 쪽으로 크게
    for (let i = 0; i < 3; i++) cap(c, -8, 10 + i * 13, 20, 8 + i * 12, 15);
    cap(c, -22, 4, -30, -26, 14);
    palm(1);
    palm(0);
    capF(c, -22, 6, -30, -26, 14);
    for (let i = 0; i < 3; i++) {
      c.lineCap = 'round';
      c.lineWidth = 16;
      c.strokeStyle = '#b9620a';
      c.beginPath();
      c.moveTo(-4, 6 + i * 12.5);
      c.lineTo(17, 5 + i * 12);
      c.stroke();
      c.lineWidth = 11.5;
      c.strokeStyle = ['#ffcf38', '#ffc42a', '#ffb81f'][i];
      c.beginPath();
      c.moveTo(-4, 6 + i * 12.5);
      c.lineTo(17, 5 + i * 12);
      c.stroke();
    }
    cap(c, 6, -10, -1, -15, 27);
    c.lineWidth = 27;
    c.strokeStyle = '#f7ac18';
    c.beginPath();
    c.moveTo(6, -10);
    c.lineTo(-1, -15);
    c.stroke();
    c.fillStyle = '#b9620a';
    c.beginPath();
    c.arc(-6, -19, 20.5, 0, 7);
    c.fill();
    const g = c.createRadialGradient(-12, -27, 2, -6, -19, 19);
    g.addColorStop(0, '#fff3a0');
    g.addColorStop(0.45, '#ffd740');
    g.addColorStop(1, '#ffb41c');
    c.fillStyle = g;
    c.beginPath();
    c.arc(-6, -19, 18, 0, 7);
    c.fill();
  }
  c.restore();
}
// 기본(정지 이모지) 자세
export const POSE: Record<Kind, Pose> = {
  laugh: { happy: 1, open: 0.62, mw: 46, tear: 1, cheek: 0.3, browOp: 0, mc: 1 },
  scream: { blue: 1, eyeS: 1, pupil: 0.45, mouth: 'o', open: 0.65, mw: 25, brow: 0.5, browA: 14, browOp: 0.0, blush: 0 },
  yawn: { happy: 0, lidL: 1, lidR: 1, mouth: 'o', open: 0.45, mw: 26, brow: 0.2, browA: 14 },
  clap: { lidL: 0.5, lidR: 0.5, mouth: 'line', mc: 0.6, smirk: 1, brow: 0.2, browR: 0.7 },
};
/** k: 하품은 손을 입에 댄 정도, 박수는 손바닥이 붙은 정도 */
export function hands(c: Ctx, x: number, y: number, R: number, type: Kind, k = 0) {
  const s = R / 100;
  if (type === 'scream') {
    hand(c, x - 82 * s, y + 48 * s, s * 0.95, 0.32, 'open', -1);
    hand(c, x + 82 * s, y + 48 * s, s * 0.95, -0.32, 'open', 1);
  }
  if (type === 'yawn') hand(c, x + 16 * s, y + (64 - k * 10) * s, s * 0.95, -0.35, 'open', 1, 0.3);
  if (type === 'clap') {
    const d = (1 - k) * 46 + 13;
    hand(c, x - d * s, y + 104 * s, s * 1.0, 0.5 - 0.1 * k, 'open', -1);
    hand(c, x + d * s, y + 104 * s, s * 1.0, -0.5 + 0.1 * k, 'open', 1);
  }
}
