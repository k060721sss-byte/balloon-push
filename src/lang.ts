// 언어 선택 (한국어 / English). 5분만 홈과 같은 저장값을 읽는다.
//   localStorage["5bunman.lang"] = "ko" | "en"
//   저장값이 없으면 브라우저 언어(한국어면 ko, 그 외 en). 주소 뒤에 ?lang=en 을 붙이면 그 언어로 열고 저장한다.
// 한국어 원문이 사전의 키라서 번역이 없으면 한국어가 그대로 나온다 (src/lang-en.ts).
import { EN } from './lang-en';

const KEY = '5bunman.lang';
export type Lang = 'ko' | 'en';
const ok = (v: unknown): v is Lang => v === 'ko' || v === 'en';

function pick(): Lang {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (ok(q)) { localStorage.setItem(KEY, q); return q; }
    const v = localStorage.getItem(KEY);
    if (ok(v)) return v;
  } catch { /* 저장소 막힘 */ }
  // 구글·네이버 같은 검색 로봇은 영어 브라우저로 들어온다. 검색 결과에 한국어 제목이 나오게 한국어로 보여준다
  if (/Googlebot|Google-InspectionTool|bingbot|Yeti|Daumoa/i.test(navigator.userAgent)) return 'ko';
  return String(navigator.language || 'ko').toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

export const LANG: Lang = pick();
document.documentElement.lang = LANG;

export const tr = (ko: string): string => (LANG === 'en' && Object.prototype.hasOwnProperty.call(EN, ko) ? EN[ko] : ko);
/** 숫자·이름이 끼는 문구: 원문에 {n} 자리표시자를 쓰고 값은 여기서 채운다 */
export const trf = (ko: string, vars: Record<string, string | number>): string => {
  let s = tr(ko);
  for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k]));
  return s;
};

/** index.html의 고정 글자를 현재 언어로 바꾼다 */
export function applyStaticLang(): void {
  if (LANG !== 'en') return;
  document.title = tr(document.title);
  const m = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (m) m.content = tr(m.content);
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = w.nextNode())) {
    if (n.parentElement?.tagName === 'SCRIPT') continue;
    const key = (n.nodeValue ?? '').trim();
    if (key) n.nodeValue = (n.nodeValue as string).replace(key, () => tr(key));
  }
  document.querySelectorAll('[aria-label]').forEach((e) => e.setAttribute('aria-label', tr(e.getAttribute('aria-label') ?? '')));
}

// 다른 탭(허브)에서 언어를 바꾸면 새로고침해서 새 언어로 다시 그린다
addEventListener('storage', (e) => { if (e.key === KEY && ok(e.newValue) && e.newValue !== LANG) location.reload(); });
