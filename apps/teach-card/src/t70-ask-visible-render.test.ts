/**
 * T70 紅測試(工單 docs/tickets/T70-teach-ask-answer-visible.md「紅測試」表 a–h;協調者 -16 轉達,顧問 -a4 對 T69 @manual 的裁決)。
 * 問題:人照實際用法(捲到底 → 打字 → 按「問」)問了之後,答案槽長在輸入列下面、整個落在不透明的黏底塊後面,看不到。
 * 規則(工單「範圍」):
 *   a / b  答案出現、四種錯誤字樣出現的那一刻,答案槽整個落在「可捲區頂(.hud-body 上緣)~ 黏底塊(.dock)上緣」之間。
 *          六級縮放 × 視窗 360×400 與 360×480 × 長卡與短卡。「問中…」出現時同樣(a2:槽與「問中…」那行字都要看得到)。
 *   c      按鈕列 y 位移仍 0(量法照 T69:同一個捲動位置比;捲到底的小數位移容差 1 px,不放寬)。
 *   d      使用者自己捲走之後,同一次回答的第二次、第三次輪詢不再把畫面捲回來(只在狀態轉換那刻捲一次)。
 *   e      槽高 = clamp(72px, 40vh, 240px) 的計算值;同一視窗大小下 問中 / 答案 / 錯誤 各狀態槽高相同。
 *   f      槽內內容超出時,下緣有漸層(mask / 偽元素漸層)或 padding:捲到底最後一行離下緣 ≥ 4 px;中途有字被下緣切一半時一定有漸層。
 *   g      深入進行中:輸入框 placeholder 是「問這張卡…」、看得見、disabled;「好了再問」那句不在輸入框裡面,整頁只出現一次。
 *   h      不退步:T46–T50、T67、T69 既有測試原樣綠(在既有測試檔跑,不在這裡)。
 * 「槽」= `.ask-panel` 的外層 `.answer-slot`(沒有外層就是 `.ask-panel` 自己);問中時只有外層也算(工單沒要求問中時一定有 `.ask-panel`)。
 * 量的是真 Chrome 算出來的矩形(getBoundingClientRect)與計算後樣式,不看原始碼字串。做法同 t69-*-render.test.ts(假側車在 t69-render-support.ts)。
 * 出現的「那一刻」= 答案字樣出現後等兩個 animation frame(不收平滑捲動:要立刻到位)。測試 agent 寫;開發 worker 不改。
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  BUTTON,
  INPUT,
  SMALL,
  TEXT,
  WIDE,
  ask,
  clickButton,
  consoleLines,
  deepenMode,
  finishDeepen,
  loadCard,
  openAskApp,
  pageText,
  pollCalls,
  rectDiff,
  rects,
  scrollTo,
  script,
  setWaiting,
  sleep,
  waitFor,
  type AskApp,
  type AskReply,
} from './t69-render-support.js';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
const VIEWPORTS = [
  ['360×400', SMALL],
  ['360×480', WIDE],
] as const;
const MAIN = ['下一個', '換類別', '深入這個', '問'] as const;

const SIDECAR_MESSAGES = {
  unreadable: '這次的回答看不懂,可以再問一次。',
  'no-model': '現在連不上雲端,也沒有可用的本機模型,沒辦法回答。可以先繼續讀。',
  budget: '今天問 AI 的額度已經用完了,明天再問。可以先繼續讀。',
  failed: '這次沒有問成功,可以再問一次。',
} as const;
const ERRORS = [
  ['unreadable', TEXT.unreadable],
  ['no-model', TEXT.noModel],
  ['budget', TEXT.budget],
  ['failed', TEXT.failed],
] as const;

const SHORT_ANSWER: AskReply = { answer: '因為清單已經排好了,看中間那一個就知道目標在左半還是右半。\n所以每次可以丟掉一半。', suggestion: 'continue', highlight: null, followups: ['沒排好會怎樣?', '最多要幾步?'] };
const LONG_ANSWER: AskReply = { answer: Array.from({ length: 60 }, (_, i) => `回答第 ${i + 1} 行:同源政策是瀏覽器的安全機制。`).join('\n'), suggestion: 'continue', highlight: null, followups: [] };

const apps: AskApp[] = [];
afterAll(async () => {
  for (const app of apps.splice(0)) await app.close().catch(() => undefined);
});
async function open(opts: Parameters<typeof openAskApp>[0]): Promise<AskApp> {
  const app = await openAskApp(opts);
  apps.push(app);
  return app;
}
const setZoom = (page: AskApp['page'], level: number): Promise<boolean> => page.evaluate<boolean>(`(() => { localStorage.setItem('lc-teach-zoom', ${JSON.stringify(String(level))}); return true; })()`);
const frames = (page: AskApp['page']): Promise<boolean> => page.evaluate<boolean>(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
/** 視窗拿到焦點:側車重拿今日負擔、畫面重拉一次(同一個問答狀態、畫面資料換新) */
const refocus = async (page: AskApp['page'], times = 3): Promise<void> => {
  for (let i = 0; i < times; i += 1) {
    await page.evaluate<boolean>(`(() => { window.dispatchEvent(new Event('focus')); return true; })()`);
    await sleep(300);
  }
};
const has = (page: AskApp['page'], text: string, ms = 10_000): Promise<boolean> => waitFor(page, `document.body.innerText.includes(${JSON.stringify(text)})`, ms);

