/**
 * 07-teach-card / phase-6(問 AI,T69 畫面)的步驟定義 —— T69 這一半。測試 agent 寫;開發 worker 不改。
 * 工單:docs/tickets/T69-teach-ask-panel.md。T68 那一半(側車回應)在 teach-card-phase6.steps.ts,兩邊的句子怎麼分見那個檔的檔頭。
 *
 * 接真的零件:真的 `App.svelte`(vite dev server + headless Chrome,`openApp`)+ 真的側車(單獨執行用的暫存複本)。
 * 「側車回了什麼」不是手寫的:T68 那一半的步驟已經對**真的側車子行程**(假雲端)問過,把每一輪的問題與 `teach.ask.poll` 回的 `ask` 記下來;
 * 這裡把那些**真實的回應**重播給畫面(攔截層 `apps/teach-card/src/t69-render-support.ts` 的 INIT_SCRIPT 把 `teach.ask` / `teach.ask.poll` 換成重播),
 * 在畫面上打同樣的問題、按「問」,然後量畫面。所以場景的 Given / When 驅動側車,Then 量「那個側車回應被畫成什麼樣子」。
 * 畫面重播在第一個畫面類的 Then 才起(Chrome 是重活),之後同一個場景共用同一個頁面。
 *
 * 句子:the answer {string} is shown under the card / the next button is highlighted / the deepen button is highlighted /
 *   the prerequisite hint highlights that prerequisite / the answer says the AI suggests reviewing the basics / no control is highlighted /
 *   no earlier question or answer is shown / the teach card says the answer could not be read and the person can ask again /
 *   the teach card says no AI is available right now / the next button still works / the answer is marked as provisional /
 *   the teach card says today's AI budget is used up。
 *
 * 只在 `@teach-card and @phase-6` 的場景掛 After。重活(Chrome)在 i9 跑。
 */
import { After, Then } from '@cucumber/cucumber';
import { strict as assert } from 'node:assert';
import type { LearningWorld } from './_world.js';
import { phase6Active, phase6Recorded } from './teach-card-phase6.steps.js';
import {
  TEXT,
  WIDE,
  ask,
  calls,
  cardRegion,
  clickButton,
  litButtons,
  loadCard,
  methods,
  openAskApp,
  pageText,
  panelInfo,
  rects,
  script,
  signatures,
  waitFor,
  waitForPanelText,
  type AskApp,
  type AskReply,
  type CardRegion,
  type Rects,
} from '../../apps/teach-card/src/t69-render-support.js';

const ERROR_TEXT: Record<string, string> = { unreadable: TEXT.unreadable, 'no-model': TEXT.noModel, budget: TEXT.budget, failed: TEXT.failed };

interface Screen {
  app: AskApp;
  baseSig: Record<string, string>;
  baseRegion: CardRegion;
  baseRects: Rects;
  /** 最後一輪的答案(或錯誤字樣),重播時等它出現 */
  last: { answer?: string; error?: string } | undefined;
  /** 重播的最後一輪問題;場景裡按過「下一個」的話,畫面也按過 */
  pressedNext: boolean;
}

const screens = new WeakMap<LearningWorld, Screen>();

After({ tags: '@teach-card and @phase-6' }, async function (this: LearningWorld) {
  const s = screens.get(this);
  if (!s) return;
  await s.app.close().catch(() => undefined);
  screens.delete(this);
});

function toReply(payload: { answer?: string | undefined; provisional?: boolean | undefined; suggestion?: string | undefined; highlight?: unknown; followups?: string[] | undefined; error?: string | undefined; message?: string | undefined }): AskReply {
  if (payload.error !== undefined) return { error: payload.error as AskReply['error'], message: payload.message ?? '' };
  return {
    answer: payload.answer ?? '',
    provisional: payload.provisional === true,
    suggestion: (payload.suggestion ?? 'continue') as AskReply['suggestion'],
    highlight: (payload.highlight ?? null) as AskReply['highlight'],
    followups: payload.followups ?? [],
  };
}

async function ensureScreen(world: LearningWorld): Promise<Screen> {
  const existing = screens.get(world);
  if (existing) return existing;
  assert.ok(phase6Active(world), '這個場景沒有 phase-6 的狀態');
  const rec = phase6Recorded(world);
  assert.ok(rec.asked.length > 0, '畫面要重播的問答是空的(T68 那一半沒有問過)');
  const app = await openAskApp({ viewport: WIDE, prereq: rec.unlearnedPrereq });
  await loadCard(app.page);
  const baseSig = await signatures(app.page);
  const baseRegion = await cardRegion(app.page);
  const baseRects = await rects(app.page);
  let last: Screen['last'];
  for (const round of rec.asked) {
    assert.ok(round.ask, `第 ${round.question} 輪沒有 ask 回應可以重播`);
    await script(app.page, toReply(round.ask));
    await ask(app.page, round.question);
    const needle = round.ask.error !== undefined ? (ERROR_TEXT[round.ask.error] ?? TEXT.failed) : (round.ask.answer ?? '');
    assert.ok(await waitForPanelText(app.page, needle, 20_000), `畫面要顯示 ${JSON.stringify(needle)};畫面文字:${await pageText(app.page)}`);
    last = round.ask.error !== undefined ? { error: round.ask.error } : { answer: round.ask.answer ?? '' };
  }
  const screen: Screen = { app, baseSig, baseRegion, baseRects, last, pressedNext: false };
  if (rec.pressedNext) {
    const title = baseRegion.title;
    await clickButton(app.page, '下一個');
    assert.ok(await waitFor(app.page, `document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(title)}`, 15_000), `按「下一個」要換卡;畫面文字:${await pageText(app.page)}`);
    screen.pressedNext = true;
  }
  screens.set(world, screen);
  return screen;
}

