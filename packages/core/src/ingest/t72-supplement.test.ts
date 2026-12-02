/**
 * T72 補測(驗收 -1d 的 Stryker 67.90%,存活 121 個:docs/reviews/acceptance-T72.md §3、§5、§8)。測試 agent 寫;開發 worker 不改。
 * 全部用假 router(數呼叫、數探測),真呼叫 0、不碰金鑰、不碰真的 learning/。字樣只斷言「包含關鍵片段」,不釘整句標點。
 *
 * 分組:
 *   E 大綱的失敗字樣分得開:呼叫丟錯(只 1 次、不重試、「呼叫失敗」)vs 格式不對(2 次、「重試一次仍不合格」+ 原因)vs 呼叫前攔下;各種壞回應的 stderr 原因(釘 O12、O13)
 *   P 探測丟錯當離線:probeOnline / probeLocal 丟錯(大綱的 hasUsableModel 與主題檔的 isOnline 的 catch)
 *   M 主題檔 message:每種 entry 狀態那一行、「共 N 個主題:生成 M 個」、新建分類、全部已生成過那句(allAlready)、日上限停下那句、中途停下時已生成過的主題仍標已略過(釘 T15、T20)
 *   T 傳給 T55 的參數:today(新卡的 created)、levelZeroOnly(有沒有考題呼叫);沒初始化的目錄也能建新分類
 *   L 解析細節:編號與項目符號只認行首、後面要有空白或行尾;行號;只有超長行
 *   C CLI:--topics-file 沒給 --category(釘 C2)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import matter from 'gray-matter';
import { describe, expect, it, vi } from 'vitest';
import type { LlmResult, LlmRouter, LlmTask } from './types.js';
import {
  REPO_ROOT,
  cardIdsIn,
  loadOutline,
  loadParse,
  loadTopicsRun,
  makeLearning,
  numbered,
  outlineJson,
  outlineTitles,
  t72Router,
  treeHash,
  treeHashNoLlmCalls,
  type SpendFn,
} from './t72-test-support.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const TODAY = '2026-09-10';
const CAT = 'networking';
const ok: SpendFn = () => 0;
const learning = () => makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
const four = ['網路是什麼', '封包怎麼走', 'IP 位址', 'DNS 做什麼'];

interface PlainOptions {
  online?: boolean | 'throw';
  local?: boolean | 'throw';
  callThrows?: string;
  text?: string;
}
/** 最小的 router:自己決定 probeOnline / probeLocal 回什麼或丟錯、call 回固定文字或丟錯;數 call 次數 */
function plainRouter(opts: PlainOptions = {}): { router: LlmRouter; calls: () => number } {
  let n = 0;
  const router: LlmRouter = {
    async call(_task: LlmTask, _prompt: string): Promise<LlmResult> {
      n += 1;
      if (opts.callThrows !== undefined) throw new Error(opts.callThrows);
      return { text: opts.text ?? outlineJson(outlineTitles(9)), provider: 'fake', model: 'scripted', latency_ms: 0, provisional: false };
    },
    async probeOnline(): Promise<boolean> {
      if (opts.online === 'throw') throw new Error('探測炸了');
      return opts.online ?? true;
    },
    async probeLocal() {
      if (opts.local === 'throw') throw new Error('本機探測炸了');
      return { available: opts.local === true, models: [] };
    },
  };
  return { router, calls: () => n };
}