// ───────────────────────────── 量測(都在頁面裡算,回數字)

const SLOT_JS = `(() => {
  const p = document.querySelector('.ask-panel');
  return p ? (p.closest('.answer-slot') || p) : document.querySelector('.answer-slot');
})()`;

interface SlotFacts {
  found: boolean;
  top: number;
  bottom: number;
  height: number;
  bodyTop: number;
  dockTop: number;
  scrollTop: number;
}
const slotFacts = (page: AskApp['page']): Promise<SlotFacts> =>
  page.evaluate<SlotFacts>(`(() => {
    const slot = ${SLOT_JS};
    const body = document.querySelector('.hud-body');
    const dock = document.querySelector('.dock');
    if (!slot || !body || !dock) return { found: false, top: 0, bottom: 0, height: 0, bodyTop: 0, dockTop: 0, scrollTop: 0 };
    const r = slot.getBoundingClientRect();
    return { found: true, top: r.top, bottom: r.bottom, height: r.height, bodyTop: body.getBoundingClientRect().top, dockTop: dock.getBoundingClientRect().top, scrollTop: body.scrollTop };
  })()`);

/** 頁面上某句字(第一個含它的文字節點)的矩形;找不到回 null */
const textRect = (page: AskApp['page'], needle: string): Promise<{ top: number; bottom: number; left: number; right: number } | null> =>
  page.evaluate<{ top: number; bottom: number; left: number; right: number } | null>(`(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const at = n.textContent.indexOf(${JSON.stringify(needle)});
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(n, at);
      range.setEnd(n, at + ${JSON.stringify(needle)}.length);
      const r = range.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    }
    return null;
  })()`);

function notVisible(facts: SlotFacts, tag: string): string[] {
  if (!facts.found) return [`${tag}:找不到答案槽(.ask-panel / .answer-slot)`];
  const out: string[] = [];
  const tol = 1;
  if (facts.top < facts.bodyTop - tol) out.push(`${tag}:槽上緣 ${facts.top.toFixed(1)} 在可捲區上緣 ${facts.bodyTop.toFixed(1)} 之上(被捲出去)`);
  if (facts.bottom > facts.dockTop + tol) out.push(`${tag}:槽下緣 ${facts.bottom.toFixed(1)} 落在黏底塊上緣 ${facts.dockTop.toFixed(1)} 之下(被黏底塊蓋住 ${(facts.bottom - facts.dockTop).toFixed(1)} px)`);
  return out;
}

