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
 *   g2 / a5 / g3 / g4 / g4b / g5 / Z11(第三輪,顧問裁 B):深入狀態行疊在 .dock 範圍內(蓋在當時已停用的按鈕列上方、不伸進內容區),看得到、不蓋任何可用控制項(蓋到的按鈕量到是 disabled)、.dock 高 ≤ 200、出現與消失版面都不變、本身 role=status 且整頁 live 區 ≤ 1、再問相同回答也要捲。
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
/** 整個 describe 共用的瀏覽器(beforeAll 或 `app ??=`):由那個 describe 自己的 afterAll 關;檔案結束的 afterAll 只是兜底。 */
async function openShared(opts: Parameters<typeof openAskApp>[0]): Promise<AskApp> {
  const app = await openAskApp(opts);
  apps.push(app);
  return app;
}
/** 在 `it` 裡開的瀏覽器:那個測試一結束就關(不拖到檔案結束;fix-chrome-leak)。不能在 beforeAll / 共用的地方用,那種用 openShared。 */
async function open(opts: Parameters<typeof openAskApp>[0]): Promise<AskApp> {
  const app = await openShared(opts);
  onTestFinished(async () => {
    await app.close().catch(() => undefined);
    const i = apps.indexOf(app);
    if (i >= 0) apps.splice(i, 1);
  });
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
      afterAll(async () => { await app?.close().catch(() => undefined); });
      const get = async (): Promise<AskApp> => (app ??= await openShared({ viewport, tall }));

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

// ───────────────────────────── 第三輪(顧問裁 A:深入狀態行放進 .dock、按鈕列正上方,走 dock 的流)

const THREE = [
  ['360×400', SMALL],
  ['360×480', WIDE],
  ['360×700', { width: 360, height: 700 }],
] as const;
const ROW = ['下一個', '換類別', '深入這個'] as const;

interface LineFacts {
  found: boolean;
  tag: string;
  el: [number, number, number, number]; // 狀態行元素矩形 left, top, right, bottom
  text: [number, number, number, number]; // 那句字自己的矩形
  vw: number;
  vh: number;
  dock: [number, number, number, number];
  inDock: boolean;
  rowTop: number;
  hit: string;
  hitOk: boolean;
  dockAlpha: number;
  dockHeight: number;
  lineAlpha: number;
  clipped: boolean;
  textInside: boolean;
  anchoredToDock: boolean;
}
/** 深入狀態行(含那句字的最小元素)的各項量測;都在頁面裡算 */
const lineFacts = (page: AskApp['page']): Promise<LineFacts> =>
  page.evaluate<LineFacts>(`(() => {
    const needle = ${JSON.stringify(TEXT.deepenRunning)};
    const none = { found: false, tag: '', el: [0, 0, 0, 0], text: [0, 0, 0, 0], vw: innerWidth, vh: innerHeight, dock: [0, 0, 0, 0], inDock: false, rowTop: 0, hit: '', hitOk: false, dockAlpha: 0, dockHeight: 0, lineAlpha: 0, clipped: true, textInside: false, anchoredToDock: false };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.includes(needle)) { node = n; break; }
    const dock = document.querySelector('.dock');
    if (!node || !node.parentElement || !dock) return none;
    const el = node.parentElement;
    const r = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    const t = range.getBoundingClientRect();
    const d = dock.getBoundingClientRect();
    const labels = ${JSON.stringify(ROW)};
    const tops = [...document.querySelectorAll('button')].filter((b) => labels.includes(b.textContent.replace(/\\s+/g, ''))).map((b) => b.getBoundingClientRect().top);
    const hitEl = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    const alphaOf = (bg) => {
      if (bg === 'transparent') return 0;
      const m = bg.match(/rgba?\\(([^)]+)\\)/);
      const parts = m ? m[1].split(/[\s,/]+/).filter(Boolean).map((v) => parseFloat(v)) : [];
      return parts.length >= 4 ? parts[3] : parts.length === 3 ? 1 : 0;
    };
    const cs = getComputedStyle(el);
    return {
      found: true, tag: el.tagName, el: [r.left, r.top, r.right, r.bottom], text: [t.left, t.top, t.right, t.bottom], vw: innerWidth, vh: innerHeight,
      dock: [d.left, d.top, d.right, d.bottom], inDock: dock.contains(el), rowTop: tops.length ? Math.min(...tops) : Number.NaN,
      hit: hitEl ? hitEl.tagName + '.' + hitEl.className : 'null', hitOk: Boolean(hitEl) && (hitEl === el || el.contains(hitEl)),
      dockAlpha: alphaOf(getComputedStyle(dock).backgroundColor), dockHeight: d.height,
      lineAlpha: alphaOf(cs.backgroundColor),
      clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
      textInside: t.left >= r.left - 1 && t.right <= r.right + 1 && t.top >= r.top - 1 && t.bottom <= r.bottom + 1,
      anchoredToDock: cs.position === 'absolute' && dock.contains(el),
    };
  })()`);

async function startDeepen(app: AskApp, where: 'top' | 'bottom'): Promise<void> {
  await scrollTo(app.page, where);
  await frames(app.page);
  await deepenMode(app.page);
  await clickButton(app.page, '深入這個');
  expect(await has(app.page, TEXT.deepenRunning), `進入深入狀態要顯示「${TEXT.deepenRunning}」;畫面文字:${await pageText(app.page)}`).toBe(true);
  await frames(app.page);
}
async function endDeepen(app: AskApp): Promise<void> {
  await finishDeepen(app.page);
  expect(await waitFor(app.page, `!document.body.innerText.includes(${JSON.stringify(TEXT.deepenRunning)})`, 10_000), '深入結束固定字樣要消失').toBe(true);
  await frames(app.page);
}

describe('T70 g2 深入狀態行整個在 .dock 矩形內(容差 1 px),整個看得到(三種視窗 × 六級縮放 × 捲到底 / 捲到頂)', () => {
  for (const [vname, viewport] of THREE) {
    for (const where of ['bottom', 'top'] as const) {
      describe(`${vname}、捲到${where === 'bottom' ? '底' : '頂'}`, () => {
        let app: AskApp | undefined;
        afterAll(async () => { await app?.close().catch(() => undefined); });
        it.each(LEVELS)('縮放 %d:是 .dock 內的元素;矩形與字整個在視窗內、整個在 .dock 矩形內(≤1px)、自己有不透明底、字不被切;中心點點到的就是它', async (level) => {
          app ??= await openShared({ viewport, tall: true });
          const a = app;
          await setZoom(a.page, level);
          await loadCard(a.page);
          await startDeepen(a, where);
          const f = await lineFacts(a.page);
          const tag = `${vname} 縮放 ${level} 捲到${where === 'bottom' ? '底' : '頂'}`;
          const problems: string[] = [];
          if (!f.found) problems.push(`${tag}:找不到狀態行`);
          else {
            const [l, t, r, b] = f.el;
            const [tl, tt, tr, tb] = f.text;
            const fmt = (v: number[]): string => v.map((x) => x.toFixed(1)).join(', ');
            if (l < -1 || t < -1 || r > f.vw + 1 || b > f.vh + 1) problems.push(`${tag}:狀態行元素 [${fmt(f.el)}] 不整個在視窗 ${f.vw}×${f.vh} 內`);
            if (tl < -1 || tt < -1 || tr > f.vw + 1 || tb > f.vh + 1) problems.push(`${tag}:那句字 [${fmt(f.text)}] 不整個在視窗 ${f.vw}×${f.vh} 內`);
            if (!f.inDock) problems.push(`${tag}:狀態行要是 .dock 內的元素(DOM)`);
            const [dl, dt, dr, db] = f.dock;
            if (l < dl - 1 || r > dr + 1 || t < dt - 1 || b > db + 1) problems.push(`${tag}:狀態行 [${fmt(f.el)}] 不整個在 .dock [${fmt(f.dock)}] 內(容差 1 px;伸進內容區就是蓋住內容)`);
            if (tl < dl - 1 || tr > dr + 1 || tt < dt - 1 || tb > db + 1) problems.push(`${tag}:那句字 [${fmt(f.text)}] 不整個在 .dock [${fmt(f.dock)}] 內`);
            if (f.lineAlpha < 1) problems.push(`${tag}:狀態行自己的底色不透明度 ${f.lineAlpha}(要不透明,下面的字不能透出來)`);
            if (f.clipped || !f.textInside) problems.push(`${tag}:字被切(scroll 範圍超出 ${f.clipped}、字矩形 [${fmt(f.text)}] 在元素 [${fmt(f.el)}] 內 ${f.textInside})`);
            if (!f.hitOk) problems.push(`${tag}:狀態行中心點點到的是 ${f.hit}(被別的東西蓋住,不是那個狀態行 ${f.tag})`);
            if (f.dockAlpha < 1) problems.push(`${tag}:.dock 底色不透明度 ${f.dockAlpha}(T49 要不透明)`);
          }
          expect(problems.join('\n')).toBe('');
          await endDeepen(a);
        });
      });
    }
  }
});

describe('T70 a5 深入狀態行出現時 .dock 高 ≤ 200 px(各視窗各縮放)', () => {
  for (const [vname, viewport] of THREE) {
    it(`${vname}:六級縮放 × 捲到底 / 捲到頂,狀態行出現中與結束後 .dock 高度都 ≤ 200 px`, async () => {
      const a = await open({ viewport, tall: true });
      const rows: string[] = [];
      for (const level of LEVELS) {
        await setZoom(a.page, level);
        for (const where of ['bottom', 'top'] as const) {
          await loadCard(a.page);
          await startDeepen(a, where);
          const during = await lineFacts(a.page);
          rows.push(`${level} ${where} 進行中:${during.dockHeight.toFixed(1)}`);
          await endDeepen(a);
          const after = await a.page.evaluate<number>(`document.querySelector('.dock').getBoundingClientRect().height`);
          rows.push(`${level} ${where} 結束後:${after.toFixed(1)}`);
        }
      }
      const over = rows.filter((r) => parseFloat(r.split(':')[1]!) > 200);
      expect(over, `.dock 高度要 ≤ 200 px;實際:${rows.join('、')}`).toEqual([]);
    });
  }
});

describe('T70 g3 深入狀態行出現、消失兩個時刻:.dock 高、按鈕列各按鈕 y、內容區 scrollHeight 都不變(照 T69 容差 1 px)', () => {
  for (const [vname, viewport] of THREE) {
    for (const [cname, tall] of [['長卡', true], ['短卡', false]] as const) {
      it(`${vname} ${cname}:六級縮放 × 捲到底 / 捲到頂;出現那刻與消失那刻,按鈕列(下一個、換類別、深入這個、問)矩形、.dock 上下緣與高、.hud-body scrollHeight 都跟沒有狀態行時一樣`, async () => {
        const a = await open({ viewport, tall });
        const problems: string[] = [];
        const dockNow = (): Promise<{ top: number; bottom: number; height: number; scrollHeight: number }> =>
          a.page.evaluate<{ top: number; bottom: number; height: number; scrollHeight: number }>(`(() => { const r = document.querySelector('.dock').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, scrollHeight: document.querySelector('.hud-body').scrollHeight }; })()`);
        for (const level of LEVELS) {
          await setZoom(a.page, level);
          for (const where of ['bottom', 'top'] as const) {
            const tag = `${cname} 縮放 ${level} 捲到${where === 'bottom' ? '底' : '頂'}`;
            await loadCard(a.page);
            await scrollTo(a.page, where);
            await frames(a.page);
            const base = await rects(a.page, true);
            const baseDock = await dockNow();
            await deepenMode(a.page);
            await clickButton(a.page, '深入這個');
            expect(await has(a.page, TEXT.deepenRunning), `${tag}:要出現深入狀態行`).toBe(true);
            await frames(a.page);
            const compare = async (when: string): Promise<void> => {
              problems.push(...rectDiff(base, await rects(a.page, true), MAIN, 1).map((p) => `${tag} ${when}:${p}`));
              const d = await dockNow();
              for (const k of ['top', 'bottom', 'height', 'scrollHeight'] as const) if (Math.abs(d[k] - baseDock[k]) > 1) problems.push(`${tag} ${when}:.dock/內容區 ${k} 動了 ${baseDock[k].toFixed(1)} → ${d[k].toFixed(1)}`);
            };
            await compare('出現');
            await endDeepen(a);
            await compare('消失');
          }
        }
        expect(problems.join('\n')).toBe('');
      });
    }
  }
});

// ───────────────────────────── g4:狀態行不蓋住任何可用的按鈕、連結、輸入(特別是 T44 生成訊息的「取消」)

interface Target {
  label: string;
  inDock: boolean;
  cx: number;
  cy: number;
  rect: number[];
  inView: boolean;
  hit: string;
  self: boolean;
  byLine: boolean;
}
const targets = (page: AskApp['page']): Promise<Target[]> =>
  page.evaluate<Target[]>(`(() => {
    const needle = ${JSON.stringify(TEXT.deepenRunning)};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let line = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.includes(needle)) { line = n.parentElement; break; }
    const dock = document.querySelector('.dock');
    const sel = 'button, a[href], input, textarea, select, summary, [role="button"], [tabindex]:not([tabindex="-1"])';
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (line && (el === line || line.contains(el))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const cx = (r.left + r.right) / 2;
      const cy = (r.top + r.bottom) / 2;
      const inView = cx >= 0 && cx <= innerWidth && cy >= 0 && cy <= innerHeight;
      const hit = inView ? document.elementFromPoint(cx, cy) : null;
      out.push({
        label: (el.textContent || el.getAttribute('placeholder') || el.tagName).replace(/\\s+/g, '').slice(0, 20) + '<' + el.tagName.toLowerCase() + '>',
        inDock: Boolean(dock && dock.contains(el)), cx, cy, rect: [r.left, r.top, r.right, r.bottom], inView,
        hit: hit ? hit.tagName.toLowerCase() + '.' + String(hit.className).slice(0, 30) : 'null',
        self: Boolean(hit) && (hit === el || el.contains(hit)),
        byLine: Boolean(hit && line && (hit === line || line.contains(hit))),
      });
    }
    return out;
  })()`);

describe('T70 g4 深入狀態行不蓋住任何可用的按鈕 / 連結 / 輸入(含 T44 生成訊息的「取消」)', () => {
  for (const [vname, viewport] of THREE) {
    for (const [cname, tall] of [['長卡', true], ['短卡', false]] as const) {
      it(`${vname} ${cname}(有先備按鈕):六級縮放 × 捲到底 / 捲到頂;沒有狀態行時點得到自己的可用元素,出現後中心點不能被狀態行蓋住(本來就被 .dock 蓋住的只記數字);.dock 內的元素(含「取消」)一定點到自己`, async () => {
        const a = await open({ viewport, tall, prereq: true });
        const problems: string[] = [];
        const rows: string[] = [];
        const excluded: string[] = [];
        let sawCancel = 0;
        for (const level of LEVELS) {
          await setZoom(a.page, level);
          for (const where of ['bottom', 'top'] as const) {
            const tag = `縮放 ${level} 捲到${where === 'bottom' ? '底' : '頂'}`;
            await loadCard(a.page);
            await scrollTo(a.page, where);
            await frames(a.page);
            // 基線:沒有狀態行時,每個可用元素的中心點點不點得到自己(本來就被 .dock 蓋住的,狀態行出現不算新遮蓋)
            const keyed = (list: Target[]): Map<string, Target> => {
              const seen = new Map<string, number>();
              const out = new Map<string, Target>();
              for (const t of list) {
                const n = (seen.get(t.label) ?? 0) + 1;
                seen.set(t.label, n);
                out.set(`${t.label}#${n}`, t);
              }
              return out;
            };
            const baseline = keyed(await targets(a.page));
            await startDeepen(a, where);
            const list = await targets(a.page);
            const lf = await lineFacts(a.page);
            const lineText = `狀態行矩形 [${lf.el.map((v) => v.toFixed(1)).join(', ')}](左,上,右,下)、.dock 上緣 ${lf.dock[1].toFixed(1)}`;
            const shown = list.filter((t) => t.inView);
            const during = keyed(list);
            const newlyCovered: Target[] = [];
            let alreadyUnder = 0;
            for (const [key, t] of during) {
              if (!t.inView || !t.byLine) continue;
              const was = baseline.get(key);
              // 基線排除只用在捲到頂;捲到底從嚴(每個可用元素都要點到自己,量到的既有狀況是 0 個被蓋)
              if (where === 'top' && was && !(was.inView && was.self)) {
                alreadyUnder += 1; // 沒有狀態行時就點不到自己(被 .dock 蓋住 / 在視窗外):不是狀態行蓋的,但列出來
                excluded.push(`${tag}:「${t.label}」元素矩形 [${t.rect.map((v) => v.toFixed(1)).join(', ')}]、中心 (${t.cx.toFixed(1)}, ${t.cy.toFixed(1)}),沒狀態行時點到 ${was.hit}、有狀態行時點到 ${t.hit}`);
              } else newlyCovered.push(t);
            }
            const dockBad = shown.filter((t) => t.inDock && !t.self);
            const cancel = list.filter((t) => t.label.startsWith('取消'));
            if (cancel.some((t) => t.inView && t.self)) sawCancel += 1;
            rows.push(`${tag}:可用元素 ${list.length}、中心在視窗內 ${shown.length}、狀態行底下 ${shown.filter((t) => t.byLine).length}(其中本來就點不到自己 ${alreadyUnder}、新被蓋 ${newlyCovered.length})、.dock 內沒點到自己 ${dockBad.length}、取消 ${cancel.length ? (cancel[0]!.self ? '點到自己' : '被 ' + cancel[0]!.hit + ' 蓋') : '找不到'}`);
            for (const t of newlyCovered) problems.push(`${tag}:「${t.label}」(中心 ${t.cx.toFixed(1)}, ${t.cy.toFixed(1)})沒有狀態行時點得到自己,出現後被狀態行蓋住(元素矩形 [${t.rect.map((v) => v.toFixed(1)).join(', ')}];${lineText})`);
            for (const t of dockBad) problems.push(`${tag}:.dock 內的「${t.label}」(中心 ${t.cx.toFixed(1)}, ${t.cy.toFixed(1)})點到的是 ${t.hit},不是自己`);
            await endDeepen(a);
          }
        }
        console.log(`[T70 g4 ${vname} ${cname}]\n${rows.join('\n')}${excluded.length ? `\n基線就點不到自己、因此不算新遮蓋的元素(只在捲到頂排除;捲到底一律從嚴):\n${excluded.join('\n')}` : ''}`);
        expect(sawCancel, `前提:深入進行中「取消」要出現在畫面上且點得到(每個情況都要);${rows.join(' | ')}`).toBe(LEVELS.length * 2);
        expect(problems.join('\n')).toBe('');
      });
    }
  }
});

// ───────────────────────────── g4b:狀態行矩形底下的每顆按鈕,那一刻都是 disabled(量,不以「本來就停用」為前提)

interface Under {
  label: string;
  tag: string;
  disabled: boolean;
  ariaDisabled: boolean;
  rect: number[];
  overlap: number;
  inDock: boolean;
}
const underLine = (page: AskApp['page']): Promise<{ line: number[]; under: Under[] }> =>
  page.evaluate<{ line: number[]; under: Under[] }>(`(() => {
    const needle = ${JSON.stringify(TEXT.deepenRunning)};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let line = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.includes(needle)) { line = n.parentElement; break; }
    if (!line) return { line: [], under: [] };
    const dock = document.querySelector('.dock');
    const lr = line.getBoundingClientRect();
    const under = [];
    for (const el of document.querySelectorAll('button, a[href], input, textarea, select, summary, [role="button"], [tabindex]:not([tabindex="-1"])')) {
      if (el === line || line.contains(el)) continue;
      const r = el.getBoundingClientRect();
      const w = Math.min(r.right, lr.right) - Math.max(r.left, lr.left);
      const h = Math.min(r.bottom, lr.bottom) - Math.max(r.top, lr.top);
      if (w <= 1 || h <= 1) continue;
      under.push({ label: (el.textContent || el.getAttribute('placeholder') || el.tagName).replace(/\\s+/g, '').slice(0, 20) + '<' + el.tagName.toLowerCase() + '>', tag: el.tagName.toLowerCase(), disabled: Boolean(el.disabled), ariaDisabled: el.getAttribute('aria-disabled') === 'true', rect: [r.left, r.top, r.right, r.bottom], overlap: w * h, inDock: Boolean(dock && dock.contains(el)) });
    }
    return { line: [lr.left, lr.top, lr.right, lr.bottom], under };
  })()`);

describe('T70 g4b 狀態行矩形底下的每顆 .dock 內按鈕在那一刻都是 disabled(量出來,不以本來就停用為前提;內容區元素伸進 .dock 的那一截本來就被 .dock 蓋住,只記數字)', () => {
  for (const [vname, viewport] of THREE) {
    for (const [cname, tall] of [['長卡', true], ['短卡', false]] as const) {
      it(`${vname} ${cname}(有先備按鈕):六級縮放 × 捲到底 / 捲到頂;與狀態行矩形重疊的 button / 連結 / 輸入 / summary 一定要 disabled`, async () => {
        const a = await open({ viewport, tall, prereq: true });
        const problems: string[] = [];
        const rows: string[] = [];
        for (const level of LEVELS) {
          await setZoom(a.page, level);
          for (const where of ['bottom', 'top'] as const) {
            const tag = `縮放 ${level} 捲到${where === 'bottom' ? '底' : '頂'}`;
            await loadCard(a.page);
            await startDeepen(a, where);
            const { line, under } = await underLine(a.page);
            rows.push(`${tag}:狀態行 [${line.map((v) => v.toFixed(1)).join(', ')}] 底下 ${under.length} 個:${under.map((u) => `${u.label}${u.inDock ? '(.dock 內)' : '(內容區,本來就在 .dock 底下)'}${u.disabled || u.ariaDisabled ? '=停用' : '=可用'}`).join('、') || '無'}`);
            // 狀態行整個在 .dock 矩形內(g2),內容區元素伸進 .dock 範圍的那一截本來就被不透明的 .dock 蓋住,不是狀態行蓋的;.dock 內的每顆都要 disabled。
            for (const u of under.filter((x) => x.inDock)) if (!(u.disabled || u.ariaDisabled)) problems.push(`${tag}:狀態行 [${line.map((v) => v.toFixed(1)).join(', ')}] 底下的「${u.label}」[${u.rect.map((v) => v.toFixed(1)).join(', ')}] 不是 disabled(重疊面積 ${u.overlap.toFixed(0)} px²)`);
            await endDeepen(a);
          }
        }
        console.log(`[T70 g4b ${vname} ${cname}]\n${rows.join('\n')}`);
        expect(rows.length).toBe(LEVELS.length * 2);
        expect(problems.join('\n')).toBe('');
      });
    }
  }
});

// ───────────────────────────── g4c:不新增遮蓋——有狀態行時被「.dock + 狀態行」蓋住的內容區元素,不比沒有狀態行時被 .dock 蓋住的多(集合 B ⊆ A、每個元素被蓋的高度不增加,容差 0.5 px)

type Cover = Record<string, number>;
/** 內容區(.dock 以外)每個元素被「蓋住區」蓋掉的高度:蓋住區 = .dock 上緣(有狀態行時取 .dock 與狀態行較高的上緣)到底。只收有蓋到的。 */
const coverage = (page: AskApp['page']): Promise<Cover> =>
  page.evaluate<Cover>(`(() => {
    const dock = document.querySelector('.dock');
    const body = document.querySelector('.hud-body');
    const needle = ${JSON.stringify(TEXT.deepenRunning)};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let line = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.includes(needle)) { line = n.parentElement; break; }
    let top = dock.getBoundingClientRect().top;
    if (line) top = Math.min(top, line.getBoundingClientRect().top);
    const out = {};
    let i = 0;
    for (const el of body.querySelectorAll('*')) {
      i += 1;
      if (dock.contains(el) || el.contains(dock) || (line && (el === line || line.contains(el)))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const covered = Math.min(r.height, Math.max(0, r.bottom - top));
      if (covered > 0.5) out[el.tagName.toLowerCase() + '#' + i + ':' + (el.textContent || '').replace(/\\s+/g, '').slice(0, 12)] = covered;
    }
    return out;
  })()`);

describe('T70 g4c 深入狀態行不新增遮蓋:被蓋住的內容區元素不多一個、也不多蓋一截', () => {
  for (const [vname, viewport] of THREE) {
    for (const [cname, tall] of [['長卡', true], ['短卡', false]] as const) {
      it(`${vname} ${cname}(有先備按鈕):六級縮放 × 捲到底 / 捲到頂;同一格量兩次(沒狀態行 A、有狀態行 B),B ⊆ A 且每個元素被蓋高度不增加(≤ 0.5 px)`, async () => {
        const a = await open({ viewport, tall, prereq: true });
        const problems: string[] = [];
        const rows: string[] = [];
        for (const level of LEVELS) {
          await setZoom(a.page, level);
          for (const where of ['bottom', 'top'] as const) {
            const tag = `縮放 ${level} 捲到${where === 'bottom' ? '底' : '頂'}`;
            await loadCard(a.page);
            await scrollTo(a.page, where);
            await frames(a.page);
            const before = await coverage(a.page);
            await deepenMode(a.page);
            await clickButton(a.page, '深入這個');
            expect(await has(a.page, TEXT.deepenRunning), `${tag}:要出現深入狀態行`).toBe(true);
            await frames(a.page);
            const during = await coverage(a.page);
            const names = (c: Cover): string[] => Object.keys(c).map((k) => k.replace(/#\d+/, ''));
            const strip = (k: string): string => k;
            const extra = Object.keys(during).filter((k) => !(strip(k) in before));
            const grew = Object.keys(during).filter((k) => k in before && during[k]! > before[k]! + 0.5);
            rows.push(`${tag}:沒狀態行被蓋 ${Object.keys(before).length} 個、有狀態行被蓋 ${Object.keys(during).length} 個、多蓋的元素 ${extra.length}、多蓋一截 ${grew.length}${Object.keys(before).length ? `(A:${names(before).join('、')})` : ''}`);
            for (const k of extra) problems.push(`${tag}:多蓋了「${k.replace(/#\d+/, '')}」${during[k]!.toFixed(1)} px(沒狀態行時沒被蓋)`);
            for (const k of grew) problems.push(`${tag}:「${k.replace(/#\d+/, '')}」被蓋高度 ${before[k]!.toFixed(1)} → ${during[k]!.toFixed(1)} px`);
            await endDeepen(a);
          }
        }
        console.log(`[T70 g4c ${vname} ${cname}]\n${rows.join('\n')}`);
        expect(rows.length).toBe(LEVELS.length * 2);
        expect(problems.join('\n')).toBe('');
      });
    }
  }
});

// ───────────────────────────── g5:讀屏——狀態行本身是 live 區(role=status 或 aria-live=polite),整頁 live 區 ≤ 1、沒有 assertive

describe('T70 g5 深入進行中:狀態行本身 role="status"(或 aria-live=polite),整頁 live 區 ≤ 1 個、沒有 assertive', () => {
  for (const [vname, viewport] of THREE) {
    it(`${vname}:深入進行中數 [aria-live]、role=status|alert|log 的元素`, async () => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      const info = (): Promise<{ n: number; assertive: number; kinds: string[]; lineLive: boolean; lineKind: string }> =>
        a.page.evaluate<{ n: number; assertive: number; kinds: string[]; lineLive: boolean; lineKind: string }>(`(() => {
          const els = [...document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]')];
          const needle = ${JSON.stringify(TEXT.deepenRunning)};
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let line = null;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.includes(needle)) { line = n.parentElement; break; }
          const live = line && (line.getAttribute('role') === 'status' || line.getAttribute('aria-live') === 'polite');
          return {
            n: els.length,
            assertive: els.filter((e) => e.getAttribute('aria-live') === 'assertive' || e.getAttribute('role') === 'alert').length,
            kinds: els.map((e) => e.tagName.toLowerCase() + '[' + (e.getAttribute('role') || '') + '|' + (e.getAttribute('aria-live') || '') + ']'),
            lineLive: Boolean(live),
            lineKind: line ? line.tagName.toLowerCase() + '[' + (line.getAttribute('role') || '') + '|' + (line.getAttribute('aria-live') || '') + ']' : '找不到',
          };
        })()`);
      await startDeepen(a, 'bottom');
      const during = await info();
      expect(during.lineLive, `狀態行本身要 role="status" 或 aria-live="polite"(實際 ${during.lineKind})`).toBe(true);
      expect(during.n, `整頁 live 區數量 ≤ 1(進行中:${during.kinds.join(',') || '無'})`).toBeLessThanOrEqual(1);
      expect(during.assertive, `不能是 assertive / role=alert(進行中:${during.kinds.join(',')})`).toBe(0);
      await endDeepen(a);
    });
  }
});

// ───────────────────────────── Z11:再問得到「完全相同」的答案 / 錯誤,出現那刻也要捲(狀態轉換 = 問中 → 答案)

for (const [vname, viewport] of VIEWPORTS) {
  describe(`T70 Z11 再問得到完全相同的回答也要捲到可見(${vname}、長卡)`, () => {
    const SAME: [string, AskReply, string][] = [
      ['答案', SHORT_ANSWER, '因為清單已經排好了'],
      ['錯誤(沒問成)', { error: 'failed', message: SIDECAR_MESSAGES.failed }, TEXT.failed],
    ];
    it.each(SAME)('同一個%s問兩次:第二次問中時使用者捲到頂,放行後槽整個在可見區、字也在', async (_name, reply, needle) => {
      const a = await open({ viewport, tall: true });
      await loadCard(a.page);
      await sendAndWait(a, 'Q-same-1', reply);
      await release(a, needle);
      expect(notVisible(await slotFacts(a.page), `${vname}:第一次`).join('\n'), '前提:第一次出現就看得到').toBe('');
      await sendAndWait(a, 'Q-same-2', reply);
      expect(await pageText(a.page), '前提:第二次問中時,上一次的回答已不在畫面上(才分得出「問中 → 回答」)').not.toContain(needle);
      await scrollTo(a.page, 'top');
      await frames(a.page);
      expect((await slotFacts(a.page)).scrollTop, '前提:使用者已把內容捲到頂').toBe(0);
      await release(a, needle);
      const facts = await slotFacts(a.page);
      const problems = notVisible(facts, `${vname}:第二次(完全相同的回答)`);
      const r = await textRect(a.page, needle);
      if (!r) problems.push('第二次的回答字樣找不到');
      else if (r.top < facts.bodyTop - 1 || r.bottom > facts.dockTop + 1) problems.push(`第二次的回答字樣(${r.top.toFixed(1)}~${r.bottom.toFixed(1)})不在可見區(${facts.bodyTop.toFixed(1)}~${facts.dockTop.toFixed(1)})`);
      expect(problems.join('\n')).toBe('');
    });
  });
}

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
