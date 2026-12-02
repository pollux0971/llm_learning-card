/**
 * T72(02 phase-5:先出大綱)的 golden 部分:`ingest.outline` 這一組。測試 agent 寫;開發 worker 不改。
 * 工單:docs/tickets/T72-ingest-outline.md「4. golden」與「紅測試」。
 *
 * 輸入由測試 agent 寫(T18、T55 的先例:評分用的輸入不由被評分的一方挑):
 *   fixtures/golden-outline/subjects.json(三個非資安的公開常識科目:技術、自然科學、生活理財),
 *   fixtures/llm/ingest.cards.golden-outline-<key>.json(`--fake` 的回應;標記是 `golden: outline-<key>`,在 ingest.cards 底下唯一)。
 * 這些檔的 sha256 釘在這裡,worker 只讀不改。登記表(registry.ts)要自己組 header(`golden:`、`subject:` 各一行),**不 import `ingest/`**。
 * `--fake` 的回應檔放在 `fixtures/llm/`(`DEFAULT_FAKE_FIXTURE_DIR`),跟 T55 一樣。
 * 機器檢查(工單):合法 JSON、8–12 個、每個 title 非空且 ≤ 200 字元、無重複。這裡由測試自己檢查輸出(結構性檢查器對沒有 body 的 [{title}] 本來就沒有 issue)。
 *
 * 在沒有 `outline.md`、沒有登記 `ingest.outline` 的 main 上紅;`--fake` 的回應檔與輸入檔本身(sha、內容)本來就綠(護欄)。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../cli.js';
import type { GoldenSetId } from '../types.js';
import { REAL_TASK_GOLDEN_SET_IDS, PROMPTS_DIR, checkPromptCoverage, getGoldenSet, listGoldenSets } from './registry.js';

const ROOT = resolve(import.meta.dirname, '../../../../..');
const PQ = join(ROOT, 'packages/core/src/prompt-quality');
const sha = (buf: Buffer | string): string => createHash('sha256').update(buf).digest('hex');
const SET = 'ingest.outline' as string as GoldenSetId; // GoldenSetId 還沒有這個值時也要 tsc 乾淨

interface SubjectInput {
  key: string;
  subject: string;
}
const SUBJECTS = JSON.parse(readFileSync(join(PQ, 'fixtures/golden-outline/subjects.json'), 'utf8')) as SubjectInput[];

const PINNED: [string, string][] = [
  ['fixtures/golden-outline/subjects.json', '0e3246ec77c9204572052cc72fecab8760eb97172428a90e4c3f5eb5d0cd7cbc'],
  ['fixtures/llm/ingest.cards.golden-outline-networks.json', '11cda6daf7b9eb45d6e65eedb8fa67cd8421dbe28b352c3eedea1d8db57b8dff'],
  ['fixtures/llm/ingest.cards.golden-outline-astronomy.json', '73b013ec90a2362629cf96c92e1054d52daab10e012abec15da494a2e28b92dd'],
  ['fixtures/llm/ingest.cards.golden-outline-budgeting.json', 'f9f8a2e4a507d38ad021ddd545b5b08861911e3c64e3c627fa59e541f77b220c'],
];

const codePoints = (s: string): number => [...s].length;

/** 工單的機器檢查:合法 JSON、陣列、8–12 個、每個 title 非空字串且 ≤ 200 字元、正規化後無重複 */
function outlineProblems(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return [`不是合法 JSON:${(e as Error).message}`];
  }
  if (!Array.isArray(parsed)) return ['不是陣列'];
  const problems: string[] = [];
  if (parsed.length < 8 || parsed.length > 12) problems.push(`有 ${parsed.length} 個,要 8–12 個`);
  const seen = new Set<string>();
  parsed.forEach((item, i) => {
    const title = (item as { title?: unknown } | null)?.title;
    if (typeof title !== 'string' || title.trim() === '') return void problems.push(`第 ${i + 1} 個沒有 title`);
    const norm = title.trim().normalize('NFC').replace(/\s+/g, ' ');
    if (codePoints(norm) > 200) problems.push(`第 ${i + 1} 個 title 超過 200 字元`);
    if (seen.has(norm)) problems.push(`第 ${i + 1} 個 title 重複:${norm}`);
    seen.add(norm);
  });
  return problems;
}

