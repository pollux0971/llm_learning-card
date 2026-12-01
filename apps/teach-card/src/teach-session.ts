/**
 * 教學卡視窗邏輯(ADR-077、ADR-078)。判斷與寫入在側車;這裡只帶參數、收結果、記住類別。
 * 重試在共用的 ReviewClient。不碰 node:。用桌面殼的 ReviewClient 與 LearningFs,不另寫一份。
 */
import type { LearningFs } from '../../desktop/src/webview/learning-fs.js';
import { deepenErrorText, isClientLayerError, reviewErrorText, type ReviewClient } from '../../desktop/src/webview/review-client.js';

export const LAST_CATEGORY_KEY = 'lc-teach-last-category';
export const BUSY_MESSAGE = '考試卡還在用複習程式,稍等一下。';
export const FINISHED_MESSAGE = '這個類別已經學完了。可以考慮補充更多素材。';
export const POLL_INTERVAL_MS = 500;
export const GENERATING_MESSAGE = '正在產生更深入的卡片,可能要等幾十秒。';
/** 問 AI(ADR-086、T69)的固定字樣。畫面不顯示側車自己的訊息。 */
export const ASKING_MESSAGE = '問中…';
export const ASK_DEEPEN_MESSAGE = '正在產生更深入的卡片,好了再問。';
export const ASK_PROVISIONAL = '暫定';
export const ASK_REVIEW_BASICS = 'AI 建議先複習基礎。';
export const ASK_ERROR_TEXT = {
  unreadable: '這次的回答讀不懂,請再問一次。',
  'no-model': '現在沒有可用的 AI,卡片照常能用。',
  budget: '今天的 AI 額度用完了,明天再問。',
  failed: '沒問成,請再問一次。',
} as const;
export type AskErrorKind = keyof typeof ASK_ERROR_TEXT;
export const ASK_MAX_FOLLOWUPS = 3;

export type AskLit = 'next' | 'deepen' | { prereq: string };

/** 問答區塊要顯示的東西。只在視窗記憶體裡。 */
export type AskShown =
  | { kind: 'answer'; answer: string; provisional: boolean; followups: string[]; reviewBasics: boolean }
  | { kind: 'error'; error: AskErrorKind; text: string };

export interface TeachSessionDeps {
  client: Pick<ReviewClient, 'teachOpen' | 'teachNext' | 'teachSwitch' | 'teachPrereq' | 'teachDeepen' | 'teachPoll' | 'teachCancel' | 'teachBack' | 'teachLoad' | 'onWait'> &
    Partial<Pick<ReviewClient, 'teachAsk' | 'teachAskPoll'>>;
  fs: Pick<LearningFs, 'read' | 'assetUrl'>;
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  /** 輪詢間隔用的注入等待。main.ts 給。這裡不自己計時。 */
  pause(ms: number): Promise<void>;
}

interface ServerCard {
  id: string;
  path: string;
  title: string;
}

interface ServerRow {
  id: string;
  name: string;
  remaining: number;
  requireRaw: boolean;
}

interface ServerView {
  category: string;
  categories: ServerRow[];
  card: ServerCard | null;
  prereqs: { id: string; title: string }[];
  from?: { id: string; title: string } | null;
  canBack?: boolean;
  generating?: boolean;
  load?: unknown;
}

export interface TeachView {
  state: 'loading' | 'card' | 'finished' | 'categories' | 'error';
  category: string | undefined;
  card: ServerCard | undefined;
  cardText: string | undefined;
  prereqs: { id: string; title: string }[];
  categories: { id: string; label: string; current: boolean }[];
  canNext: boolean;
  canBack: boolean;
  canDeepen: boolean;
  canCancel: boolean;
  generating: boolean;
  generatingNotice: string | undefined;
  from: { id: string; title: string } | undefined;
  deepenError: string | undefined;
  waiting: boolean;
  busyNotice: string | undefined;
  controlsDisabled: boolean;
  message: string | undefined;
  canRetry: boolean;
  /** 讀不到或欄位壞掉是 undefined,畫面不顯示提示。 */
  load: { learnedToday: number; dueTomorrow: number } | undefined;
  /** 問 AI:送出中(問中…)。 */
  asking: boolean;
  /** 卡片畫面、沒在生成、沒在問才能送。 */
  canAsk: boolean;
  /** 沒有回答或換卡後是 undefined。 */
  ask: AskShown | undefined;
  /** 建議亮哪一顆。只亮不按。 */
  askLit: AskLit | undefined;
}

type Mode = 'loading' | 'card' | 'finished' | 'categories' | 'error';
type Beneath = 'card' | 'finished';

type Pending =
  | { kind: 'open'; category: string | undefined }
  | { kind: 'next' }
  | { kind: 'switch'; category: string }
  | { kind: 'prereq'; index: number };