/** 照人的用法:捲到底、打字、按「問」。回到「問中…」出現為止(側車一直回「還在算」)。 */
async function sendAndWait(app: AskApp, question: string, reply: AskReply): Promise<void> {
  await scrollTo(app.page, 'bottom');
  await script(app.page, reply);
  await setWaiting(app.page, true);
  await ask(app.page, question);
  expect(await has(app.page, TEXT.asking), `送出後要顯示「${TEXT.asking}」;畫面文字:${await pageText(app.page)}`).toBe(true);
  await frames(app.page);
}
async function release(app: AskApp, needle: string): Promise<void> {
  await setWaiting(app.page, false);
  expect(await has(app.page, needle), `要出現「${needle}」;畫面文字:${(await pageText(app.page)).slice(0, 300)}`).toBe(true);
  await frames(app.page);
}

// ───────────────────────────── a / a2 / b:出現的那一刻看得到

for (const [vname, viewport] of VIEWPORTS) {
  for (const [cname, tall] of [['長卡', true], ['短卡', false]] as const) {
    describe(`T70 a/b 答案、問中、錯誤字樣出現就看得到(${vname}、${cname})`, () => {
      let app: AskApp | undefined;
      const get = async (): Promise<AskApp> => (app ??= await open({ viewport, tall }));

      it.each(LEVELS)('縮放 %d:a2 問中 → a 答案;每一刻槽整個在可見區(頂 ~ 黏底塊頂),「問中…」那行字也看得到', async (level) => {
        const a = await get();
        await setZoom(a.page, level);
        await loadCard(a.page);
        await sendAndWait(a, '為什麼可以丟掉一半?', SHORT_ANSWER);
        const problems: string[] = [];
        problems.push(...notVisible(await slotFacts(a.page), `${vname} ${cname} 縮放 ${level}:問中`));
        const note = await textRect(a.page, TEXT.asking);
        const facts = await slotFacts(a.page);
        if (!note) problems.push('「問中…」那行字找不到');
        else if (note.top < facts.bodyTop - 1 || note.bottom > facts.dockTop + 1) problems.push(`「問中…」那行字(${note.top.toFixed(1)}~${note.bottom.toFixed(1)})不在可見區(${facts.bodyTop.toFixed(1)}~${facts.dockTop.toFixed(1)})`);
        await release(a, '因為清單已經排好了');
        problems.push(...notVisible(await slotFacts(a.page), `${vname} ${cname} 縮放 ${level}:答案出現`));
        const note2 = await textRect(a.page, '因為清單已經排好了');
        const facts2 = await slotFacts(a.page);
        if (!note2) problems.push('答案第一行字找不到');
        else if (note2.top < facts2.bodyTop - 1 || note2.bottom > facts2.dockTop + 1) problems.push(`答案第一行字(${note2.top.toFixed(1)}~${note2.bottom.toFixed(1)})不在可見區(${facts2.bodyTop.toFixed(1)}~${facts2.dockTop.toFixed(1)})`);
        expect(problems.join('\n')).toBe('');
      });

      it.each(LEVELS)('縮放 %d:b 四種錯誤字樣各一次,出現就看得到(槽整個在可見區、字也在)', async (level) => {
        const a = await get();
        await setZoom(a.page, level);
        await loadCard(a.page);
        const problems: string[] = [];
        for (const [kind, text] of ERRORS) {
          await sendAndWait(a, `Q-${kind}`, { error: kind, message: SIDECAR_MESSAGES[kind] });
          await release(a, text);
          const facts = await slotFacts(a.page);
          problems.push(...notVisible(facts, `${vname} ${cname} 縮放 ${level}:${kind}`));
          const r = await textRect(a.page, text);
          if (!r) problems.push(`${kind}:錯誤字樣找不到`);
          else if (r.top < facts.bodyTop - 1 || r.bottom > facts.dockTop + 1) problems.push(`${kind}:錯誤字樣(${r.top.toFixed(1)}~${r.bottom.toFixed(1)})不在可見區(${facts.bodyTop.toFixed(1)}~${facts.dockTop.toFixed(1)})`);
        }
        expect(problems.join('\n')).toBe('');
      });
    });
  }
}

// ───────────────────────────── a3:使用者在問中時把內容捲走,答案 / 錯誤字樣出現(狀態轉換)那一刻也要捲到看得到

