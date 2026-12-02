/**
 * T72(02 phase-5:無 raw 的科目先出大綱、使用者確認、再逐主題生成)測試共用的工具。測試 agent 寫;開發 worker 不改。
 * 工單:docs/tickets/T72-ingest-outline.md。沿用 t53 / t55 的 test-support(`topicRouter`、`treeHash`、`makeLearning`)。
 *
 * 釘住的介面(工單只給了 CLI,函式名字與欄位是測試需要,所以在這裡釘;都從 ingest 的 barrel 載,還沒匯出就丟清楚的錯):
 *
 *   runIngestOutline({ outDir, router, category, subject, spendStatus? }): Promise<OutlineResult>
 *     - 只讀:不建分類、不寫 categories.yaml、不寫 state/、不寫卡。
 *     - 順序:科目正規化(trim、NFC、空白併一個;空的或超過 200 code point → refused 'subject_invalid')
 *            → 離線(probeOnline 為 false 且 probeLocal 沒有本機模型)→ refused 'offline',訊息有「大綱需要連線的模型」
 *            → spendStatus()(0 = 還有預算;1 = 已達上限 → refused 'spend_reached',訊息有「日上限」;2 = 算不出來 → refused 'spend_unknown',訊息有「算不出」)
 *            → router.call('ingest.cards', prompt);prompt 裡有獨立一行 `subject: <正規化後的科目>`(跟主題生成的 `topic:` 行同一個做法)。
 *     - 回應壞(不是 JSON、不是陣列、元素缺 title、title 不是字串、少於 8 或多於 12 個、空 title、正規化後重複、title 超過 200 code point)→ 重試一次(共 2 次呼叫),仍壞 → refused 'bad_response'、exitCode 1、什麼都不寫。
 *     - 成功:exitCode 0;topics = 模型回傳順序的 title(trim、NFC、空白併一個);
 *       stdout 只有 `1. <主題>` … `N. <主題>` 每行一項(結尾可以有一個換行);stderr 有那一行說明(含 `--topics-file`);失敗時 stdout 是空字串、原因在 stderr。
 *   parseTopicsFile(text): TopicsFileParse        (純函式)
 *     - 每行一個主題;去掉開頭的 `1.`、`1)`、`-`、`*`;空行(含只有全形空白)與 `#` 開頭的行略過;CRLF 照 LF;每行套同一個正規化。
 *     - topics:依檔案順序、正規化後去重(留第一次出現)的有效主題;tooLong:超過 200 code point 的那幾行(不進 topics)。
 *     - refused:'empty'(0 個有效主題)、'too_many'(超過 20 個有效主題)。
 *   runIngestTopicsFile({ outDir, router, category, text, today?, levelZeroOnly?, spendStatus? }): Promise<TopicsRunResult>
 *     - 先 parse(同上的 refused 就是 refused,0 呼叫、不建任何東西)→ 分類 id(T6 的 validateCategoryId,不合 → 'category_invalid')
 *       → 分類已存在且 require_raw → 'requires_raw' → 離線 'offline' → spendStatus 1 / 2 → 'spend_reached' / 'spend_unknown'
 *       → (以上都過了才)分類不存在就建(require_raw: false,categoryCreated true,message 有「新建分類 <id>(require_raw: false)」)。
 *     - 每個主題照檔案順序呼叫 T55 的 generateFromTopic;每個主題呼叫前再問一次 spendStatus,不是 0 就停,剩下的 status 是 'not_generated'。
 *     - 一個主題失敗(status 'failed')不影響前面的卡,也不擋後面;任一個 failed / not_generated / invalid → exitCode 非 0;全部 generated 或 already → 0。
 *     - 已經生成過(T55 的 topic: 鍵)→ status 'already'、不呼叫 LLM;全部都是 already 時 message 有「已經生成過」。
 *     - entries 依檔案順序,每個有效主題與每個 tooLong 行(status 'invalid')各一筆。
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LlmResult, LlmRouter, LlmTask } from './types.js';
import { INGEST_BARREL } from './t53-test-support.js';
import { SHORT_BODY, topicRouter, type TopicRouter, type TopicRouterOptions } from './t55-test-support.js';

export { REPO_ROOT, makeLearning, treeHash } from './t53-test-support.js';
export { cardIdsIn, normalizeTopic, readIngested, topicKey } from './t55-test-support.js';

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

export interface TopicsFileParse {
  topics: string[];
  tooLong: { line: number; text: string }[];
  refused?: 'empty' | 'too_many';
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

async function barrel(name: string): Promise<Record<string, unknown>> {
  const mod = (await import(/* @vite-ignore */ pathToFileURL(INGEST_BARREL).href)) as Record<string, unknown>;
  if (typeof mod[name] !== 'function') throw new Error(`packages/core/src/ingest/index.ts 還沒有匯出 ${name}(T72 要新增的大綱 / 主題檔跑法)`);
  return mod;
}
export async function loadOutline(): Promise<(opts: OutlineInput) => Promise<OutlineResult>> {
  return (await barrel('runIngestOutline'))['runIngestOutline'] as (opts: OutlineInput) => Promise<OutlineResult>;
}
export async function loadParse(): Promise<(text: string) => TopicsFileParse> {
  return (await barrel('parseTopicsFile'))['parseTopicsFile'] as (text: string) => TopicsFileParse;
}
export async function loadTopicsRun(): Promise<(opts: TopicsRunInput) => Promise<TopicsRunResult>> {
  return (await barrel('runIngestTopicsFile'))['runIngestTopicsFile'] as (opts: TopicsRunInput) => Promise<TopicsRunResult>;
}

