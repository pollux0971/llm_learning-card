/**
 * 確認後逐主題生成(T72,02 phase-5 第二步)。
 *
 * parseTopicsFile 解析使用者存下來(並刪減過)的主題檔;runIngestTopicsFile 依檔案順序,
 * 每個主題各自走 T55 的 generateFromTopic(不複製它的邏輯)。
 * 所有檢查(數量、分類、離線、日上限)在第一個 LLM 呼叫前一次做完;新分類到最後才建(require_raw: false)。
 * 一個主題失敗不回滾前面的、不擋後面的;每個主題呼叫前再查一次日上限。
 */
import { join } from 'node:path';
import { formatCategoryIdRefusal, validateCategoryId } from '@core/schema/category-id.js';
import { ensureInitialized, listCategories, setCategory } from './init.js';
import { SPEND_REACHED_MESSAGE, SPEND_UNKNOWN_MESSAGE, type SpendFn } from './outline.js';
import { readJsonOr } from './state.js';
import { TOPIC_MAX_CODE_POINTS, codePointLength, generateFromTopic, normalizeTopic, topicStateKey } from './topic.js';
import type { LlmRouter } from './types.js';

export const TOPICS_FILE_MAX = 20;

export interface TopicsFileParse {
  topics: string[];
  tooLong: { line: number; text: string }[];
  refused?: 'empty' | 'too_many';
}

interface ParsedLine {
  line: number;
  text: string;
  tooLong: boolean;
}

const LIST_PREFIX = /^(?:\d+[.)]|[-*])(?:\s+|$)/;

/** 內部:依檔案順序列出有效主題(已去重)與超長行,保留行號。 */
function parseLines(text: string): ParsedLine[] {
  const items: ParsedLine[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, index) => {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return;
    const topic = normalizeTopic(trimmed.replace(LIST_PREFIX, ''));
    if (topic === '') return;
    if (codePointLength(topic) > TOPIC_MAX_CODE_POINTS) {
      items.push({ line: index + 1, text: topic, tooLong: true });
      return;
    }
    if (seen.has(topic)) return;
    seen.add(topic);
    items.push({ line: index + 1, text: topic, tooLong: false });
  });
  return items;
}

export function parseTopicsFile(text: string): TopicsFileParse {
  const items = parseLines(text);
  const tooLong = items.filter((i) => i.tooLong).map((i) => ({ line: i.line, text: i.text }));
  const topics = items.filter((i) => !i.tooLong).map((i) => i.text);
  if (topics.length === 0) return { topics: [], tooLong, refused: 'empty' };
  if (topics.length > TOPICS_FILE_MAX) return { topics: [], tooLong, refused: 'too_many' };
  return { topics, tooLong };
}

export type TopicsRefusal = 'empty' | 'too_many' | 'category_invalid' | 'requires_raw' | 'offline' | 'spend_reached' | 'spend_unknown';
export type EntryStatus = 'generated' | 'already' | 'invalid' | 'failed' | 'not_generated';

export interface TopicsRunInput {
  outDir: string;
  router: LlmRouter;
  category: string;
  text: string;
  today?: string;
  levelZeroOnly?: boolean;
  spendStatus?: SpendFn;
}

export interface TopicsRunEntry {
  topic: string;
  status: EntryStatus;
  cardIds: string[];
  message?: string;
}

export interface TopicsRunResult {
  exitCode: number;
  refused?: TopicsRefusal;
  categoryCreated: boolean;
  entries: TopicsRunEntry[];
  message: string;
}

function refuse(refused: TopicsRefusal, message: string): TopicsRunResult {
  return { exitCode: 1, refused, categoryCreated: false, entries: [], message };
}

async function isOnline(router: LlmRouter): Promise<boolean> {
  try {
    return await router.probeOnline();
  } catch {
    return false;
  }
}

function firstLine(err: unknown): string {
  return ((err instanceof Error ? err.message : String(err)).split('\n')[0] ?? '').trim();
}

const SPEND_STOP_MESSAGE: Record<1 | 2, string> = { 1: SPEND_REACHED_MESSAGE, 2: SPEND_UNKNOWN_MESSAGE };

function describeEntry(e: TopicsRunEntry): string {
  switch (e.status) {
    case 'generated':
      return `  生成 ${e.cardIds.length} 張:${e.topic}`;
    case 'already':
      return `  已經生成過,略過:${e.topic}`;
    case 'invalid':
      return `  失敗(主題超過 ${TOPIC_MAX_CODE_POINTS} 字元,已拒絕):${e.topic}`;
    case 'failed':
      return `  失敗:${e.topic}(${e.message ?? '原因不明'})`;
    default:
      return `  未生成:${e.topic}`;
  }
}