for (const [vname, viewport] of VIEWPORTS) {
  describe(`T70 a3 問中時使用者捲走,答案與四種錯誤出現的那一刻槽仍整個在可見區(${vname}、長卡)`, () => {
    it('答案:送出(已捲到可見)→ 使用者捲到頂 → 放行答案 → 槽整個在可見區、答案第一行字也在', async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      await sendAndWait(a, 'Q-a3', SHORT_ANSWER);
      await scrollTo(a.page, 'top');
      await frames(a.page);
      expect((await slotFacts(a.page)).scrollTop, '前提:使用者已把內容捲到頂').toBe(0);
      await release(a, '因為清單已經排好了');
      const facts = await slotFacts(a.page);
      const problems = notVisible(facts, `${vname}:捲走後答案出現`);
      const r = await textRect(a.page, '因為清單已經排好了');
      if (!r) problems.push('答案第一行字找不到');
      else if (r.top < facts.bodyTop - 1 || r.bottom > facts.dockTop + 1) problems.push(`答案第一行字(${r.top.toFixed(1)}~${r.bottom.toFixed(1)})不在可見區(${facts.bodyTop.toFixed(1)}~${facts.dockTop.toFixed(1)})`);
      expect(problems.join('\n')).toBe('');
    });

    it.each(ERRORS)('錯誤 %s:送出 → 使用者捲到頂 → 放行 → 槽與錯誤字樣整個在可見區', async (kind, text) => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      await sendAndWait(a, `Q-a3-${kind}`, { error: kind, message: SIDECAR_MESSAGES[kind] });
      await scrollTo(a.page, 'top');
      await frames(a.page);
      expect((await slotFacts(a.page)).scrollTop, '前提:使用者已把內容捲到頂').toBe(0);
      await release(a, text);
      const facts = await slotFacts(a.page);
      const problems = notVisible(facts, `${vname}:捲走後 ${kind} 出現`);
      const r = await textRect(a.page, text);
      if (!r) problems.push(`${kind}:錯誤字樣找不到`);
      else if (r.top < facts.bodyTop - 1 || r.bottom > facts.dockTop + 1) problems.push(`${kind}:錯誤字樣(${r.top.toFixed(1)}~${r.bottom.toFixed(1)})不在可見區(${facts.bodyTop.toFixed(1)}~${facts.dockTop.toFixed(1)})`);
      expect(problems.join('\n')).toBe('');
    });

    it('連續再問:每一次「問中 → 答案或錯誤」使用者都先捲走,出現後槽都在可見區(答案 → 讀不懂 → 答案)', async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      const problems: string[] = [];
      const rounds: [AskReply, string][] = [
        [SHORT_ANSWER, '因為清單已經排好了'],
        [{ error: 'unreadable', message: SIDECAR_MESSAGES.unreadable }, TEXT.unreadable],
        [LONG_ANSWER, '回答第 1 行'],
      ];
      for (const [i, [reply, needle]] of rounds.entries()) {
        await sendAndWait(a, `Q-round-${i}`, reply);
        await scrollTo(a.page, 'top');
        await frames(a.page);
        await release(a, needle);
        problems.push(...notVisible(await slotFacts(a.page), `${vname}:第 ${i + 1} 輪(捲走後)`));
      }
      expect(problems.join('\n')).toBe('');
    });
  });
}

// ───────────────────────────── a4:黏底塊不能長高(防退步:槽要放得進「頂 ~ 黏底塊頂」)

