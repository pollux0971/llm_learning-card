/**
 * 步驟定義:02-ingest-pipeline / phase-5(場景 1–8;第 9 個是 @manual,由顧問讀真的大綱判,不在這裡)。
 * 共用句子:「no model call is made」在 common.steps.ts(world.llmCalls 與 world.networkRequests 都要空);這裡每個 When 跑完把假 router 的呼叫塞進 world.llmCalls。
 * 被測的函式:`runIngestOutline`、`parseTopicsFile`、`runIngestTopicsFile`(從 packages/core/src/ingest/index.ts 載;還沒匯出就丟清楚的錯,紅的原因是「功能還沒有」)。介面見 t72-test-support.ts。
 * LLM 用假 router(數呼叫次數);日上限用假的 llm-spend 狀態碼(0 / 1 / 2);離線用假 router 的 probeOnline。真呼叫 0、不碰金鑰、不碰真的 learning/。
 */
import { Given, When, Then } from '@cucumber/cucumber';
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import matter from 'gray-matter';
import type { LearningWorld } from './_world.js';
import { listCategories } from '../../packages/core/src/ingest/init.js';
import {
  loadOutline,
  loadParse,
  loadTopicsRun,
  makeLearning,
  normalizeTopic,
  numbered,
  offlineT72Router,
  outlineJson,
  readIngested,
  t72Router,
  topicKey,
  treeHash,
  treeHashNoLlmCalls,
  type OutlineResult,
  type SpendFn,
  type T72Router,
  type TopicsRunResult,
} from '../../packages/core/src/ingest/t72-test-support.js';

const CAT = 'networking';
const TODAY = '2026-09-10';

/** 模型回的大綱:故意不是照筆畫或字母排好的,順序就是模型的順序 */
const MODEL_ORDER = [
  '網路是什麼、能做什麼',
  '封包與協定:資料怎麼送',
  '網路的分層想法',
  'IP 位址與子網路',
  '路由:封包怎麼找到路',
  'DNS:名字怎麼變成位址',
  'TCP 與 UDP 的取捨',
  'HTTP 與網頁載入',
  'Wi-Fi 與區域網路',
  '網路效能:頻寬與延遲',
];
const OUTLINE_OF_4 = ['網路是什麼', '封包怎麼走', 'IP 位址', 'DNS 做什麼'];

interface P5 {
  router: T72Router;
  spend: SpendFn;
  topics: string[];
  text: string;
  keptTopics: string[];
  deletedTopics: string[];
  outline?: OutlineResult;
  run?: TopicsRunResult;
  beforeTree?: string;
  beforeCards?: string;
  beforeState?: string;
}
const store = new WeakMap<LearningWorld, P5>();
const p5 = (w: LearningWorld): P5 => {
  let s = store.get(w);
  if (!s) {
    s = { router: t72Router({ outlineResponses: [outlineJson(MODEL_ORDER)] }), spend: () => 0, topics: [], text: '', keptTopics: [], deletedTopics: [] };
    store.set(w, s);
  }
  return s;
};

function ensureDir(w: LearningWorld): string {
  if (!w.dir) w.dir = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
  return w.dir;
}

function saveTopics(w: LearningWorld, n: number): void {
  const s = p5(w);
  ensureDir(w);
  s.topics = n === 4 ? [...OUTLINE_OF_4] : Array.from({ length: n }, (_, i) => OUTLINE_OF_4[i] ?? `主題 ${i + 1}`);
  s.text = numbered(s.topics);
  s.keptTopics = [...s.topics];
}

const cardsHash = (w: LearningWorld): string => treeHash(join(w.dir!, 'cards'));

// ---------------------------------------------------------------- Given

Given('the category networking allows generation and has no raw material', function (this: LearningWorld) {
  this.dir = makeLearning([{ id: CAT, name: '網路', require_raw: false }]);
  p5(this);
});

