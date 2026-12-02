/**
 * T69 補測(驗收 -01 看紅測試指出的三個缺口,協調者 -13 轉達):
 *   ① 問的時候按「深入這個」:舊的 ask 丟掉(晚到的回答不顯示)、畫面進入深入狀態(輸入停用、固定字樣出現)、深入結束後輸入恢復;
 *   ② `teach.ask` 被側車拒絕(bad-request)或輪詢回錯誤之後,輸入框不能卡在「問中…」:恢復可輸入,而且看得到一句說明;
 *   ③ 連點追問按鈕只送一次(送出中停用,同一個事件循環裡連按也一樣)。
 * 做法同 t69-ask-render.test.ts(攔截層在 t69-render-support.ts)。測試 agent 寫;開發 worker 不改。
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  BUTTON,
  INPUT,
  TEXT,
  WIDE,
  ask,
  askCalls,
  clickButton,
  deepenMode,
  failNextPoll,
  finishDeepen,
  holdPolls,
  loadCard,
  methods,
  openAskApp,
  pageText,
  panelInfo,
  pollCalls,
  rejectAsk,
  releasePolls,
  script,
  setWaiting,
  sleep,
  waitFor,
  waitForPanelText,
  type AskApp,
} from './t69-render-support.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const apps: AskApp[] = [];
afterAll(async () => {
  for (const app of apps.splice(0)) await app.close().catch(() => undefined);
});
/** 整個 describe 共用的瀏覽器(beforeAll 或 `app ??=`):由那個 describe 自己的 afterAll 關;檔案結束的 afterAll 只是兜底。 */
async function openShared(opts: Parameters<typeof openAskApp>[0] = { viewport: WIDE }): Promise<AskApp> {
  const app = await openAskApp(opts);
  apps.push(app);
  return app;
}
/** 在 `it` 裡開的瀏覽器:那個測試一結束就關(不拖到檔案結束;fix-chrome-leak)。不能在 beforeAll / 共用的地方用,那種用 openShared。 */
async function open(opts: Parameters<typeof openAskApp>[0] = { viewport: WIDE }): Promise<AskApp> {
  const app = await openShared(opts);
  onTestFinished(async () => {
    await app.close().catch(() => undefined);
    const i = apps.indexOf(app);
    if (i >= 0) apps.splice(i, 1);
  });
  return app;
}
const disabledOf = (page: AskApp['page'], find: string): Promise<boolean | null> => page.evaluate<boolean | null>(`(() => { const el = ${find}; return el ? el.disabled : null; })()`);

describe('T69 問 AI:問的時候按「深入這個」', () => {
  it('舊 ask 丟掉:晚到的回答不顯示、「問中…」收掉、進入深入狀態(固定字樣、輸入與「問」停用);深入結束後輸入恢復、問得動', async () => {
    const { page } = await open();
    await loadCard(page);
    await deepenMode(page);
    await script(page, { answer: 'LATE-IN-DEEPEN', suggestion: 'continue', highlight: 'next', followups: ['LATE-FOLLOW'] }, { answer: 'AFTER-DEEPEN', suggestion: 'continue', highlight: null });
    await ask(page, 'Q-before-deepen');
    expect(await waitFor(page, `document.body.innerText.includes(${JSON.stringify(TEXT.asking)})`)).toBe(true);
    // 答案已經算好,但回去的那個輪詢晚到
    const polls = (await pollCalls(page)).length;
    await holdPolls(page);
    expect(await waitFor(page, `window.__t69.pollTimes.length > ${polls}`, 6000), '要有一個輪詢在路上').toBe(true);
    await clickButton(page, '深入這個');
    expect(await waitFor(page, `document.body.innerText.includes(${JSON.stringify(TEXT.deepenRunning)})`, 10_000), `進入深入狀態要顯示「${TEXT.deepenRunning}」;畫面文字:${await pageText(page)}`).toBe(true);
    expect(await methods(page)).toContain('teach.deepen');
    await releasePolls(page);
    await sleep(900);
    const text = await pageText(page);
    expect(text, '深入開始時舊的 ask 丟掉,晚到的回答不能出現').not.toContain('LATE-IN-DEEPEN');
    expect(text).not.toContain('LATE-FOLLOW');
    expect(text, '「問中…」不能還掛著').not.toContain(TEXT.asking);
    expect(await disabledOf(page, INPUT), '深入中輸入框停用').toBe(true);
    expect(await disabledOf(page, BUTTON('問')), '深入中「問」停用').toBe(true);
    const idle = (await pollCalls(page)).length;
    await sleep(1500);
    expect((await pollCalls(page)).length, '深入開始後不再輪詢舊的問').toBe(idle);
    await finishDeepen(page);
    expect(await waitFor(page, `!document.body.innerText.includes(${JSON.stringify(TEXT.deepenRunning)})`, 10_000), '深入結束固定字樣要消失').toBe(true);
    expect(await disabledOf(page, INPUT), '深入結束輸入恢復').toBe(false);
    expect(await disabledOf(page, BUTTON('問'))).toBe(false);
    expect((await panelInfo(page)).text.trim(), '舊問答沒有回來').toBe('');
    await ask(page, 'Q-after-deepen');
    expect(await waitForPanelText(page, 'AFTER-DEEPEN', 10_000)).toBe(true);
  });
});