describe('T70 a4 黏底塊高度 ≤ 200 px(防退步:黏底塊吃掉太多可見區,槽就放不下)', () => {
  for (const [vname, viewport] of VIEWPORTS) {
    it(`${vname} 長卡:六級縮放、問答前後(含答案、錯誤)黏底塊高度都 ≤ 200 px`, async () => {
      const a = await open({ viewport, tall: true });
      const heights: string[] = [];
      for (const level of LEVELS) {
        await setZoom(a.page, level);
        await loadCard(a.page);
        const dockH = (): Promise<number> => a.page.evaluate<number>(`document.querySelector('.dock').getBoundingClientRect().height`);
        heights.push(`${level} 前:${(await dockH()).toFixed(1)}`);
        await sendAndWait(a, 'Q', SHORT_ANSWER);
        await release(a, '因為清單已經排好了');
        heights.push(`${level} 答案:${(await dockH()).toFixed(1)}`);
        await script(a.page, { error: 'failed', message: SIDECAR_MESSAGES.failed });
        await ask(a.page, 'Q2');
        expect(await has(a.page, TEXT.failed)).toBe(true);
        heights.push(`${level} 錯誤:${(await dockH()).toFixed(1)}`);
      }
      const over = heights.filter((h) => parseFloat(h.split(':')[1]!) > 200);
      expect(over, `黏底塊高度要 ≤ 200 px;實際:${heights.join('、')}`).toEqual([]);
    });
  }
});

// ───────────────────────────── c:按鈕列 y 位移仍 0

describe('T70 c 為了看得到而捲動內容,黏底塊與按鈕列的位置不動', () => {
  for (const [vname, viewport] of VIEWPORTS) {
    it(`${vname} 長卡:送出後第一幀 → 答案 → 各種錯誤 → 再問,捲到底量按鈕列(下一個、換類別、深入這個、問)矩形差 ≤ 1 px;黏底塊上緣與下緣不動`, async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      await sendAndWait(a, 'Q0', SHORT_ANSWER);
      const dockOf = (): Promise<[number, number]> => a.page.evaluate<[number, number]>(`(() => { const r = document.querySelector('.dock').getBoundingClientRect(); return [r.top, r.bottom]; })()`);
      await scrollTo(a.page, 'bottom');
      const base = await rects(a.page, true);
      const baseDock = await dockOf();
      await release(a, '因為清單已經排好了');
      const steps: [string, AskReply, string][] = [
        ['答案', SHORT_ANSWER, '因為清單已經排好了'],
        ['讀不懂', { error: 'unreadable', message: SIDECAR_MESSAGES.unreadable }, TEXT.unreadable],
        ['再問長答案', LONG_ANSWER, '回答第 60 行'],
        ['沒問成', { error: 'failed', message: SIDECAR_MESSAGES.failed }, TEXT.failed],
      ];
      const problems: string[] = [];
      for (const [name, reply, needle] of steps) {
        await script(a.page, reply);
        await setWaiting(a.page, false);
        await ask(a.page, `Q-${name}`);
        expect(await has(a.page, needle), `${name}:要出現「${needle}」`).toBe(true);
        await frames(a.page);
        await scrollTo(a.page, 'bottom');
        problems.push(...rectDiff(base, await rects(a.page, true), MAIN, 1).map((p) => `${name}:${p}`));
        const d = await dockOf();
        if (Math.abs(d[0] - baseDock[0]) > 1 || Math.abs(d[1] - baseDock[1]) > 1) problems.push(`${name}:黏底塊動了 前 ${baseDock.map((v) => v.toFixed(1)).join('~')} 後 ${d.map((v) => v.toFixed(1)).join('~')}`);
      }
      expect(problems.join('\n')).toBe('');
    });
  }
});

// ───────────────────────────── d:不搶捲動

