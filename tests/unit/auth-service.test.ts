// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { completeOAuthRedirect, loadAuthSnapshot, signInWithGoogle, signOut } from '../../src/auth/auth-service';

const sdk = vi.hoisted(() => ({ enabled: true, client: vi.fn(), exchangeCodeForSession: vi.fn(), getSession: vi.fn(), signInWithOAuth: vi.fn(), signOut: vi.fn() }));
vi.mock('../../src/data/remote/supabase-client', () => ({ sharedBackendEnabled: () => sdk.enabled, getSupabaseClient: () => { sdk.client(); return { auth: sdk }; } }));
const href = (value: string) => vi.stubGlobal('location', { href: value });

beforeEach(() => {
  vi.resetAllMocks(); sdk.enabled = true;
  for (const method of [sdk.exchangeCodeForSession, sdk.signInWithOAuth, sdk.signOut]) method.mockResolvedValue({ error: null });
  sdk.getSession.mockResolvedValue({ data: { session: null }, error: null });
  href('https://example.test/daily/?auth_callback=1&code=valid#daily');
  vi.stubGlobal('history', { replaceState: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

describe('OAuth 與認證服務行為', () => {
  it('本機模式不讀取 SDK，也不處理 OAuth 回呼', async () => {
    sdk.enabled = false;
    expect(await completeOAuthRedirect()).toBe(false);
    expect(await loadAuthSnapshot()).toEqual({ enabled: false, session: null, user: null });
    expect(sdk.client).not.toHaveBeenCalled();
  });
  it('非回呼網址不碰 client 與 history', async () => {
    href('https://example.test/daily/?filter=active#daily');
    expect(await completeOAuthRedirect()).toBe(false);
    expect(sdk.client).not.toHaveBeenCalled(); expect(history.replaceState).not.toHaveBeenCalled();
  });
  it.each(['error', 'error_description'])('provider 拒絕（%s）直接拋錯且不交換 code', async (key) => {
    href(`https://example.test/daily/?auth_callback=1&code=valid&${key}=access_denied`);
    await expect(completeOAuthRedirect()).rejects.toThrow('access_denied');
    expect(sdk.exchangeCodeForSession).not.toHaveBeenCalled(); expect(history.replaceState).not.toHaveBeenCalled();
  });
  it('provider 同時傳回錯誤時優先使用 error_description', async () => {
    href('https://example.test/?auth_callback=1&error=denied&error_description=User%20cancelled');
    await expect(completeOAuthRedirect()).rejects.toThrow('User cancelled');
    expect(sdk.client).not.toHaveBeenCalled();
  });
  it('回呼缺少 code 時拋錯且不交換', async () => {
    href('https://example.test/?auth_callback=1');
    await expect(completeOAuthRedirect()).rejects.toThrow('授權碼');
    expect(sdk.client).not.toHaveBeenCalled();
  });
  it('exchange 失敗保留原始錯誤且不改網址', async () => {
    const error = new Error('exchange failed'); sdk.exchangeCodeForSession.mockResolvedValue({ error });
    await expect(completeOAuthRedirect()).rejects.toBe(error);
    expect(sdk.exchangeCodeForSession).toHaveBeenCalledExactlyOnceWith('valid'); expect(history.replaceState).not.toHaveBeenCalled();
  });
  it('成功只刪六個 OAuth 參數，保留路徑與其他 query 並導向帳號設定', async () => {
    href('https://example.test/nested/daily/?keep=one&auth_callback=1&code=valid&sb_flow_id=flow&error=&error_code=unused&error_description=&keep=two&state=opaque#daily');
    expect(await completeOAuthRedirect()).toBe(true);
    expect(sdk.exchangeCodeForSession).toHaveBeenCalledExactlyOnceWith('valid');
    expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/nested/daily/?keep=one&keep=two&state=opaque#settings/account');
  });
  it('只有 code 的回呼仍可完成交換', async () => {
    href('https://example.test/?code=only-code');
    expect(await completeOAuthRedirect()).toBe(true);
    expect(sdk.exchangeCodeForSession).toHaveBeenCalledExactlyOnceWith('only-code');
  });
  it('Google 登入帶入 provider 與清除 query/hash 後的 redirectTo', async () => {
    href('https://example.test/nested/daily/?filter=active#daily'); await signInWithGoogle();
    expect(sdk.signInWithOAuth).toHaveBeenCalledExactlyOnceWith({ provider: 'google', options: { redirectTo: 'https://example.test/nested/daily/?auth_callback=1' } });
  });
  it('Google 登入傳遞 SDK 錯誤', async () => {
    const error = new Error('login failed'); sdk.signInWithOAuth.mockResolvedValue({ error });
    await expect(signInWithGoogle()).rejects.toBe(error);
  });
  it('登出傳遞 SDK 錯誤', async () => {
    const error = new Error('signout failed'); sdk.signOut.mockResolvedValue({ error });
    await expect(signOut()).rejects.toBe(error); expect(sdk.signOut).toHaveBeenCalledTimes(1);
  });
  it('登出成功時完成 SDK 呼叫', async () => {
    await expect(signOut()).resolves.toBeUndefined(); expect(sdk.signOut).toHaveBeenCalledTimes(1);
  });
  it.each([null, { user: { id: 'user-a' } } as Session])('loadAuthSnapshot 對應 SDK session 與 user（%j）', async (session) => {
    sdk.getSession.mockResolvedValue({ data: { session }, error: null });
    expect(await loadAuthSnapshot()).toEqual({ enabled: true, session, user: session?.user ?? null });
    expect(sdk.getSession).toHaveBeenCalledTimes(1);
  });
  it('loadAuthSnapshot 傳遞 SDK 錯誤', async () => {
    const error = new Error('session failed'); sdk.getSession.mockResolvedValue({ data: { session: null }, error });
    await expect(loadAuthSnapshot()).rejects.toBe(error);
  });
});
