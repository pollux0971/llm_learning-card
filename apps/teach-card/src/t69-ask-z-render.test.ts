/**
 * T69 補測(驗收 -01 改壞測試找到的三個缺口,協調者 -13 轉達,Z15 由顧問裁決):
 *   Z15 輪詢回「沒在問、也沒結果」(別的視窗 deepen,側車放棄這次 ask):
 *       還在等的這一次 → 當 failed:顯示「沒問成,請再問一次。」、停止輪詢、輸入框可再問、不亮任何按鈕;
 *       已被換卡 / 深入作廢的那一次 → 舊輪詢的回應靜默丟掉:畫面沒有字樣、沒有任何錯誤(未捕捉例外也算)。
 *   Z17 再問時,舊的「亮」要立刻收(不等新答案)。
 *   Z18 錯誤字樣要用錯誤色(:root 的 --hud-fail),不是一般字色(--hud-text)。
 * 做法同 t69-ask-render.test.ts。測試 agent 寫;開發 worker 不改。
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  BUTTON,
  INPUT,
  PANEL,
  TEXT,
  WIDE,
  abandonAsk,
  ask,
  clickButton,
  consoleLines,
  deepenMode,
  failHeldPoll,
  holdPolls,
  litButtons,
  loadCard,
  openAskApp,
  pageText,
  pollCalls,
  releasePolls,
  script,
  setWaiting,
  signatures,
  sleep,
  waitFor,
  type AskApp,
} from './t69-render-support.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** 側車自己的訊息(T68 的字樣) */
const SIDECAR_MESSAGES = {
  unreadable: '這次的回答看不懂,可以再問一次。',
  'no-model': '現在連不上雲端,也沒有可用的本機模型,沒辦法回答。可以先繼續讀。',
  budget: '今天問 AI 的額度已經用完了,明天再問。可以先繼續讀。',
  failed: '這次沒有問成功,可以再問一次。',
} as const;

const apps: AskApp[] = [];
afterAll(async () => {
  for (const app of apps.splice(0)) await app.close().catch(() => undefined);
});
/** 在 `it` 裡開的瀏覽器:那個測試一結束就關(不拖到檔案結束;fix-chrome-leak)。不能在 beforeAll / 共用的地方用,那種用 openShared。 */
async function open(): Promise<AskApp> {
  const app = await openAskApp({ viewport: WIDE });
  apps.push(app);
  onTestFinished(async () => {
    await app.close().catch(() => undefined);
    const i = apps.indexOf(app);
    if (i >= 0) apps.splice(i, 1);
  });
  return app;
}
const disabledOf = (page: AskApp['page'], find: string): Promise<boolean | null> => page.evaluate<boolean | null>(`(() => { const el = ${find}; return el ? el.disabled : null; })()`);
const has = (page: AskApp['page'], text: string): Promise<boolean> => waitFor(page, `document.body.innerText.includes(${JSON.stringify(text)})`);

describe('T69 Z17:再問時舊的亮立刻收', () => {
  it('第一個回答亮「下一個」;再問一次,新答案還沒回來(等待中)亮就要已經收掉;新答案亮別的就亮別的', async () => {
    const { page } = await open();
    await loadCard(page);
    const base = await signatures(page);
    await script(page, { answer: 'Z17-FIRST', suggestion: 'continue', highlight: 'next', followups: ['Z17-追問'] }, { answer: 'Z17-SECOND', suggestion: 'deepen', highlight: 'deepen' });
    await ask(page, 'Q1');
    expect(await has(page, 'Z17-FIRST')).toBe(true);
    expect(litButtons(base, await signatures(page)), '第一個回答要亮「下一個」').toEqual(['下一個']);
    await setWaiting(page, true);
    await ask(page, 'Q2');
    expect(await has(page, TEXT.asking), `送出後要顯示「${TEXT.asking}」`).toBe(true);
    expect(litButtons(base, await signatures(page)), '再問、新答案還沒回來:舊的亮已經收掉').toEqual([]);
    await sleep(600);
    expect(litButtons(base, await signatures(page)), '等待期間一直不亮').toEqual([]);
    await setWaiting(page, false);
    expect(await has(page, 'Z17-SECOND')).toBe(true);
    expect(litButtons(base, await signatures(page)), '新答案的亮').toEqual(['深入這個']);
  });

  it('點追問按鈕再問,也一樣:等待中不亮', async () => {
    const { page } = await open();
    await loadCard(page);
    const base = await signatures(page);
    await script(page, { answer: 'Z17B-FIRST', suggestion: 'continue', highlight: 'next', followups: ['Z17B-追問'] }, { answer: 'Z17B-SECOND', suggestion: 'continue', highlight: null });
    await ask(page, 'Q1');
    expect(await has(page, 'Z17B-FIRST')).toBe(true);
    expect(litButtons(base, await signatures(page))).toEqual(['下一個']);
    await setWaiting(page, true);
    const clicked = await page.evaluate<boolean>(`(() => { const b = [...${PANEL}.querySelectorAll('button')].find((x) => x.textContent === 'Z17B-追問'); if (!b) return false; b.click(); return true; })()`);
    expect(clicked).toBe(true);
    expect(await has(page, TEXT.asking)).toBe(true);
    expect(litButtons(base, await signatures(page)), '點追問再問:亮立刻收').toEqual([]);
    await setWaiting(page, false);
    expect(await has(page, 'Z17B-SECOND')).toBe(true);
  });
});