async function litNow(world: LearningWorld): Promise<string[]> {
  const s = await ensureScreen(world);
  return litButtons(s.baseSig, await signatures(s.app.page));
}

Then('the answer {string} is shown under the card', { timeout: 240_000 }, async function (this: LearningWorld, answer: string) {
  const s = await ensureScreen(this);
  const info = await panelInfo(s.app.page);
  assert.ok(info.text.includes(answer), `問答區塊要有 ${JSON.stringify(answer)}:${info.text}`);
  const bodyBottom = await s.app.page.evaluate<number>(`document.querySelector('.body').getBoundingClientRect().bottom`);
  assert.ok(info.top >= bodyBottom - 0.5, `回答要在卡片下面(回答頂 ${info.top},內文底 ${bodyBottom})`);
  assert.ok(info.inScrollArea && !info.inDock, '回答在捲動區裡、不在黏底塊');
  assert.deepEqual(await cardRegion(s.app.page), s.baseRegion, '卡片區塊(標題、內文、標示列)不能動');
});

Then('the next button is highlighted', { timeout: 240_000 }, async function (this: LearningWorld) {
  assert.deepEqual(await litNow(this), ['下一個']);
  const s = await ensureScreen(this);
  assert.ok(!(await methods(s.app.page)).includes('teach.next'), '只亮不按:側車沒收到 teach.next');
});

Then('the deepen button is highlighted', { timeout: 240_000 }, async function (this: LearningWorld) {
  assert.deepEqual(await litNow(this), ['深入這個']);
  const s = await ensureScreen(this);
  const sent = await methods(s.app.page);
  assert.ok(!sent.includes('teach.deepen'), '只亮不按:側車沒收到 teach.deepen');
});

Then('the prerequisite hint highlights that prerequisite', { timeout: 240_000 }, async function (this: LearningWorld) {
  assert.deepEqual(await litNow(this), ['預檢請求']);
  const s = await ensureScreen(this);
  assert.ok(!(await methods(s.app.page)).includes('teach.prereq'), '只亮不按:側車沒收到 teach.prereq');
});

Then('the answer says the AI suggests reviewing the basics', { timeout: 240_000 }, async function (this: LearningWorld) {
  const s = await ensureScreen(this);
  const info = await panelInfo(s.app.page);
  assert.ok(info.text.includes(TEXT.reviewBasics), `要有固定一行「${TEXT.reviewBasics}」:${info.text}`);
});

Then('no control is highlighted', { timeout: 240_000 }, async function (this: LearningWorld) {
  assert.deepEqual(await litNow(this), []);
});

Then('no earlier question or answer is shown', { timeout: 240_000 }, async function (this: LearningWorld) {
  const s = await ensureScreen(this);
  assert.ok(s.pressedNext, '場景要按過「下一個」');
  const rec = phase6Recorded(this);
  const text = await pageText(s.app.page);
  for (const round of rec.asked) {
    assert.ok(!text.includes(round.question), `換卡後不該還有前面的問題 ${round.question}`);
    if (round.ask?.answer) assert.ok(!text.includes(round.ask.answer), `換卡後不該還有前面的回答 ${round.ask.answer}`);
  }
  assert.equal((await panelInfo(s.app.page)).text.trim(), '', '新卡的問答區塊是空的');
});

Then('the teach card says the answer could not be read and the person can ask again', { timeout: 240_000 }, async function (this: LearningWorld) {
  const s = await ensureScreen(this);
  assert.ok((await panelInfo(s.app.page)).text.includes(TEXT.unreadable), `要有「${TEXT.unreadable}」`);
  const enabled = await s.app.page.evaluate<boolean>(`(() => { const i = document.querySelector('input'); const b = [...document.querySelectorAll('button')].find((x) => x.textContent.replace(/\\s+/g, '') === '問'); return Boolean(i) && !i.disabled && Boolean(b) && !b.disabled; })()`);
  assert.ok(enabled, '可以再問:輸入框與「問」都可用');
});

Then('the teach card says no AI is available right now', { timeout: 240_000 }, async function (this: LearningWorld) {
  const s = await ensureScreen(this);
  assert.ok((await panelInfo(s.app.page)).text.includes(TEXT.noModel), `要有「${TEXT.noModel}」`);
});

Then("the teach card says today's AI budget is used up", { timeout: 240_000 }, async function (this: LearningWorld) {
  const s = await ensureScreen(this);
  assert.ok((await panelInfo(s.app.page)).text.includes(TEXT.budget), `要有「${TEXT.budget}」`);
});

Then('the next button still works', { timeout: 240_000 }, async function (this: LearningWorld) {
  const s = await ensureScreen(this);
  const title = (await cardRegion(s.app.page)).title;
  const disabled = await s.app.page.evaluate<boolean>(`[...document.querySelectorAll('button')].find((b) => b.textContent.replace(/\\s+/g, '') === '下一個').disabled`);
  assert.equal(disabled, false, '「下一個」不能被停用');
  await clickButton(s.app.page, '下一個');
  assert.ok(await waitFor(s.app.page, `document.querySelector('h2') && document.querySelector('h2').textContent.trim() !== ${JSON.stringify(title)}`, 15_000), `按「下一個」要換卡;畫面文字:${await pageText(s.app.page)}`);
  assert.ok((await methods(s.app.page)).includes('teach.next'));
  assert.ok((await calls(s.app.page)).length > 0);
});

Then('the answer is marked as provisional', { timeout: 240_000 }, async function (this: LearningWorld) {
  const s = await ensureScreen(this);
  assert.ok((await panelInfo(s.app.page)).text.includes(TEXT.provisional), `要標「${TEXT.provisional}」`);
});
