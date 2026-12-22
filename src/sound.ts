// 효과음. 바람·터짐은 Web Audio 합성, 동전·쪼그라듦은 Earshot 음원(버튼 게임과 같은 파일).
import coinUrl from './assets/coin.mp3';
import deflateUrl from './assets/deflate.mp3';
import laughUrl from './assets/emote/laugh.mp3';
import gaspUrl from './assets/emote/gasp.mp3';
import yawnUrl from './assets/emote/yawn.mp3';
import clapUrl from './assets/emote/clap.mp3';
import screamUrl from './assets/emote/scream.mp3';

const MUTE_KEY = 'balloon.muted';

export let muted = (() => {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
})();

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const buffers: Record<string, AudioBuffer> = {};

/** 사용자 입력 안에서 불러야 소리가 남 (브라우저 자동재생 정책) */
export function unlock(): void {
  mediaChannel();
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -6;
    lim.ratio.value = 12;
    lim.connect(ctx.destination);
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(lim);
    void loadFile('coin', coinUrl);
    void loadFile('deflate', deflateUrl);
  }
  if (ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume(); // iOS는 잠금·전화 뒤 'interrupted'가 됨
}

// 아이폰 무음 스위치를 켜도 소리 나게. iOS 16.4+는 audioSession 'playback'이면 미디어 채널로 나감.
// 그보다 옛 iOS만 소리 없는 <audio>를 계속 틀어 같은 효과를 냄 (잠금 화면 재생 위젯이 뜨므로 꼭 필요할 때만).
// 게임 안에서 소리를 끄면 'ambient'로 내려 다른 앱 음악을 끊지 않음.
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let keepAlive: HTMLAudioElement | null = null;

function silentWavUrl(): string {
  const n = 4000; // 0.5초, 8kHz 8bit 모노
  const b = new DataView(new ArrayBuffer(44 + n));
  const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) b.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); b.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 8000, true);
  b.setUint16(32, 1, true); b.setUint16(34, 8, true); w(36, 'data'); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}

function mediaChannel(): void {
  if (!IOS || document.hidden) return;
  const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
  if (session) {
    try { session.type = muted ? 'ambient' : 'playback'; } catch { /* 무시 */ }
    return;
  }
  if (muted) { keepAlive?.pause(); return; }
  if (!keepAlive) {
    keepAlive = new Audio(silentWavUrl());
    keepAlive.loop = true;
    keepAlive.setAttribute('playsinline', '');
    keepAlive.setAttribute('x-webkit-airplay', 'deny');
  }
  if (keepAlive.paused) keepAlive.play().catch(() => { /* 무시 */ });
}

document.addEventListener('visibilitychange', () => { if (document.hidden) keepAlive?.pause(); });

async function loadFile(name: string, url: string) {
  try {
    const res = await fetch(url);
    buffers[name] = await ctx!.decodeAudioData(await res.arrayBuffer());
  } catch { /* 파일 없으면 조용히 */ }
}

export function setMuted(m: boolean): void {
  muted = m;
  try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch { /* 무시 */ }
  if (ctx && master) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.02);
  if (m) stopInflate();
  mediaChannel();
}

function ready(): AudioContext | null {
  return !muted && ctx && master && ctx.state === 'running' ? ctx : null;
}

function noiseBuffer(c: AudioContext, sec: number): AudioBuffer {
  const b = c.createBuffer(1, Math.floor(c.sampleRate * sec), c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function playFile(name: string, vol = 1, rate = 1, delay = 0): AudioBufferSourceNode | null {
  const c = ready();
  const buf = buffers[name];
  if (!c || !buf) return null;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(g).connect(master!);
  src.start(c.currentTime + Math.max(0, delay));
  return src;
}

// ---------- 바람 넣기 (누르는 동안 계속) ----------
let air: { src: AudioBufferSourceNode; filt: BiquadFilterNode; osc: OscillatorNode; gain: GainNode; oscGain: GainNode } | null = null;

export function startInflate(): void {
  const c = ready();
  if (!c || air) return;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c, 1.5);
  src.loop = true;
  const filt = c.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 1.2;
  filt.frequency.value = 500;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0, c.currentTime);
  gain.gain.linearRampToValueAtTime(0.28, c.currentTime + 0.06);
  // 고무가 늘어나는 '끼이—' 소리 (아주 작게)
  const osc = c.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = 160;
  const oscGain = c.createGain();
  oscGain.gain.value = 0;
  src.connect(filt).connect(gain).connect(master!);
  osc.connect(oscGain).connect(master!);
  src.start();
  osc.start();
  air = { src, filt, osc, gain, oscGain };
}