Given('the category networking is not configured', function (this: LearningWorld) {
  this.dir = makeLearning([]);
  p5(this);
  assert.equal(listCategories(this.dir).find((c) => c.id === CAT), undefined);
});

Given('the learner saved an outline of {int} topics to a topics file', function (this: LearningWorld, n: number) {
  saveTopics(this, n);
});

Given('the learner deleted {int} of the lines', function (this: LearningWorld, n: number) {
  const s = p5(this);
  assert.ok(s.topics.length > n, '要刪的行數要比主題少');
  // 刪第 2、4、… 行;留下的行保留原本的編號(使用者只刪行、不重編),所以檔案裡的編號是 1、3
  const lines = s.text.split('\n').filter((l) => l !== '');
  const deletedIdx = new Set(Array.from({ length: n }, (_, i) => 1 + 2 * i));
  s.deletedTopics = s.topics.filter((_, i) => deletedIdx.has(i));
  s.keptTopics = s.topics.filter((_, i) => !deletedIdx.has(i));
  s.text = `${lines.filter((_, i) => !deletedIdx.has(i)).join('\n')}\n`;
});

Given('the learner already generated cards from a topics file', async function (this: LearningWorld) {
  saveTopics(this, 3);
  const s = p5(this);
  const run = await loadTopicsRun();
  const first = t72Router();
  const r = await run({ outDir: this.dir!, router: first.router, category: CAT, text: s.text, today: TODAY, spendStatus: () => 0 });
  assert.equal(r.exitCode, 0, `前提:第一次要成功;${r.message}`);
  assert.equal(r.entries.length, 3);
});

Given('the machine is offline and has no local model', function (this: LearningWorld) {
  ensureDir(this);
  p5(this).router = offlineT72Router();
});

Given("today's spend has already reached the daily limit", function (this: LearningWorld) {
  ensureDir(this);
  p5(this).spend = () => 1;
});

// ---------------------------------------------------------------- When

When('ingest runs with an outline request for the subject {string}', async function (this: LearningWorld, subject: string) {
  const s = p5(this);
  const outline = await loadOutline();
  s.beforeTree = treeHashNoLlmCalls(this.dir!);
  s.outline = await outline({ outDir: this.dir!, router: s.router.router, category: CAT, subject, spendStatus: s.spend });
  this.llmCalls.push(...s.router.calls);
});

When('ingest runs with that topics file for the category networking', async function (this: LearningWorld) {
  const s = p5(this);
  const run = await loadTopicsRun();
  s.router = t72Router();
  s.run = await run({ outDir: this.dir!, router: s.router.router, category: CAT, text: s.text, today: TODAY, spendStatus: s.spend });
  this.llmCalls.push(...s.router.calls);
});

When('ingest runs again with the same topics file', async function (this: LearningWorld) {
  const s = p5(this);
  const run = await loadTopicsRun();
  s.beforeCards = cardsHash(this);
  s.beforeState = readFileSync(join(this.dir!, 'state/ingested.json'), 'utf8');
  s.router = t72Router();
  s.run = await run({ outDir: this.dir!, router: s.router.router, category: CAT, text: s.text, today: TODAY, spendStatus: s.spend });
  this.llmCalls.push(...s.router.calls);
});

// ---------------------------------------------------------------- Then:大綱

const outlineOf = (w: LearningWorld): OutlineResult => {
  const o = p5(w).outline;
  assert.ok(o, '還沒跑過大綱');
  return o;
};
const stdoutLines = (o: OutlineResult): string[] => o.stdout.split('\n').filter((l) => l !== '');

Then('between {int} and {int} numbered topics are shown', function (this: LearningWorld, min: number, max: number) {
  const o = outlineOf(this);
  assert.equal(o.exitCode, 0, `${o.stderr}`);
  const lines = stdoutLines(o);
  assert.ok(lines.length >= min && lines.length <= max, `要 ${min}–${max} 行,實際 ${lines.length}:${o.stdout}`);
  lines.forEach((l, i) => assert.ok(l.startsWith(`${i + 1}. `), `第 ${i + 1} 行不是編號行:${JSON.stringify(l)}`));
});