describe('T70 d 使用者自己捲走之後,同一次回答的後續輪詢不再把畫面捲回來', () => {
  for (const [vname, viewport] of VIEWPORTS) {
    it(`${vname} 長卡:問中時捲到頂 → 之後至少再輪詢 3 次、視窗又拿到焦點 3 次(畫面重拉),捲動位置一直不變;答案出現(狀態轉換)才允許再捲一次`, async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      await sendAndWait(a, 'Q-away', SHORT_ANSWER);
      expect(notVisible(await slotFacts(a.page), `${vname}:問中`).join('\n'), '前提:送出的那一刻(狀態轉換)要捲到讓槽看得到').toBe('');
      await scrollTo(a.page, 'top');
      await frames(a.page);
      const polls = (await pollCalls(a.page)).length;
      expect(await waitFor(a.page, `window.__t69.pollTimes.length >= ${polls + 3}`, 15_000), '至少再輪詢 3 次').toBe(true);
      await refocus(a.page);
      await frames(a.page);
      const top = await a.page.evaluate<number>(`document.querySelector('.hud-body').scrollTop`);
      expect(top, `使用者捲到頂(0)之後,輪詢不能把畫面捲回去;現在 scrollTop = ${top}`).toBe(0);
    });

    it(`${vname} 長卡:答案出現後使用者捲走 → 之後一直不再被捲回來(視窗拿到焦點 3 次、再等 1.2 秒)`, async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      await sendAndWait(a, 'Q-away2', SHORT_ANSWER);
      await release(a, '因為清單已經排好了');
      expect(notVisible(await slotFacts(a.page), `${vname}:答案`).join('\n'), '前提:答案出現那一刻要捲到讓槽看得到').toBe('');
      await scrollTo(a.page, 'top');
      await refocus(a.page);
      await sleep(1200);
      expect(await a.page.evaluate<number>(`document.querySelector('.hud-body').scrollTop`), '答案出現之後不再自動捲').toBe(0);
    });
  }
});

// ───────────────────────────── e:槽高

describe('T70 e 槽高是 clamp(72px, 40vh, 240px) 的計算值,各狀態相同', () => {
  for (const [vname, viewport] of VIEWPORTS) {
    it(`${vname}:問中、答案、錯誤、再問長答案的槽高都等於 clamp 值`, async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      const expected = await a.page.evaluate<number>(`(() => {
        const probe = document.createElement('div');
        probe.style.cssText = 'height: clamp(72px, 40vh, 240px); width: 10px; position: absolute; visibility: hidden';
        (document.querySelector('.hud-body') || document.body).appendChild(probe);
        const h = probe.getBoundingClientRect().height;
        probe.remove();
        return h;
      })()`);
      expect(expected, `前提:clamp 值(視窗 ${viewport.height} 高)`).toBeGreaterThan(70);
      const heights: [string, number][] = [];
      const measure = async (name: string): Promise<void> => {
        heights.push([name, (await slotFacts(a.page)).height]);
      };
      await sendAndWait(a, 'Q1', SHORT_ANSWER);
      await measure('問中');
      await release(a, '因為清單已經排好了');
      await measure('答案');
      await script(a.page, { error: 'budget', message: SIDECAR_MESSAGES.budget });
      await ask(a.page, 'Q2');
      expect(await has(a.page, TEXT.budget)).toBe(true);
      await frames(a.page);
      await measure('錯誤');
      await script(a.page, LONG_ANSWER);
      await ask(a.page, 'Q3');
      expect(await has(a.page, '回答第 60 行')).toBe(true);
      await frames(a.page);
      await measure('長答案');
      const bad = heights.filter(([, h]) => Math.abs(h - expected) > 1).map(([n, h]) => `${n}:${h.toFixed(1)}`);
      expect(bad, `槽高要等於 clamp(72px, 40vh, 240px) = ${expected.toFixed(1)};各狀態實際:${heights.map(([n, h]) => `${n} ${h.toFixed(1)}`).join('、')}`).toEqual([]);
    });
  }
});

describe('T70 e2 槽高的上下限:高視窗頂在 240、矮視窗底在 72', () => {
  const EXTREMES = [
    ['360×700(40vh = 280,上限 240)', { width: 360, height: 700 }, 240],
    ['360×150(40vh = 60,下限 72)', { width: 360, height: 150 }, 72],
  ] as const;
  for (const [vname, viewport, want] of EXTREMES) {
    it(`${vname}:問中、答案、錯誤的槽高都是 ${want} px(也等於 clamp 計算值)`, async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      const expected = await a.page.evaluate<number>(`(() => {
        const probe = document.createElement('div');
        probe.style.cssText = 'height: clamp(72px, 40vh, 240px); width: 10px; position: absolute; visibility: hidden';
        (document.querySelector('.hud-body') || document.body).appendChild(probe);
        const h = probe.getBoundingClientRect().height;
        probe.remove();
        return h;
      })()`);
      expect(expected, `前提:這個視窗的 clamp 計算值要是 ${want}`).toBeCloseTo(want, 0);
      const heights: [string, number][] = [];
      await sendAndWait(a, 'Q1', SHORT_ANSWER);
      heights.push(['問中', (await slotFacts(a.page)).height]);
      await release(a, '因為清單已經排好了');
      heights.push(['答案', (await slotFacts(a.page)).height]);
      await script(a.page, { error: 'failed', message: SIDECAR_MESSAGES.failed });
      await ask(a.page, 'Q2');
      expect(await has(a.page, TEXT.failed)).toBe(true);
      await frames(a.page);
      heights.push(['錯誤', (await slotFacts(a.page)).height]);
      const bad = heights.filter(([, h]) => Math.abs(h - want) > 1).map(([n, h]) => `${n}:${h.toFixed(1)}`);
      expect(bad, `槽高要是 ${want};各狀態實際:${heights.map(([n, h]) => `${n} ${h.toFixed(1)}`).join('、')}`).toEqual([]);
    });
  }
});

