/**
 * T72 補洞(驗收 -1d 的 docs/reviews/acceptance-T72.md §8/§11 與第二輪指出、「之後補」的兩處)。測試 agent 寫;開發 worker 不改。
 * 全部用假 router,真呼叫 0、不碰金鑰、不碰真的 learning/。只加測試,不動既有檔的斷言。
 *
 * G1 分類查找(topics-file.ts 的 `listCategories(...).find((c) => c.id === opts.category)`):
 *    已經有「別的」require_raw:true 的分類時,
 *      - 新分類 id:照樣建出來,寫成 require_raw: false,別的那個分類一個欄位都不動;
 *      - id 剛好就是 require_raw:true 的既有分類:被 T53 的拒絕擋住(requires_raw),0 次 LLM 呼叫,目錄前後相同;
 *      - 別的分類 require_raw:true、自己這個 require_raw:false:照常生成(查找要看 id,不是「有沒有任何一個 require_raw」)。
 * G2 generateFromTopic 丟錯(throw)時的 catch:
 *    目前 T55 失敗是「回傳」不是丟錯,所以這裡用 vi.mock 包住 `./topic.js` 的 generateFromTopic,指定主題丟錯、其他照原樣呼叫:
 *      該主題 status 'failed'(message 只取第一行;不是 Error 的丟出值也要有字)、後面的主題照跑、前面已寫的卡與 state 不回滾、exitCode 非 0。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listCategories } from './init.js';
import { generateFromTopic } from './topic.js';
import { runIngestTopicsFile } from './topics-file.js';
import { cardIdsIn, makeLearning, numbered, readIngested, t72Router, topicKey, treeHashNoLlmCalls, type SpendFn } from './t72-test-support.js';

vi.mock('./topic.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./topic.js')>();
  return { ...real, generateFromTopic: vi.fn(real.generateFromTopic) };
});

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const TODAY = '2026-09-10';
const CAT = 'networking';
const OTHER = 'security';
const ok: SpendFn = () => 0;
const three = ['網路是什麼', '封包怎麼走', 'IP 位址'];

describe('T72 G1. 分類查找:已有別的 require_raw:true 分類', () => {
  it('新分類 id:建出來、require_raw false、categoryCreated true;別的 require_raw:true 分類的每個欄位都不動;主題照常生成', async () => {
    const dir = makeLearning([{ id: OTHER, name: '資安', require_raw: true }]);
    const otherBefore = listCategories(dir).find((c) => c.id === OTHER);
    expect(otherBefore?.require_raw).toBe(true);
    const t = t72Router();
    const r = await runIngestTopicsFile({ outDir: dir, router: t.router, category: CAT, text: numbered(three.slice(0, 2)), today: TODAY, spendStatus: ok });
    expect(r.refused).toBeUndefined();
    expect(r.exitCode).toBe(0);
    expect(r.categoryCreated).toBe(true);
    expect(r.entries.map((e) => e.status)).toEqual(['generated', 'generated']);
    const cats = listCategories(dir);
    expect(cats.find((c) => c.id === CAT)).toMatchObject({ id: CAT, require_raw: false });
    expect(cats.find((c) => c.id === OTHER)).toEqual(otherBefore);
    expect(cats.filter((c) => c.id === CAT)).toHaveLength(1);
    expect(cats).toHaveLength(2);
    expect(cardIdsIn(dir, CAT).length).toBeGreaterThan(0);
  });

  it('別的分類 require_raw:true、自己這個 require_raw:false(排在後面):照常生成,不新建、不改別的分類', async () => {
    const dir = makeLearning([
      { id: OTHER, name: '資安', require_raw: true },
      { id: CAT, name: '網路', require_raw: false },
    ]);
    const before = listCategories(dir);
    const r = await runIngestTopicsFile({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(three.slice(0, 1)), today: TODAY, spendStatus: ok });
    expect(r.refused).toBeUndefined();
    expect(r.categoryCreated).toBe(false);
    expect(r.exitCode).toBe(0);
    expect(r.message).not.toMatch(/新建分類/);
    expect(listCategories(dir)).toEqual(before);
  });

  it('自己這個是 require_raw:true、別的是 false(自己排在後面):拒絕 requires_raw、LLM 0 次、目錄前後相同', async () => {
    const dir = makeLearning([
      { id: OTHER, name: '資安', require_raw: false },
      { id: CAT, name: '網路', require_raw: true },
    ]);
    const before = treeHashNoLlmCalls(dir);
    const t = t72Router();
    const r = await runIngestTopicsFile({ outDir: dir, router: t.router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(r.refused).toBe('requires_raw');
    expect(r.exitCode).not.toBe(0);
    expect(r.categoryCreated).toBe(false);
    expect(r.entries).toEqual([]);
    expect(t.callCount()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });

  it('兩個都是 require_raw:true、自己排在前面:一樣拒絕、LLM 0 次、不新建、別的分類不動', async () => {
    const dir = makeLearning([
      { id: CAT, name: '網路', require_raw: true },
      { id: OTHER, name: '資安', require_raw: true },
    ]);
    const before = treeHashNoLlmCalls(dir);
    const t = t72Router();
    const r = await runIngestTopicsFile({ outDir: dir, router: t.router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(r.refused).toBe('requires_raw');
    expect(r.categoryCreated).toBe(false);
    expect(t.callCount()).toBe(0);
    expect(treeHashNoLlmCalls(dir)).toBe(before);
  });
});

describe('T72 G2. generateFromTopic 丟錯(throw)', () => {
  const real = async (o: Parameters<typeof generateFromTopic>[0]): ReturnType<typeof generateFromTopic> => {
    const mod = await vi.importActual<typeof import('./topic.js')>('./topic.js');
    return mod.generateFromTopic(o);
  };
  const throwing = (thrown: Record<string, unknown>): void => {
    vi.mocked(generateFromTopic).mockImplementation(async (o) => {
      if (Object.prototype.hasOwnProperty.call(thrown, o.topic)) throw thrown[o.topic];
      return real(o);
    });
  };
  /** 沒有丟錯、只跑這幾個主題時,磁碟上有幾張卡(含子卡) */
  const cleanCardCount = async (topics: string[]): Promise<number> => {
    const saved = vi.mocked(generateFromTopic).getMockImplementation();
    vi.mocked(generateFromTopic).mockImplementation(real);
    const dir = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
    await runIngestTopicsFile({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(topics), today: TODAY, spendStatus: ok });
    if (saved) vi.mocked(generateFromTopic).mockImplementation(saved);
    return cardIdsIn(dir, CAT).length;
  };
  beforeEach(() => {
    vi.mocked(generateFromTopic).mockReset();
    vi.mocked(generateFromTopic).mockImplementation(real);
  });

  it('中間一個丟錯:它是 failed(message 只有第一行)、後面的照跑、前面的卡與 state 不回滾、exitCode 非 0、message 列出失敗與「生成 2 個」', async () => {
    throwing({ [three[1]!]: new Error('壞掉了\n第二行不該出現') });
    const dir = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
    const t = t72Router();
    const r = await runIngestTopicsFile({ outDir: dir, router: t.router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(r.entries.map((e) => [e.topic, e.status])).toEqual([[three[0], 'generated'], [three[1], 'failed'], [three[2], 'generated']]);
    expect(r.entries[1]!.message).toBe('壞掉了');
    expect(r.entries[1]!.cardIds).toEqual([]);
    expect(r.exitCode).not.toBe(0);
    expect(r.refused).toBeUndefined();
    expect(r.message).toContain(`失敗:${three[1]}(壞掉了)`);
    expect(r.message).not.toContain('第二行不該出現');
    expect(r.message).toContain('共 3 個主題:生成 2 個');
    // 前面已寫的卡還在,後面的也寫了;丟錯的那個沒有卡
    const ingested = readIngested(dir);
    expect(Object.keys(ingested).sort()).toEqual([topicKey(CAT, three[0]!), topicKey(CAT, three[2]!)].sort());
    for (const id of [...r.entries[0]!.cardIds, ...r.entries[2]!.cardIds]) expect(existsSync(join(dir, 'cards', CAT, `${id}.md`))).toBe(true);
    expect(r.entries[0]!.cardIds.length).toBeGreaterThan(0);
    expect(r.entries[2]!.cardIds.length).toBeGreaterThan(0);
    // 磁碟上的卡(含子卡)正好等於「只跑那兩個主題」的乾淨結果:丟錯的那個沒留半張卡
    expect(cardIdsIn(dir, CAT).length).toBe(await cleanCardCount([three[0]!, three[2]!]));
    for (const id of [...r.entries[0]!.cardIds, ...r.entries[2]!.cardIds]) expect(cardIdsIn(dir, CAT)).toContain(id);
    // 丟錯那個主題之後,模型有被叫去做第三個主題(沒有因為前一個丟錯就停)
    expect(t.topicOrder()).toEqual([three[0], three[2]]);
  });

  it('丟出來的不是 Error(字串):也是 failed,message 是那串字', async () => {
    throwing({ [three[0]!]: '純字串錯誤\n第二行' });
    const dir = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
    const r = await runIngestTopicsFile({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(three.slice(0, 2)), today: TODAY, spendStatus: ok });
    expect(r.entries.map((e) => e.status)).toEqual(['failed', 'generated']);
    expect(r.entries[0]!.message).toBe('純字串錯誤');
    expect(r.exitCode).not.toBe(0);
    expect(r.message).toContain(`失敗:${three[0]}(純字串錯誤)`);
  });

  it('第一個丟錯:後面兩個照跑;最後一個丟錯:前面兩個的卡還在', async () => {
    const dir1 = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
    throwing({ [three[0]!]: new Error('first') });
    const r1 = await runIngestTopicsFile({ outDir: dir1, router: t72Router().router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(r1.entries.map((e) => e.status)).toEqual(['failed', 'generated', 'generated']);
    expect(r1.exitCode).not.toBe(0);

    const dir2 = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
    throwing({ [three[2]!]: new Error('last') });
    const r2 = await runIngestTopicsFile({ outDir: dir2, router: t72Router().router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(r2.entries.map((e) => e.status)).toEqual(['generated', 'generated', 'failed']);
    expect(r2.exitCode).not.toBe(0);
    expect(cardIdsIn(dir2, CAT).length).toBe(await cleanCardCount([three[0]!, three[1]!]));
    for (const id of [...r2.entries[0]!.cardIds, ...r2.entries[1]!.cardIds]) expect(cardIdsIn(dir2, CAT)).toContain(id);
  });

  it('全部丟錯:每個都 failed、exitCode 非 0、沒有卡也沒有 state;「生成 0 個」', async () => {
    throwing(Object.fromEntries(three.map((t) => [t, new Error(`炸:${t}`)])));
    const dir = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
    const r = await runIngestTopicsFile({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(r.entries.map((e) => e.status)).toEqual(['failed', 'failed', 'failed']);
    expect(r.entries.map((e) => e.message)).toEqual(three.map((t) => `炸:${t}`));
    expect(r.exitCode).not.toBe(0);
    expect(cardIdsIn(dir, CAT)).toEqual([]);
    expect(Object.keys(readIngested(dir))).toEqual([]);
    expect(r.message).toContain('共 3 個主題:生成 0 個');
  });

  it('丟錯之後重跑同一份檔:丟錯的那個這次生成、其他兩個是 already、exitCode 0', async () => {
    const dir = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
    throwing({ [three[1]!]: new Error('暫時壞掉') });
    const first = await runIngestTopicsFile({ outDir: dir, router: t72Router().router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(first.exitCode).not.toBe(0);
    vi.mocked(generateFromTopic).mockImplementation(real);
    const t = t72Router();
    const again = await runIngestTopicsFile({ outDir: dir, router: t.router, category: CAT, text: numbered(three), today: TODAY, spendStatus: ok });
    expect(again.entries.map((e) => e.status)).toEqual(['already', 'generated', 'already']);
    expect(again.exitCode).toBe(0);
    expect(t.topicOrder()).toEqual([three[1]]);
  });
});
