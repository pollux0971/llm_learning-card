/**
 * T69(07 phase-6 下半,「問 AI」的畫面)渲染測試的共用零件。測試 agent 寫;開發 worker 不改。
 * 純輔助模組(沒有 vitest / cucumber 相依):`apps/teach-card/src/t69-ask-render.test.ts` 與 `features/steps/teach-card-phase6-screen.steps.ts` 都 import 它
 * (放在 apps/teach-card/src:boundaries 不准 07 import features/,步驟檔 import apps/ 是允許的)。
 * 工單:docs/tickets/T69-teach-ask-panel.md。規格:features/07-teach-card/phase-6.feature、ADR-086。
 *
 * 做法同 t67-load-render.test.ts:`openApp(apps/teach-card, { viewport, ready, initScript })` = 單獨的 vite dev server + 真的側車
 * (跑在 fixture 的暫存複本上,今天釘 2026-09-10)+ headless Chrome,畫面是真的 `App.svelte`。initScript 換掉 `window.fetch`(測試那一邊的事),
 * 攔 `/__review`:
 *   - 每個請求的 method 與 params 記進 `window.__t69.calls`(看「側車收到什麼」:送了幾次 teach.ask、有沒有偷偷送 teach.next / teach.deepen);
 *   - `teach.ask` 與 `teach.ask.poll` 由假的側車回(T68 的側車行為,這裡不碰真的 AI):`teach.ask` 馬上回 `{ asking: true }`;
 *     `teach.ask.poll` 在「還在問」(`setWaiting(true)`)時回 `{ asking: true }`,答完回 `{ ...真的 teach.poll 畫面, ask }`(跟 T68 一樣:接在 TeachView 後面);
 *     一次只准一個 ask、deepen 跑著時問 → 回 bad-request(跟 T68 一樣);換卡的動作(teach.open / next / switch / prereq / back)清掉還在跑的 ask 與沒拿走的結果;
 *   - `holdPolls()` / `releasePolls()`:把「這一個 poll 的回應」攔在路上,放行時才回(模擬「換卡之後才到的舊回答」);
 *   - `deepenMode`:teach.deepen 回「生成中」(不打真的 AI),teach.poll 一直回 generating,直到 `finishDeepen()`;
 *   - console 與 window 錯誤收進 `window.__t69.console`。
 * 其他請求原樣交給真的側車(teach.open / next / switch / prereq 都是真的,卡片是 fixture 的真卡)。
 *
 * 工單沒定 class 名稱(只有 `.ask-panel`),所以量法一律用「字樣、placeholder、按鈕字、計算後樣式、矩形」,不認內部 class:
 *   - 輸入框:`input` 且 placeholder 是「問這張卡…」;送出鈕:字是「問」的按鈕;問答區塊:`.ask-panel`(工單指定);
 *   - 「亮」= 該按鈕(連同它的子孫與 ::before / ::after)的計算後顏色與框線,跟沒亮時不一樣(`signatures`)。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp, type GalleryPage } from '../../../packages/ui-shared/src/hud/render-test-support.js';

export const TEACH_DIR = join(import.meta.dirname, '..');
export const WIDE = { width: 360, height: 480 } as const;
export const SMALL = { width: 360, height: 400 } as const;

/** 工單定案的字樣(顧問 2026-11-25;深入進行中那一行是協調者 -13 補丁 2026-11-27) */
export const TEXT = {
  placeholder: '問這張卡…',
  asking: '問中…',
  provisional: '暫定',
  reviewBasics: 'AI 建議先複習基礎。',
  deepenRunning: '正在產生更深入的卡片,好了再問。',
  unreadable: '這次的回答讀不懂,請再問一次。',
  noModel: '現在沒有可用的 AI,卡片照常能用。',
  budget: '今天的 AI 額度用完了,明天再問。',
  failed: '沒問成,請再問一次。',
} as const;

export interface AskReply {
  answer?: string | undefined;
  provisional?: boolean | undefined;
  suggestion?: 'continue' | 'deepen' | 'back' | 'none' | undefined;
  highlight?: 'next' | 'deepen' | { prereq: string } | null | undefined;
  followups?: string[] | undefined;
  error?: 'unreadable' | 'no-model' | 'budget' | 'failed' | undefined;
  /** 側車自己的訊息(T68 的字樣);畫面要用工單定案的字樣,不是這一句 */
  message?: string | undefined;
}