describe('T72 golden:輸入與 --fake 回應(測試 agent 寫,sha256 釘住)', () => {
  for (const [file, hash] of PINNED) {
    it(`${file} 沒被改`, () => {
      expect(sha(readFileSync(join(PQ, file)))).toBe(hash);
    });
  }

  it('三個科目:非資安、key 互不為子字串、不取自 raw/ learning/ 帳本', () => {
    expect(SUBJECTS.map((s) => s.key)).toEqual(['networks', 'astronomy', 'budgeting']);
    for (const s of SUBJECTS) expect(`${s.subject}${s.key}`).not.toMatch(/資安|security|同源|CORS/i);
    for (const a of SUBJECTS) for (const b of SUBJECTS) if (a !== b) expect(a.key.includes(b.key)).toBe(false);
    expect(new Set(SUBJECTS.map((s) => s.subject)).size).toBe(3);
  });

  it('每個 --fake 回應:task ingest.cards、標記 golden: outline-<key>、attempt 1、文字過工單的機器檢查、title 裡沒有資安字樣', () => {
    for (const s of SUBJECTS) {
      const rec = JSON.parse(readFileSync(join(PQ, `fixtures/llm/ingest.cards.golden-outline-${s.key}.json`), 'utf8')) as {
        task: string;
        prompt_contains: string;
        attempt: number;
        response: { text: string };
      };
      expect(rec.task).toBe('ingest.cards');
      expect(rec.prompt_contains).toBe(`golden: outline-${s.key}`);
      expect(rec.attempt).toBe(1);
      expect(outlineProblems(rec.response.text), s.key).toEqual([]);
      expect(rec.response.text).not.toMatch(/資安|security|同源|CORS/i);
    }
  });

  it('機器檢查本身抓得到壞的(7 個、13 個、空 title、重複、超長、非 JSON)——不是永遠回空陣列', () => {
    const titles = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ title: `T${i}` })));
    expect(outlineProblems(titles(8))).toEqual([]);
    expect(outlineProblems(titles(12))).toEqual([]);
    expect(outlineProblems(titles(7)).length).toBeGreaterThan(0);
    expect(outlineProblems(titles(13)).length).toBeGreaterThan(0);
    expect(outlineProblems(JSON.stringify([...Array.from({ length: 8 }, (_, i) => ({ title: `T${i}` })), { title: ' ' }])).length).toBeGreaterThan(0);
    expect(outlineProblems(JSON.stringify([...Array.from({ length: 8 }, (_, i) => ({ title: `T${i}` })), { title: 'T1' }])).length).toBeGreaterThan(0);
    expect(outlineProblems(JSON.stringify([...Array.from({ length: 8 }, (_, i) => ({ title: `T${i}` })), { title: 'x'.repeat(201) }])).length).toBeGreaterThan(0);
    expect(outlineProblems('not json').length).toBeGreaterThan(0);
  });
});

