/**
 * T72 單元測試 B:`parseTopicsFile`(解析使用者存下來的主題檔)與 `runIngestTopicsFile`(確認後逐主題生成,第二步)。測試 agent 寫;開發 worker 不改。
 * 工單:docs/tickets/T72-ingest-outline.md「2. 確認後生成」與 must_catch。介面見 t72-test-support.ts 檔頭。
 * 全部用假 router(數呼叫、數探測),真呼叫 0、不碰金鑰、不碰真的 learning/。
 *
 * 分組:
 *   P 解析:編號、`1)`、`-`、`*`、`#`、空行、全形空白行、CRLF、數字開頭的真主題不被吃掉、正規化、去重、0 個、20 個過 / 21 個整份拒絕、超長行只拒那一行
 *   G 生成:照檔案順序各自走 T55(topic: 鍵、完整後半)、不複製邏輯、刪掉的行不生成
 *   F 失敗:中途一個主題失敗 → 前面不回滾、後面照寫、退出碼非 0
 *   R 重跑:同一份檔再跑 LLM 0 次、不新增卡;失敗後重跑只補失敗那個
 *   C 分類:不存在就建(require_raw false、印新建分類)、建的時機(前面的檢查都過了才建)、要求 raw 的拒絕、不合法的 id 拒絕
 *   S 檢查:離線、日上限(一次做完、每個主題前再查、中途達到就停)、全部在第一個 LLM 呼叫之前
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import matter from 'gray-matter';
import { describe, expect, it, vi } from 'vitest';
import { listCategories } from './init.js';
import {
  cardIdsIn,
  loadParse,
  loadTopicsRun,
  makeLearning,
  normalizeTopic,
  numbered,
  offlineT72Router,
  readIngested,
  t72Router,
  topicKey,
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
const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `第 ${i + 1} 個主題`);

describe('T72 P. parseTopicsFile', () => {
  it('編號 `1.`、`1)`、項目符號 `-`、`*` 都去掉;兩位數編號也去掉', async () => {
    const parse = await loadParse();
    const text = ['1. 甲', '2) 乙', '- 丙', '* 丁', '10. 戊', '  3.   己  '].join('\n');
    expect(parse(text).topics).toEqual(['甲', '乙', '丙', '丁', '戊', '己']);
  });

  it('空行、`#` 開頭的行(註解)、只有空白(含全形空白 U+3000)的行都略過', async () => {
    const parse = await loadParse();
    const text = ['# 我的大綱', '', '1. 甲', '   ', '　　', '# 2. 乙(先不學)', '3. 丙', '#沒有空白也是註解'].join('\n');
    expect(parse(text).topics).toEqual(['甲', '丙']);
  });

  it('CRLF 與 LF 一樣;最後一行沒有換行也行', async () => {
    const parse = await loadParse();
    expect(parse('1. 甲\r\n2. 乙\r\n3. 丙').topics).toEqual(['甲', '乙', '丙']);
    expect(parse('1. 甲\r\n\r\n2. 乙\r\n').topics).toEqual(['甲', '乙']);
  });

  it('數字開頭的真主題不被吃掉(只有「數字加 . 或 )」才是編號)', async () => {
    const parse = await loadParse();
    expect(parse('3D 列印基礎\n2024 年的大事\n5G 是什麼\n1. 3D 列印').topics).toEqual(['3D 列印基礎', '2024 年的大事', '5G 是什麼', '3D 列印']);
  });

  it('每行套 T55 的正規化:前後空白去掉、連續空白併一個、NFC', async () => {
    const parse = await loadParse();
    const decomposed = 'école'; // é 分解形
    const r = parse(`1.   網路   概論  \n2. ${decomposed}\n`);
    expect(r.topics).toEqual(['網路 概論', normalizeTopic(decomposed)]);
    expect(r.topics[1]).toBe('école');
  });

  it('正規化後重複的主題只算一個,留第一次出現的位置', async () => {
    const parse = await loadParse();
    expect(parse('1. 甲\n2. 乙\n3. 甲\n4.  乙 \n5. 丙').topics).toEqual(['甲', '乙', '丙']);
  });

  it('0 個有效主題(全是空行與註解)→ refused empty;空字串也是', async () => {
    const parse = await loadParse();
    expect(parse('# 只有註解\n\n   \n').refused).toBe('empty');
    expect(parse('').refused).toBe('empty');
    expect(parse('1.\n2)\n-\n*\n').refused, '只有編號沒有內容').toBe('empty');
  });

  it('20 個有效主題過;21 個整份拒絕(不是只收前 20 個)', async () => {
    const parse = await loadParse();
    const ok20 = parse(numbered(many(20)));
    expect(ok20.refused).toBeUndefined();
    expect(ok20.topics.length).toBe(20);
    const over = parse(numbered(many(21)));
    expect(over.refused).toBe('too_many');
    expect(over.topics.length === 0 || over.topics.length === 21, '拒絕時不能回「前 20 個」讓人誤用').toBe(true);
  });

  it('21 行但其中有重複與註解:有效主題只有 19 個 → 過', async () => {
    const parse = await loadParse();
    const lines = [...many(19).map((t, i) => `${i + 1}. ${t}`), '# 註解', '1. 第 1 個主題'];
    const r = parse(lines.join('\n'));
    expect(r.refused).toBeUndefined();
    expect(r.topics.length).toBe(19);
  });

  it('單一行超過 200 個 code point:只有那一行被拒(列在 tooLong、不在 topics),其他行照收、整份不拒絕', async () => {
    const parse = await loadParse();
    const longLine = '長'.repeat(201);
    const r = parse(['1. 甲', `2. ${longLine}`, '3. 丙'].join('\n'));
    expect(r.refused).toBeUndefined();
    expect(r.topics).toEqual(['甲', '丙']);
    expect(r.tooLong.length).toBe(1);
    expect(r.tooLong[0]!.text).toBe(longLine);
    expect(r.tooLong[0]!.line).toBe(2);
  });

  it('20 個有效主題加 1 個超長行:不拒絕(超長行不算進 20 個的計數)、20 個都收、超長那一行列在 tooLong', async () => {
    const parse = await loadParse();
    const longLine = '長'.repeat(201);
    const r = parse([...many(20).map((t, i) => `${i + 1}. ${t}`), `21. ${longLine}`].join('\n'));
    expect(r.refused).toBeUndefined();
    expect(r.topics).toEqual(many(20));
    expect(r.tooLong.length).toBe(1);
    expect(r.tooLong[0]!.text).toBe(longLine);
  });

  it('剛好 200 個 code point 的行收;以 code point 計不是 UTF-16 長度(200 個「𠮷」可以)', async () => {
    const parse = await loadParse();
    const r = parse(`1. ${'長'.repeat(200)}\n2. ${'𠮷'.repeat(200)}\n3. ${'𠮷'.repeat(201)}`);
    expect(r.topics.length).toBe(2);
    expect(r.tooLong.length).toBe(1);
  });
});

describe('T72 G. 生成:每個主題照檔案順序各自走 T55', () => {
  it('4 個主題:順序與檔案相同;每個主題在 ingested.json 有 T55 的 topic: 鍵;每張 level 0 卡 source llm、有考題檔', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const t = t72Router();
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.exitCode, r.message).toBe(0);
    expect(r.refused).toBeUndefined();
    expect(r.entries.map((e) => [e.topic, e.status])).toEqual(four.map((x) => [x, 'generated']));
    expect(t.topicOrder(), '生成順序 = 檔案順序').toEqual(four);
    const ingested = readIngested(dir);
    for (const topic of four) expect(Object.keys(ingested), topic).toContain(topicKey(CAT, normalizeTopic(topic)));
    for (const e of r.entries) {
      expect(e.cardIds.length).toBeGreaterThanOrEqual(1);
      expect(e.cardIds.length).toBeLessThanOrEqual(5);
      expect(ingested[topicKey(CAT, normalizeTopic(e.topic))]!.cardIds).toEqual(e.cardIds);
      for (const id of e.cardIds) {
        const text = readFileSync(join(dir, 'cards', CAT, `${id}.md`), 'utf8');
        expect(matter(text).data['source'], id).toBe('llm');
        expect(existsSync(join(dir, 'questions', `${id}.yaml`)), `${id} 要有考題檔`).toBe(true);
      }
    }
  });

  it('每個主題的 prompt 都帶「正規化後的主題」那一行(跟單一 --topic 同一份 T55 邏輯)', async () => {
    const run = await loadTopicsRun();
    const t = t72Router();
    await run({ outDir: learning(), router: t.router, category: CAT, text: '1.   網路   是什麼 \n2. 封包怎麼走', today: TODAY, spendStatus: ok });
    const prompts = t.topicPrompts();
    expect(prompts.length).toBe(2);
    expect(prompts[0]!.split('\n')).toContain('topic: 網路 是什麼');
    expect(prompts[1]!.split('\n')).toContain('topic: 封包怎麼走');
  });

  it('使用者刪掉的行:不呼叫、不寫卡、ingested.json 沒有那一行的鍵;留下的順序不變', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const t = t72Router();
    const kept = [four[1]!, four[3]!];
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: `# 刪掉兩行\n${numbered(kept)}`, today: TODAY, spendStatus: ok });
    expect(r.exitCode, r.message).toBe(0);
    expect(t.topicOrder()).toEqual(kept);
    const keys = Object.keys(readIngested(dir));
    expect(keys.length).toBe(2);
    for (const gone of [four[0]!, four[2]!]) expect(keys).not.toContain(topicKey(CAT, normalizeTopic(gone)));
    expect(r.entries.map((e) => e.topic)).toEqual(kept);
  });

  it('檔案裡重複的主題只生成一次', async () => {
    const run = await loadTopicsRun();
    const t = t72Router();
    const r = await run({ outDir: learning(), router: t.router, category: CAT, text: '1. 甲\n2. 乙\n3. 甲\n', today: TODAY, spendStatus: ok });
    expect(t.topicOrder()).toEqual(['甲', '乙']);
    expect(r.entries.length).toBe(2);
  });

  it('levelZeroOnly:只跑 level 0(沒有考題檔),其他一樣', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const t = t72Router();
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: numbered(four.slice(0, 2)), today: TODAY, levelZeroOnly: true, spendStatus: ok });
    expect(r.exitCode, r.message).toBe(0);
    expect(t.calls.some((c) => c.task === 'ingest.questions')).toBe(false);
    expect(t.topicOrder()).toEqual(four.slice(0, 2));
  });
});

describe('T72 F. 失敗:一個主題失敗不影響前面、不擋後面', () => {
  it('第 2 個主題丟錯:前面已寫的卡還在(不回滾)、第 3、4 個照寫、失敗的列在報告、退出碼非 0', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const t = t72Router({ failTopics: [four[1]!] });
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.exitCode).not.toBe(0);
    expect(r.entries.map((e) => e.status)).toEqual(['generated', 'failed', 'generated', 'generated']);
    expect(r.entries[1]!.cardIds).toEqual([]);
    expect(t.topicOrder(), '失敗之後第 3、4 個仍被呼叫').toEqual(four);
    const ingested = readIngested(dir);
    expect(Object.keys(ingested)).toContain(topicKey(CAT, normalizeTopic(four[0]!)));
    expect(Object.keys(ingested)).not.toContain(topicKey(CAT, normalizeTopic(four[1]!)));
    expect(Object.keys(ingested)).toContain(topicKey(CAT, normalizeTopic(four[3]!)));
    const ids = cardIdsIn(dir, CAT);
    for (const e of r.entries) for (const id of e.cardIds) expect(ids, id).toContain(id);
    expect(r.entries[0]!.cardIds.length).toBeGreaterThanOrEqual(1);
    expect(r.message, '報告列出失敗的主題').toContain(four[1]!);
  });

  it('第 1 個主題失敗:後面的照寫(失敗不擋後面)', async () => {
    const run = await loadTopicsRun();
    const t = t72Router({ failTopics: [four[0]!] });
    const r = await run({ outDir: learning(), router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.entries.map((e) => e.status)).toEqual(['failed', 'generated', 'generated', 'generated']);
    expect(r.exitCode).not.toBe(0);
  });

  it('全部成功:退出碼 0', async () => {
    const run = await loadTopicsRun();
    const r = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.exitCode).toBe(0);
  });

  it('20 個有效主題加 1 個超長行:不拒絕、20 個都生成、超長那一行列在報告(status invalid)', async () => {
    const run = await loadTopicsRun();
    const t = t72Router();
    const longLine = '長'.repeat(201);
    const r = await run({ outDir: learning(), router: t.router, category: CAT, text: `${numbered(many(20))}21. ${longLine}\n`, today: TODAY, levelZeroOnly: true, spendStatus: ok });
    expect(r.refused, '超長行不能算進 20 個的計數').toBeUndefined();
    expect(t.topicOrder()).toEqual(many(20));
    expect(r.entries.filter((e) => e.status === 'generated').length).toBe(20);
    const invalid = r.entries.filter((e) => e.status === 'invalid');
    expect(invalid.length).toBe(1);
    expect(invalid[0]!.topic).toBe(longLine);
    expect(r.exitCode, '有被拒的行,退出碼非 0').not.toBe(0);
  });

  it('其中一行超過 200 字元:只有那一行被拒、列在報告(status invalid);其他行照跑', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const t = t72Router();
    const longLine = '長'.repeat(201);
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: `1. 甲\n2. ${longLine}\n3. 丙\n`, today: TODAY, spendStatus: ok });
    expect(t.topicOrder()).toEqual(['甲', '丙']);
    expect(r.entries.filter((e) => e.status === 'generated').map((e) => e.topic)).toEqual(['甲', '丙']);
    const invalid = r.entries.filter((e) => e.status === 'invalid');
    expect(invalid.length).toBe(1);
    expect(invalid[0]!.topic).toBe(longLine);
    expect(r.refused, '不是整份拒絕').toBeUndefined();
    expect(Object.keys(readIngested(dir)).length).toBe(2);
  });
});

describe('T72 R. 重跑同一份檔', () => {
  it('第二次:LLM 呼叫 0 次、不新增卡、卡與 ingested.json 位元組不變、全部 already、退出碼 0、訊息有「已經生成過」', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const first = t72Router();
    await run({ outDir: dir, router: first.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    const cards = treeHash(join(dir, 'cards'));
    const state = readFileSync(join(dir, 'state/ingested.json'), 'utf8');
    const again = t72Router();
    const r = await run({ outDir: dir, router: again.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(again.callCount(), '重跑不可以再叫 LLM').toBe(0);
    expect(r.exitCode).toBe(0);
    expect(r.entries.map((e) => e.status)).toEqual(four.map(() => 'already'));
    expect(r.message).toMatch(/已經生成過/);
    expect(treeHash(join(dir, 'cards'))).toBe(cards);
    expect(readFileSync(join(dir, 'state/ingested.json'), 'utf8')).toBe(state);
  });

  it('只差編號格式與空白的同一份檔(`1)` 換成 `-`)也算已經生成過', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    const again = t72Router();
    const r = await run({ outDir: dir, router: again.router, category: CAT, text: four.map((x) => `-   ${x} `).join('\r\n'), today: TODAY, spendStatus: ok });
    expect(again.callCount()).toBe(0);
    expect(r.entries.every((e) => e.status === 'already')).toBe(true);
  });

  it('第一次有一個失敗,重跑(同一份檔、router 好了):只補失敗那一個,其他 already,LLM 的主題呼叫只有 1 次', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router({ failTopics: [four[2]!] }).router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    const again = t72Router();
    const r = await run({ outDir: dir, router: again.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(again.topicOrder()).toEqual([four[2]!]);
    expect(r.entries.map((e) => e.status)).toEqual(['already', 'already', 'generated', 'already']);
    expect(r.exitCode).toBe(0);
  });

  it('多一個新主題的檔:舊的略過、只生成新的', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    await run({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(four.slice(0, 2)), today: TODAY, spendStatus: ok });
    const again = t72Router();
    await run({ outDir: dir, router: again.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(again.topicOrder()).toEqual(four.slice(2));
  });
});

describe('T72 C. 分類', () => {
  it('分類不存在:建出來,require_raw 是 false,印「新建分類 <id>(require_raw: false)」,兩個主題都有卡', async () => {
    const run = await loadTopicsRun();
    const dir = makeLearning([]);
    const r = await run({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(four.slice(0, 2)), today: TODAY, spendStatus: ok });
    expect(r.exitCode, r.message).toBe(0);
    expect(r.categoryCreated).toBe(true);
    expect(r.message).toContain(`新建分類 ${CAT}(require_raw: false)`);
    const cat = listCategories(dir).find((c) => c.id === CAT);
    expect(cat, '分類要寫進 categories.yaml').toBeDefined();
    expect(cat!.require_raw).toBe(false);
    expect(r.entries.every((e) => e.status === 'generated' && e.cardIds.length >= 1)).toBe(true);
  });

  it('分類已存在且 require_raw false:照用,不印新建分類,categoryCreated false', async () => {
    const run = await loadTopicsRun();
    const r = await run({ outDir: learning(), router: t72Router().router, category: CAT, text: numbered(four.slice(0, 1)), today: TODAY, spendStatus: ok });
    expect(r.categoryCreated).toBe(false);
    expect(r.message).not.toMatch(/新建分類/);
  });

  it('分類已存在但 require_raw true:拒絕(requires_raw)、LLM 0 次、目錄前後相同', async () => {
    const run = await loadTopicsRun();
    const dir = makeLearning([{ id: CAT, name: '網路', require_raw: true }]);
    const before = treeHashNoLlmCalls(dir);
    const t = t72Router();
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.refused).toBe('requires_raw');
    expect(r.exitCode).not.toBe(0);
    expect(t.callCount()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  for (const bad of ['../evil', 'Bad Name', 'a/b', '']) {
    it(`分類 id「${bad}」不合法(T6 的收窄規則):拒絕、LLM 0 次、什麼都不建`, async () => {
      const run = await loadTopicsRun();
      const dir = makeLearning([]);
      const before = treeHashNoLlmCalls(dir);
      const t = t72Router();
      const r = await run({ outDir: dir, router: t.router, category: bad, text: numbered(four), today: TODAY, spendStatus: ok });
      expect(r.refused).toBe('category_invalid');
      expect(r.exitCode).not.toBe(0);
      expect(t.callCount()).toBe(0);
      expect(treeHashNoLlmCalls(dir)).toBe(before);
    });
  }

  it('新分類只在「前面的檢查都過了」才建:0 個有效主題 / 21 個 / 離線 / 日上限已達 / 算不出日花費,分類都沒被建、目錄前後相同、LLM 0 次', async () => {
    const run = await loadTopicsRun();
    const cases: [string, string, SpendFn, ReturnType<typeof t72Router>][] = [
      ['0 個有效主題', '# 空的\n\n', ok, t72Router()],
      ['21 個有效主題', numbered(many(21)), ok, t72Router()],
      ['離線', numbered(four), ok, offlineT72Router()],
      ['日上限已達', numbered(four), () => 1, t72Router()],
      ['算不出今日花費', numbered(four), () => 2, t72Router()],
    ];
    for (const [name, text, spend, t] of cases) {
      const dir = makeLearning([]);
      const before = treeHashNoLlmCalls(dir);
      const r = await run({ outDir: dir, router: t.router, category: 'brand-new', text, today: TODAY, spendStatus: spend });
      expect(r.exitCode, name).not.toBe(0);
      expect(r.categoryCreated, name).toBe(false);
      expect(t.callCount(), name).toBe(0);
      expect(treeHashNoLlmCalls(dir), `${name}:不可以建分類或寫任何東西`).toBe(before);
    }
  });
});

describe('T72 S. 檢查:離線、日上限、數量(都在第一個 LLM 呼叫之前)', () => {
  it('0 個有效主題:refused empty、LLM 0 次、目錄前後相同', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const before = treeHashNoLlmCalls(dir);
    const t = t72Router();
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: '# 沒有主題\n\n　\n', today: TODAY, spendStatus: ok });
    expect(r.refused).toBe('empty');
    expect(r.exitCode).not.toBe(0);
    expect(t.callCount()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('20 個有效主題:照跑(共 20 次主題呼叫);21 個:整份拒絕(too_many)、LLM 0 次、什麼都沒生成', async () => {
    const run = await loadTopicsRun();
    const t20 = t72Router();
    const r20 = await run({ outDir: learning(), router: t20.router, category: CAT, text: numbered(many(20)), today: TODAY, levelZeroOnly: true, spendStatus: ok });
    expect(r20.refused).toBeUndefined();
    expect(t20.topicOrder().length).toBe(20);
    const dir = learning();
    const before = treeHashNoLlmCalls(dir);
    const t21 = t72Router();
    const r21 = await run({ outDir: dir, router: t21.router, category: CAT, text: numbered(many(21)), today: TODAY, spendStatus: ok });
    expect(r21.refused).toBe('too_many');
    expect(r21.exitCode).not.toBe(0);
    expect(t21.callCount()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('離線:refused offline、LLM 0 次、不寫卡、不記主題、目錄前後相同', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const before = treeHashNoLlmCalls(dir);
    const t = offlineT72Router();
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: ok });
    expect(r.refused).toBe('offline');
    expect(r.exitCode).not.toBe(0);
    expect(t.callCount()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('日上限已達(1)或算不出來(2):LLM 0 次、什麼都不寫;兩種原因分得開', async () => {
    const run = await loadTopicsRun();
    for (const [code, refused] of [[1, 'spend_reached'], [2, 'spend_unknown']] as const) {
      const dir = learning();
      const before = treeHashNoLlmCalls(dir);
      const t = t72Router();
      const r = await run({ outDir: dir, router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: () => code });
      expect(r.refused).toBe(refused);
      expect(r.exitCode).not.toBe(0);
      expect(t.callCount()).toBe(0);
      expect(treeHashNoLlmCalls(dir)).toBe(before);
    }
  });

  it('中途達到日上限:已寫的卡不動、剩下的 status 是 not_generated 且沒被呼叫、退出碼非 0', async () => {
    const run = await loadTopicsRun();
    const dir = learning();
    const t = t72Router();
    // 前 2 個主題生成完之後,日花費就到上限
    const spend: SpendFn = () => (t.topicOrder().length >= 2 ? 1 : 0);
    const r = await run({ outDir: dir, router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: spend });
    expect(r.exitCode).not.toBe(0);
    expect(r.entries.map((e) => e.status)).toEqual(['generated', 'generated', 'not_generated', 'not_generated']);
    expect(t.topicOrder(), '到上限後不再呼叫').toEqual(four.slice(0, 2));
    const keys = Object.keys(readIngested(dir));
    expect(keys.length).toBe(2);
    for (const e of r.entries.slice(0, 2)) expect(e.cardIds.length).toBeGreaterThanOrEqual(1);
    for (const e of r.entries.slice(2)) expect(e.cardIds).toEqual([]);
  });

  it('中途「算不出來」(2)也停,不當成還有預算', async () => {
    const run = await loadTopicsRun();
    const t = t72Router();
    const spend: SpendFn = () => (t.topicOrder().length >= 1 ? 2 : 0);
    const r = await run({ outDir: learning(), router: t.router, category: CAT, text: numbered(four), today: TODAY, spendStatus: spend });
    expect(r.entries.map((e) => e.status)).toEqual(['generated', 'not_generated', 'not_generated', 'not_generated']);
    expect(t.topicOrder()).toEqual([four[0]!]);
    expect(r.exitCode).not.toBe(0);
  });
});