Then('the topics are shown in the order the model returned them', function (this: LearningWorld) {
  const o = outlineOf(this);
  assert.deepEqual(stdoutLines(o), MODEL_ORDER.map((t, i) => `${i + 1}. ${t}`));
});

Then('the standard output can be used as a topics file as it is', async function (this: LearningWorld) {
  const o = outlineOf(this);
  const parse = await loadParse();
  const parsed = parse(o.stdout);
  assert.equal(parsed.refused, undefined);
  assert.deepEqual(parsed.topics, MODEL_ORDER);
  assert.deepEqual(parsed.tooLong, []);
});

Then('no topic is empty and no two topics are the same', function (this: LearningWorld) {
  const titles = stdoutLines(outlineOf(this)).map((l) => normalizeTopic(l.replace(/^\d+\.\s*/, '')));
  assert.ok(titles.length > 0);
  for (const t of titles) assert.notEqual(t, '', '有空主題');
  assert.equal(new Set(titles).size, titles.length, '有重複的主題');
});

// ---------------------------------------------------------------- Then:什麼都沒寫

Then('the learning directory is byte for byte the same as before', function (this: LearningWorld) {
  const s = p5(this);
  assert.ok(s.beforeTree !== undefined, '要先跑過大綱');
  assert.equal(treeHashNoLlmCalls(this.dir!), s.beforeTree, '整個輸出目錄(排除 llm_call 帳本行)前後要一樣');
});

Then('the category is not created if it did not exist', async function (this: LearningWorld) {
  // 場景的 Given 讓分類存在;這裡另外用一個「連分類都沒有」的目錄再跑一次,證明不會建
  const outline = await loadOutline();
  const dir = makeLearning([]);
  const before = treeHashNoLlmCalls(dir);
  const r = await outline({ outDir: dir, router: t72Router({ outlineResponses: [outlineJson(MODEL_ORDER)] }).router, category: 'brand-new', subject: 'computer networks', spendStatus: () => 0 });
  assert.equal(r.exitCode, 0, r.stderr);
  assert.equal(listCategories(dir).length, 0, '分類不可以被建出來');
  assert.equal(treeHashNoLlmCalls(dir), before);
});

Then('nothing is written to disk', function (this: LearningWorld) {
  const s = p5(this);
  assert.ok(s.beforeTree !== undefined, '要先跑過大綱');
  assert.equal(treeHashNoLlmCalls(this.dir!), s.beforeTree);
});

// ---------------------------------------------------------------- Then:確認後生成

const runOf = (w: LearningWorld): TopicsRunResult => {
  const r = p5(w).run;
  assert.ok(r, '還沒跑過主題檔');
  return r;
};

Then('each of the {int} topics is generated like a single topic request', function (this: LearningWorld, n: number) {
  const r = runOf(this);
  assert.equal(r.exitCode, 0, r.message);
  assert.equal(r.entries.length, n);
  const ingested = readIngested(this.dir!);
  for (const e of r.entries) {
    assert.equal(e.status, 'generated', `${e.topic}:${e.message ?? ''}`);
    assert.ok(e.cardIds.length >= 1 && e.cardIds.length <= 5, `${e.topic} 要 1–5 張`);
    assert.ok(topicKey(CAT, normalizeTopic(e.topic)) in ingested, `${e.topic} 要有 T55 的 topic: 鍵`);
  }
});

Then('every written card has source llm and a question file', function (this: LearningWorld) {
  const r = runOf(this);
  const ids = r.entries.flatMap((e) => e.cardIds);
  assert.ok(ids.length > 0, '要有卡');
  for (const id of ids) {
    const fm = matter(readFileSync(join(this.dir!, 'cards', CAT, `${id}.md`), 'utf8')).data as Record<string, unknown>;
    assert.equal(fm['source'], 'llm', id);
    assert.ok(!('source_ref' in fm), `${id} 不該有 source_ref`);
    assert.ok(existsSync(join(this.dir!, 'questions', `${id}.yaml`)), `${id} 要有考題檔`);
  }
});