interface LoadNumbers {
  learnedToday: number;
  dueTomorrow: number;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** 兩個都是 ≥ 0 的整數才算數。壞掉、缺欄位回 undefined,不丟錯。 */
function parseLoad(value: unknown): LoadNumbers | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const rec = value as Record<string, unknown>;
  if (!isCount(rec.learnedToday) || !isCount(rec.dueTomorrow)) return undefined;
  return { learnedToday: rec.learnedToday, dueTomorrow: rec.dueTomorrow };
}

function isErrorKind(value: unknown): value is AskErrorKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ASK_ERROR_TEXT, value);
}

function parseLit(value: unknown): AskLit | undefined {
  if (value === 'next' || value === 'deepen') return value;
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const prereq = (value as Record<string, unknown>).prereq;
    if (typeof prereq === 'string' && prereq !== '') return { prereq };
  }
  return undefined;
}

/** 壞掉、缺欄位一律當 failed:不猜、不亮。 */
function parseAsk(value: unknown): { shown: AskShown; lit: AskLit | undefined } {
  const failed = { shown: { kind: 'error', error: 'failed', text: ASK_ERROR_TEXT.failed } as AskShown, lit: undefined };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return failed;
  const rec = value as Record<string, unknown>;
  if (rec.error !== undefined) {
    const error: AskErrorKind = isErrorKind(rec.error) ? rec.error : 'failed';
    return { shown: { kind: 'error', error, text: ASK_ERROR_TEXT[error] }, lit: undefined };
  }
  if (typeof rec.answer !== 'string') return failed;
  const lit = parseLit(rec.highlight);
  const followups = Array.isArray(rec.followups)
    ? rec.followups.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, ASK_MAX_FOLLOWUPS)
    : [];
  return {
    shown: {
      kind: 'answer',
      answer: rec.answer,
      provisional: rec.provisional === true,
      followups,
      reviewBasics: rec.suggestion === 'back' && lit === undefined,
    },
    lit,
  };
}

function categoryLabel(row: ServerRow, current: boolean): string {
  const count = row.remaining === 0 ? '學完了' : `剩 ${row.remaining} 張`;
  const body = row.requireRaw ? `${row.name} · 需要素材 · ${count}` : `${row.name} · ${count}`;
  return current ? `${body} (目前)` : body;
}