export const INIT_SCRIPT = String.raw`(() => {
  const orig = window.fetch.bind(window);
  const st = (window.__t69 = {
    calls: [], console: [], replies: [], waiting: false, pending: null, last: null,
    holdGate: null, deepenMode: false, deepenRunning: false, nextRealId: 700000, pollTimes: [], rejectAsk: null, pollError: null, abandon: false, pollErrorAfterHold: null,
  });
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const was = console[level].bind(console);
    console[level] = (...args) => { st.console.push(level + ': ' + args.map(String).join(' ')); was(...args); };
  }
  window.addEventListener('error', (e) => st.console.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', (e) => st.console.push('rejection: ' + String(e.reason)));
  const ok = (id, result) => new Response(JSON.stringify({ v: 1, id, ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
  const fail = (id, kind, message) => new Response(JSON.stringify({ v: 1, id, ok: false, error: { kind, message } }), { status: 200, headers: { 'content-type': 'application/json' } });
  const real = async (method) => {
    st.nextRealId += 1;
    const r = await orig('/__review', { method: 'POST', body: JSON.stringify({ v: 1, id: st.nextRealId, method, params: {} }) });
    return JSON.parse(await r.text());
  };
  const toAsk = (reply) => reply.error
    ? { error: reply.error, message: reply.message ?? '' }
    : { answer: reply.answer ?? '', provisional: reply.provisional === true, suggestion: reply.suggestion ?? 'continue', highlight: reply.highlight ?? null, followups: reply.followups ?? [] };
  const MOVES = new Set(['teach.open', 'teach.next', 'teach.switch', 'teach.prereq', 'teach.back']);
  st.setWaiting = (v) => { st.waiting = v; };
  st.holdPolls = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); st.holdGate = { promise, resolve }; };
  st.releasePolls = () => { const g = st.holdGate; st.holdGate = null; if (g) g.resolve(); };
  st.finishDeepen = () => { st.deepenRunning = false; };
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('/__review')) return orig(input, init);
    const body = JSON.parse(init.body);
    const m = body.method;
    st.calls.push({ method: m, params: body.params, t: Date.now() });
    if (m === 'teach.ask') {
      if (st.rejectAsk) return fail(body.id, st.rejectAsk.kind, st.rejectAsk.message);
      if (st.deepenRunning || st.pending) return fail(body.id, 'bad-request', '這一列不是合法的請求。');
      const reply = st.replies.length > 0 ? st.replies.shift() : { answer: 'DEFAULT-ANSWER', suggestion: 'continue', highlight: 'next', followups: [] };
      st.pending = { reply, question: body.params.question };
      st.last = null;
      return ok(body.id, { asking: true });
    }
    if (m === 'teach.ask.poll') {
      st.pollTimes.push(Date.now());
      if (st.pollError) { const e = st.pollError; st.pollError = null; return fail(body.id, e.kind, e.message); }
      const mine = st.pending ?? st.last;
      const stillWorking = st.pending !== null && st.waiting;
      if (st.holdGate) await st.holdGate.promise;
      if (st.pollErrorAfterHold) { const e = st.pollErrorAfterHold; st.pollErrorAfterHold = null; return fail(body.id, e.kind, e.message); }
      const view = await real('teach.poll');
      if (st.abandon) { st.pending = null; return ok(body.id, { ...view.result, asking: false }); }
      if (!mine) return ok(body.id, view.result);
      if (stillWorking) return ok(body.id, { asking: true });
      if (st.pending === mine) { st.last = mine; st.pending = null; }
      return ok(body.id, { ...view.result, ask: toAsk(mine.reply) });
    }
    if (MOVES.has(m)) { st.pending = null; st.last = null; return orig(input, init); }
    if (m === 'teach.deepen' && st.deepenMode) {
      st.deepenRunning = true; st.pending = null; st.last = null;
      const view = await real('teach.poll');
      return ok(body.id, { ...view.result, generating: true });
    }
    if (m === 'teach.poll' && st.deepenRunning) {
      const view = await real('teach.poll');
      return ok(body.id, { ...view.result, generating: true });
    }
    if (m === 'teach.cancel') st.deepenRunning = false;
    return orig(input, init);
  };
})()`;

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function waitFor(page: GalleryPage, predicate: string, ms = 8000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await page.evaluate<boolean>(`Boolean(${predicate})`)) return true;
    await sleep(60);
  }
  return false;
}
export const pageText = (page: GalleryPage): Promise<string> => page.evaluate<string>('document.body.innerText');

