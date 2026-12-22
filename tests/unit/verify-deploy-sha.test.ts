// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error Deployment scripts run directly in Node without TypeScript declarations.
import { verifyMain } from '../../scripts/verify-deploy-sha.mjs';

const sha = 'a'.repeat(40);
const newerSha = 'b'.repeat(40);
const env = { GH_TOKEN: 'test-token', GITHUB_SHA: sha, GITHUB_REPOSITORY: 'owner/repository' };
const ref = (commit = sha) => ({ ref: 'refs/heads/main', object: { type: 'commit', sha: commit } });
const response = (status: number, data: unknown = ref()) => ({
  ok: status >= 200 && status < 300, status, json: async () => data,
});

describe('部署 main SHA 檢查（完全使用模擬網路）', () => {
  it('讀取精確 main ref 並以不區分大小寫的 SHA 回傳 current', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, ref(sha.toUpperCase())));
    const sleep = vi.fn();
    await expect(verifyMain({ env, fetchImpl, sleep })).resolves.toEqual({ state: 'current', mainSha: sha });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledWith('https://api.github.com/repos/owner/repository/git/ref/heads/main',
      expect.objectContaining({ method: 'GET', redirect: 'error', signal: expect.any(AbortSignal) }));
    expect(sleep).not.toHaveBeenCalled();
  });

  it('較新的 main 回傳 stale，讓 workflow 安全略過', async () => {
    await expect(verifyMain({ env, fetchImpl: vi.fn().mockResolvedValue(response(200, ref(newerSha))), sleep: vi.fn() }))
      .resolves.toEqual({ state: 'stale', mainSha: newerSha });
  });

  it.each([401, 403])('HTTP %i 權限不足立即失敗，不重試', async (status) => {
    const fetchImpl = vi.fn().mockResolvedValue(response(status));
    const sleep = vi.fn();
    await expect(verifyMain({ env, fetchImpl, sleep })).rejects.toThrow('[權限]');
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(sleep).not.toHaveBeenCalled();
  });

  it.each([429, 500, 503])('HTTP %i 暫時錯誤可重試後成功', async (status) => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(response(status)).mockResolvedValue(response(200));
    const sleep = vi.fn();
    await expect(verifyMain({ env, fetchImpl, sleep })).resolves.toEqual({ state: 'current', mainSha: sha });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it('持續 API 錯誤最多額外重試三次並失敗', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(503));
    const sleep = vi.fn();
    await expect(verifyMain({ env, fetchImpl, sleep })).rejects.toThrow('[API]');
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls).toEqual([[500], [1000], [2000]]);
  });

  it('網路錯誤可恢復，持續失敗不洩露底層錯誤或 token', async () => {
    const fetchImpl = vi.fn().mockRejectedValueOnce(new Error('private detail')).mockResolvedValue(response(200));
    await expect(verifyMain({ env, fetchImpl, sleep: vi.fn() })).resolves.toEqual({ state: 'current', mainSha: sha });
    const persistent = vi.fn().mockRejectedValue(new Error(env.GH_TOKEN));
    await expect(verifyMain({ env, fetchImpl: persistent, sleep: vi.fn() })).rejects.toThrow(/^\[網路\].*耗盡重試/);
    expect(persistent).toHaveBeenCalledTimes(4);
  });

  it('逾時中止請求，依重試上限失敗', async () => {
    const fetchImpl = vi.fn((_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }));
    await expect(verifyMain({ env, fetchImpl, sleep: vi.fn(), timeoutMs: 1, maxRetries: 0 }))
      .rejects.toThrow('[網路]');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([null, {}, [], ref(''), ref('a'.repeat(39)), ref('z'.repeat(40)),
    { ...ref(), ref: 'refs/heads/other' }, { ...ref(), object: { type: 'tag', sha } }])
  ('拒絕異常 ref 內容 %j，不將其視為 stale', async (data) => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, data));
    await expect(verifyMain({ env, fetchImpl, sleep: vi.fn() })).rejects.toThrow('[格式]');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('無效 JSON 與非暫時 HTTP 錯誤不重試', async () => {
    const invalidJson = vi.fn().mockResolvedValue({ ...response(200), json: async () => { throw new SyntaxError('bad JSON'); } });
    await expect(verifyMain({ env, fetchImpl: invalidJson, sleep: vi.fn() })).rejects.toThrow('[格式]');
    expect(invalidJson).toHaveBeenCalledOnce();
    const missingRef = vi.fn().mockResolvedValue(response(404));
    await expect(verifyMain({ env, fetchImpl: missingRef, sleep: vi.fn() })).rejects.toThrow('[API]');
    expect(missingRef).toHaveBeenCalledOnce();
  });

  it.each([{ GH_TOKEN: '' }, { GITHUB_SHA: 'invalid' }, { GITHUB_REPOSITORY: '../owner/repo' },
    { GITHUB_API_URL: 'http://api.github.com' }, { GITHUB_API_URL: 'https://token@api.github.com' }])
  ('輸入無效時不呼叫網路 %j', async (overrides) => {
    const fetchImpl = vi.fn();
    await expect(verifyMain({ env: { ...env, ...overrides }, fetchImpl, sleep: vi.fn() })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