describe('T69 Z18:錯誤字樣用錯誤色', () => {
  it('四種錯誤:錯誤那一行的字色 = :root 的 --hud-fail、而且不等於一般字色 --hud-text(也不等於同一區塊正常回答的字色)', async () => {
    const { page } = await open();
    await loadCard(page);
    const kinds = { unreadable: TEXT.unreadable, 'no-model': TEXT.noModel, budget: TEXT.budget, failed: TEXT.failed } as const;
    await script(page, { answer: 'Z18-NORMAL', suggestion: 'continue', highlight: null });
    await ask(page, 'Qn');
    expect(await has(page, 'Z18-NORMAL')).toBe(true);
    const colorOf = (needle: string): Promise<string | null> => page.evaluate<string | null>(`(() => {
      const panel = ${PANEL};
      if (!panel) return null;
      const el = [...panel.querySelectorAll('*')].reverse().find((x) => x.children.length === 0 && x.textContent.includes(${JSON.stringify(needle)}));
      return el ? getComputedStyle(el).color : null;
    })()`);
    const rootColor = (name: string): Promise<string> => page.evaluate<string>(`(() => {
      const probe = document.createElement('span');
      document.body.appendChild(probe);
      probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(name)}).trim();
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    })()`);
    const fail = await rootColor('--hud-fail');
    const text = await rootColor('--hud-text');
    expect(fail, '設計色 --hud-fail 要存在').not.toBe('');
    expect(fail).not.toBe(text);
    const normal = await colorOf('Z18-NORMAL');
    expect(normal, '正常回答用一般字色').toBe(text);
    for (const [kind, message] of Object.entries(kinds)) {
      await script(page, { error: kind as keyof typeof kinds, message: SIDECAR_MESSAGES[kind as keyof typeof kinds] });
      await ask(page, `Q-${kind}`);
      expect(await has(page, message), `${kind}:要顯示「${message}」;畫面文字:${await pageText(page)}`).toBe(true);
      const c = await colorOf(message);
      expect(c, `${kind}:錯誤字樣的字色要是 --hud-fail(${fail}),不是一般字色(${text})`).toBe(fail);
    }
  });
});