/** 字(去掉空白)是 label 的按鈕 */
export const BUTTON = (label: string): string => `[...document.querySelectorAll('button')].find((b) => b.textContent.replace(/\\s+/g, '') === ${JSON.stringify(label)})`;
export const INPUT = `document.querySelector('input[placeholder=${JSON.stringify(TEXT.placeholder)}]')`;
export const PANEL = `document.querySelector('.ask-panel')`;

export interface Call {
  method: string;
  params: Record<string, unknown>;
  t: number;
}
export const calls = (page: GalleryPage): Promise<Call[]> => page.evaluate<Call[]>('window.__t69.calls.slice()');
export const methods = async (page: GalleryPage): Promise<string[]> => (await calls(page)).map((c) => c.method);
export const askCalls = async (page: GalleryPage): Promise<Call[]> => (await calls(page)).filter((c) => c.method === 'teach.ask');
export const pollCalls = async (page: GalleryPage): Promise<Call[]> => (await calls(page)).filter((c) => c.method === 'teach.ask.poll');
export const consoleLines = (page: GalleryPage): Promise<string[]> => page.evaluate<string[]>('window.__t69.console.filter((l) => !l.includes("[vite]"))');

export async function script(page: GalleryPage, ...replies: AskReply[]): Promise<void> {
  await page.evaluate(`(() => { window.__t69.replies.push(...${JSON.stringify(replies)}); return true; })()`);
}
export const setWaiting = (page: GalleryPage, value: boolean): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.setWaiting(${value}); return true; })()`);
export const holdPolls = (page: GalleryPage): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.holdPolls(); return true; })()`);
export const releasePolls = (page: GalleryPage): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.releasePolls(); return true; })()`);
/** 下一個 teach.ask 被側車拒絕(例如 bad-request);`null` = 恢復正常 */
export const rejectAsk = (page: GalleryPage, error: { kind: string; message: string } | null): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.rejectAsk = ${JSON.stringify(error)}; return true; })()`);
/** 下一個 teach.ask.poll 回錯誤(只一次) */
export const failNextPoll = (page: GalleryPage, error: { kind: string; message: string }): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.pollError = ${JSON.stringify(error)}; return true; })()`);
/** 側車放棄這次問(別的視窗 deepen):之後的輪詢回「沒在問、也沒結果」 */
export const abandonAsk = (page: GalleryPage, value: boolean): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.abandon = ${value}; return true; })()`);
/** 被攔住的那個輪詢放行時回錯誤(晚到的拒絕) */
export const failHeldPoll = (page: GalleryPage, error: { kind: string; message: string }): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.pollErrorAfterHold = ${JSON.stringify(error)}; return true; })()`);
export const deepenMode = (page: GalleryPage): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.deepenMode = true; return true; })()`);
export const finishDeepen = (page: GalleryPage): Promise<boolean> => page.evaluate<boolean>(`(() => { window.__t69.finishDeepen(); return true; })()`);

export async function clickButton(page: GalleryPage, label: string): Promise<void> {
  const ok = await page.evaluate<boolean>(`(() => { const b = ${BUTTON(label)}; if (!b) return false; b.click(); return true; })()`);
  if (!ok) throw new Error(`畫面上找不到字是「${label}」的按鈕;畫面文字:${await pageText(page)}`);
}