// ───────────────────────────── f:槽下緣不切在字中間

describe('T70 f 槽內捲動:下緣有漸層或 padding,不切在字中間', () => {
  for (const [vname, viewport] of VIEWPORTS) {
    it(`${vname}:長答案(60 行)──捲到底時最後一行離槽下緣 ≥ 4 px;槽下緣一定有漸層(mask-image 或偽元素的 linear-gradient),padding 與漸層都要`, async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      await script(a.page, LONG_ANSWER);
      await ask(a.page, '長答案');
      expect(await has(a.page, '回答第 1 行')).toBe(true);
      await frames(a.page);
      const r = await a.page.evaluate<{ found: boolean; gradient: boolean; straddles: number; lastGap: number; scrollable: boolean; detail: string }>(`(() => {
        const slot = ${SLOT_JS};
        if (!slot) return { found: false, gradient: false, straddles: 0, lastGap: 0, scrollable: false, detail: '' };
        const all = [slot, ...slot.querySelectorAll('*')];
        const sc = all.find((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1);
        if (!sc) return { found: true, gradient: false, straddles: 0, lastGap: 0, scrollable: false, detail: '沒有可捲的元素' };
        const hasGrad = (el) => {
          if (!el) return false;
          const cs = getComputedStyle(el);
          if (/gradient/.test(cs.maskImage || '') || /gradient/.test(cs.webkitMaskImage || '')) return true;
          for (const ps of ['::before', '::after']) {
            const p = getComputedStyle(el, ps);
            if (p.content !== 'none' && p.content !== 'normal' && /gradient/.test(p.backgroundImage || '')) return true;
          }
          return false;
        };
        const gradient = [sc, sc.parentElement, slot].some(hasGrad);
        const lineRects = () => {
          const out = [];
          const walker = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (n.textContent.trim() === '') continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) if (r.height > 0) out.push(r);
          }
          return out;
        };
        const edge = () => sc.getBoundingClientRect().bottom - parseFloat(getComputedStyle(sc).borderBottomWidth || '0');
        let straddles = 0;
        const max = sc.scrollHeight - sc.clientHeight;
        for (let top = 0; top <= max; top += 7) {
          sc.scrollTop = top;
          const e = edge();
          for (const r of lineRects()) if (r.top < e - 1 && r.bottom > e + 1) { straddles += 1; break; }
        }
        sc.scrollTop = max;
        const e = edge();
        const rs = lineRects().filter((r) => r.bottom <= e + 40);
        const last = rs.length ? Math.max(...rs.map((r) => r.bottom)) : 0;
        sc.scrollTop = 0;
        return { found: true, gradient, straddles, lastGap: e - last, scrollable: true, detail: sc.className + ' padding-bottom=' + getComputedStyle(sc).paddingBottom };
      })()`);
      expect(r.found, '要有答案槽').toBe(true);
      expect(r.scrollable, `前提:60 行答案要在槽內捲動(${r.detail})`).toBe(true);
      expect(r.lastGap, `捲到底,最後一行離槽下緣 ≥ 4 px(實際 ${r.lastGap.toFixed(1)};${r.detail})`).toBeGreaterThanOrEqual(4);
      expect(r.gradient, `槽下緣要有漸層(mask-image 或偽元素 linear-gradient),padding 與漸層都要(捲動途中有 ${r.straddles} 個位置字被下緣切到一半)`).toBe(true);
    });
  }
});