describe('T72 golden:登記表有 ingest.outline', () => {
  it('登記了:id、task 是 ingest.cards(契約 §7 不加新任務)、promptFile 是 outline.md', () => {
    const set = getGoldenSet(SET);
    expect(set, '登記表要有 ingest.outline').toBeDefined();
    expect(set!.id).toBe('ingest.outline');
    expect(set!.task).toBe('ingest.cards');
    expect(set!.promptFile).toBe(`${PROMPTS_DIR}/ingest/outline.md`);
  });

  it('列在 listGoldenSets 與 REAL_TASK_GOLDEN_SET_IDS(真任務),緊接在 ingest.topic 後面', () => {
    expect(listGoldenSets()).toContain(SET);
    expect(REAL_TASK_GOLDEN_SET_IDS).toContain(SET);
    expect(listGoldenSets().indexOf(SET)).toBe(listGoldenSets().indexOf('ingest.topic' as string as GoldenSetId) + 1);
  });

  it('三個輸入:id 是 outline-<key>,順序同 subjects.json;prompt 有 golden / subject 兩行(各自一行)', () => {
    const set = getGoldenSet(SET);
    expect(set).toBeDefined();
    expect(set!.inputs.map((i) => i.id)).toEqual(SUBJECTS.map((s) => `outline-${s.key}`));
    set!.inputs.forEach((input, i) => {
      const s = SUBJECTS[i]!;
      const lines = input.prompt.split('\n');
      expect(lines).toContain(`golden: outline-${s.key}`);
      expect(lines).toContain(`subject: ${s.subject}`);
      expect(input.prompt).not.toMatch(/security|資安/i);
    });
  });

  it('輸入的 golden 標記在同一個 task(ingest.cards)底下唯一:沒有任何一組的標記是另一組的子字串', () => {
    const markers = listGoldenSets()
      .map((id) => getGoldenSet(id)!)
      .filter((s) => s.task === 'ingest.cards')
      .flatMap((s) => s.inputs.map((i) => `golden: ${i.id}`));
    expect(new Set(markers).size).toBe(markers.length);
    for (const a of markers) for (const b of markers) if (a !== b) expect(b.includes(a), `${a} ⊂ ${b}`).toBe(false);
  });

  it('不 import ingest/(不新增 import 例外)', () => {
    const src = readFileSync(join(PQ, 'golden-sets/registry.ts'), 'utf8');
    const ingestImports = src.split('\n').filter((l) => /from '@core\/ingest\/(?!siblings)/.test(l) || /from '\.\.\/\.\.\/ingest\//.test(l));
    expect(ingestImports).toEqual([]);
  });
});

describe('T72 golden:outline.md 與守門', () => {
  const file = join(ROOT, PROMPTS_DIR, 'ingest/outline.md');

  it('outline.md 存在、不是空的、講的是「大綱」與「科目」,而且要求由淺到深、8 到 12 個、只回 JSON 陣列', () => {
    expect(existsSync(file), `${PROMPTS_DIR}/ingest/outline.md 要存在`).toBe(true);
    const text = readFileSync(file, 'utf8');
    expect(text.length).toBeGreaterThan(200);
    expect(text).toContain('大綱');
    expect(text).toContain('科目');
    expect(text).toMatch(/由淺到深/);
    expect(text).toMatch(/8/);
    expect(text).toMatch(/12/);
    expect(text).toContain('title');
  });

  it('prompt 檔守門:每個檔恰好被一組登記,沒有未登記、重複、缺檔,掃描器沒壞', () => {
    const cov = checkPromptCoverage();
    expect(cov.scanned).toContain(`${PROMPTS_DIR}/ingest/outline.md`);
    expect(cov.unregistered).toEqual([]);
    expect(cov.duplicated).toEqual([]);
    expect(cov.missing).toEqual([]);
    expect(cov.scannerBroken).toBe(false);
  });

  it('其他 prompt 檔一個位元組都沒動(只多一個 outline.md):ingest 底下恰好 7 個', () => {
    expect(readdirSync(join(ROOT, PROMPTS_DIR, 'ingest')).filter((f) => f.endsWith('.md')).sort()).toEqual([
      'cards.md',
      'children.md',
      'deps.md',
      'outline.md',
      'questions.md',
      'regenerate.md',
      'topic.md',
    ]);
  });
});

describe('T72 golden:--fake 跑 ingest.outline', () => {
  it('退出碼 0、三個輸出、每個輸出過機器檢查、結構性檢查沒有 issue、prompt 快照等於 outline.md', async () => {
    const out = mkdtempSync(join(tmpdir(), 'lc-t72-golden-'));
    const result = await main(['--golden', '--set', 'ingest.outline', '--fake', '--out', out]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('處理了 3 個 golden 輸入');
    const dateDirs = readdirSync(join(out, 'ingest.outline'));
    expect(dateDirs.length).toBe(1);
    const dir = join(out, 'ingest.outline', dateDirs[0]!);
    for (const s of SUBJECTS) {
      const output = JSON.parse(readFileSync(join(dir, `outline-${s.key}.output.json`), 'utf8')) as { id: string; text: string; structural: { issues: unknown[] } };
      expect(output.id).toBe(`outline-${s.key}`);
      expect(output.structural.issues, `${s.key} 的結構性檢查`).toEqual([]);
      expect(outlineProblems(output.text), `${s.key} 的機器檢查`).toEqual([]);
    }
    const snapshot = readFileSync(join(dir, 'prompt.snapshot.md'), 'utf8');
    expect(snapshot).toBe(readFileSync(join(ROOT, PROMPTS_DIR, 'ingest/outline.md'), 'utf8'));
  });
});