/** 배수·긴장도에 따라 바람 소리 높이를 올림 */
export function updateInflate(m: number, danger: number): void {
  const c = ready();
  if (!c || !air) return;
  const t = c.currentTime;
  const k = 1 - 1 / Math.max(1, m); // 0 → 1
  air.filt.frequency.setTargetAtTime(450 + 1900 * k, t, 0.05);
  air.osc.frequency.setTargetAtTime(150 + 520 * k + danger * 260, t, 0.05);
  air.oscGain.gain.setTargetAtTime(0.025 + danger * 0.07, t, 0.05);
}

export function stopInflate(): void {
  if (!air) return;
  const a = air;
  air = null;
  if (!ctx) return;
  const t = ctx.currentTime;
  a.gain.gain.cancelScheduledValues(t);
  a.gain.gain.setTargetAtTime(0, t, 0.03);
  a.oscGain.gain.cancelScheduledValues(t);
  a.oscGain.gain.setTargetAtTime(0, t, 0.03);
  a.src.stop(t + 0.2);
  a.osc.stop(t + 0.2);
}

// ---------- 터짐 ----------
export function pop(): void {
  stopInflate();
  const c = ready();
  if (!c) return;
  const t = c.currentTime;
  // 날카로운 '팡'
  const n = c.createBufferSource();
  n.buffer = noiseBuffer(c, 0.4);
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 700;
  const ng = c.createGain();
  ng.gain.setValueAtTime(1, t);
  ng.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
  n.connect(hp).connect(ng).connect(master!);
  n.start(t);
  n.stop(t + 0.4);
  // 배에 울리는 '쿵'
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
  const og = c.createGain();
  og.gain.setValueAtTime(0.9, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  o.connect(og).connect(master!);
  o.start(t);
  o.stop(t + 0.3);
}

// ---------- 챙기기·파산·단계 ----------
export function cash(): void {
  playFile('coin', 0.8);
}

export function broke(): void {
  playFile('deflate', 0.9, 0.85);
}

/** 타이밍 모드 단계 상승 '띵' */
export function stageUp(): void {
  const c = ready();
  if (!c) return;
  const t = c.currentTime;
  [660, 990].forEach((f, i) => {
    const o = c.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const g = c.createGain();
    const at = t + i * 0.07;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.08, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.12);
    o.connect(g).connect(master!);
    o.start(at);
    o.stop(at + 0.15);
  });
}

// ---------- 대전 이모지 목소리 ----------
// freesound.org CC0: 웃음 697899, 놀람 180005, 하품 579666, 박수 561020, 비명 219654
const EMOTE_URLS = { laugh: laughUrl, scream: gaspUrl, yawn: yawnUrl, clap: clapUrl, 'scream-big': screamUrl };
export type EmoteVoice = keyof typeof EMOTE_URLS;
let emoteLoading = false;
let voice: AudioBufferSourceNode | null = null;

/** 대전에 들어올 때만 내려받음 */
export function loadEmotes(): void {
  if (emoteLoading || !ctx) return;
  emoteLoading = true;
  for (const [k, url] of Object.entries(EMOTE_URLS)) void loadFile(`emote-${k}`, url);
}

export function stopEmote(): void {
  try { voice?.stop(); } catch { /* 이미 끝남 */ }
  voice = null;
}

/** delay초 뒤 재생. 겹치면 앞의 것을 끊음 */
export function emote(name: EmoteVoice, delay = 0): void {
  stopEmote();
  voice = playFile(`emote-${name}`, 0.8, 1, delay);
}