// ---------------------------------------------------------------- 假 router

export interface OutlineRouterOptions extends TopicRouterOptions {
  /** 大綱呼叫依序回的 text;用完就一直回最後一個。預設回 `outlineTitles(10)` 的合法大綱 */
  outlineResponses?: string[];
  /** 主題 prompt 的 `topic:` 行(正規化後的整行內容)落在這個清單裡就丟錯(一般錯誤,不是離線)。用來測「中途一個主題失敗」 */
  failTopics?: string[];
}
export interface T72Router extends TopicRouter {
  outlinePrompts: () => string[];
  /** 主題生成呼叫的 `topic:` 行內容,依呼叫順序(不含 regenerate、子卡、考題、依賴圖) */
  topicOrder: () => string[];
  /** 全部呼叫次數(大綱 + 主題 + 其他) */
  callCount: () => number;
}

export const outlineTitles = (n: number, prefix = '主題'): string[] => Array.from({ length: n }, (_, i) => `${prefix} ${String.fromCharCode(65 + (i % 26))}${i + 1}`);
export const outlineJson = (titles: string[]): string => JSON.stringify(titles.map((title) => ({ title })));
const isOutlinePrompt = (prompt: string): boolean => /^subject: /m.test(prompt);

function res(text: string): LlmResult {
  return { text, provider: 'fake', model: 'scripted', latency_ms: 0, provisional: false };
}

export function t72Router(opts: OutlineRouterOptions = {}): T72Router {
  const inner = topicRouter(opts);
  const outlinePrompts: string[] = [];
  const responses = opts.outlineResponses ?? [outlineJson(outlineTitles(10))];
  let outlineIndex = 0;
  const fail = new Set(opts.failTopics ?? []);
  const topicOrder: string[] = [];
  let all = 0;
  const router: LlmRouter = {
    async call(task: LlmTask, prompt: string): Promise<LlmResult> {
      all += 1;
      if (opts.offline) throw new Error('離線:不該呼叫 LLM');
      if (task === 'ingest.cards' && isOutlinePrompt(prompt)) {
        inner.calls.push({ task, prompt });
        outlinePrompts.push(prompt);
        const text = responses[Math.min(outlineIndex, responses.length - 1)]!;
        outlineIndex += 1;
        return res(text);
      }
      if (task === 'ingest.cards' && !prompt.includes('parent_id:') && !prompt.includes('previous body:')) {
        const line = prompt.split('\n').find((l) => l.startsWith('topic: '));
        const topic = line === undefined ? '' : line.slice('topic: '.length);
        topicOrder.push(topic);
        if (fail.has(topic)) {
          inner.calls.push({ task, prompt });
          throw new Error(`假的失敗:${topic}`);
        }
      }
      return inner.router.call(task, prompt);
    },
    probeOnline: () => inner.router.probeOnline(),
    probeLocal: () => inner.router.probeLocal(),
  };
  return { ...inner, router, outlinePrompts: () => outlinePrompts, topicOrder: () => topicOrder, callCount: () => all };
}

/** 一個要在「呼叫次數」上可以斷言的離線 router:call 丟錯、probeOnline 回 false、沒有本機模型 */
export const offlineT72Router = (): T72Router => t72Router({ offline: true });

// ---------------------------------------------------------------- 目錄比對(排除 llm_call 帳本行)

/**
 * 整棵目錄的雜湊,**排除** `state/log.jsonl` 裡 `type` 是 `llm_call` 的行:那是 router 照舊追加的花費紀錄,不算「寫東西」
 * (工單「一個位元組都不寫」那一節)。其他一切(含其他事件的 log 行、空目錄、categories.yaml)都算。假 router 不會寫帳本,所以這裡通常等於 treeHash。
 */
export function treeHashNoLlmCalls(root: string): string {
  const lines: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = relative(root, full);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) lines.push(`L ${rel}`);
      else if (st.isDirectory()) {
        lines.push(`D ${rel}`);
        walk(full);
      } else {
        let buf = readFileSync(full);
        if (rel === 'state/log.jsonl') {
          const kept = buf
            .toString('utf8')
            .split('\n')
            .filter((l) => l !== '' && !/"type"\s*:\s*"llm_call"/.test(l));
          buf = Buffer.from(kept.join('\n'), 'utf8');
        }
        lines.push(`F ${rel} ${createHash('sha256').update(buf).digest('hex')}`);
      }
    }
  };
  if (existsSync(root)) walk(root);
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

// ---------------------------------------------------------------- 主題檔文字

/** 把主題清單寫成使用者存下來的樣子(`1. xxx`) */
export const numbered = (topics: string[]): string => `${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`;

export { SHORT_BODY };
export type { TopicRouter };