export function createTeachSession(deps: TeachSessionDeps): {
  view(): TeachView;
  open(): Promise<void>;
  next(): Promise<void>;
  deepen(): Promise<void>;
  cancel(): Promise<void>;
  back(): Promise<void>;
  openCategories(): void;
  cancelCategories(): void;
  chooseCategory(id: string): Promise<void>;
  followPrereq(index: number): Promise<void>;
  retry(): Promise<void>;
  /** 問 AI。空白不送;送出中、生成中、不在卡片畫面不送。要不要 trim 由呼叫端決定(追問逐字)。 */
  ask(question: string): Promise<void>;
  /** 視窗拿到焦點時重拿今日負擔。失敗安靜:不改 view、promise 不 reject。 */
  refreshLoad(): Promise<void>;
  categoryNameOf(id: string): string;
  /** 畫面該重拉的時候。形狀照 onWait:回傳的函式取消訂閱。 */
  onChange(listener: () => void): () => void;
} {
  let mode: Mode = 'loading';
  let beneath: Beneath = 'card';
  let category: string | undefined;
  let card: ServerCard | undefined;
  let cardText: string | undefined;
  let prereqs: { id: string; title: string }[] = [];
  let rows: ServerRow[] = [];
  let waiting = false;
  let inFlight = false;
  let controlsDisabled = false;
  let message: string | undefined;
  let pending: Pending | undefined;
  let generating = false;
  let serverCanBack = false;
  let from: { id: string; title: string } | undefined;
  let deepenError: string | undefined;
  let load: LoadNumbers | undefined;
  let generation = 0;
  let asking = false;
  let askShown: AskShown | undefined;
  let askLit: AskLit | undefined;
  let askGeneration = 0;
  let gate: Promise<void> = Promise.resolve();
  const changeListeners: Array<() => void> = [];

  deps.client.onWait((isWaiting) => {
    waiting = isWaiting;
    controlsDisabled = isWaiting || inFlight || generating;
  });

  function onChange(listener: () => void): () => void {
    changeListeners.push(listener);
    return () => {
      const at = changeListeners.indexOf(listener);
      if (at >= 0) changeListeners.splice(at, 1);
    };
  }

  function emitChange(): void {
    for (const listener of changeListeners.slice()) listener();
  }

  function labels(): { id: string; label: string; current: boolean }[] {
    return rows.map((row) => ({
      id: row.id,
      current: row.id === category,
      label: categoryLabel(row, row.id === category),
    }));
  }

  function view(): TeachView {
    const showingCard = mode === 'card' || mode === 'categories';
    const cardScreen = mode === 'card';
    return {
      state: mode,
      category,
      card: mode === 'finished' || mode === 'loading' ? undefined : card,
      cardText: showingCard ? cardText : undefined,
      prereqs,
      categories: labels(),
      canNext: cardScreen && !generating,
      canBack: cardScreen && serverCanBack && !generating,
      canDeepen: cardScreen && !generating && !controlsDisabled,
      canCancel: generating,
      generating,
      generatingNotice: generating ? GENERATING_MESSAGE : undefined,
      from,
      deepenError: generating ? undefined : deepenError,
      waiting,
      busyNotice: waiting ? BUSY_MESSAGE : undefined,
      controlsDisabled,
      message: mode === 'finished' ? FINISHED_MESSAGE : mode === 'error' ? message : undefined,
      canRetry: mode === 'error',
      load,
      asking,
      canAsk: cardScreen && !generating && !asking,
      ask: cardScreen ? askShown : undefined,
      askLit: cardScreen ? askLit : undefined,
    };
  }

  /** 換卡、關窗:問答與亮全清,在路上的輪詢作廢(晚到的回答丟掉)。 */
  function clearAsk(): void {
    askGeneration += 1;
    asking = false;
    askShown = undefined;
    askLit = undefined;
  }

  /** 按任何按鈕:亮收掉,回答留著。 */
  function dismissLit(): void {
    askLit = undefined;
  }

  function clearBusy(): void {
    waiting = false;
    controlsDisabled = generating;
  }

  function showError(text: string): void {
    clearBusy();
    mode = 'error';
    message = text;
  }

  function takeLoad(raw: { load?: unknown }): void {
    // 這一次回應沒有合法 load 就清掉,不留舊數字。refreshLoad 失敗才保留。
    load = parseLoad(raw.load);
  }

  async function apply(raw: ServerView): Promise<void> {
    category = raw.category;
    rows = raw.categories;
    prereqs = raw.prereqs;
    takeLoad(raw);
    from = raw.from == null ? undefined : raw.from;
    serverCanBack = raw.canBack === true;
    deps.storage.setItem(LAST_CATEGORY_KEY, raw.category);
    clearBusy();
    message = undefined;
    deepenError = undefined;
    if (raw.card === null || card === undefined || raw.card.id !== card.id) clearAsk();
    if (raw.card === null) {
      card = undefined;
      cardText = undefined;
      beneath = 'finished';
      mode = 'finished';
      return;
    }
    card = raw.card;
    cardText = await deps.fs.read(raw.card.path);
    beneath = 'card';
    mode = 'card';
  }

  async function invoke(action: Pending): Promise<ServerView> {
    if (action.kind === 'open') {
      const raw = action.category === undefined ? await deps.client.teachOpen() : await deps.client.teachOpen(action.category);
      return raw as unknown as ServerView;
    }
    if (action.kind === 'next') return (await deps.client.teachNext()) as unknown as ServerView;
    if (action.kind === 'switch') return (await deps.client.teachSwitch(action.category)) as unknown as ServerView;
    return (await deps.client.teachPrereq(action.index)) as unknown as ServerView;
  }

  async function run(action: Pending): Promise<void> {
    pending = action;
    inFlight = true;
    controlsDisabled = true;
    dismissLit();
    try {
      const raw = await invoke(action);
      clearAsk();
      await apply(raw);
    } catch (err) {
      showError(reviewErrorText(err));
    } finally {
      inFlight = false;
      waiting = false;
      controlsDisabled = generating;
    }
  }

  function track<T>(work: Promise<T>): Promise<T> {
    let done!: () => void;
    gate = new Promise((resolve) => {
      done = resolve;
    });
    return work.finally(done);
  }

  function stayOnCard(err: unknown): void {
    generating = false;
    controlsDisabled = false;
    waiting = false;
    if (isClientLayerError(err)) {
      showError(reviewErrorText(err));
      return;
    }
    deepenError = deepenErrorText(err);
  }

  async function pollUntilDone(gen: number): Promise<void> {
    while (gen === generation) {
      await track(deps.pause(POLL_INTERVAL_MS));
      if (gen !== generation) return;
      try {
        const raw = (await track(deps.client.teachPoll())) as unknown as ServerView;
        if (gen !== generation) return;
        if (raw.generating === true) {
          takeLoad(raw);
          emitChange();
          continue;
        }
        generating = false;
        await apply(raw);
        emitChange();
        return;
      } catch (err) {
        if (gen !== generation) return;
        stayOnCard(err);
        emitChange();
        return;
      }
    }
  }

  function restoreList(): void {
    mode = beneath;
    message = undefined;
  }

  async function refreshLoad(): Promise<void> {
    try {
      const next = parseLoad(await deps.client.teachLoad());
      if (next === undefined) return;
      load = next;
      emitChange();
    } catch {
      // 安靜:保留舊數字,不改 state、不進錯誤畫面。
    }
  }

  async function ask(question: string): Promise<void> {
    if (question.trim() === '') return;
    const { teachAsk, teachAskPoll } = deps.client;
    if (!teachAsk || !teachAskPoll) return;
    if (mode !== 'card' || generating || asking) return;
    const gen = (askGeneration += 1);
    asking = true;
    askShown = undefined;
    askLit = undefined;
    emitChange();
    const finish = (shown: AskShown, lit: AskLit | undefined): void => {
      asking = false;
      askShown = shown;
      askLit = lit;
    };
    try {
      let raw = (await teachAsk(question)) as Record<string, unknown>;
      while (raw.ask === undefined) {
        if (gen !== askGeneration) return;
        await deps.pause(POLL_INTERVAL_MS);
        if (gen !== askGeneration) return;
        raw = (await teachAskPoll()) as Record<string, unknown>;
        if (gen !== askGeneration) return;
        if (raw.asking !== true && raw.ask === undefined) throw new Error('ask poll without result');
      }
      if (gen !== askGeneration) return;
      const view = raw as unknown as ServerView;
      if (view.card != null && view.card.id !== card?.id) {
        // 回應的卡不是現在這張:畫面跟上,問答不留。
        await apply(view);
        return;
      }
      const parsed = parseAsk(raw.ask);
      finish(parsed.shown, parsed.lit);
    } catch {
      if (gen !== askGeneration) return;
      finish({ kind: 'error', error: 'failed', text: ASK_ERROR_TEXT.failed }, undefined);
    }
    emitChange();
  }

  function categoryNameOf(id: string): string {
    const row = rows.find((item) => item.id === id);
    return row === undefined ? id : row.name;
  }

  return {
    view,
    open: () => {
      const stored = deps.storage.getItem(LAST_CATEGORY_KEY);
      return run({ kind: 'open', category: stored === null ? undefined : stored });
    },
    next: () => {
      if (generating) return Promise.resolve();
      deepenError = undefined;
      dismissLit();
      return run({ kind: 'next' });
    },
    deepen: async () => {
      if (generating) return;
      deepenError = undefined;
      // 深入開始:側車會放棄在跑的 ask。問答與「問中…」收掉、停掉輪詢,晚到的結果丟掉,不顯示「沒問成」。
      const hadAsk = asking || askShown !== undefined;
      clearAsk();
      if (hadAsk) emitChange();
      generating = true;
      controlsDisabled = true;
      const gen = (generation += 1);
      try {
        const raw = (await track(deps.client.teachDeepen())) as unknown as ServerView;
        if (gen !== generation) return;
        if (raw.generating === true) {
          takeLoad(raw);
          // 等回應說要生成才通知。送出當下不通知,有子卡的那張才不會閃出生成中那一行。
          emitChange();
          await pollUntilDone(gen);
          return;
        }
        generating = false;
        await apply(raw);
        emitChange();
      } catch (err) {
        if (gen !== generation) return;
        stayOnCard(err);
        emitChange();
      }
    },
    cancel: async () => {
      if (!generating) return;
      generation += 1;
      await gate;
      try {
        const raw = (await deps.client.teachCancel()) as unknown as ServerView;
        generating = false;
        await apply(raw);
        emitChange();
      } catch (err) {
        stayOnCard(err);
        emitChange();
      }
    },
    back: async () => {
      if (generating) return;
      deepenError = undefined;
      dismissLit();
      try {
        const raw = (await deps.client.teachBack()) as unknown as ServerView;
        await apply(raw);
      } catch (err) {
        if (isClientLayerError(err)) {
          showError(reviewErrorText(err));
          return;
        }
        deepenError = deepenErrorText(err);
        controlsDisabled = false;
      }
    },
    openCategories: () => {
      if (generating) return;
      dismissLit();
      mode = 'categories';
    },
    cancelCategories: () => {
      dismissLit();
      restoreList();
    },
    chooseCategory: (id: string) => {
      if (generating) return Promise.resolve();
      dismissLit();
      if (id === category) {
        restoreList();
        return Promise.resolve();
      }
      return run({ kind: 'switch', category: id });
    },
    followPrereq: (index: number) => {
      if (generating) return Promise.resolve();
      return run({ kind: 'prereq', index });
    },
    ask,
    retry: () => (pending === undefined ? Promise.resolve() : run(pending)),
    refreshLoad,
    categoryNameOf,
    onChange,
  };
}