describe('T69 Z15b:作廢之後才到的輪詢「錯誤」也靜默丟掉', () => {
  for (const how of ['下一個', '深入這個'] as const) {
    it(`被「${how}」作廢的那一次,晚到的舊輪詢被拒絕(internal)→ 畫面沒有「${TEXT.failed}」、沒有錯誤、問答區塊是空的、之後可再問`, async () => {
      const { page } = await open();
      await loadCard(page);
      if (how === '深入這個') await deepenMode(page);
      await script(page, { answer: 'Z15B-LATE', suggestion: 'continue', highlight: 'next' }, { answer: 'Z15B-AFTER', suggestion: 'continue', highlight: null });
      await setWaiting(page, true);
      await ask(page, 'Q-invalidated');
      expect(await has(page, TEXT.asking)).toBe(true);
      const polls = (await pollCalls(page)).length;
      await holdPolls(page);
      expect(await waitFor(page, `window.__t69.pollTimes.length > ${polls}`, 6000), '要有一個輪詢在路上').toBe(true);
      await clickButton(page, how);
      await sleep(300);
      await failHeldPoll(page, { kind: 'internal', message: '內部發生問題,請稍後再試。' });
      await releasePolls(page);
      await sleep(1200);
      const text = await pageText(page);
      expect(text, '作廢的那一次,舊輪詢的錯誤不能顯示失敗字樣').not.toContain(TEXT.failed);
      expect(text).not.toContain('Z15B-LATE');
      expect(text, '「問中…」不能還掛著').not.toContain(TEXT.asking);
      expect(await consoleLines(page), '沒有未捕捉例外').toEqual([]);
      if (how === '下一個') {
        await setWaiting(page, false);
        await ask(page, 'Q-after');
        expect(await has(page, 'Z15B-AFTER'), '作廢之後可以再問').toBe(true);
      }
    });
  }
});

describe('T69 Z15:輪詢回「沒在問也沒結果」', () => {
  it('(1) 還在等時回 {asking:false}、沒結果 → 當 failed:顯示固定字樣、停止輪詢、輸入框與「問」可再問、不亮任何按鈕、沒有錯誤;之後再問得到答案', async () => {
    const { page } = await open();
    await loadCard(page);
    const base = await signatures(page);
    await script(page, { answer: 'Z15-NEVER', suggestion: 'continue', highlight: 'next' }, { answer: 'Z15-AGAIN', suggestion: 'continue', highlight: null });
    await setWaiting(page, true);
    await ask(page, 'Q-abandoned');
    expect(await has(page, TEXT.asking)).toBe(true);
    await abandonAsk(page, true);
    expect(await has(page, TEXT.failed), `要顯示「${TEXT.failed}」,不能永遠「${TEXT.asking}」;畫面文字:${await pageText(page)}`).toBe(true);
    expect(await pageText(page), '「問中…」要收掉').not.toContain(TEXT.asking);
    expect(await pageText(page)).not.toContain('Z15-NEVER');
    const polls = (await pollCalls(page)).length;
    await sleep(1800);
    expect((await pollCalls(page)).length, '失敗後停止輪詢').toBeLessThanOrEqual(polls + 1);
    expect(await disabledOf(page, INPUT), '輸入框可再問').toBe(false);
    expect(await disabledOf(page, BUTTON('問')), '「問」可再問').toBe(false);
    expect(litButtons(base, await signatures(page)), '失敗不亮任何按鈕').toEqual([]);
    expect(await consoleLines(page), '沒有錯誤').toEqual([]);
    await abandonAsk(page, false);
    await setWaiting(page, false);
    await ask(page, 'Q-again');
    expect(await has(page, 'Z15-AGAIN'), '失敗之後再問得到答案').toBe(true);
  });

  for (const how of ['下一個', '深入這個'] as const) {
    it(`(2) 這一次已被「${how}」作廢,晚到的舊輪詢回 {asking:false}、沒結果 → 靜默丟掉:畫面沒有「${TEXT.failed}」、沒有任何錯誤`, async () => {
      const { page } = await open();
      await loadCard(page);
      if (how === '深入這個') await deepenMode(page);
      await script(page, { answer: 'Z15-LATE', suggestion: 'continue', highlight: 'next' });
      await setWaiting(page, true);
      await ask(page, 'Q-invalidated');
      expect(await has(page, TEXT.asking)).toBe(true);
      const polls = (await pollCalls(page)).length;
      await holdPolls(page);
      expect(await waitFor(page, `window.__t69.pollTimes.length > ${polls}`, 6000), '要有一個輪詢在路上').toBe(true);
      await clickButton(page, how);
      await sleep(300);
      await abandonAsk(page, true);
      await releasePolls(page);
      await sleep(1200);
      const text = await pageText(page);
      expect(text, '作廢的那一次,舊輪詢的回應不能顯示失敗字樣').not.toContain(TEXT.failed);
      expect(text).not.toContain('Z15-LATE');
      expect(text, '「問中…」不能還掛著').not.toContain(TEXT.asking);
      expect(await consoleLines(page), '沒有未捕捉例外、沒有錯誤輸出').toEqual([]);
    });
  }
});
