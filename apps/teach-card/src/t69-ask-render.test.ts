/**
 * T69 渲染測試(07 phase-6 下半,「問 AI」的畫面):`App.svelte` 真的畫出來,量畫面,不比原始碼字串(SKILL §4g 第 29 條)。測試 agent 寫;開發 worker 不改。
 * 工單 docs/tickets/T69-teach-ask-panel.md「must_catch」與「紅測試」表;協調者 -13 補丁(深入進行中要停用輸入、顯示固定一行字)。
 *
 * 做法、攔截層、量法都在 apps/teach-card/src/t69-render-support.ts 檔頭:真的 vite dev server + 真的側車(只有 teach.ask / teach.ask.poll 與「深入生成中」
 * 由假側車回,可控制 resolve 時機)+ headless Chrome。工單沒定 class 名稱,只有 `.ask-panel`;其餘用字樣、placeholder、按鈕字、計算後樣式、矩形量。
 *
 * 在沒有「問 AI」畫面的基底上全部紅(找不到輸入框、`.ask-panel`),原因是功能還沒做;「不退步」那幾條(沒有人問的時候畫面照舊)本來就綠。
 *
 * 取捨(寫在這裡,驗收者看得到):
 *   - 「亮」= 該按鈕(連同子孫與 ::before / ::after)計算後的顏色與框線跟沒亮時不一樣、而且只有那一顆不一樣(`signatures`),不看 class 名稱;
 *   - 版面「按鈕矩形差 0」用長卡(40 行清單,內容一定比視窗高,黏底塊一定黏著);短卡的黏底塊跟在內容後面,內容變高它就往下,那是既有行為,不是這張票要擋的;
 *   - 「樣式只用 var(--hud-*)」:算出來的顏色(文字、背景、框線、外框、陰影)的 rgb 都要是 :root 的 --hud-* 色之一,而且沒有 style 屬性;AskPanel.svelte 另有靜態檢查
 *     (沒有 {@html}、innerHTML、style 屬性、顏色字面);
 *   - 輪詢間隔「照 deepen 做法」= teach-session.ts 的 POLL_INTERVAL_MS(500 ms):量兩次 poll 之間至少隔 350 ms、三秒內不超過 8 次、答完就不再 poll;
 *   - 超出工單的一條:輸入法組字中(isComposing)按 Enter 不送出(中文使用者每天會碰到)。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RealInput, KEYS } from './t47-test-support.js';
import { BUSY_MESSAGE, FINISHED_MESSAGE } from './teach-session.js';
import {
  BUTTON,
  INPUT,
  PANEL,
  SMALL,
  TEACH_DIR,
  TEXT,
  WIDE,
  ask,
  askCalls,
  calls,
  cardRegion,
  clickButton,
  consoleLines,
  coveredButtons,
  dockGap,
  finishDeepen,
  holdPolls,
  litButtons,
  loadCard,
  methods,
  openAskApp,
  overflow,
  pageText,
  paletteProblems,
  panelInfo,
  pollCalls,
  rectDiff,
  rects,
  releasePolls,
  script,
  scrollTo,
  setWaiting,
  signatures,
  sleep,
  typeInto,
  waitFor,
  waitForPanelText,
  deepenMode,
  type AskApp,
  type AskReply,
} from './t69-render-support.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** 側車自己的訊息(T68 的字樣):畫面不能直接顯示它們,要用工單定案的字樣 */
const SIDECAR_MESSAGES = {
  unreadable: '這次的回答看不懂,可以再問一次。',
  'no-model': '現在連不上雲端,也沒有可用的本機模型,沒辦法回答。可以先繼續讀。',
  budget: '今天問 AI 的額度已經用完了,明天再問。可以先繼續讀。',
  failed: '這次沒有問成功,可以再問一次。',
} as const;
const ERROR_TEXT = { unreadable: TEXT.unreadable, 'no-model': TEXT.noModel, budget: TEXT.budget, failed: TEXT.failed } as const;
const MOVERS = ['teach.next', 'teach.deepen', 'teach.prereq', 'teach.switch', 'teach.back', 'teach.cancel'];
const MAIN = ['下一個', '換類別', '深入這個'] as const;

const apps: AskApp[] = [];
afterAll(async () => {
  for (const app of apps.splice(0)) await app.close().catch(() => undefined);
});
/** 整個 describe 共用的瀏覽器(beforeAll 或 `app ??=`):由那個 describe 自己的 afterAll 關;檔案結束的 afterAll 只是兜底。 */
async function openShared(opts: Parameters<typeof openAskApp>[0] = {}): Promise<AskApp> {
  const app = await openAskApp(opts);
  apps.push(app);
  return app;
}
/** 在 `it` 裡開的瀏覽器:那個測試一結束就關(不拖到檔案結束;fix-chrome-leak)。不能在 beforeAll / 共用的地方用,那種用 openShared。 */
async function open(opts: Parameters<typeof openAskApp>[0] = {}): Promise<AskApp> {
  const app = await openShared(opts);
  onTestFinished(async () => {
    await app.close().catch(() => undefined);
    const i = apps.indexOf(app);
    if (i >= 0) apps.splice(i, 1);
  });
  return app;
}

const answered = (page: AskApp['page'], needle: string): Promise<boolean> => waitForPanelText(page, needle, 10_000);
const disabledOf = (page: AskApp['page'], find: string): Promise<boolean | null> => page.evaluate<boolean | null>(`(() => { const el = ${find}; return el ? el.disabled : null; })()`);

// ───────────────────────────── 1. 畫面的位置與基本行為(360 × 480,短卡,不換卡)

