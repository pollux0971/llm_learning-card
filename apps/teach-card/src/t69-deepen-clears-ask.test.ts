/**
 * T69 補測(顧問 -a4 裁定,協調者 -16 轉達):驗收變異存活 teach-session.ts `deepen()` 裡
 *   `const hadAsk = asking || askShown !== undefined;`  被改成 `&&`。
 * 深入開始的那一刻(側車回應之前),問中或有答案的畫面就要先收掉並通知畫面重拉:
 *   (a) 問中按深入:teachDeepen 還沒回來,onChange 已被呼叫,而且 view 沒有「問中…」(asking=false);
 *   (b) 答案顯示中按深入:teachDeepen 還沒回來,view 沒有答案(ask undefined)。
 * teachDeepen 用永遠不 resolve 的 deferred,所以斷言的時間點一定在「回應之前」。
 * 測試 agent 寫;開發 worker 不改。
 */
import { describe, expect, it, vi } from 'vitest';
import { createTeachSession } from './teach-session.js';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const CARD = { id: 'sec-0002', path: 'cards/security/sec-0002.md', title: '跨來源資源共享' };
const VIEW = { category: 'security', categories: [{ id: 'security', name: '資安', remaining: 3, requireRaw: false }], card: CARD, prereqs: [] };
const ANSWER = { answer: 'DEEPEN-CLEARS-ME', provisional: false, suggestion: 'continue', highlight: null, followups: ['追問'] };

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function rig(askStep: 'pending' | 'answered') {
  const deepenGate = deferred<Record<string, unknown>>();
  const pauseGate = deferred<void>();
  const session = createTeachSession({
    client: {
      teachOpen: async () => VIEW,
      teachNext: async () => VIEW,
      teachSwitch: async () => VIEW,
      teachPrereq: async () => VIEW,
      teachBack: async () => VIEW,
      teachPoll: async () => VIEW,
      teachCancel: async () => VIEW,
      teachLoad: async () => ({}),
      // 不 resolve:斷言一定發生在側車回應之前
      teachDeepen: () => deepenGate.promise,
      teachAsk: async () => (askStep === 'answered' ? { ...VIEW, ask: ANSWER } : { ...VIEW, asking: true }),
      teachAskPoll: async () => ({ ...VIEW, asking: true }),
      onWait: () => () => undefined,
    },
    fs: { read: async (p: string) => `TEXT:${p}`, assetUrl: (p: string) => `fake://asset/${p}` },
    storage: { getItem: () => null, setItem: () => undefined },
    // 輪詢間隔永遠不到:「問中」會一直掛著
    pause: () => pauseGate.promise,
  } as unknown as Parameters<typeof createTeachSession>[0]);
  const snapshots: { asking: boolean; ask: unknown; generating: boolean }[] = [];
  session.onChange(() => {
    const v = session.view();
    snapshots.push({ asking: v.asking, ask: v.ask, generating: v.generating });
  });
  await session.open();
  return { session, snapshots, deepenGate };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe('T69 深入開始時問答先收掉(teach-session.deepen 的 hadAsk)', () => {
  it('(a) 問中按深入:teachDeepen 回應之前 onChange 已被呼叫、view 沒有「問中…」', async () => {
    const { session, snapshots, deepenGate } = await rig('pending');
    void session.ask('為什麼?');
    await tick();
    expect(session.view().asking, '前提:問中').toBe(true);
    const before = snapshots.length;
    const done = session.deepen();
    await tick();
    expect(snapshots.length, '深入一開始(回應之前)就要通知畫面重拉,否則「問中…」會掛到深入回應').toBeGreaterThan(before);
    const last = snapshots[snapshots.length - 1]!;
    expect(last.asking, '通知當下 view 已經沒有「問中…」').toBe(false);
    expect(session.view().asking, '回應之前 view 沒有「問中…」').toBe(false);
    expect(session.view().ask).toBeUndefined();
    deepenGate.resolve({ ...VIEW, generating: false });
    await done;
  });

  it('(b) 答案顯示中按深入:teachDeepen 回應之前 onChange 已被呼叫、view 沒有答案', async () => {
    const { session, snapshots, deepenGate } = await rig('answered');
    await session.ask('為什麼?');
    expect(session.view().ask, '前提:答案顯示中').toBeDefined();
    const before = snapshots.length;
    const done = session.deepen();
    await tick();
    expect(snapshots.length, '深入一開始(回應之前)就要通知畫面重拉,否則舊答案會掛到深入回應').toBeGreaterThan(before);
    expect(snapshots[snapshots.length - 1]!.ask, '通知當下 view 已經沒有答案').toBeUndefined();
    expect(session.view().ask, '回應之前 view 沒有答案').toBeUndefined();
    deepenGate.resolve({ ...VIEW, generating: false });
    await done;
  });

  it('沒有問答時按深入:回應之前不多通知一次(hadAsk 為假就不 emit)', async () => {
    const { session, snapshots, deepenGate } = await rig('answered');
    const before = snapshots.length;
    const done = session.deepen();
    await tick();
    expect(snapshots.length, '沒有問答可收,深入送出當下不通知(避免有子卡的那張閃出生成中)').toBe(before);
    deepenGate.resolve({ ...VIEW, generating: false });
    await done;
  });
});
