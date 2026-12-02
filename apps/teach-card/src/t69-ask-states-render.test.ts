/**
 * T69 補測(顧問 -ca 裁定,協調者 -13 轉達;2026-11-27 兩次更正後的最終版):「問答」開始之後,黏底按鈕列一個像素都不能動;答案區自己捲動。測試 agent 寫;開發 worker 不改。
 * 起因:實作用負 margin 吃進按鈕列上方的間距,沒有回答時輸入列這樣放、有回答後不這樣放 → 短卡的按鈕列會跳。T45 / T47 / T49 的規則是「系統狀態字樣不推動按鈕」。
 * 最終規則:
 *   (a) 基準 = **送出問題後的第一幀**(「問中…」出現)。答案槽平時可以是 0 高,送出那一刻展開成固定高度,之後 等待中 / 答案出現後 / 錯誤字樣 / 再問 的
 *       按鈕列(下一個、換類別、深入這個)與「問」矩形差 0,`.hud-body.scrollHeight` 不變(槽固定高度,內容總高度不再變)。「送出前」不要求跟送出後同位置;換卡才收回。
 *   (b) 問答區的位置不限(按鈕列上或下都可),只要求:答案區在內文下面、答案很長時答案區自己有捲軸、不被黏底塊蓋住、捲得到。
 *   (c) T46 / T47 c / T48 / T49 / T50 既有測試原樣全綠(T47 c 量卡片本文下緣,不把問答區算進內文)——由那些檔守,不在這裡重寫。
 * 三組:短卡 360 × 480、長卡 360 × 480、最小視窗 360 × 400(短卡)。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  BUTTON,
  PANEL,
  SMALL,
  TEXT,
  WIDE,
  ask,
  loadCard,
  openAskApp,
  pageText,
  rectDiff,
  rects,
  scrollTo,
  script,
  setWaiting,
  waitFor,
  waitForPanelText,
  type AskApp,
  type AskReply,
  type Rects,
} from './t69-render-support.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const LABELS = ['下一個', '換類別', '深入這個', '問'] as const;
const apps: AskApp[] = [];
afterAll(async () => {
  for (const app of apps.splice(0)) await app.close().catch(() => undefined);
});

interface Measure {
  state: string;
  rects: Rects;
  height: number;
}
async function measure(app: AskApp, state: string): Promise<Measure> {
  await scrollTo(app.page, 'top');
  const r = await rects(app.page, true);
  const height = await app.page.evaluate<number>(`document.querySelector('.hud-body').scrollHeight`);
  return { state, rects: r, height };
}
function problems(first: Measure, other: Measure): string[] {
  const out = rectDiff(first.rects, other.rects, LABELS).map((p) => `${first.state} → ${other.state}:${p}`);
  if (Math.abs(first.height - other.height) > 0.5) out.push(`${first.state} → ${other.state}:內容總高度(.hud-body.scrollHeight)變了 ${first.height} → ${other.height}`);
  return out;
}
const asking = (app: AskApp): Promise<boolean> => waitFor(app.page, `document.body.innerText.includes(${JSON.stringify(TEXT.asking)})`);

const MEDIUM: AskReply = { answer: '因為清單已經排好了,看中間那一個就知道目標在左半還是右半。\n所以每次可以丟掉一半。', suggestion: 'continue', highlight: 'next', followups: ['沒排好會怎樣?', '最多要幾步?'], provisional: true };
const LONG_LINES = Array.from({ length: 80 }, (_, i) => `第 ${i + 1} 行:同源指協定、主機、埠號三者完全相同。`).join('\n');

const SETUPS: [string, Parameters<typeof openAskApp>[0]][] = [
  ['短卡 360 × 480', { viewport: WIDE }],
  ['長卡 360 × 480', { viewport: WIDE, tall: true }],
  ['最小視窗 360 × 400(短卡)', { viewport: SMALL }],
];

for (const [name, opts] of SETUPS) {
  describe(`T69 問 AI:送出之後按鈕列在每個狀態都不動(${name})`, () => {
    let app: AskApp;
    beforeAll(async () => {
      app = await openAskApp(opts);
      apps.push(app);
    });
    afterAll(async () => { await app?.close().catch(() => undefined); });

    it('送出後第一幀(問中…)為基準:等待中 / 答案出現後 / 再問的等待中 / 錯誤字樣,按鈕列(下一個、換類別、深入這個、問)矩形差 0、內容總高度不變', async () => {
      await loadCard(app.page);
      await script(app.page, MEDIUM, { error: 'unreadable', message: '側車訊息' });
      await setWaiting(app.page, true);
      await ask(app.page, '為什麼可以丟掉一半?');
      expect(await asking(app), `要顯示「${TEXT.asking}」;畫面文字:${await pageText(app.page)}`).toBe(true);
      const first = await measure(app, '送出後第一幀');
      await setWaiting(app.page, false);
      expect(await waitForPanelText(app.page, '看中間那一個', 10_000), `答案要出現;畫面文字:${await pageText(app.page)}`).toBe(true);
      const answered = await measure(app, '答案出現後');
      await setWaiting(app.page, true);
      await ask(app.page, '再問一次');
      expect(await asking(app), '再問也要顯示問中…').toBe(true);
      const again = await measure(app, '再問的等待中');
      await setWaiting(app.page, false);
      expect(await waitForPanelText(app.page, TEXT.unreadable, 10_000), `錯誤字樣要出現;畫面文字:${await pageText(app.page)}`).toBe(true);
      const errored = await measure(app, '錯誤字樣');
      expect([...problems(first, answered), ...problems(first, again), ...problems(first, errored)].join('\n')).toBe('');
    });

    it('答案很長(80 行 + 三個追問):答案區自己捲動(有自己的捲軸、不把頁面撐高);按鈕列與內容總高度仍不動;答案區在內文下面、捲得到、沒被黏底塊蓋住', async () => {
      await loadCard(app.page);
      await script(app.page, { answer: LONG_LINES, suggestion: 'continue', highlight: null, followups: ['追問甲', '追問乙', '追問丙'] });
      await setWaiting(app.page, true);
      await ask(app.page, '給我一個很長的回答');
      expect(await asking(app)).toBe(true);
      const first = await measure(app, '送出後第一幀');
      await setWaiting(app.page, false);
      expect(await waitForPanelText(app.page, '第 80 行', 10_000), `長答案要出現;畫面文字:${(await pageText(app.page)).slice(0, 200)}`).toBe(true);
      const after = await measure(app, '長答案出現後');
      expect(problems(first, after).join('\n')).toBe('');
      const scroller = await app.page.evaluate<{ found: boolean; overflowY: string; client: number; scroll: number; inScrollArea: boolean }>(`(() => {
        const panel = ${PANEL};
        if (!panel) return { found: false, overflowY: '', client: 0, scroll: 0, inScrollArea: false };
        const all = [panel, ...panel.querySelectorAll('*')];
        const s = all.find((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1);
        return s ? { found: true, overflowY: getComputedStyle(s).overflowY, client: s.clientHeight, scroll: s.scrollHeight, inScrollArea: Boolean(panel.closest('.hud-body')) } : { found: false, overflowY: '', client: 0, scroll: 0, inScrollArea: Boolean(panel.closest('.hud-body')) };
      })()`);
      expect(scroller.found, `答案區(或它裡面的一層)要有自己的捲軸(overflow-y: auto / scroll,而且內容比框高):${JSON.stringify(scroller)}`).toBe(true);
      expect(scroller.client, '答案區的高度是有限的').toBeLessThan(scroller.scroll);
      // 捲到底:答案區整塊在可見範圍內、沒有跟黏底塊重疊(沒被蓋住)、在內文下面
      await scrollTo(app.page, 'bottom');
      const gap = await app.page.evaluate<{ panelBottom: number; panelTop: number; bodyBottom: number; viewBottom: number; viewTop: number; dockOverlap: number; covered: boolean; inDock: boolean }>(`(() => {
        const panelEl = ${PANEL};
        const p = panelEl.getBoundingClientRect();
        const d = document.querySelector('.dock').getBoundingClientRect();
        const mid = document.elementFromPoint(p.x + p.width / 2, Math.min(p.bottom - 1, Math.max(p.top + 1, p.top + 20)));
        const hb = document.querySelector('.hud-body').getBoundingClientRect();
        return { panelBottom: p.bottom, panelTop: p.top, bodyBottom: document.querySelector('.body').getBoundingClientRect().bottom, viewBottom: hb.bottom, viewTop: hb.top, dockOverlap: Math.max(0, Math.min(p.bottom, d.bottom) - Math.max(p.top, d.top)), covered: !mid || !panelEl.contains(mid), inDock: Boolean(panelEl.closest('.dock')) };
      })()`);
      expect(gap.panelTop, '答案區在內文下面').toBeGreaterThanOrEqual(gap.bodyBottom - 0.5);
      expect(gap.panelBottom, '捲到底:答案區下緣在可見範圍內').toBeLessThanOrEqual(gap.viewBottom + 0.5);
      expect(gap.panelTop, '捲到底:答案區上緣在可見範圍內').toBeGreaterThanOrEqual(gap.viewTop - 0.5);
      // 答案區在黏底塊裡面就不算「跟黏底塊重疊」;不在裡面時,兩者不能疊
      if (!gap.inDock) expect(gap.dockOverlap, '捲到底:答案區沒有跟黏底塊重疊(沒被蓋住)').toBeLessThanOrEqual(0.5);
      expect(gap.covered, '捲到底:答案區沒被別的東西蓋住').toBe(false);
      expect(await app.page.evaluate<boolean>(`Boolean(${BUTTON('下一個')})`)).toBe(true);
    });
  });
}