Then('the topics are generated in the order of the file', function (this: LearningWorld) {
  assert.deepEqual(p5(this).router.topicOrder(), p5(this).keptTopics);
});

Then('only the {int} remaining topics are generated', function (this: LearningWorld, n: number) {
  const s = p5(this);
  const r = runOf(this);
  assert.equal(r.exitCode, 0, r.message);
  assert.equal(s.keptTopics.length, n);
  assert.deepEqual(s.router.topicOrder(), s.keptTopics);
  assert.deepEqual(r.entries.map((e) => e.topic), s.keptTopics);
});

Then('no card is written for a deleted topic', function (this: LearningWorld) {
  const s = p5(this);
  assert.ok(s.deletedTopics.length > 0, '前提:有刪掉的行');
  const keys = Object.keys(readIngested(this.dir!));
  for (const gone of s.deletedTopics) assert.ok(!keys.includes(topicKey(CAT, normalizeTopic(gone))), `${gone} 不該被生成`);
  assert.equal(keys.length, s.keptTopics.length);
  for (const gone of s.deletedTopics) assert.ok(!s.router.topicOrder().includes(gone), `${gone} 不該被送去生成`);
});

// ---------------------------------------------------------------- Then:重跑、新分類、離線、日上限

Then('no card is written', function (this: LearningWorld) {
  const s = p5(this);
  assert.ok(s.beforeCards !== undefined, '要先重跑過');
  assert.equal(cardsHash(this), s.beforeCards, '卡不可以有任何變動');
  assert.equal(readFileSync(join(this.dir!, 'state/ingested.json'), 'utf8'), s.beforeState, 'ingested.json 不可以有任何變動');
});

Then('it reports that every topic was generated before', function (this: LearningWorld) {
  const r = runOf(this);
  assert.equal(r.exitCode, 0, r.message);
  assert.ok(r.entries.length > 0);
  for (const e of r.entries) assert.equal(e.status, 'already', e.topic);
  assert.match(r.message, /已經生成過/);
});

Then('the category networking is created and it does not require raw', function (this: LearningWorld) {
  const r = runOf(this);
  assert.equal(r.exitCode, 0, r.message);
  const cat = listCategories(this.dir!).find((c) => c.id === CAT);
  assert.ok(cat, '分類要寫進 categories.yaml');
  assert.equal(cat.require_raw, false);
});

Then('it reports that a new category was created', function (this: LearningWorld) {
  const r = runOf(this);
  assert.equal(r.categoryCreated, true);
  assert.ok(r.message.includes(`新建分類 ${CAT}(require_raw: false)`), r.message);
});

Then('cards are written for both topics', function (this: LearningWorld) {
  const r = runOf(this);
  assert.equal(r.entries.length, 2);
  for (const e of r.entries) {
    assert.equal(e.status, 'generated', e.topic);
    assert.ok(e.cardIds.length >= 1, `${e.topic} 要有卡`);
  }
});

Then('it reports that the outline needs an online model', function (this: LearningWorld) {
  const o = outlineOf(this);
  assert.equal(o.exitCode, 1);
  assert.equal(o.refused, 'offline');
  assert.ok(`${o.stdout}${o.stderr}`.includes('大綱需要連線的模型'), `${o.stdout}${o.stderr}`);
});

Then('no model output is invented', function (this: LearningWorld) {
  const o = outlineOf(this);
  assert.equal(o.stdout, '', '離線不可以印出任何主題');
  assert.deepEqual(o.topics, []);
});

Then('it reports that the daily limit has been reached', function (this: LearningWorld) {
  const o = outlineOf(this);
  assert.equal(o.exitCode, 1);
  assert.equal(o.refused, 'spend_reached');
  assert.ok(`${o.stdout}${o.stderr}`.includes('日上限'), `${o.stdout}${o.stderr}`);
});