export async function runIngestTopicsFile(opts: TopicsRunInput): Promise<TopicsRunResult> {
  const parsed = parseTopicsFile(opts.text);
  if (parsed.refused === 'empty') return refuse('empty', '主題檔沒有有效主題(空行與 # 開頭的行不算),不呼叫模型。');
  if (parsed.refused === 'too_many') {
    return refuse('too_many', `主題檔的有效主題超過上限 ${TOPICS_FILE_MAX} 個,整份拒絕,不呼叫模型。請刪減後再跑。`);
  }

  const verdict = validateCategoryId(opts.category);
  if (!verdict.ok) return refuse('category_invalid', `${formatCategoryIdRefusal(opts.category, verdict.rule)};沒有建立任何檔案或資料夾`);

  const existing = listCategories(opts.outDir).find((c) => c.id === opts.category);
  if (existing?.require_raw) return refuse('requires_raw', '這個分類要求 raw 素材,不能只從主題生成。');

  if (!(await isOnline(opts.router))) {
    return refuse('offline', 'ingest requires a cloud model,目前偵測不到可用的雲端模型,不會降級到本機模型。');
  }

  const spend = opts.spendStatus ?? ((): 0 => 0);
  const first = await spend();
  if (first !== 0) return refuse(first === 1 ? 'spend_reached' : 'spend_unknown', SPEND_STOP_MESSAGE[first]);

  // 前面的檢查都過了才建分類。
  let categoryCreated = false;
  if (existing === undefined) {
    ensureInitialized(opts.outDir);
    setCategory(opts.outDir, { id: opts.category, name: opts.category, require_raw: false });
    categoryCreated = true;
  }

  const statePath = join(opts.outDir, 'state/ingested.json');
  const generatedBefore = (topic: string): boolean => topicStateKey(opts.category, topic) in readJsonOr<Record<string, unknown>>(statePath, {});

  const entries: TopicsRunEntry[] = [];
  let stopped: 1 | 2 | undefined;
  for (const item of parseLines(opts.text)) {
    if (item.tooLong) {
      entries.push({ topic: item.text, status: 'invalid', cardIds: [] });
      continue;
    }
    if (generatedBefore(item.text)) {
      entries.push({ topic: item.text, status: 'already', cardIds: [] });
      continue;
    }
    if (stopped === undefined) {
      const status = await spend();
      if (status !== 0) stopped = status;
    }
    if (stopped !== undefined) {
      entries.push({ topic: item.text, status: 'not_generated', cardIds: [], message: SPEND_STOP_MESSAGE[stopped] });
      continue;
    }
    try {
      const r = await generateFromTopic({
        outDir: opts.outDir,
        router: opts.router,
        category: opts.category,
        topic: item.text,
        ...(opts.today !== undefined ? { today: opts.today } : {}),
        ...(opts.levelZeroOnly !== undefined ? { levelZeroOnly: opts.levelZeroOnly } : {}),
      });
      if (r.topicGenerated.length > 0) entries.push({ topic: item.text, status: 'generated', cardIds: [...r.topicGenerated] });
      else if (r.topicAlready.length > 0) entries.push({ topic: item.text, status: 'already', cardIds: [...r.topicAlready] });
      else entries.push({ topic: item.text, status: 'failed', cardIds: [], message: r.message.split('\n')[0] ?? r.message });
    } catch (err) {
      entries.push({ topic: item.text, status: 'failed', cardIds: [], message: firstLine(err) });
    }
  }

  const allAlready = entries.length > 0 && entries.every((e) => e.status === 'already');
  const lines: string[] = [];
  if (categoryCreated) lines.push(`新建分類 ${opts.category}(require_raw: false)`);
  if (allAlready) lines.push('每個主題都已經生成過,沒有呼叫模型、沒有新增卡片。');
  lines.push(...entries.map(describeEntry));
  if (stopped !== undefined) lines.push(SPEND_STOP_MESSAGE[stopped]);
  const generatedCount = entries.filter((e) => e.status === 'generated').length;
  lines.push(`共 ${entries.length} 個主題:生成 ${generatedCount} 個`);

  const ok = entries.every((e) => e.status === 'generated' || e.status === 'already');
  return { exitCode: ok ? 0 : 1, categoryCreated, entries, message: lines.join('\n') };
}