/** 把字放進輸入框(真的走 input 事件,Svelte 的綁定才收得到);回有沒有找到輸入框 */
export async function typeInto(page: GalleryPage, text: string): Promise<boolean> {
  return page.evaluate<boolean>(`(() => {
    const el = ${INPUT};
    if (!el) return false;
    el.focus({ preventScroll: true });
    el.select();
    el.value = ${JSON.stringify(text)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
}

/** 打字再按「問」。回 teach.ask 的送出次數 */
export async function ask(page: GalleryPage, text: string): Promise<void> {
  if (!(await typeInto(page, text))) throw new Error(`畫面上找不到輸入框(placeholder「${TEXT.placeholder}」);畫面文字:${await pageText(page)}`);
  await clickButton(page, '問');
}

/** 等問答區塊裡出現某段字 */
export async function waitForPanelText(page: GalleryPage, needle: string, ms = 8000): Promise<boolean> {
  return waitFor(page, `(${PANEL})?.textContent.includes(${JSON.stringify(needle)})`, ms);
}

export interface PanelInfo {
  exists: boolean;
  text: string;
  top: number;
  bottom: number;
  height: number;
  inScrollArea: boolean;
  inDock: boolean;
  buttons: string[];
  tags: string[];
}
export const panelInfo = (page: GalleryPage): Promise<PanelInfo> =>
  page.evaluate<PanelInfo>(`(() => {
    const p = ${PANEL};
    if (!p) return { exists: false, text: '', top: 0, bottom: 0, height: 0, inScrollArea: false, inDock: false, buttons: [], tags: [] };
    const r = p.getBoundingClientRect();
    return {
      exists: true, text: p.textContent, top: r.top, bottom: r.bottom, height: r.height,
      inScrollArea: Boolean(p.closest('.hud-body')), inDock: Boolean(p.closest('.dock')),
      buttons: [...p.querySelectorAll('button')].map((b) => b.textContent.trim()),
      tags: [...p.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()),
    };
  })()`);

export interface CardRegion {
  title: string;
  titleHtml: string;
  bodyHtml: string;
  markersHtml: string;
}
/** 卡片區塊:標題、內文、標示列的 outerHTML(「卡本身一個字不動」) */
export const cardRegion = (page: GalleryPage): Promise<CardRegion> =>
  page.evaluate<CardRegion>(`(() => ({
    title: document.querySelector('h2')?.textContent.trim() ?? '',
    titleHtml: document.querySelector('h2')?.outerHTML ?? '',
    bodyHtml: document.querySelector('.body')?.outerHTML ?? '',
    markersHtml: document.querySelector('.markers')?.outerHTML ?? '',
  }))()`);

/** 每顆按鈕的計算後樣式簽名:按鈕、它的子孫、它們的 ::before / ::after 的顏色、框線、陰影、不透明度 */
export const SIGNATURES = `(() => {
  const PROPS = ['color', 'backgroundColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'outlineColor', 'outlineStyle', 'boxShadow', 'opacity', 'fill', 'stroke', 'textDecorationLine'];
  const sig = (el) => {
    const out = [];
    for (const pseudo of [null, '::before', '::after']) {
      const cs = getComputedStyle(el, pseudo);
      out.push(PROPS.map((k) => cs[k]).join('|'));
    }
    return out.join('~');
  };
  const out = {};
  for (const b of document.querySelectorAll('button')) {
    if (b.closest('.ask-panel')) continue;
    const label = b.textContent.replace(/\\s+/g, '');
    if (label === '問' || label === '取消') continue;
    const parts = [sig(b)];
    for (const d of b.querySelectorAll('*')) parts.push(sig(d));
    out[label] = parts.join('//');
  }
  return out;
})()`;
export const signatures = (page: GalleryPage): Promise<Record<string, string>> => page.evaluate<Record<string, string>>(SIGNATURES);

/** 跟沒亮時比,簽名不一樣的按鈕字 */
export function litButtons(base: Record<string, string>, now: Record<string, string>): string[] {
  return Object.keys(base).filter((k) => k in now && base[k] !== now[k]);
}

export type Rects = Record<string, [number, number, number, number]>;
/** 主按鈕(黏底那一塊)與先備按鈕的矩形;不含「取消」「問」與問答區塊裡的按鈕 */
export const rects = (page: GalleryPage, includeAsk = false): Promise<Rects> =>
  page.evaluate<Rects>(`(() => {
    const out = {};
    for (const b of document.querySelectorAll('button')) {
      if (b.closest('.ask-panel')) continue;
      const label = b.textContent.replace(/\\s+/g, '');
      if ((label === '問' && !${includeAsk}) || label === '取消') continue;
      const r = b.getBoundingClientRect();
      out[label] = [r.x, r.y, r.width, r.height];
    }
    return out;
  })()`);

export function rectDiff(before: Rects, after: Rects, labels?: readonly string[], tolerance = 0.01): string[] {
  const out: string[] = [];
  for (const label of labels ?? Object.keys(before)) {
    const was = before[label];
    const now = after[label];
    if (!was || !now) {
      out.push(`「${label}」前後要都在畫面上`);
      continue;
    }
    if (was.some((v, i) => Math.abs(v - now[i]!) > tolerance)) out.push(`「${label}」動了:前 [${was.map((v) => v.toFixed(2)).join(', ')}] 後 [${now.map((v) => v.toFixed(2)).join(', ')}]`);
  }
  return out;
}

export interface Overflow {
  body: number;
  doc: number;
  scrollTop: number;
  max: number;
}
export const overflow = (page: GalleryPage): Promise<Overflow> =>
  page.evaluate<Overflow>(`(() => {
    const b = document.querySelector('.hud-body');
    return {
      body: b.scrollWidth - b.clientWidth,
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scrollTop: b.scrollTop,
      max: b.scrollHeight - b.clientHeight,
    };
  })()`);
export const scrollTo = (page: GalleryPage, where: 'top' | 'bottom' | number): Promise<boolean> =>
  page.evaluate<boolean>(`(() => { const b = document.querySelector('.hud-body'); b.scrollTop = ${where === 'top' ? 0 : where === 'bottom' ? 'b.scrollHeight' : where}; return true; })()`);

/** 黏底那一塊的底邊離 .hud-body 可見底邊多遠(T50:捲到底要 ≤ 2) */
export const dockGap = (page: GalleryPage): Promise<number> =>
  page.evaluate<number>(`(() => {
    const dock = document.querySelector('.dock');
    const body = document.querySelector('.hud-body');
    return body.getBoundingClientRect().bottom - dock.getBoundingClientRect().bottom;
  })()`);

/** 每顆黏底按鈕的中心點上,最上面的元素是不是按鈕自己(或它的子孫):沒被問答區塊蓋住 */
export const coveredButtons = (page: GalleryPage): Promise<string[]> =>
  page.evaluate<string[]>(`(() => {
    const out = [];
    for (const b of document.querySelectorAll('.dock button')) {
      const r = b.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (!top || !(b === top || b.contains(top))) out.push(b.textContent.trim() + ' 被 ' + (top ? top.tagName + '.' + top.className : 'null') + ' 蓋住');
    }
    return out;
  })()`);

/**
 * 問答區塊與輸入框用到的顏色(文字、背景、框線、外框、陰影)都要是 :root 的 --hud-* 色(算出來的 rgb 一樣,不看透明度)。
 * 回違規清單;空 = 通過。範圍:問答區塊(含子孫)、輸入框、「問」按鈕與它們的 ::before / ::after;
 * 另外加上「亮著的按鈕」(傳進來的字)。
 */
export const paletteProblems = (page: GalleryPage, extraButtons: string[] = []): Promise<string[]> =>
  page.evaluate<string[]>(`(() => {
    const out = [];
    const probe = document.createElement('span');
    document.body.appendChild(probe);
    const rgbOf = (value) => { probe.style.color = ''; probe.style.color = value; const c = getComputedStyle(probe).color; return probe.style.color === '' ? null : c; };
    const names = new Set();
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      const visit = (list) => { for (const rule of list) { if (rule.style) for (const n of rule.style) if (n.startsWith('--hud-')) names.add(n); if (rule.cssRules) visit(rule.cssRules); } };
      visit(rules);
    }
    const root = getComputedStyle(document.documentElement);
    const palette = new Set();
    for (const n of names) {
      const raw = root.getPropertyValue(n).trim();
      if (!raw || !CSS.supports('color', raw)) continue;
      const c = rgbOf(raw);
      if (c) palette.add(c.replace(/,\\s*[\\d.]+\\)$/, ')').replace(/^rgba/, 'rgb').replace(/\\s+/g, ''));
    }
    if (palette.size === 0) out.push('找不到任何 --hud-* 顏色(:root 沒有設計色?)');
    const norm = (c) => c.replace(/,\\s*[\\d.]+\\)$/, ')').replace(/^rgba/, 'rgb').replace(/\\s+/g, '');
    const isClear = (c) => /^rgba\\(\\s*\\d+,\\s*\\d+,\\s*\\d+,\\s*0\\s*\\)$/.test(c) || c === 'transparent';
    const targets = [];
    const panel = ${PANEL};
    if (panel) { targets.push(panel, ...panel.querySelectorAll('*')); }
    const input = ${INPUT};
    if (input) targets.push(input);
    const askBtn = ${BUTTON('問')};
    if (askBtn) { targets.push(askBtn, ...askBtn.querySelectorAll('*')); }
    for (const label of ${JSON.stringify(extraButtons)}) {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.replace(/\\s+/g, '') === label);
      if (b) targets.push(b, ...b.querySelectorAll('*'));
    }
    const describe = (el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '') + '「' + el.textContent.trim().slice(0, 12) + '」';
    const check = (label, value) => { if (!value || isClear(value)) return; if (!palette.has(norm(value))) out.push(label + ' 的顏色 ' + value + ' 不是 --hud-* 的設計色'); };
    for (const el of targets) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo);
        const name = describe(el) + (pseudo ?? '');
        if (pseudo && (cs.content === 'none' || cs.content === 'normal')) continue;
        check(name + ' color', cs.color);
        check(name + ' background', cs.backgroundColor);
        for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
          if (cs['border' + side + 'Style'] !== 'none' && parseFloat(cs['border' + side + 'Width']) > 0) check(name + ' border-' + side.toLowerCase(), cs['border' + side + 'Color']);
        }
        if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) check(name + ' outline', cs.outlineColor);
        if (cs.boxShadow !== 'none') for (const m of cs.boxShadow.matchAll(/rgba?\\([^)]*\\)/g)) check(name + ' box-shadow', m[0]);
      }
      if (el.getAttribute('style') !== null) out.push(describe(el) + ' 有 style 屬性:' + el.getAttribute('style'));
    }
    probe.remove();
    return out;
  })()`);

// ───────────────────────────── 開 app

export interface AskApp {
  page: GalleryPage;
  learningDir: string;
  close(): Promise<void>;
}

export interface OpenAskOpts {
  viewport?: { width: number; height: number };
  /** 把第一張卡(sec-0001)改成很長的卡(40 行清單):內容一定比視窗高,黏底塊一定黏著 */
  tall?: boolean;
  /** 把 sec-0001 的先備改成 sec-0003(沒學過):畫面有一顆先備按鈕「預檢請求」 */
  prereq?: boolean;
}

export function newLearningRoot(before: Set<string>): string {
  const found = readdirSync(tmpdir()).filter((n) => !before.has(n) && n.startsWith('teach-card-') && existsSync(join(tmpdir(), n, 'learning')));
  if (found.length !== 1) throw new Error(`新的暫存根要剛好一個,找到 ${found.length} 個`);
  return join(tmpdir(), found[0]!, 'learning');
}

export async function openAskApp(opts: OpenAskOpts = {}): Promise<AskApp> {
  const before = new Set(readdirSync(tmpdir()));
  const page = await openApp(TEACH_DIR, { viewport: opts.viewport ?? WIDE, ready: '.markers', initScript: INIT_SCRIPT });
  const learningDir = newLearningRoot(before);
  const cardPath = join(learningDir, 'cards/security/sec-0001.md');
  let text = readFileSync(cardPath, 'utf8');
  if (opts.prereq) text = text.replace(/^prereqs: \[.*\]$/m, 'prereqs: [sec-0003]');
  if (opts.tall) {
    const lines = Array.from({ length: 40 }, (_, i) => `- 第 ${i + 1} 行:同源指協定、主機、埠號三者相同。`).join('\n');
    text = text.replace(/\n---\n[\s\S]*$/, `\n---\n${lines}\n`);
  }
  mkdirSync(join(cardPath, '..'), { recursive: true });
  writeFileSync(cardPath, text, 'utf8');
  if (opts.prereq || opts.tall) await page.reset();
  const app: AskApp = { page, learningDir, close: () => page.close() };
  return app;
}

/** 卡片載好、輸入框出現(出現不出現由測試自己判;這裡只等卡片) */
export async function loadCard(page: GalleryPage): Promise<void> {
  await page.reset();
  const ready = await waitFor(page, `document.querySelector('.hud-body') && document.querySelector('.markers') && document.querySelector('h2') && ${BUTTON('下一個')}`, 12_000);
  if (!ready) throw new Error(`卡片沒載好;畫面文字:${await pageText(page)}`);
  await sleep(150);
}
