/**
 * 無 raw 的科目先出大綱(T72,02 phase-5 第一步)。只讀:不建分類、不寫 categories.yaml、不寫 state/、不寫卡。
 *
 * 順序:科目正規化與長度 → 離線(沒有雲端也沒有本機)→ 日上限(llm-spend 的三態)→ 呼叫 router。
 * 回應壞(不是 JSON / 不是陣列 / 缺 title / 少於 8 或多於 12 / 空或重複或超長)重試一次,仍壞就失敗。
 * stdout 只放 `1. <主題>` 每行一項(原樣存檔就是可用的主題檔),說明放 stderr。
 */
import type { LlmRouter } from './types.js';
import { loadPromptTemplate } from './prompts.js';
import { TOPIC_MAX_CODE_POINTS, codePointLength, normalizeTopic } from './topic.js';

const OUTLINE_TEMPLATE = loadPromptTemplate('outline');
const OUTLINE_MIN = 8;
const OUTLINE_MAX = 12;

/** 0 = 還有預算;1 = 已達日上限;2 = 算不出來(對應 scripts/llm-spend.ts 的退出碼)。 */
export type SpendStatus = 0 | 1 | 2;
export type SpendFn = () => SpendStatus | Promise<SpendStatus>;

export type OutlineRefusal = 'subject_invalid' | 'offline' | 'spend_reached' | 'spend_unknown' | 'bad_response';

export interface OutlineInput {
  outDir: string;
  router: LlmRouter;
  category: string;
  subject: string;
  spendStatus?: SpendFn;
}

export interface OutlineResult {
  exitCode: number;
  topics: string[];
  stdout: string;
  stderr: string;
  refused?: OutlineRefusal;
}

export const OFFLINE_OUTLINE_MESSAGE = '大綱需要連線的模型,目前偵測不到可用的雲端或本機模型,沒有產生任何大綱。';
export const SPEND_REACHED_MESSAGE = '今日花費已達日上限,不呼叫模型。';
export const SPEND_UNKNOWN_MESSAGE = '算不出今日花費,不呼叫模型。';

const OUTLINE_HINT = '存檔:加上 > topics.txt,刪掉不要的行,再用 --topics-file topics.txt 生成卡片';

function fail(refused: OutlineRefusal, message: string): OutlineResult {
  return { exitCode: 1, topics: [], stdout: '', stderr: `${message}\n`, refused };
}

function firstLine(err: unknown): string {
  return ((err instanceof Error ? err.message : String(err)).split('\n')[0] ?? '').trim();
}

export function buildOutlinePrompt(subject: string): string {
  return [OUTLINE_TEMPLATE, '---', `subject: ${subject}`, '---', subject].join('\n');
}

/** 回傳正規化後的主題;壞回應丟錯(訊息給 stderr 用)。 */
export function parseOutlineResponse(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`大綱回應不是合法 JSON: ${(err as Error).message}`);
  }
  if (!Array.isArray(parsed)) throw new Error('大綱回應必須是陣列');
  if (parsed.length < OUTLINE_MIN || parsed.length > OUTLINE_MAX) {
    throw new Error(`大綱要 ${OUTLINE_MIN}–${OUTLINE_MAX} 個主題,實際 ${parsed.length} 個`);
  }
  const seen = new Set<string>();
  return parsed.map((raw, i) => {
    const title = (raw as { title?: unknown } | null)?.title;
    if (typeof title !== 'string') throw new Error(`大綱第 ${i + 1} 筆沒有 title 字串`);
    const normalized = normalizeTopic(title);
    if (normalized === '') throw new Error(`大綱第 ${i + 1} 筆的 title 是空的`);
    if (codePointLength(normalized) > TOPIC_MAX_CODE_POINTS) throw new Error(`大綱第 ${i + 1} 筆的 title 超過 ${TOPIC_MAX_CODE_POINTS} 字元`);
    if (seen.has(normalized)) throw new Error(`大綱第 ${i + 1} 筆的 title 重複:${normalized}`);
    seen.add(normalized);
    return normalized;
  });
}

async function hasUsableModel(router: LlmRouter): Promise<boolean> {
  try {
    if (await router.probeOnline()) return true;
  } catch {
    // 探測丟錯當離線
  }
  try {
    return (await router.probeLocal()).available;
  } catch {
    return false;
  }
}

export async function runIngestOutline(opts: OutlineInput): Promise<OutlineResult> {
  const subject = normalizeTopic(opts.subject);
  const length = codePointLength(subject);
  if (length === 0 || length > TOPIC_MAX_CODE_POINTS) {
    return fail('subject_invalid', `科目無效:正規化後是空的,或超過 ${TOPIC_MAX_CODE_POINTS} 個字元`);
  }

  if (!(await hasUsableModel(opts.router))) return fail('offline', OFFLINE_OUTLINE_MESSAGE);

  const spend = opts.spendStatus === undefined ? 0 : await opts.spendStatus();
  if (spend === 1) return fail('spend_reached', SPEND_REACHED_MESSAGE);
  if (spend !== 0) return fail('spend_unknown', SPEND_UNKNOWN_MESSAGE);

  const prompt = buildOutlinePrompt(subject);
  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let text: string;
    try {
      text = (await opts.router.call('ingest.cards', prompt)).text;
    } catch (err) {
      // 呼叫本身丟錯(預算、網路、雲端不可用)不是「壞回應」,重試只會多花錢:直接失敗。
      return fail('bad_response', `大綱呼叫失敗:${firstLine(err)}`);
    }
    try {
      const topics = parseOutlineResponse(text);
      return {
        exitCode: 0,
        topics,
        stdout: `${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`,
        stderr: `${OUTLINE_HINT}\n`,
      };
    } catch (err) {
      lastError = firstLine(err);
    }
  }
  return fail('bad_response', `大綱產生失敗(重試一次仍不合格):${lastError}`);
}