describe('T69 問 AI:側車拒絕或輪詢出錯,輸入框不卡在「問中…」', () => {
  it('teach.ask 回 bad-request:「問中…」收掉、輸入框與「問」恢復可用、畫面有一句說明(問答區塊有字);之後照常能問', async () => {
    const { page } = await open();
    await loadCard(page);
    await rejectAsk(page, { kind: 'bad-request', message: '這一列不是合法的請求。' });
    await ask(page, 'Q-rejected');
    expect(await waitFor(page, `!document.body.innerText.includes(${JSON.stringify(TEXT.asking)}) && !${INPUT}.disabled`, 8000), `被拒絕之後輸入框不能卡著;畫面文字:${await pageText(page)}`).toBe(true);
    expect(await disabledOf(page, BUTTON('問')), '「問」恢復可用').toBe(false);
    expect((await panelInfo(page)).text.trim().length, '要有一句說明讓人知道沒問成').toBeGreaterThan(0);
    expect(await askCalls(page)).toHaveLength(1);
    await rejectAsk(page, null);
    await script(page, { answer: 'OK-AGAIN', suggestion: 'continue', highlight: null });
    await ask(page, 'Q-again');
    expect(await waitForPanelText(page, 'OK-AGAIN', 10_000)).toBe(true);
  });

  it('teach.ask.poll 回錯誤:同樣收掉「問中…」、輸入恢復、有說明;輪詢停止', async () => {
    const { page } = await open();
    await loadCard(page);
    await setWaiting(page, true);
    await script(page, { answer: 'NEVER-SHOWN', suggestion: 'continue', highlight: null });
    await failNextPoll(page, { kind: 'internal', message: '內部發生問題,請稍後再試。' });
    await ask(page, 'Q-poll-error');
    expect(await waitFor(page, `!document.body.innerText.includes(${JSON.stringify(TEXT.asking)}) && !${INPUT}.disabled`, 10_000), `輪詢出錯之後輸入框不能卡著;畫面文字:${await pageText(page)}`).toBe(true);
    expect((await panelInfo(page)).text.trim().length, '要有一句說明').toBeGreaterThan(0);
    const polls = (await pollCalls(page)).length;
    await sleep(1600);
    expect((await pollCalls(page)).length, '出錯之後不再輪詢').toBe(polls);
  });
});

describe('T69 問 AI:連點追問只送一次', () => {
  it('同一個事件循環裡連按同一顆追問三下、再按另一顆:teach.ask 只多 1 次、字逐字等於被按的那顆;送出中兩顆都停用', async () => {
    const { page } = await open();
    await loadCard(page);
    await script(page, { answer: 'PICK-ONE', suggestion: 'continue', highlight: null, followups: ['追問甲', '追問乙', '追問丙'] }, { answer: 'AFTER-PICK', suggestion: 'continue', highlight: null });
    await ask(page, '第一個問題');
    expect(await waitForPanelText(page, 'PICK-ONE', 10_000)).toBe(true);
    await setWaiting(page, true);
    await page.evaluate(`(() => {
      const buttons = [...document.querySelectorAll('.ask-panel button')];
      const a = buttons.find((b) => b.textContent.trim() === '追問甲');
      const b = buttons.find((x) => x.textContent.trim() === '追問乙');
      a.click(); a.click(); a.click(); b.click();
      return true;
    })()`);
    await sleep(900);
    const sent = await askCalls(page);
    expect(sent.map((c) => c.params), '連點只送一次,而且是第一顆').toEqual([{ question: '第一個問題' }, { question: '追問甲' }]);
    expect(await waitFor(page, `document.body.innerText.includes(${JSON.stringify(TEXT.asking)})`)).toBe(true);
    expect(await page.evaluate<boolean>(`[...document.querySelectorAll('.ask-panel button')].every((b) => b.disabled)`) || (await panelInfo(page)).buttons.length === 0, '送出中追問按鈕停用(或先收掉)').toBe(true);
    await setWaiting(page, false);
    expect(await waitForPanelText(page, 'AFTER-PICK', 10_000)).toBe(true);
  });
});