describe('T72 E. 大綱的失敗字樣分得開(O12、O13)', () => {
  it('呼叫本身丟錯:只呼叫 1 次(不重試)、refused bad_response、exitCode 1、stderr 有「呼叫失敗」與錯誤原因、沒有「重試一次仍不合格」、stdout 空', async () => {
    const outline = await loadOutline();
    const p = plainRouter({ callThrows: 'fetch failed: ECONNRESET' });
    const r = await outline({ outDir: learning(), router: p.router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(p.calls(), '呼叫丟錯不重試(重試只會多花錢)').toBe(1);
    expect(r.refused).toBe('bad_response');
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('呼叫失敗');
    expect(r.stderr).toContain('ECONNRESET');
    expect(r.stderr).not.toContain('重試一次仍不合格');
  });

  it('第一次回壞格式、第二次呼叫丟錯:算呼叫失敗(2 次呼叫),不是「重試一次仍不合格」', async () => {
    const outline = await loadOutline();
    let n = 0;
    const router: LlmRouter = {
      async call() {
        n += 1;
        if (n === 1) return { text: '[]', provider: 'fake', model: 'scripted', latency_ms: 0, provisional: false };
        throw new Error('第二次斷線');
      },
      async probeOnline() {
        return true;
      },
      async probeLocal() {
        return { available: false, models: [] };
      },
    };
    const r = await outline({ outDir: learning(), router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(n).toBe(2);
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain('呼叫失敗');
    expect(r.stderr).toContain('第二次斷線');
    expect(r.stderr).not.toContain('重試一次仍不合格');
  });

  it('重試後仍是壞格式:stderr 有「重試一次仍不合格」、沒有「呼叫失敗」;兩句是不同的字', async () => {
    const outline = await loadOutline();
    const t = t72Router({ outlineResponses: [outlineJson(outlineTitles(7))] });
    const r = await outline({ outDir: learning(), router: t.router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(t.callCount()).toBe(2);
    expect(r.stderr).toContain('重試一次仍不合格');
    expect(r.stderr).not.toContain('呼叫失敗');
  });

  const reasons: [string, string, string[]][] = [
    ['不是 JSON', '好的,以下是大綱', ['JSON']],
    ['是 JSON 但不是陣列', JSON.stringify({ topics: [] }), ['陣列']],
    ['7 個(少於 8)', outlineJson(outlineTitles(7)), ['8', '12', '7']],
    ['13 個(多於 12)', outlineJson(outlineTitles(13)), ['8', '12', '13']],
    ['缺 title', JSON.stringify(outlineTitles(9).map((t) => ({ name: t }))), ['title']],
    ['空 title', outlineJson([...outlineTitles(8), '  ']), ['空', '9']],
    ['重複 title', outlineJson([...outlineTitles(8), '主題 A1']), ['重複', '主題 A1']],
    ['超長 title', outlineJson([...outlineTitles(8), '長'.repeat(201)]), ['200']],
  ];
  for (const [name, text, fragments] of reasons) {
    it(`壞回應(${name}):stderr 帶原因,而且指到是哪一種`, async () => {
      const outline = await loadOutline();
      const t = t72Router({ outlineResponses: [text] });
      const r = await outline({ outDir: learning(), router: t.router, category: CAT, subject: '網路概論', spendStatus: ok });
      expect(r.refused).toBe('bad_response');
      for (const f of fragments) expect(r.stderr, `stderr 要有「${f}」`).toContain(f);
      expect(r.stderr).toContain('重試一次仍不合格');
    });
  }

  it('攔下的三句各不相同、彼此都不含對方的關鍵字(離線 / 日上限已達 / 算不出)', async () => {
    const outline = await loadOutline();
    const off = await outline({ outDir: learning(), router: plainRouter({ online: false, local: false }).router, category: CAT, subject: '網路概論', spendStatus: ok });
    const reached = await outline({ outDir: learning(), router: plainRouter().router, category: CAT, subject: '網路概論', spendStatus: () => 1 });
    const unknown = await outline({ outDir: learning(), router: plainRouter().router, category: CAT, subject: '網路概論', spendStatus: () => 2 });
    expect(new Set([off.stderr, reached.stderr, unknown.stderr]).size).toBe(3);
    expect(off.stderr).toContain('大綱需要連線的模型');
    expect(off.stderr).not.toMatch(/日上限|算不出/);
    expect(reached.stderr).toContain('日上限');
    expect(reached.stderr).not.toMatch(/大綱需要連線|算不出/);
    expect(unknown.stderr).toContain('算不出');
    expect(unknown.stderr).not.toMatch(/大綱需要連線|日上限/);
    for (const r of [off, reached, unknown]) expect(r.stderr).not.toMatch(/呼叫失敗|重試一次/);
  });

  it('科目不合法的字樣:提到科目、不是上面任何一句', async () => {
    const outline = await loadOutline();
    const r = await outline({ outDir: learning(), router: plainRouter().router, category: CAT, subject: '   ', spendStatus: ok });
    expect(r.refused).toBe('subject_invalid');
    expect(r.stderr).toContain('科目');
    expect(r.stderr).toContain('200');
  });

  it('成功時 stderr 的說明提到存檔與 --topics-file;stdout 每行一項、結尾有換行', async () => {
    const outline = await loadOutline();
    const r = await outline({ outDir: learning(), router: plainRouter().router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(r.exitCode).toBe(0);
    expect(r.stderr).toContain('--topics-file');
    expect(r.stderr).toContain('存檔');
    expect(r.stderr.endsWith('\n')).toBe(true);
    expect(r.stdout.endsWith('\n')).toBe(true);
    expect(r.stdout.split('\n').length).toBe(10);
  });
});

describe('T72 P. 探測丟錯當離線', () => {
  it('大綱:probeOnline 丟錯、沒有本機模型 → 離線(refused offline、LLM 0 次)', async () => {
    const outline = await loadOutline();
    const p = plainRouter({ online: 'throw', local: false });
    const r = await outline({ outDir: learning(), router: p.router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(r.refused).toBe('offline');
    expect(p.calls()).toBe(0);
  });

  it('大綱:probeOnline 回 false、probeLocal 丟錯 → 離線', async () => {
    const outline = await loadOutline();
    const p = plainRouter({ online: false, local: 'throw' });
    const r = await outline({ outDir: learning(), router: p.router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(r.refused).toBe('offline');
    expect(p.calls()).toBe(0);
  });

  it('大綱:兩個探測都丟錯 → 離線', async () => {
    const outline = await loadOutline();
    const p = plainRouter({ online: 'throw', local: 'throw' });
    const r = await outline({ outDir: learning(), router: p.router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(r.refused).toBe('offline');
    expect(p.calls()).toBe(0);
  });

  it('大綱:probeOnline 丟錯但有本機模型 → 不算離線(照呼叫,1 次)', async () => {
    const outline = await loadOutline();
    const p = plainRouter({ online: 'throw', local: true });
    const r = await outline({ outDir: learning(), router: p.router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(r.refused).toBeUndefined();
    expect(p.calls()).toBe(1);
  });

  it('大綱:雲端沒有、有本機模型 → 照呼叫(離線的定義是「兩個都沒有」)', async () => {
    const outline = await loadOutline();
    const p = plainRouter({ online: false, local: true });
    const r = await outline({ outDir: learning(), router: p.router, category: CAT, subject: '網路概論', spendStatus: ok });
    expect(r.refused).toBeUndefined();
    expect(p.calls()).toBe(1);
  });

  it('主題檔:probeOnline 丟錯 → 離線(refused offline、LLM 0 次、目錄前後相同、新分類沒被建)', async () => {
    const run = await loadTopicsRun();
    const dir = makeLearning([]);
    const before = treeHashNoLlmCalls(dir);
    const p = plainRouter({ online: 'throw' });
    const r = await run({ outDir: dir, router: p.router, category: 'brand-new', text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.refused).toBe('offline');
    expect(r.categoryCreated).toBe(false);
    expect(p.calls()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('主題檔:雲端沒有、只有本機模型 → 仍然拒絕(主題生成不降級到本機)', async () => {
    const run = await loadTopicsRun();
    const p = plainRouter({ online: false, local: true });
    const r = await run({ outDir: learning(), router: p.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.refused).toBe('offline');
    expect(p.calls()).toBe(0);
  });
});

describe('T72 M. 主題檔的 message 與每個 entry', () => {
  it('全部生成:每個主題一行「生成 N 張」帶主題名、結尾「共 4 個主題:生成 4 個」、沒有「全部已生成過」那句、沒有新建分類', async () => {
    const run = await loadTopicsRun();
    const r = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    const lines = r.message.split('\n');
    for (const t of four) {
      const line = lines.find((l) => l.includes(t));
      expect(line, `要有 ${t} 那一行`).toBeDefined();
      expect(line!).toMatch(/生成 3 張/);
    }
    expect(lines[lines.length - 1]).toContain('共 4 個主題');
    expect(lines[lines.length - 1]).toContain('生成 4 個');
    expect(r.message).not.toContain('新建分類');
    expect(r.message).not.toContain('每個主題都已經生成過');
    expect(r.message).not.toMatch(/失敗|未生成/);
  });

  it('有失敗的:失敗那行帶主題與原因、其他行照常、結尾數字是「共 4 個主題:生成 3 個」', async () => {
    const run = await loadTopicsRun();
    const r = await run({ outDir: learning(), router: t72Router({ failTopics: [four[1]!] }).router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    const lines = r.message.split('\n');
    const failed = lines.find((l) => l.includes(four[1]!))!;
    expect(failed).toContain('失敗');
    expect(failed).toContain('假的失敗');
    expect(lines.find((l) => l.includes(four[0]!))!).toMatch(/生成 3 張/);
    expect(lines[lines.length - 1]).toContain('共 4 個主題');
    expect(lines[lines.length - 1]).toContain('生成 3 個');
    expect(r.entries[1]!.message ?? '').toContain('假的失敗');
  });

  it('超長行:那一行寫「失敗」與「200」、帶那行文字;共幾個主題把它算進去(3 個主題:生成 2 個)', async () => {
    const run = await loadTopicsRun();
    const longLine = '長'.repeat(201);
    const r = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: `1. 甲\n2. ${longLine}\n3. 丙\n`, today: TODAY, spendStatus: ok });
    const line = r.message.split('\n').find((l) => l.includes(longLine))!;
    expect(line).toContain('失敗');
    expect(line).toContain('200');
    expect(r.message).toContain('共 3 個主題');
    expect(r.message).toContain('生成 2 個');
    expect(r.exitCode).not.toBe(0);
  });

  it('只有一部分已經生成過:那幾行寫「已經生成過」與「略過」,其他行是生成;沒有「全部已生成過」那句', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(four.slice(0, 2)), today: TODAY, spendStatus: ok });
    const r = await run({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    const lines = r.message.split('\n');
    for (const t of four.slice(0, 2)) {
      const l = lines.find((x) => x.includes(t))!;
      expect(l).toContain('已經生成過');
      expect(l).toContain('略過');
    }
    for (const t of four.slice(2)) expect(lines.find((x) => x.includes(t))!).toMatch(/生成 3 張/);
    expect(r.message).not.toContain('每個主題都已經生成過');
    expect(lines[lines.length - 1]).toContain('共 4 個主題');
    expect(lines[lines.length - 1]).toContain('生成 2 個');
    expect(r.exitCode).toBe(0);
  });

  it('全部已經生成過(重跑):有「每個主題都已經生成過」那句,而且說沒有呼叫模型、沒有新增卡片;結尾「生成 0 個」', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    const r = await run({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.message).toContain('每個主題都已經生成過');
    expect(r.message).toMatch(/沒有呼叫模型/);
    expect(r.message).toMatch(/沒有新增卡片/);
    const last = r.message.split('\n').pop()!;
    expect(last).toContain('共 4 個主題');
    expect(last).toContain('生成 0 個');
  });

  it('只有一個主題且已生成過:也是「全部已經生成過」(不是要 2 個以上才算)', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: '1. 甲\n', today: TODAY, spendStatus: ok });
    const r = await run({ outDir: dir, router: t72Router().router, category: CAT, text: '1. 甲\n', today: TODAY, spendStatus: ok });
    expect(r.message).toContain('每個主題都已經生成過');
  });

  it('已生成過的主題加一個失敗的:不是「全部已生成過」(每個都要是 already 才算)', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: '1. 甲\n', today: TODAY, spendStatus: ok });
    const r = await run({ outDir: dir, router: t72Router({ failTopics: ['乙'] }).router, category: CAT, text: '1. 甲\n2. 乙\n', today: TODAY, spendStatus: ok });
    expect(r.message).not.toContain('每個主題都已經生成過');
    expect(r.exitCode).not.toBe(0);
  });

  it('新分類:第一行就是「新建分類 <id>(require_raw: false)」(在每個主題的行之前)', async () => {
    const run = await loadTopicsRun();
    const r = await run({ outDir: makeLearning([]), router: t72Router().router, category: CAT, text: numbered(four.slice(0, 2)), today: TODAY, spendStatus: ok });
    const lines = r.message.split('\n');
    expect(lines[0]).toContain(`新建分類 ${CAT}`);
    expect(lines[0]).toContain('require_raw: false');
    expect(r.categoryCreated).toBe(true);
  });

  it('日上限中途達到:停下那一句(日上限)在主題行之後、最後一行之前;未生成的行帶主題;entry 的 message 也有那句;exitCode 非 0', async () => {
    const run = await loadTopicsRun();
    const t = t72Router();
    const spend: SpendFn = () => (t.topicOrder().length >= 2 ? 1 : 0);
    const r = await run({ outDir: learning(), router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: spend });
    const lines = r.message.split('\n');
    for (const gone of four.slice(2)) expect(lines.find((l) => l.includes(gone))!).toContain('未生成');
    const stopIdx = lines.findIndex((l) => l.includes('日上限'));
    expect(stopIdx).toBeGreaterThan(lines.findIndex((l) => l.includes(four[3]!)));
    expect(stopIdx).toBe(lines.length - 2);
    expect(lines[lines.length - 1]).toContain('共 4 個主題');
    expect(lines[lines.length - 1]).toContain('生成 2 個');
    for (const e of r.entries.slice(2)) expect(e.message ?? '').toContain('日上限');
    expect(r.exitCode).not.toBe(0);
  });

  it('中途「算不出來」:停下那一句是「算不出」,不是「日上限」', async () => {
    const run = await loadTopicsRun();
    const t = t72Router();
    const spend: SpendFn = () => (t.topicOrder().length >= 1 ? 2 : 0);
    const r = await run({ outDir: learning(), router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: spend });
    expect(r.message).toContain('算不出');
    expect(r.message).not.toContain('日上限');
    for (const e of r.entries.slice(1)) expect(e.message ?? '').toContain('算不出');
  });

  it('開頭就被擋(日上限 / 算不出):message 有各自那一句,而且兩句不同', async () => {
    const run = await loadTopicsRun();
    const a = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: () => 1 });
    const b = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: () => 2 });
    expect(a.message).toContain('日上限');
    expect(b.message).toContain('算不出');
    expect(a.message).not.toBe(b.message);
  });

  it('T15:中途日上限停下時,先前已生成過的主題仍標「已略過」(already),不是「未生成」', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: '1. 甲\n', today: TODAY, spendStatus: ok });
    let asked = 0;
    const spend: SpendFn = () => (asked++ === 0 ? 0 : 1); // 開頭那次放行,之後每個要生成的主題前都被擋
    const t = t72Router();
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: '1. 甲\n2. 乙\n3. 丙\n', today: TODAY, spendStatus: spend });
    expect(r.entries.map((e) => [e.topic, e.status])).toEqual([['甲', 'already'], ['乙', 'not_generated'], ['丙', 'not_generated']]);
    expect(t.topicOrder()).toEqual([]);
    expect(r.exitCode).not.toBe(0);
    expect(r.message.split('\n').find((l) => l.includes('甲'))!).toContain('已經生成過');
  });

  it('被拒絕的四種(0 個 / 21 個 / 分類不合法 / 要求 raw):message 各說原因、不是空字串、彼此不同', async () => {
    const run = await loadTopicsRun();
    const empty = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: '# x\n', today: TODAY, spendStatus: ok });
    const many = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: numbered(Array.from({ length: 21 }, (_, i) => `主題 ${i + 1}`)), today: TODAY, spendStatus: ok });
    const bad = await run({ outDir: makeLearning([]), router: t72Router().router, category: '../evil', text: numbered(four), today: TODAY, spendStatus: ok });
    const raw = await run({ outDir: makeLearning([{ id: CAT, name: '網路', require_raw: true }]), router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(empty.message).toContain('沒有有效主題');
    expect(many.message).toContain('20');
    expect(many.message).toContain('整份拒絕');
    expect(bad.message).toContain('../evil');
    expect(raw.message).toContain('raw');
    expect(new Set([empty.message, many.message, bad.message, raw.message]).size).toBe(4);
  });
});

describe('T72 T. 傳給 T55 的參數', () => {
  it('today:新卡的 created 是傳進去的那一天(不是系統今天)', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const r = await run({ outDir: dir, router: t72Router().router, category: CAT, text: '1. 甲\n', today: '2031-02-03', levelZeroOnly: true, spendStatus: ok });
    const id = r.entries[0]!.cardIds[0]!;
    const fm = matter(readFileSync(join(dir, 'cards', CAT, `${id}.md`), 'utf8')).data as Record<string, unknown>;
    const created = fm['created'] instanceof Date ? (fm['created'] as Date).toISOString().slice(0, 10) : String(fm['created']);
    expect(created).toBe('2031-02-03');
  });

  it('levelZeroOnly true:沒有考題呼叫、沒有子卡呼叫;false 與沒給:有考題呼叫', async () => {
    const run = await loadTopicsRun();
    const only = t72Router();
    await run({ outDir: learning(), router: only.router, category: CAT, text: '1. 甲\n', today: TODAY, levelZeroOnly: true, spendStatus: ok });
    expect(only.calls.some((c) => c.task === 'ingest.questions')).toBe(false);
    expect(only.calls.some((c) => c.prompt.includes('parent_id:'))).toBe(false);
    for (const level of [false, undefined] as const) {
      const full = t72Router();
      await run({ outDir: learning(), router: full.router, category: CAT, text: '1. 甲\n', today: TODAY, ...(level === undefined ? {} : { levelZeroOnly: level }), spendStatus: ok });
      expect(full.calls.some((c) => c.task === 'ingest.questions'), `levelZeroOnly=${String(level)}`).toBe(true);
    }
  });

  it('沒有初始化的輸出目錄(空目錄)+ 新分類:照樣建好骨架與分類、寫出卡', async () => {
    const run = await loadTopicsRun();
    const dir = mkdtempSync(join(tmpdir(), 'lc-t72-bare-'));
    const r = await run({ outDir: dir, router: t72Router().router, category: CAT, text: '1. 甲\n', today: TODAY, levelZeroOnly: true, spendStatus: ok });
    expect(r.exitCode, r.message).toBe(0);
    expect(existsSync(join(dir, 'config/categories.yaml'))).toBe(true);
    expect(readFileSync(join(dir, 'config/categories.yaml'), 'utf8')).toContain(CAT);
    expect(cardIdsIn(dir, CAT).length).toBeGreaterThanOrEqual(1);
  });

  it('已存在的分類:不重建(categories.yaml 位元組不變)', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const before = readFileSync(join(dir, 'config/categories.yaml'), 'utf8');
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: '1. 甲\n', today: TODAY, levelZeroOnly: true, spendStatus: ok });
    expect(readFileSync(join(dir, 'config/categories.yaml'), 'utf8')).toBe(before);
  });
});