// ───────────────────────────── g:深入進行中只留一句

describe('T70 g 深入進行中:輸入框回到「問這張卡…」、停用;「好了再問」只出現一次、不在輸入框裡', () => {
  for (const [vname, viewport] of VIEWPORTS) {
    it(`${vname}:placeholder 是「${TEXT.placeholder}」、看得見(不是透明)、輸入框 disabled;「${TEXT.deepenRunning}」整頁一次、文字不壓在輸入框上;結束後消失`, async () => {
      const a = await open({ viewport });
      await loadCard(a.page);
      await deepenMode(a.page);
      await clickButton(a.page, '深入這個');
      expect(await has(a.page, TEXT.deepenRunning), `進入深入狀態要顯示「${TEXT.deepenRunning}」;畫面文字:${await pageText(a.page)}`).toBe(true);
      await frames(a.page);
      const input = await a.page.evaluate<{ found: boolean; disabled: boolean; placeholder: string; placeholderColor: string; box: [number, number, number, number] }>(`(() => {
        const i = ${INPUT};
        if (!i) return { found: false, disabled: false, placeholder: '', placeholderColor: '', box: [0, 0, 0, 0] };
        const r = i.getBoundingClientRect();
        return { found: true, disabled: i.disabled, placeholder: i.placeholder, placeholderColor: getComputedStyle(i, '::placeholder').color, box: [r.left, r.top, r.right, r.bottom] };
      })()`);
      expect(input.found, `深入中輸入框 placeholder 要是「${TEXT.placeholder}」(找不到這樣的輸入框)`).toBe(true);
      expect(input.disabled, '深入中輸入框停用').toBe(true);
      expect(input.placeholder).toBe(TEXT.placeholder);
      expect(input.placeholderColor, 'placeholder 要看得見(不能被藏成透明)').not.toMatch(/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)|transparent/);
      const text = await pageText(a.page);
      expect(text.split(TEXT.deepenRunning).length - 1, `「${TEXT.deepenRunning}」整頁只出現一次`).toBe(1);
      const note = await textRect(a.page, TEXT.deepenRunning);
      expect(note, '要找得到那句字').not.toBeNull();
      const [l, t, r, b] = input.box;
      const overlap = note!.left < r - 1 && note!.right > l + 1 && note!.top < b - 1 && note!.bottom > t + 1;
      expect(overlap, `「${TEXT.deepenRunning}」不能壓在輸入框(${l.toFixed(0)},${t.toFixed(0)})-(${r.toFixed(0)},${b.toFixed(0)})上;字在 (${note!.left.toFixed(0)},${note!.top.toFixed(0)})-(${note!.right.toFixed(0)},${note!.bottom.toFixed(0)})`).toBe(false);
      await finishDeepen(a.page);
      expect(await waitFor(a.page, `!document.body.innerText.includes(${JSON.stringify(TEXT.deepenRunning)})`, 10_000), '深入結束固定字樣要消失').toBe(true);
      expect(await a.page.evaluate<boolean>(`(() => { const i = ${INPUT}; return Boolean(i) && !i.disabled; })()`), '結束後輸入框恢復可用').toBe(true);
      expect(await consoleLines(a.page)).toEqual([]);
    });
  }
});

// 「再問」按鈕在送出後也要能按(不是 T70 新規則,只是避免測試自己卡住)
describe('T70 前提檢查', () => {
  it('360×400:問、答案出現後「下一個」仍在畫面上且可按', async () => {
    const a = await open({ viewport: SMALL, tall: true });
    await loadCard(a.page);
    await sendAndWait(a, 'Q', SHORT_ANSWER);
    await release(a, '因為清單已經排好了');
    expect(await a.page.evaluate<boolean>(`(() => { const b = ${BUTTON('下一個')}; return Boolean(b) && !b.disabled; })()`)).toBe(true);
  });
});
