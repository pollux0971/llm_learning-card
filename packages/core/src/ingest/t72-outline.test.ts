/**
 * T72 單元測試 A:`runIngestOutline`(看大綱,第一步,只讀)。測試 agent 寫;開發 worker 不改。
 * 工單:docs/tickets/T72-ingest-outline.md「1. 看大綱」與 must_catch。介面見 t72-test-support.ts 檔頭。
 * 涵蓋:科目正規化與 200 字上限、離線、日上限(退出碼 1 / 2)、回應壞掉重試一次、8–12 個、空 / 重複 / 超長 title、
 *   順序照模型、stdout 只有編號行、stderr 有說明、stdout 原樣餵 parseTopicsFile 得同樣 N 個、一個位元組都不寫(排除 llm_call 帳本行)。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  loadOutline,
  loadParse,
  makeLearning,
  offlineT72Router,
  outlineJson,
  outlineTitles,
  t72Router,
  treeHashNoLlmCalls,
  type SpendFn,
} from './t72-test-support.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const ok: SpendFn = () => 0;
const learning = () => makeLearning([{ id: 'networking', name: '網路', require_raw: false }]);
const emptyDir = () => mkdtempSync(join(tmpdir(), 'lc-t72-empty-'));

describe('T72 A1. 大綱:成功的樣子', () => {
  it('8、10、12 個都成功:exitCode 0、topics 數量對、LLM 只被叫 1 次(task ingest.cards)', async () => {
    const outline = await loadOutline();
    for (const n of [8, 10, 12]) {
      const dir = learning();
      const t = t72Router({ outlineResponses: [outlineJson(outlineTitles(n))] });
      const r = await outline({ outDir: dir, router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
      expect(r.exitCode, `${n} 個:${r.stderr}`).toBe(0);
      expect(r.refused).toBeUndefined();
      expect(r.topics.length).toBe(n);
      expect(t.callCount()).toBe(1);
      expect(t.calls[0]!.task).toBe('ingest.cards');
    }
  });

  it('prompt 有獨立一行 `subject: <正規化後的科目>`(前後空白去掉、連續空白併一個)', async () => {
    const outline = await loadOutline();
    const t = t72Router();
    await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '  網路   概論 ', spendStatus: ok });
    expect(t.outlinePrompts().length).toBe(1);
    expect(t.outlinePrompts()[0]!.split('\n')).toContain('subject: 網路 概論');
  });

  it('順序:輸出與模型回傳的順序相同(不排序、不重排)', async () => {
    const outline = await loadOutline();
    const returned = ['Z 最後學', 'B 第二', 'M 中間', 'A 第一個其實', '九', '三', '八', '一', '十', '五'];
    const t = t72Router({ outlineResponses: [outlineJson(returned)] });
    const r = await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(0);
    expect(r.topics).toEqual(returned);
    expect(r.stdout.split('\n').filter((l) => l !== '')).toEqual(returned.map((x, i) => `${i + 1}. ${x}`));
  });

  it('stdout 只有編號行(沒有說明、沒有空行夾在中間、沒有表頭);說明那一行在 stderr、且提到 --topics-file', async () => {
    const outline = await loadOutline();
    const t = t72Router({ outlineResponses: [outlineJson(outlineTitles(9))] });
    const r = await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
    const lines = r.stdout.replace(/\n$/, '').split('\n');
    expect(lines.length).toBe(9);
    lines.forEach((l, i) => expect(l.startsWith(`${i + 1}. `), `第 ${i + 1} 行:${JSON.stringify(l)}`).toBe(true));
    expect(r.stdout).not.toMatch(/topics-file|存檔|刪掉/);
    expect(r.stderr).toMatch(/--topics-file/);
    expect(r.stderr).not.toMatch(/^\d+\. /m);
  });

  it('stdout 原樣餵給 parseTopicsFile,得到同樣的 N 個主題(同樣的順序)', async () => {
    const outline = await loadOutline();
    const parse = await loadParse();
    for (const n of [8, 12]) {
      const titles = outlineTitles(n, '3D 列印與 2024 年');
      const t = t72Router({ outlineResponses: [outlineJson(titles)] });
      const r = await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
      const parsed = parse(r.stdout);
      expect(parsed.refused).toBeUndefined();
      expect(parsed.topics).toEqual(r.topics);
      expect(parsed.topics.length).toBe(n);
      expect(parsed.tooLong).toEqual([]);
    }
  });

  it('title 的前後空白去掉、連續空白併一個(stdout 的每一行才是一個乾淨的主題)', async () => {
    const outline = await loadOutline();
    const raw = outlineTitles(8).map((x, i) => (i === 0 ? `  ${x.replace(' ', '   ')}  ` : x));
    const t = t72Router({ outlineResponses: [outlineJson(raw)] });
    const r = await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(0);
    expect(r.topics[0]).toBe(raw[0]!.trim().replace(/\s+/g, ' '));
  });
});

describe('T72 A2. 大綱:壞回應重試一次,仍壞就失敗、什麼都不寫', () => {
  const bad: [string, string][] = [
    ['7 個(少於 8)', outlineJson(outlineTitles(7))],
    ['13 個(多於 12)', outlineJson(outlineTitles(13))],
    ['有一個空 title', outlineJson([...outlineTitles(9), ''])],
    ['有一個只有空白的 title', outlineJson([...outlineTitles(9), '   '])],
    ['有兩個一樣的 title', outlineJson([...outlineTitles(9), '主題 A1'])],
    ['有兩個只差空白的 title(正規化後重複)', outlineJson([...outlineTitles(9), '主題  A1'])],
    ['有一個 title 超過 200 字元', outlineJson([...outlineTitles(9), '長'.repeat(201)])],
    ['不是 JSON', '這是一份大綱:1. 基礎 2. 進階'],
    ['是 JSON 但不是陣列', JSON.stringify({ topics: outlineTitles(9) })],
    ['元素缺 title', JSON.stringify(outlineTitles(9).map((t) => ({ name: t })))],
    ['title 不是字串', JSON.stringify([...outlineTitles(9), 42].map((t) => ({ title: t })))],
    ['空陣列', '[]'],
  ];
  for (const [name, text] of bad) {
    it(`${name}:兩次都這樣 → 共 2 次呼叫、exitCode 1、refused bad_response、stdout 空、目錄前後相同`, async () => {
      const outline = await loadOutline();
      const dir = learning();
      const before = treeHashNoLlmCalls(dir);
      const t = t72Router({ outlineResponses: [text] });
      const r = await outline({ outDir: dir, router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
      expect(r.exitCode).toBe(1);
      expect(r.refused).toBe('bad_response');
      expect(t.callCount(), '重試一次 = 共 2 次').toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr.length).toBeGreaterThan(0);
      expect(treeHashNoLlmCalls(dir)).toBe(before);
    });
  }

  it('第一次壞、第二次好:成功,共 2 次呼叫,輸出是第二次的', async () => {
    const outline = await loadOutline();
    const good = outlineTitles(8, '第二次');
    const t = t72Router({ outlineResponses: [outlineJson(outlineTitles(5)), outlineJson(good)] });
    const r = await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(0);
    expect(t.callCount()).toBe(2);
    expect(r.topics).toEqual(good);
  });

  it('第一次就好:不多叫第二次', async () => {
    const outline = await loadOutline();
    const t = t72Router();
    await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
    expect(t.callCount()).toBe(1);
  });

  it('剛好 200 個字元的 title 可以;201 個不行(T55 的上限)', async () => {
    const outline = await loadOutline();
    const edge = [...outlineTitles(7), '長'.repeat(200)];
    const t = t72Router({ outlineResponses: [outlineJson(edge)] });
    const r = await outline({ outDir: learning(), router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode, r.stderr).toBe(0);
    expect(r.topics[7]!.length).toBe(200);
  });
});

describe('T72 A3. 大綱:科目不合法、離線、日上限 → 不呼叫 LLM、什麼都不寫', () => {
  for (const [name, subject] of [['只有空白', '   '], ['空字串', ''], ['201 個字', '字'.repeat(201)]] as const) {
    it(`科目${name}:exitCode 1、refused subject_invalid、LLM 0 次、目錄前後相同`, async () => {
      const outline = await loadOutline();
      const dir = learning();
      const before = treeHashNoLlmCalls(dir);
      const t = t72Router();
      const r = await outline({ outDir: dir, router: t.router, category: 'networking', subject, spendStatus: ok });
      expect(r.exitCode).toBe(1);
      expect(r.refused).toBe('subject_invalid');
      expect(t.callCount()).toBe(0);
      expect(r.stdout).toBe('');
      expect(treeHashNoLlmCalls(dir)).toBe(before);
    });
  }

  it('科目剛好 200 個字元:可以(正規化後算)', async () => {
    const outline = await loadOutline();
    const t = t72Router();
    const r = await outline({ outDir: learning(), router: t.router, category: 'networking', subject: ` ${'字'.repeat(200)} `, spendStatus: ok });
    expect(r.exitCode, r.stderr).toBe(0);
  });

  it('離線且沒有本機模型:exitCode 1、refused offline、訊息有「大綱需要連線的模型」、LLM 0 次、沒有任何主題被印出、目錄前後相同', async () => {
    const outline = await loadOutline();
    const dir = learning();
    const before = treeHashNoLlmCalls(dir);
    const t = offlineT72Router();
    const r = await outline({ outDir: dir, router: t.router, category: 'networking', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(1);
    expect(r.refused).toBe('offline');
    expect(`${r.stdout}${r.stderr}`).toMatch(/大綱需要連線的模型/);
    expect(t.callCount()).toBe(0);
    expect(r.stdout, '離線不可以編出大綱').toBe('');
    expect(r.topics).toEqual([]);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('日上限已達(llm-spend 退出碼 1):exitCode 1、refused spend_reached、訊息有「日上限」、LLM 0 次、目錄前後相同', async () => {
    const outline = await loadOutline();
    const dir = learning();
    const before = treeHashNoLlmCalls(dir);
    const t = t72Router();
    const r = await outline({ outDir: dir, router: t.router, category: 'networking', subject: '網路概論', spendStatus: () => 1 });
    expect(r.exitCode).toBe(1);
    expect(r.refused).toBe('spend_reached');
    expect(`${r.stdout}${r.stderr}`).toMatch(/日上限/);
    expect(t.callCount()).toBe(0);
    expect(r.stdout).toBe('');
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('算不出今日花費(退出碼 2):不當成「還有預算」——exitCode 1、refused spend_unknown、訊息有「算不出」、LLM 0 次', async () => {
    const outline = await loadOutline();
    const dir = learning();
    const before = treeHashNoLlmCalls(dir);
    const t = t72Router();
    const r = await outline({ outDir: dir, router: t.router, category: 'networking', subject: '網路概論', spendStatus: async (): Promise<2> => 2 });
    expect(r.exitCode).toBe(1);
    expect(r.refused).toBe('spend_unknown');
    expect(`${r.stdout}${r.stderr}`).toMatch(/算不出/);
    expect(t.callCount()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('日上限檢查在呼叫 LLM 之前(spendStatus 被問到、而且 LLM 還沒被叫)', async () => {
    const outline = await loadOutline();
    const t = t72Router();
    let askedAtCalls = -1;
    await outline({
      outDir: learning(),
      router: t.router,
      category: 'networking',
      subject: '網路概論',
      spendStatus: () => {
        askedAtCalls = t.callCount();
        return 0;
      },
    });
    expect(askedAtCalls).toBe(0);
  });
});

describe('T72 A4. 大綱:一個位元組都不寫(跑前跑後整個輸出目錄比對;llm_call 帳本行排除——那是 router 照舊追加的花費紀錄)', () => {
  it('分類已存在:成功印出大綱後,目錄前後相同', async () => {
    const outline = await loadOutline();
    const dir = learning();
    const before = treeHashNoLlmCalls(dir);
    const r = await outline({ outDir: dir, router: t72Router().router, category: 'networking', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('分類不存在:成功印出大綱後,分類沒被建、categories.yaml 沒被寫、目錄前後相同', async () => {
    const outline = await loadOutline();
    const dir = makeLearning([]);
    const before = treeHashNoLlmCalls(dir);
    const r = await outline({ outDir: dir, router: t72Router().router, category: 'brand-new', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('輸出目錄連骨架都沒有(空目錄):成功後仍然是空目錄', async () => {
    const outline = await loadOutline();
    const dir = emptyDir();
    const before = treeHashNoLlmCalls(dir);
    const r = await outline({ outDir: dir, router: t72Router().router, category: 'brand-new', subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });
});