describe('T69 問 AI:輸入、送出、回答顯示在卡下面(360 × 480)', () => {
  let app: AskApp;
  beforeAll(async () => {
    app = await openShared({ viewport: WIDE });
  });
  afterAll(async () => { await app?.close().catch(() => undefined); });

  it('輸入框:單行 input、placeholder「問這張卡…」、在捲動區裡、在內文之後、在捲動區(.hud-body)裡(位置不限:按鈕列上或下都可,顧問 2026-11-27 撤回位置限制);旁邊有字是「問」的按鈕', async () => {
    await loadCard(app.page);
    const info = await app.page.evaluate<{ found: boolean; tag: string; type: string; inScroll: boolean; afterBody: boolean; askBtn: boolean; sameRow: boolean }>(`(() => {
      const el = ${INPUT};
      if (!el) return { found: false, tag: '', type: '', inScroll: false, afterBody: false, askBtn: false, sameRow: false };
      const body = document.querySelector('.body');
      const btn = ${BUTTON('問')};
      const pos = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return {
        found: true, tag: el.tagName.toLowerCase(), type: el.type, inScroll: Boolean(el.closest('.hud-body')),
        afterBody: pos(body, el), askBtn: Boolean(btn),
        sameRow: Boolean(btn) && Math.abs(btn.getBoundingClientRect().top - el.getBoundingClientRect().top) < el.getBoundingClientRect().height,
      };
    })()`);
    expect(info.found, `畫面上要有 placeholder 是「${TEXT.placeholder}」的輸入框;畫面文字:${await pageText(app.page)}`).toBe(true);
    expect(info.tag).toBe('input');
    expect(['text', 'search']).toContain(info.type);
    expect(info.inScroll, '輸入框在捲動區(.hud-body)裡').toBe(true);
    expect(info.afterBody, '輸入框在內文之後').toBe(true);
    expect(info.askBtn, '要有字是「問」的按鈕').toBe(true);
    expect(info.sameRow, '「問」跟輸入框在同一列').toBe(true);
  });

  // 顧問 2026-11-27:答案槽平時可為 0 高、送出那一刻展開成固定高度,所以「不佔高度」不再是規則;不變的是「槽裡沒有字、沒有按鈕」。位移規則由 t69-ask-states-render.test.ts 管(基準是送出後第一幀)。
  it('沒有回答之前:問答區塊沒有字、沒有按鈕;沒有「問中…」', async () => {
    await loadCard(app.page);
    const info = await panelInfo(app.page);
    expect(info.text.trim(), `沒有回答時 .ask-panel 不存在,或存在但沒有字:${JSON.stringify(info)}`).toBe('');
    expect(info.buttons).toEqual([]);
    expect(await pageText(app.page)).not.toContain(TEXT.asking);
    expect(await pollCalls(app.page), '沒有人問就不輪詢').toEqual([]);
  });

  it('空白不送:空的、全是空白、全是換行,按「問」都沒有 teach.ask;輸入框與按鈕仍可用', async () => {
    await loadCard(app.page);
    for (const text of ['', '   ', '\n\t ']) {
      expect(await typeInto(app.page, text), `要有輸入框`).toBe(true);
      await clickButton(app.page, '問');
    }
    await sleep(400);
    expect(await askCalls(app.page)).toEqual([]);
    expect(await disabledOf(app.page, INPUT)).toBe(false);
    expect(await disabledOf(app.page, BUTTON('問'))).toBe(false);
  });

  it('送出:teach.ask 的 params 只有 question(照輸入的字);送出中顯示「問中…」、輸入框與「問」停用、「下一個」仍可按;答完回到可用', async () => {
    await loadCard(app.page);
    const region = await cardRegion(app.page);
    await script(app.page, { answer: 'ANSWER-ONE 因為清單排好了', suggestion: 'continue', highlight: null, followups: [] });
    await setWaiting(app.page, true);
    await ask(app.page, '為什麼可以丟掉一半?');
    expect(await waitFor(app.page, `document.body.innerText.includes(${JSON.stringify(TEXT.asking)})`), `送出後要顯示「${TEXT.asking}」;畫面文字:${await pageText(app.page)}`).toBe(true);
    const sent = await askCalls(app.page);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.params).toEqual({ question: '為什麼可以丟掉一半?' });
    expect(await disabledOf(app.page, INPUT), '送出中輸入框停用').toBe(true);
    expect(await disabledOf(app.page, BUTTON('問')), '送出中「問」停用').toBe(true);
    expect(await disabledOf(app.page, BUTTON('下一個')), '問的時候「下一個」照舊能按').toBe(false);
    expect((await panelInfo(app.page)).text, '還沒答完,回答不能先出現').not.toContain('ANSWER-ONE');
    await setWaiting(app.page, false);
    expect(await answered(app.page, 'ANSWER-ONE'), `答完要顯示回答;畫面文字:${await pageText(app.page)}`).toBe(true);
    expect(await pageText(app.page)).not.toContain(TEXT.asking);
    expect(await disabledOf(app.page, INPUT)).toBe(false);
    expect(await disabledOf(app.page, BUTTON('問'))).toBe(false);
    expect(await cardRegion(app.page), '卡片區塊(標題、內文、標示列)一個字都沒動').toEqual(region);
  });

  it('回答顯示在卡片下面:在捲動區裡、頂邊在內文底邊之下(跟按鈕列的上下關係不限)', async () => {
    await loadCard(app.page);
    await script(app.page, { answer: 'ANSWER-BELOW', suggestion: 'continue', highlight: null });
    await ask(app.page, 'Q');
    expect(await answered(app.page, 'ANSWER-BELOW')).toBe(true);
    const info = await panelInfo(app.page);
    const bodyBottom = await app.page.evaluate<number>(`document.querySelector('.body').getBoundingClientRect().bottom`);
    expect(info.inScrollArea, '問答區塊在捲動區裡').toBe(true);
    expect(info.top, '問答區塊在內文之下').toBeGreaterThanOrEqual(bodyBottom - 0.5);
  });

  it('回答是純文字:HTML 與 markdown 原樣顯示,不渲染(沒有 b / strong / img / a / script 子元素)', async () => {
    await loadCard(app.page);
    const nasty = '<b>粗</b> **星** <img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script> [連結](http://x)';
    await script(app.page, { answer: nasty, suggestion: 'continue', highlight: null, followups: ['<i>追問</i> **二**'] });
    await ask(app.page, 'Q');
    expect(await answered(app.page, '**星**')).toBe(true);
    const info = await panelInfo(app.page);
    expect(info.text).toContain('<b>粗</b>');
    expect(info.text).toContain('[連結](http://x)');
    expect(info.text).toContain('<i>追問</i> **二**');
    for (const tag of ['b', 'strong', 'i', 'em', 'img', 'a', 'script', 'ul', 'li']) expect(info.tags, `問答區塊不該有 <${tag}> 元素`).not.toContain(tag);
    expect(await app.page.evaluate<unknown>('window.__pwned'), '回答裡的腳本不能被執行').toBeUndefined();
  });

  it('同一個問答區塊只留最新一個回答:再問一次,舊回答的字消失', async () => {
    await loadCard(app.page);
    await script(app.page, { answer: 'FIRST-ANSWER-X', suggestion: 'continue', highlight: null, followups: ['FOLLOW-OLD'] }, { answer: 'SECOND-ANSWER-Y', suggestion: 'continue', highlight: null });
    await ask(app.page, 'Q1');
    expect(await answered(app.page, 'FIRST-ANSWER-X')).toBe(true);
    await ask(app.page, 'Q2');
    expect(await answered(app.page, 'SECOND-ANSWER-Y')).toBe(true);
    const text = (await panelInfo(app.page)).text;
    expect(text).not.toContain('FIRST-ANSWER-X');
    expect(text).not.toContain('FOLLOW-OLD');
  });

  it('暫定:本機模型的回答(provisional: true)顯示一次「暫定」;雲端的回答沒有', async () => {
    await loadCard(app.page);
    await script(app.page, { answer: 'LOCAL-ANSWER', provisional: true, suggestion: 'continue', highlight: null }, { answer: 'CLOUD-ANSWER', provisional: false, suggestion: 'continue', highlight: null });
    await ask(app.page, 'Q1');
    expect(await answered(app.page, 'LOCAL-ANSWER')).toBe(true);
    let text = (await panelInfo(app.page)).text;
    expect((text.match(new RegExp(TEXT.provisional, 'g')) ?? []).length, `「${TEXT.provisional}」要在問答區塊裡剛好一次:${text}`).toBe(1);
    await ask(app.page, 'Q2');
    expect(await answered(app.page, 'CLOUD-ANSWER')).toBe(true);
    text = (await panelInfo(app.page)).text;
    expect(text, '雲端的回答不標暫定').not.toContain(TEXT.provisional);
  });

  it('追問:每個一顆按鈕(最多 3 個),字就是追問;沒有追問就沒有任何按鈕', async () => {
    await loadCard(app.page);
    await script(app.page,
      { answer: 'WITH-THREE', suggestion: 'continue', highlight: null, followups: ['追問一', '追問二', '追問三'] },
      { answer: 'WITH-FIVE', suggestion: 'continue', highlight: null, followups: ['五一', '五二', '五三', '五四', '五五'] },
      { answer: 'WITH-NONE', suggestion: 'continue', highlight: null, followups: [] });
    await ask(app.page, 'Q1');
    expect(await answered(app.page, 'WITH-THREE')).toBe(true);
    expect((await panelInfo(app.page)).buttons).toEqual(['追問一', '追問二', '追問三']);
    await ask(app.page, 'Q2');
    expect(await answered(app.page, 'WITH-FIVE')).toBe(true);
    expect((await panelInfo(app.page)).buttons, '最多 3 個').toEqual(['五一', '五二', '五三']);
    await ask(app.page, 'Q3');
    expect(await answered(app.page, 'WITH-NONE')).toBe(true);
    expect((await panelInfo(app.page)).buttons, '沒有追問就沒有那一排').toEqual([]);
  });

  it('點追問 = 把那段字當下一個問題逐字送出(含符號、前後空白),不送別的動作', async () => {
    await loadCard(app.page);
    const odd = ' A&B <c> "d" \'e\' 中文  ';
    await script(app.page, { answer: 'PICK-ME', suggestion: 'continue', highlight: null, followups: ['普通追問', odd] }, { answer: 'AFTER-PICK', suggestion: 'continue', highlight: null });
    await ask(app.page, '第一個問題');
    expect(await answered(app.page, 'PICK-ME')).toBe(true);
    const before = (await calls(app.page)).length;
    const clicked = await app.page.evaluate<boolean>(`(() => { const b = [...${PANEL}.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(odd)}); if (!b) return false; b.click(); return true; })()`);
    expect(clicked, '要有一顆字逐字等於追問的按鈕(含前後空白)').toBe(true);
    expect(await answered(app.page, 'AFTER-PICK')).toBe(true);
    const sent = await askCalls(app.page);
    expect(sent.map((c) => c.params)).toEqual([{ question: '第一個問題' }, { question: odd }]);
    const after = (await calls(app.page)).slice(before).map((c) => c.method).filter((m) => m !== 'teach.ask.poll' && m !== 'teach.load');
    expect(after, '點追問只送 teach.ask').toEqual(['teach.ask']);
  });

  it('四種錯誤:各自是工單定案的字樣、放在問答區塊、不顯示側車自己的訊息、不顯示「暫定」或建議句;之後照常能再問', async () => {
    await loadCard(app.page);
    const kinds = ['unreadable', 'no-model', 'budget', 'failed'] as const;
    for (const kind of kinds) {
      await script(app.page, { error: kind, message: SIDECAR_MESSAGES[kind] });
      await ask(app.page, `Q-${kind}`);
      expect(await answered(app.page, ERROR_TEXT[kind]), `${kind}:要顯示「${ERROR_TEXT[kind]}」;畫面文字:${await pageText(app.page)}`).toBe(true);
      const text = (await panelInfo(app.page)).text;
      for (const other of kinds) if (other !== kind) expect(text, `${kind}:不該有 ${other} 的字樣`).not.toContain(ERROR_TEXT[other]);
      expect(text, `${kind}:不顯示側車自己的訊息`).not.toContain(SIDECAR_MESSAGES[kind]);
      expect(text).not.toContain(TEXT.provisional);
      expect(text).not.toContain(TEXT.reviewBasics);
      expect(await disabledOf(app.page, INPUT), `${kind}:輸入框回到可用`).toBe(false);
      expect(await disabledOf(app.page, BUTTON('問')), `${kind}:「問」回到可用`).toBe(false);
    }
    expect(new Set(Object.values(ERROR_TEXT)).size, '四句彼此不同').toBe(4);
    await script(app.page, { answer: 'BACK-TO-NORMAL', suggestion: 'continue', highlight: null });
    await ask(app.page, 'Q-again');
    expect(await answered(app.page, 'BACK-TO-NORMAL')).toBe(true);
  });

  it('輪詢:送出之後每 ≥ 350 ms 一次(照 deepen 的 500 ms),三秒內不超過 8 次,答完就不再輪詢', async () => {
    await loadCard(app.page);
    await script(app.page, { answer: 'POLL-ANSWER', suggestion: 'continue', highlight: null });
    await setWaiting(app.page, true);
    await ask(app.page, 'Q');
    await sleep(3200);
    const during = await pollCalls(app.page);
    expect(during.length, '三秒內至少輪詢 2 次(真的有在輪詢)').toBeGreaterThanOrEqual(2);
    expect(during.length, `三秒內不超過 8 次(間隔照 deepen,不狂打):${during.length}`).toBeLessThanOrEqual(8);
    for (let i = 1; i < during.length; i += 1) expect(during[i]!.t - during[i - 1]!.t, `第 ${i + 1} 次與前一次隔太近`).toBeGreaterThanOrEqual(350);
    await setWaiting(app.page, false);
    expect(await answered(app.page, 'POLL-ANSWER')).toBe(true);
    const done = (await pollCalls(app.page)).length;
    await sleep(1600);
    expect((await pollCalls(app.page)).length, '答完之後不再輪詢').toBe(done);
  });

  it('連點「問」只送一次:同一個事件循環裡連按兩下,teach.ask 只有 1 次', async () => {
    await loadCard(app.page);
    await script(app.page, { answer: 'ONCE', suggestion: 'continue', highlight: null });
    await setWaiting(app.page, true);
    expect(await typeInto(app.page, '只問一次')).toBe(true);
    await app.page.evaluate(`(() => { const b = ${BUTTON('問')}; b.click(); b.click(); b.click(); return true; })()`);
    await sleep(700);
    expect(await askCalls(app.page), '連按三下只送出 1 次').toHaveLength(1);
    await setWaiting(app.page, false);
    expect(await answered(app.page, 'ONCE')).toBe(true);
  });

  it('console 沒有錯誤(排除 [vite]),也沒有未處理的 rejection', async () => {
    await loadCard(app.page);
    await script(app.page, { answer: 'CONSOLE-CHECK', suggestion: 'continue', highlight: null, followups: ['甲'] });
    await ask(app.page, 'Q');
    expect(await answered(app.page, 'CONSOLE-CHECK')).toBe(true);
    expect(await consoleLines(app.page)).toEqual([]);
  });
});