describe('T72 L. parseTopicsFile 的細節', () => {
  it('編號與項目符號只認行首:`abc 1. 甲`、`甲 - 乙` 原樣保留', async () => {
    const parse = await loadParse();
    expect(parse('abc 1. 甲\n甲 - 乙\n甲 * 乙').topics).toEqual(['abc 1. 甲', '甲 - 乙', '甲 * 乙']);
  });

  it('編號 / 項目符號後面要有空白(或行尾)才算:`3.14 圓周率`、`1.甲`、`-甲`、`2)甲` 原樣保留', async () => {
    const parse = await loadParse();
    expect(parse('3.14 圓周率\n1.甲\n-甲\n2)甲').topics).toEqual(['3.14 圓周率', '1.甲', '-甲', '2)甲']);
  });

  it('編號後面是 tab 或全形空白也算空白;多個空白都去掉', async () => {
    const parse = await loadParse();
    expect(parse('1.\t甲\n2)　乙\n-   丙\n*\t丁').topics).toEqual(['甲', '乙', '丙', '丁']);
  });

  it('只有編號或項目符號、沒有內容的行(行尾)略過:`1.`、`-`、`*`、`10)`', async () => {
    const parse = await loadParse();
    expect(parse('1.\n-\n*\n10)\n甲').topics).toEqual(['甲']);
  });

  it('行首有空白再接編號也去掉(`   2. 乙`);編號只去一層(`1. 2. 乙` → `2. 乙`)', async () => {
    const parse = await loadParse();
    expect(parse('   2. 乙').topics).toEqual(['乙']);
    expect(parse('1. 2. 乙').topics).toEqual(['2. 乙']);
  });

  it('超長行的行號是檔案裡的行號(1 起算,含空行與註解行)', async () => {
    const parse = await loadParse();
    const a = '長'.repeat(201);
    const b = '長'.repeat(202);
    const r = parse(['# 註解', '', '1. 甲', `2. ${a}`, '', `3. ${b}`].join('\n'));
    expect(r.tooLong.map((x) => x.line)).toEqual([4, 6]);
    expect(r.tooLong.map((x) => x.text)).toEqual([a, b]);
    expect(r.topics).toEqual(['甲']);
  });

  it('只有超長行(沒有任何有效主題):refused empty、topics 空陣列、超長行仍列出', async () => {
    const parse = await loadParse();
    const a = '長'.repeat(201);
    const r = parse(`1. ${a}\n`);
    expect(r.refused).toBe('empty');
    expect(r.topics).toEqual([]);
    expect(r.tooLong.length).toBe(1);
  });

  it('空檔案:refused empty、topics 與 tooLong 都是空陣列', async () => {
    const parse = await loadParse();
    expect(parse('')).toEqual({ topics: [], tooLong: [], refused: 'empty' });
  });

  it('沒有問題的檔案:結果沒有 refused 欄位;超長行不計入主題也不影響順序', async () => {
    const parse = await loadParse();
    const r = parse('1. 甲\n2. 乙\n');
    expect('refused' in r).toBe(false);
    expect(r).toEqual({ topics: ['甲', '乙'], tooLong: [] });
  });

  it('重複的超長行各自列出(去重只對有效主題);有效主題重複只留一個', async () => {
    const parse = await loadParse();
    const a = '長'.repeat(201);
    const r = parse(`1. ${a}\n2. 甲\n3. ${a}\n4. 甲\n`);
    expect(r.tooLong.length).toBe(2);
    expect(r.topics).toEqual(['甲']);
  });
});

describe('T72 C. CLI:--topics-file 沒給 --category(C2)', () => {
  const SCRIPT = join(REPO_ROOT, 'scripts/ingest.ts');
  function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
    const { NODE_OPTIONS: _ignored, ...env } = process.env;
    const r = spawnSync(process.execPath, ['--import', 'tsx', SCRIPT, '--fake', ...args], { cwd: REPO_ROOT, encoding: 'utf8', env, timeout: 120_000 });
    return { status: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  }

  it('有主題檔、沒給 --category:退出碼 1、stderr 說要 --category、stdout 空、目錄前後相同、LLM 沒被叫', () => {
    const dir = learning();
    const before = treeHash(dir);
    const fileDir = mkdtempSync(join(tmpdir(), 'lc-t72-supp-'));
    const file = join(fileDir, 'topics.txt');
    writeFileSync(file, numbered(four), 'utf8');
    const r = run(['--out', dir, '--topics-file', file]);
    expect(r.status, r.stderr).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('--category');
    expect(r.stderr).not.toMatch(/預錄回應|FakeLlmRouter/);
    expect(treeHash(dir)).toBe(before);
  });
});
