/**
 * T72 單元測試 C:`scripts/ingest.ts --outline` 與 `--topics-file` 的 CLI 層(只測不需要 LLM 的拒絕路徑——`--fake` 的回應檔在 contracts/fixtures/llm,這張不新增)。
 * 測試 agent 寫;開發 worker 不改。子行程用 `--fake`(離線、確定性、不碰金鑰、不碰帳本指標檔)。
 *   - 科目正規化後空的、超過 200 個字元:退出碼 1,stdout 空、原因在 stderr,輸出目錄前後相同,LLM 沒被叫(叫了的話假 router 會抱怨沒有預錄回應)
 *   - 主題檔:找不到檔案、0 個有效主題、21 個有效主題:退出碼 1,同上;21 個的訊息提到上限 20
 *   - `--outline` 是唯讀的第一步:拒絕時連骨架都不建(給一個空目錄,跑完仍是空的)
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { REPO_ROOT, makeLearning, numbered, treeHash } from './t72-test-support.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const SCRIPT = join(REPO_ROOT, 'scripts/ingest.ts');
function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const { NODE_OPTIONS: _ignored, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--import', 'tsx', SCRIPT, '--fake', ...args], { cwd: REPO_ROOT, encoding: 'utf8', env, timeout: 120_000 });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
const net = () => makeLearning([{ id: 'networking', name: '網路', require_raw: false }]);
const tmpFile = (text: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-t72-cli-'));
  const p = join(dir, 'topics.txt');
  writeFileSync(p, text, 'utf8');
  return p;
};
const notLlm = /預錄回應|FakeLlmRouter/;

describe('T72 C. CLI:--outline 的拒絕路徑', () => {
  for (const [name, subject] of [['只有空白', '   '], ['201 個字', '字'.repeat(201)]] as const) {
    it(`科目${name}:退出碼 1、stdout 空、stderr 有原因、目錄前後相同、LLM 沒被叫`, () => {
      const dir = net();
      const before = treeHash(dir);
      const r = run(['--out', dir, '--category', 'networking', '--outline', subject]);
      expect(r.status, r.stderr).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr.length).toBeGreaterThan(0);
      expect(`${r.stdout}${r.stderr}`).not.toMatch(notLlm);
      expect(treeHash(dir)).toBe(before);
    });
  }

  it('輸出目錄是空的、分類也不存在:拒絕後連骨架都沒建(仍是空目錄)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lc-t72-empty-'));
    const before = treeHash(dir);
    const r = run(['--out', dir, '--category', 'brand-new', '--outline', '  ']);
    expect(r.status).toBe(1);
    expect(treeHash(dir)).toBe(before);
  });
});

describe('T72 C. CLI:--topics-file 的拒絕路徑', () => {
  it('找不到檔案:退出碼 1、訊息有檔案路徑、目錄前後相同、LLM 沒被叫', () => {
    const dir = net();
    const before = treeHash(dir);
    const missing = join(tmpdir(), 'lc-t72-no-such-topics.txt');
    const r = run(['--out', dir, '--category', 'networking', '--topics-file', missing]);
    expect(r.status, r.stderr).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toContain(missing);
    expect(`${r.stdout}${r.stderr}`).not.toMatch(notLlm);
    expect(treeHash(dir)).toBe(before);
  });

  it('0 個有效主題(只有註解與空行):退出碼 1、目錄前後相同、LLM 沒被叫', () => {
    const dir = net();
    const before = treeHash(dir);
    const r = run(['--out', dir, '--category', 'networking', '--topics-file', tmpFile('# 都刪光了\n\n　\n')]);
    expect(r.status, r.stderr).toBe(1);
    expect(`${r.stdout}${r.stderr}`).not.toMatch(notLlm);
    expect(treeHash(dir)).toBe(before);
  });

  it('21 個有效主題:整份拒絕、退出碼 1、訊息提到上限 20、目錄前後相同、LLM 沒被叫', () => {
    const dir = net();
    const before = treeHash(dir);
    const r = run(['--out', dir, '--category', 'networking', '--topics-file', tmpFile(numbered(Array.from({ length: 21 }, (_, i) => `主題 ${i + 1}`)))]);
    expect(r.status, r.stderr).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/20/);
    expect(`${r.stdout}${r.stderr}`).not.toMatch(notLlm);
    expect(treeHash(dir)).toBe(before);
  });

  it('分類不存在 + 0 個有效主題:拒絕時不建分類(目錄前後相同)', () => {
    const dir = makeLearning([]);
    const before = treeHash(dir);
    const r = run(['--out', dir, '--category', 'brand-new', '--topics-file', tmpFile('# 空的\n')]);
    expect(r.status).toBe(1);
    expect(treeHash(dir)).toBe(before);
  });
});