// ───────────────────────────── 2. 亮按鈕:只亮不按、不推動版面、樣式只用 var(--hud-*)(長卡,有一顆先備按鈕)

describe('T69 問 AI:建議亮哪顆按鈕(360 × 480,長卡、有未學先備)', () => {
  let app: AskApp;
  beforeAll(async () => {
    app = await openShared({ viewport: WIDE, tall: true, prereq: true });
  });
  afterAll(async () => { await app?.close().catch(() => undefined); });

  const CASES: [string, AskReply, string][] = [
    ['continue → 亮「下一個」', { answer: 'A-next', suggestion: 'continue', highlight: 'next', followups: ['追問'] }, '下一個'],
    ['deepen → 亮「深入這個」', { answer: 'A-deepen', suggestion: 'deepen', highlight: 'deepen', followups: [] }, '深入這個'],
    ['back + 先備 → 亮那一張先備', { answer: 'A-back', suggestion: 'back', highlight: { prereq: 'sec-0003' }, followups: [] }, '預檢請求'],
  ];

  it.each(CASES)('%s:只有那一顆亮、只亮不按(側車沒收到任何換卡動作)、卡不變、所有按鈕矩形差 0、顏色只用 --hud-*', async (_name, reply, target) => {
    await loadCard(app.page);
    const baseSig = await signatures(app.page);
    const baseRects = await rects(app.page);
    expect(Object.keys(baseSig), '前提:畫面有這顆按鈕').toContain(target);
    const region = await cardRegion(app.page);
    await script(app.page, reply);
    await ask(app.page, 'Q');
    expect(await answered(app.page, reply.answer!), `畫面文字:${await pageText(app.page)}`).toBe(true);
    const lit = litButtons(baseSig, await signatures(app.page));
    expect(lit, `亮的按鈕要剛好是「${target}」`).toEqual([target]);
    const sent = await methods(app.page);
    for (const m of MOVERS) expect(sent, `只亮不按:不能送 ${m}`).not.toContain(m);
    expect(await cardRegion(app.page), '卡片區塊沒動').toEqual(region);
    await scrollTo(app.page, 'top');
    expect(rectDiff(baseRects, await rects(app.page)).join('; '), '亮的方式不推動版面').toBe('');
    expect(await paletteProblems(app.page, [target])).toEqual([]);
    expect(await consoleLines(app.page)).toEqual([]);
  });

  it('highlight 是 null:什麼都不亮;再問一次(上一個亮著)→ 新回答是 null 時亮就收掉', async () => {
    await loadCard(app.page);
    const baseSig = await signatures(app.page);
    await script(app.page, { answer: 'LIT-FIRST', suggestion: 'continue', highlight: 'next' }, { answer: 'NO-LIGHT', suggestion: 'continue', highlight: null });
    await ask(app.page, 'Q1');
    expect(await answered(app.page, 'LIT-FIRST')).toBe(true);
    expect(litButtons(baseSig, await signatures(app.page))).toEqual(['下一個']);
    await ask(app.page, 'Q2');
    expect(await answered(app.page, 'NO-LIGHT')).toBe(true);
    expect(litButtons(baseSig, await signatures(app.page)), '新回答不亮 → 舊的亮收掉').toEqual([]);
  });

  it('按任何按鈕(這裡:換類別 → 取消)亮就收掉;卡沒換,問答區塊的回答還在', async () => {
    await loadCard(app.page);
    const baseSig = await signatures(app.page);
    await script(app.page, { answer: 'STAYS-LIT', suggestion: 'continue', highlight: 'next' });
    await ask(app.page, 'Q');
    expect(await answered(app.page, 'STAYS-LIT')).toBe(true);
    expect(litButtons(baseSig, await signatures(app.page))).toEqual(['下一個']);
    await clickButton(app.page, '換類別');
    expect(await waitFor(app.page, BUTTON('取消'))).toBe(true);
    await clickButton(app.page, '取消');
    expect(await waitFor(app.page, BUTTON('下一個'))).toBe(true);
    await sleep(200);
    expect(litButtons(baseSig, await signatures(app.page)), '按過別的按鈕之後亮要收掉').toEqual([]);
  });

  it('suggestion 是 back 而且 highlight 是 null:回答下面剛好一行「AI 建議先複習基礎。」、什麼都不亮;別的情形沒有這一行', async () => {
    await loadCard(app.page);
    const baseSig = await signatures(app.page);
    await script(app.page,
      { answer: 'BACK-NO-PREREQ', suggestion: 'back', highlight: null },
      { answer: 'BACK-WITH-PREREQ', suggestion: 'back', highlight: { prereq: 'sec-0003' } },
      { answer: 'CONTINUE-ONE', suggestion: 'continue', highlight: 'next' },
      { answer: 'DEEPEN-FLOOR', suggestion: 'deepen', highlight: null },
      { error: 'failed', message: SIDECAR_MESSAGES.failed });
    await ask(app.page, 'Q1');
    expect(await answered(app.page, 'BACK-NO-PREREQ')).toBe(true);
    const text = (await panelInfo(app.page)).text;
    expect((text.match(new RegExp(TEXT.reviewBasics, 'g')) ?? []).length, `固定一行「${TEXT.reviewBasics}」剛好一次:${text}`).toBe(1);
    expect(text.indexOf(TEXT.reviewBasics), '那一行在回答後面').toBeGreaterThan(text.indexOf('BACK-NO-PREREQ'));
    expect(litButtons(baseSig, await signatures(app.page)), 'highlight 是 null 就不亮').toEqual([]);
    for (const [needle, qn] of [['BACK-WITH-PREREQ', 'Q2'], ['CONTINUE-ONE', 'Q3'], ['DEEPEN-FLOOR', 'Q4']] as const) {
      await ask(app.page, qn);
      expect(await answered(app.page, needle)).toBe(true);
      expect((await panelInfo(app.page)).text, `${needle}:沒有複習基礎那一行`).not.toContain(TEXT.reviewBasics);
    }
    await ask(app.page, 'Q5');
    expect(await answered(app.page, TEXT.failed)).toBe(true);
    expect((await panelInfo(app.page)).text, '錯誤訊息旁沒有複習基礎那一行').not.toContain(TEXT.reviewBasics);
  });

  it('錯誤(四種)不亮任何按鈕、不送任何換卡動作', async () => {
    await loadCard(app.page);
    const baseSig = await signatures(app.page);
    for (const kind of ['unreadable', 'no-model', 'budget', 'failed'] as const) {
      await script(app.page, { error: kind, message: SIDECAR_MESSAGES[kind] });
      await ask(app.page, `Q-${kind}`);
      expect(await answered(app.page, ERROR_TEXT[kind])).toBe(true);
      expect(litButtons(baseSig, await signatures(app.page)), `${kind}:不亮`).toEqual([]);
    }
    for (const m of MOVERS) expect(await methods(app.page)).not.toContain(m);
  });

  it('顏色:問答區塊、輸入框、「問」按鈕、追問按鈕、錯誤與暫定字樣都只用 --hud-* 的設計色,沒有 style 屬性', async () => {
    await loadCard(app.page);
    await script(app.page,
      { answer: 'PALETTE-ANSWER', provisional: true, suggestion: 'back', highlight: null, followups: ['追問甲', '追問乙'] },
      { error: 'budget', message: SIDECAR_MESSAGES.budget });
    await ask(app.page, 'Q1');
    expect(await answered(app.page, 'PALETTE-ANSWER')).toBe(true);
    expect(await paletteProblems(app.page)).toEqual([]);
    await ask(app.page, 'Q2');
    expect(await answered(app.page, TEXT.budget)).toBe(true);
    expect(await paletteProblems(app.page)).toEqual([]);
  });
});

// ───────────────────────────── 3. 換卡、送出中按「下一個」、晚到的回答(每條自己開一個 app:會學掉卡)

describe('T69 問 AI:換卡與晚到的回答', () => {
  it('送出中按「下一個」:照常換卡(不是 busy)、舊問答清掉、輸入框恢復可用;之後才到的舊回答不會出現在新卡上,也不再輪詢', async () => {
    const app = await open({ viewport: WIDE });
    const page = app.page;
    await loadCard(page);
    const titleBefore = (await cardRegion(page)).title;
    await script(page, { answer: 'LATE-ANSWER-OLD', suggestion: 'continue', highlight: 'next', followups: ['LATE-FOLLOWUP'] }, { answer: 'NEW-CARD-ANSWER', suggestion: 'continue', highlight: null });
    await setWaiting(page, true);
    await ask(page, 'QUESTION-OLD');
    expect(await waitFor(page, `document.body.innerText.includes(${JSON.stringify(TEXT.asking)})`)).toBe(true);
    // 讓下一次輪詢的回應攔在路上:答案已經算好,但「回去」晚到
    await setWaiting(page, false);
    const polls = (await pollCalls(page)).length;
    await holdPolls(page);
    expect(await waitFor(page, `window.__t69.pollTimes.length > ${polls}`, 6000), '要有一個輪詢在路上').toBe(true);
    await clickButton(page, '下一個');
    expect(await waitFor(page, `document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(titleBefore)}`, 10_000), `按「下一個」要換卡;畫面文字:${await pageText(page)}`).toBe(true);
    const text0 = await pageText(page);
    expect(text0, '不是 busy').not.toContain(BUSY_MESSAGE);
    expect(await methods(page)).toContain('teach.next');
    await releasePolls(page);
    await sleep(900);
    const text = await pageText(page);
    expect(text, '晚到的舊回答不能出現在新卡').not.toContain('LATE-ANSWER-OLD');
    expect(text).not.toContain('LATE-FOLLOWUP');
    expect((await panelInfo(page)).text.trim(), '新卡的問答區塊是空的').toBe('');
    expect(text).not.toContain(TEXT.asking);
    expect(await disabledOf(page, INPUT), '換卡之後輸入框可用').toBe(false);
    expect(await disabledOf(page, BUTTON('問')), '換卡之後「問」可用').toBe(false);
    const idle = (await pollCalls(page)).length;
    await sleep(1500);
    expect((await pollCalls(page)).length, '換卡之後不再輪詢舊的問').toBe(idle);
    // 新卡上照常能問
    await ask(page, 'QUESTION-NEW');
    expect(await answered(page, 'NEW-CARD-ANSWER')).toBe(true);
    expect((await askCalls(page)).map((c) => c.params)).toEqual([{ question: 'QUESTION-OLD' }, { question: 'QUESTION-NEW' }]);
  });

  it('換卡(按「下一個」)清掉舊問答:回答、追問按鈕、暫定、亮都沒有;localStorage 與 sessionStorage 沒存任何問答', async () => {
    const app = await open({ viewport: WIDE });
    const page = app.page;
    await loadCard(page);
    const baseSig = await signatures(page);
    await script(page, { answer: 'CLEAR-ME-ANSWER', provisional: true, suggestion: 'continue', highlight: 'next', followups: ['CLEAR-ME-FOLLOW'] });
    await ask(page, 'CLEAR-ME-QUESTION');
    expect(await answered(page, 'CLEAR-ME-ANSWER')).toBe(true);
    const stored = await page.evaluate<string>(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`);
    for (const needle of ['CLEAR-ME-ANSWER', 'CLEAR-ME-QUESTION', 'CLEAR-ME-FOLLOW']) expect(stored, `問答不寫進瀏覽器儲存(${needle})`).not.toContain(needle);
    const title = (await cardRegion(page)).title;
    await clickButton(page, '下一個');
    expect(await waitFor(page, `document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(title)}`, 10_000)).toBe(true);
    await sleep(300);
    const text = await pageText(page);
    for (const needle of ['CLEAR-ME-ANSWER', 'CLEAR-ME-FOLLOW', TEXT.provisional]) expect(text, `換卡後不該還有 ${needle}`).not.toContain(needle);
    expect((await panelInfo(page)).text.trim()).toBe('');
    expect(Object.keys(await signatures(page)).filter((k) => baseSig[k] !== undefined).length).toBeGreaterThan(0);
  });

  it('跟著先備按鈕換卡(followPrereq)也清掉問答', async () => {
    const app = await open({ viewport: WIDE, prereq: true });
    const page = app.page;
    await loadCard(page);
    await script(page, { answer: 'PREREQ-CLEAR-ANSWER', suggestion: 'back', highlight: { prereq: 'sec-0003' }, followups: ['PREREQ-CLEAR-FOLLOW'] });
    await ask(page, 'Q');
    expect(await answered(page, 'PREREQ-CLEAR-ANSWER')).toBe(true);
    const title = (await cardRegion(page)).title;
    await clickButton(page, '預檢請求');
    expect(await waitFor(page, `document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(title)}`, 10_000), `畫面文字:${await pageText(page)}`).toBe(true);
    await sleep(300);
    expect(await pageText(page)).not.toContain('PREREQ-CLEAR-ANSWER');
    expect((await panelInfo(page)).text.trim()).toBe('');
  });

  it('關窗再開(重新載入):沒有舊問答;輸入框是空的', async () => {
    const app = await open({ viewport: WIDE });
    const page = app.page;
    await loadCard(page);
    await script(page, { answer: 'RELOAD-ANSWER', suggestion: 'continue', highlight: null });
    await ask(page, 'RELOAD-QUESTION');
    expect(await answered(page, 'RELOAD-ANSWER')).toBe(true);
    await loadCard(page);
    expect(await pageText(page)).not.toContain('RELOAD-ANSWER');
    expect((await panelInfo(page)).text.trim()).toBe('');
    expect(await page.evaluate<string>(`${INPUT}.value`)).toBe('');
  });

  it('沒有模型 / 到上限時,「下一個」照常能按:按了就換卡', async () => {
    for (const kind of ['no-model', 'budget'] as const) {
      const app = await open({ viewport: WIDE });
      const page = app.page;
      await loadCard(page);
      await script(page, { error: kind, message: SIDECAR_MESSAGES[kind] });
      await ask(page, 'Q');
      expect(await answered(page, ERROR_TEXT[kind])).toBe(true);
      expect(await disabledOf(page, BUTTON('下一個')), `${kind}:「下一個」不能被停用`).toBe(false);
      const title = (await cardRegion(page)).title;
      await clickButton(page, '下一個');
      expect(await waitFor(page, `document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(title)}`, 10_000), `${kind}:按下一個要換卡;畫面文字:${await pageText(page)}`).toBe(true);
      expect(await methods(page)).toContain('teach.next');
      await app.close();
      apps.splice(apps.indexOf(app), 1);
    }
  });

  it('「這個類別學完了」的畫面沒有輸入框也沒有問答區塊', async () => {
    const app = await open({ viewport: WIDE });
    const page = app.page;
    await loadCard(page);
    for (let i = 0; i < 6 && !(await pageText(page)).includes(FINISHED_MESSAGE); i += 1) {
      const title = (await cardRegion(page)).title;
      await clickButton(page, '下一個');
      await waitFor(page, `document.body.innerText.includes(${JSON.stringify(FINISHED_MESSAGE)}) || (document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(title)})`, 10_000);
    }
    expect(await pageText(page), '要走到「學完了」').toContain(FINISHED_MESSAGE);
    expect(await page.evaluate<boolean>(`Boolean(${INPUT})`), '學完了的畫面沒有輸入框').toBe(false);
    expect((await panelInfo(page)).text.trim()).toBe('');
    expect(await page.evaluate<boolean>(`Boolean(${BUTTON('問')})`)).toBe(false);
  });
});

// ───────────────────────────── 4. 深入進行中(協調者 -13 補丁)

describe('T69 問 AI:深入生成中不能問(補丁)', () => {
  it('生成中:輸入框與「問」停用、顯示固定一行字、不送 teach.ask;結束後輸入恢復、字樣消失、按鈕矩形差 0', async () => {
    const app = await open({ viewport: WIDE, tall: true });
    const page = app.page;
    await loadCard(page);
    const baseRects = await rects(page);
    expect(await disabledOf(page, INPUT), '前提:平常輸入框可用').toBe(false);
    await deepenMode(page);
    await clickButton(page, '深入這個');
    expect(await waitFor(page, `document.body.innerText.includes(${JSON.stringify(TEXT.deepenRunning)})`, 10_000), `生成中要顯示「${TEXT.deepenRunning}」;畫面文字:${await pageText(page)}`).toBe(true);
    expect(await disabledOf(page, INPUT), '生成中輸入框停用').toBe(true);
    expect(await disabledOf(page, BUTTON('問')), '生成中「問」停用').toBe(true);
    await typeInto(page, '生成中想問');
    await clickButton(page, '問');
    await sleep(500);
    expect(await askCalls(page), '停用就不該送出').toEqual([]);
    const during = await rects(page);
    expect(rectDiff(baseRects, during, MAIN), '生成中按鈕矩形差 0').toEqual([]);
    expect(await consoleLines(page)).toEqual([]);
    await finishDeepen(page);
    expect(await waitFor(page, `!document.body.innerText.includes(${JSON.stringify(TEXT.deepenRunning)}) && !document.body.innerText.includes('正在產生')`, 10_000), `結束後固定字樣要消失;畫面文字:${await pageText(page)}`).toBe(true);
    expect(await disabledOf(page, INPUT), '結束後輸入框恢復可用').toBe(false);
    expect(await disabledOf(page, BUTTON('問')), '結束後「問」恢復可用').toBe(false);
    expect(rectDiff(baseRects, await rects(page), MAIN), '結束後按鈕矩形差 0').toEqual([]);
    await script(page, { answer: 'AFTER-DEEPEN', suggestion: 'continue', highlight: null });
    await ask(page, '結束後再問');
    expect(await answered(page, 'AFTER-DEEPEN')).toBe(true);
  });

  it('沒有在生成時不顯示那一行字', async () => {
    const app = await open({ viewport: WIDE });
    await loadCard(app.page);
    expect(await pageText(app.page)).not.toContain(TEXT.deepenRunning);
  });
});

// ───────────────────────────── 5. 版面:360 × 400、每個縮放層、捲到底(T47 / T49 / T50 的量法)

describe('T69 問 AI:版面(360 × 400,長卡,每個縮放層)', () => {
  const LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
  const LONG: AskReply = {
    answer: `很長的回答。${'同源政策是瀏覽器的安全機制,'.repeat(12)}還有一個很長的連續英文字串:${'x'.repeat(90)}`,
    provisional: true,
    suggestion: 'back',
    highlight: null,
    followups: ['這是一個三十個字左右的追問,用來量按鈕會不會把版面撐出去', `${'y'.repeat(40)}`, '短問'],
  };
  let app: AskApp;
  beforeAll(async () => {
    app = await openShared({ viewport: SMALL, tall: true, prereq: true });
  });
  afterAll(async () => { await app?.close().catch(() => undefined); });

  it.each(LEVELS)('縮放 %d:回答、追問、暫定、複習基礎那一行都出現之後,沒有橫向捲動;按鈕矩形差 0(頂與底);捲到底黏底距離 ≤ 2;按鈕沒被蓋住', async (level) => {
    await app.page.evaluate(`(() => { localStorage.setItem('lc-teach-zoom', ${JSON.stringify(String(level))}); return true; })()`);
    await loadCard(app.page);
    const MAIN_AND_PREREQ = [...MAIN, '預檢請求'] as const;
    await scrollTo(app.page, 'top');
    const topBefore = await rects(app.page);
    await scrollTo(app.page, 'bottom');
    const bottomBefore = await rects(app.page);
    const gapBefore = await dockGap(app.page);
    await script(app.page, LONG);
    await ask(app.page, '長問題'.repeat(8));
    expect(await answered(app.page, '很長的回答'), `畫面文字:${await pageText(app.page)}`).toBe(true);
    const o = await overflow(app.page);
    expect(o.body, `${level}:.hud-body 沒有橫向捲動`).toBeLessThanOrEqual(0.5);
    expect(o.doc, `${level}:整頁沒有橫向捲動`).toBeLessThanOrEqual(0.5);
    expect(o.max, '前提:內容比視窗高(黏底塊黏著)').toBeGreaterThan(0);
    await scrollTo(app.page, 'top');
    expect(rectDiff(topBefore, await rects(app.page), MAIN_AND_PREREQ).join('; '), `${level}:捲到頂,回答出現前後按鈕矩形`).toBe('');
    await scrollTo(app.page, 'bottom');
    expect(rectDiff(bottomBefore, await rects(app.page), MAIN, 1).join('; '), `${level}:捲到底,回答出現前後黏底按鈕矩形(容許 1px:縮放時捲動範圍有小數)`).toBe('');
    const gap = await dockGap(app.page);
    expect(gap, `${level}:捲到底時黏底塊貼著底邊(≤ 2)`).toBeLessThanOrEqual(2);
    expect(Math.abs(gap - gapBefore), `${level}:黏底距離前後一樣`).toBeLessThanOrEqual(0.5);
    for (const where of ['top', 'bottom'] as const) {
      await scrollTo(app.page, where);
      expect(await coveredButtons(app.page), `${level}:捲到${where},黏底按鈕沒被問答區塊蓋住`).toEqual([]);
    }
    await scrollTo(app.page, Math.floor(o.max / 2));
    expect(await coveredButtons(app.page), `${level}:捲到中間,黏底按鈕沒被蓋住`).toEqual([]);
    const info = await panelInfo(app.page);
    expect(info.inScrollArea, '問答區塊在捲動區(.hud-body)裡').toBe(true);
    const wide = await app.page.evaluate<number>(`(() => { const p = ${PANEL}; const r = p.getBoundingClientRect(); return r.right - window.innerWidth; })()`);
    expect(wide, `${level}:問答區塊右緣不超出視窗`).toBeLessThanOrEqual(0.5);
  });

  it('回答換成錯誤、再換成沒有回答的狀態:按鈕矩形都差 0', async () => {
    await app.page.evaluate(`(() => { localStorage.setItem('lc-teach-zoom', '1'); return true; })()`);
    await loadCard(app.page);
    await scrollTo(app.page, 'bottom');
    const base = await rects(app.page);
    await script(app.page, LONG, { error: 'unreadable', message: SIDECAR_MESSAGES.unreadable }, { answer: '短', suggestion: 'continue', highlight: 'next' });
    for (const [q, needle] of [['Q1', '很長的回答'], ['Q2', TEXT.unreadable], ['Q3', '短']] as const) {
      await ask(app.page, q);
      expect(await answered(app.page, needle)).toBe(true);
      await scrollTo(app.page, 'bottom');
      expect(rectDiff(base, await rects(app.page), MAIN, 1).join('; '), `${needle}:黏底按鈕矩形(容許 1px)`).toBe('');
      expect((await overflow(app.page)).body).toBeLessThanOrEqual(0.5);
    }
  });
});

// ───────────────────────────── 6. 鍵盤

describe('T69 問 AI:鍵盤(輸入框的 Enter、打字不觸發快捷鍵、拿掉焦點後快捷鍵照常)', () => {
  let app: AskApp;
  let real: RealInput;
  beforeAll(async () => {
    app = await openShared({ viewport: WIDE });
    real = await RealInput.attach(app.page.url);
  });
  afterAll(async () => { await app?.close().catch(() => undefined); });
  afterAll(() => real?.close());

  const send = (method: string, params: Record<string, unknown>): Promise<void> => (real as unknown as { send(m: string, p: Record<string, unknown>): Promise<void> }).send(method, params);
  const SPECS: Record<string, { code: string; vk: number }> = {
    n: { code: 'KeyN', vk: 78 }, d: { code: 'KeyD', vk: 68 }, p: { code: 'KeyP', vk: 80 }, b: { code: 'KeyB', vk: 66 }, e: { code: 'KeyE', vk: 69 },
    '=': { code: 'Equal', vk: 187 }, '-': { code: 'Minus', vk: 189 }, '0': { code: 'Digit0', vk: 48 }, '1': { code: 'Digit1', vk: 49 }, ' ': { code: 'Space', vk: 32 },
  };
  /** 真的一個字一個字敲進目前有焦點的元素(keydown → char → keyup) */
  async function typeChars(text: string): Promise<void> {
    for (const ch of text) {
      const spec = SPECS[ch];
      if (!spec) throw new Error(`typeChars 不認得 ${ch}`);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code: spec.code, windowsVirtualKeyCode: spec.vk, text: ch });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: spec.code, windowsVirtualKeyCode: spec.vk });
    }
  }
  const focusInput = (): Promise<boolean> => app.page.evaluate<boolean>(`(() => { const el = ${INPUT}; if (!el) return false; el.focus(); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); return document.activeElement === el; })()`);

  it('輸入框有焦點時打字:字進輸入框、不觸發任何動作(沒有 teach.next / deepen)、縮放不變、卡不動', async () => {
    await loadCard(app.page);
    const region = await cardRegion(app.page);
    expect(await focusInput(), `輸入框要能拿到焦點;畫面文字:${await pageText(app.page)}`).toBe(true);
    const zoomBefore = await app.page.evaluate<string>(`getComputedStyle(document.querySelector('.lc-scale')).zoom`);
    await typeChars('n d e p b = - 0 1');
    expect(await app.page.evaluate<string>(`${INPUT}.value`), '打的字就是輸入框的內容').toBe('n d e p b = - 0 1');
    const sent = await methods(app.page);
    for (const m of MOVERS) expect(sent, `打字不能觸發 ${m}`).not.toContain(m);
    expect(await app.page.evaluate<string>(`getComputedStyle(document.querySelector('.lc-scale')).zoom`)).toBe(zoomBefore);
    expect(await cardRegion(app.page)).toEqual(region);
  });

  it('Enter 送出(送出的字就是輸入框的字);空白按 Enter 不送', async () => {
    await loadCard(app.page);
    await script(app.page, { answer: 'ENTER-ANSWER', suggestion: 'continue', highlight: null });
    expect(await focusInput()).toBe(true);
    await real.key('Enter');
    await sleep(300);
    expect(await askCalls(app.page), '空的按 Enter 不送').toEqual([]);
    await typeChars(' ');
    await real.key('Enter');
    await sleep(300);
    expect(await askCalls(app.page), '全是空白按 Enter 不送').toEqual([]);
    await typeChars('n e');
    await real.key('Enter');
    expect(await answered(app.page, 'ENTER-ANSWER')).toBe(true);
    expect((await askCalls(app.page)).map((c) => c.params)).toEqual([{ question: expect.stringMatching(/^\s*n e$/) as unknown as string }]);
  });

  it('輸入法組字中(isComposing)按 Enter 不送出(工單沒寫,中文使用者每天碰到)', async () => {
    await loadCard(app.page);
    expect(await focusInput()).toBe(true);
    await typeInto(app.page, '組字中的字');
    const sentBefore = (await askCalls(app.page)).length;
    await app.page.evaluate(`(() => { ${INPUT}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true })); return true; })()`);
    await sleep(400);
    expect((await askCalls(app.page)).length, '組字中的 Enter 是選字,不是送出').toBe(sentBefore);
  });

  it('拿掉焦點之後:Ctrl+= 縮放照常、鍵盤(Tab 到「下一個」再 Enter)照常換卡', async () => {
    await loadCard(app.page);
    expect(await focusInput()).toBe(true);
    await typeChars('n d');
    await app.page.evaluate(`(() => { ${INPUT}.blur(); document.body.focus(); return true; })()`);
    const zoom0 = await app.page.evaluate<string>(`getComputedStyle(document.querySelector('.lc-scale')).zoom`);
    await real.combo(KEYS.in[0]);
    expect(await waitFor(app.page, `getComputedStyle(document.querySelector('.lc-scale')).zoom !== ${JSON.stringify(zoom0)}`, 4000), '拿掉焦點後 Ctrl+= 還是縮放內容').toBe(true);
    await real.combo(KEYS.reset[0]);
    const title = (await cardRegion(app.page)).title;
    const focused = await app.page.evaluate<boolean>(`(() => { const b = ${BUTTON('下一個')}; b.focus(); return document.activeElement === b; })()`);
    expect(focused, '「下一個」能拿到焦點').toBe(true);
    await real.key('Enter');
    expect(await waitFor(app.page, `document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(title)}`, 10_000), '鍵盤 Enter 按「下一個」要換卡').toBe(true);
    expect(await methods(app.page)).toContain('teach.next');
  });
});

// ───────────────────────────── 7. 靜態:AskPanel.svelte 不用 innerHTML / style 屬性 / 顏色字面;App.svelte 只有一個 {@html}

describe('T69 問 AI:原始碼的紅線(渲染測試之外的守門)', () => {
  const dir = join(TEACH_DIR, 'src');
  const stripComments = (s: string): string => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('工單 touches 的 AskPanel.svelte 存在', () => {
    expect(existsSync(join(dir, 'AskPanel.svelte')), 'apps/teach-card/src/AskPanel.svelte 要存在(工單 touches)').toBe(true);
  });

  it('AskPanel.svelte:沒有 {@html}、innerHTML / outerHTML / insertAdjacentHTML、style 屬性或 style: 指令、顏色字面(#hex、rgb()、hsl()、顏色名)', () => {
    const file = join(dir, 'AskPanel.svelte');
    expect(existsSync(file)).toBe(true);
    const src = stripComments(readFileSync(file, 'utf8'));
    expect(src).not.toMatch(/\{@html/);
    expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(src, '不用 style 屬性').not.toMatch(/\sstyle\s*=/);
    expect(src, '不用 style: 指令塞顏色').not.toMatch(/\sstyle:(?:color|background|border|outline|box-shadow|fill|stroke)/);
    expect(src, '顏色字面').not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/);
    expect(src, '顏色名').not.toMatch(/:\s*(?:white|black|red|green|blue|gray|grey|silver|orange|yellow|purple|pink|brown|cyan|magenta|navy|teal|maroon|olive|lime|aqua|fuchsia)\b/i);
  });

  it('App.svelte 的 {@html} 還是只有渲染卡片內文那一處(問答不走 {@html})', () => {
    const src = stripComments(readFileSync(join(dir, 'App.svelte'), 'utf8'));
    expect((src.match(/\{@html/g) ?? []).length).toBe(1);
    expect(src).toMatch(/\{@html shown\.html\}/);
  });
});

