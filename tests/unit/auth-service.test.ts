// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { completeOAuthRedirect, loadAuthSnapshot, loadWorkspaceAuth, signInWithGoogle, signOut, signOutForWorkspace } from '../../src/auth/auth-service';
import { loadActiveSharedScope, loadActiveWorkspace } from '../../src/sync/context';

const sdk = vi.hoisted(() => ({ enabled: true, client: vi.fn(), exchangeCodeForSession: vi.fn(), getSession: vi.fn(), signInWithOAuth: vi.fn(), signOut: vi.fn(), loadContext: vi.fn() }));
vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: { supabaseUrl: 'https://test.supabase.co' } }));
vi.mock('../../src/data/remote/supabase-client', async (original) => ({
  ...await original<typeof import('../../src/data/remote/supabase-client')>(),
  sharedBackendEnabled: () => sdk.enabled,
  getSupabaseClient: () => { sdk.client(); return { auth: sdk }; },
}));
vi.mock('../../src/data/local/shared-context', () => ({ loadSharedContext: sdk.loadContext }));
const href = (value: string) => vi.stubGlobal('location', { href: value });
const storeSession = (raw: string | null) => vi.stubGlobal('localStorage', {
  getItem: (key: string) => key === 'sb-test-auth-token' ? raw : null,
});
const session = { user: { id: 'user-a' }, expires_at: 1 } as Session;

beforeEach(() => {
  vi.resetAllMocks(); sdk.enabled = true;
  for (const method of [sdk.exchangeCodeForSession, sdk.signInWithOAuth, sdk.signOut]) method.mockResolvedValue({ error: null });
  sdk.getSession.mockResolvedValue({ data: { session: null }, error: null });
  sdk.loadContext.mockResolvedValue({ activeSiteId: 'site-a', activeSiteRole: 'viewer' });
  storeSession(null);
  href('https://example.test/daily/?auth_callback=1&code=valid#daily');
  vi.stubGlobal('history', { replaceState: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

describe('工作區身分與登出', () => {
  it('本機模式即使有殘留快取也不碰 SDK 或共用分區', async () => {
    sdk.enabled = false;
    storeSession(JSON.stringify(session));

    await expect(loadWorkspaceAuth()).resolves.toEqual({ enabled: false, session: null, user: null });
    await expect(loadActiveSharedScope()).resolves.toBeNull();
    expect(sdk.client).not.toHaveBeenCalled();
    expect(sdk.loadContext).not.toHaveBeenCalled();
  });

  it('離線時可用已到期的快取 session 取得身分與工地分區', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    storeSession(JSON.stringify(session));

    await expect(loadActiveWorkspace()).resolves.toEqual({
      auth: { enabled: true, session, user: session.user },
      scope: { userId: 'user-a', siteId: 'site-a' },
      role: 'viewer',
    });
    expect(sdk.client).not.toHaveBeenCalled();
    expect(sdk.loadContext).toHaveBeenCalledExactlyOnceWith('user-a');
  });

  it.each([null, '{bad', '{"user":{}}'])('快取無可用身分（%j）才向 SDK 取得工作區 session', async (raw) => {
    storeSession(raw);
    sdk.getSession.mockResolvedValue({ data: { session }, error: null });

    await expect(loadWorkspaceAuth()).resolves.toEqual({ enabled: true, session, user: session.user });
    expect(sdk.getSession).toHaveBeenCalledTimes(1);
  });

  it('快取與 SDK 都無 session 時回傳已啟用共用功能的登出狀態', async () => {
    await expect(loadWorkspaceAuth()).resolves.toEqual({ enabled: true, session: null, user: null });
    expect(sdk.getSession).toHaveBeenCalledTimes(1);
  });

  it('無快取且 SDK 讀取失敗時保留錯誤，也不開啟共用分區', async () => {
    const error = new Error('無法取得 session');
    sdk.getSession.mockResolvedValue({ data: { session: null }, error });

    await expect(loadWorkspaceAuth()).rejects.toBe(error);
    await expect(loadActiveSharedScope()).rejects.toBe(error);
    expect(sdk.loadContext).not.toHaveBeenCalled();
  });

  it('登出成功時呼叫 SDK 一次並回傳沒有警告', async () => {
    await expect(signOutForWorkspace()).resolves.toEqual({ warning: null });
    expect(sdk.signOut).toHaveBeenCalledTimes(1);
    expect(sdk.getSession).not.toHaveBeenCalled();
  });

  it('SDK 回報遠端錯誤，但重新讀取確認本機已登出時回傳警告', async () => {
    sdk.signOut.mockResolvedValue({ error: new Error('遠端連線中斷') });

    await expect(signOutForWorkspace()).resolves.toEqual({ warning: expect.stringContaining('遠端登出未確認') });
    expect(sdk.signOut).toHaveBeenCalledTimes(1);
    expect(sdk.getSession).toHaveBeenCalledTimes(1);
  });

  it('SDK 回報錯誤且仍有 session 時拋出登出錯誤', async () => {
    sdk.signOut.mockResolvedValue({ error: new Error('遠端連線中斷') });
    sdk.getSession.mockResolvedValue({ data: { session }, error: null });

    await expect(signOutForWorkspace()).rejects.toThrow('遠端連線中斷');
    expect(sdk.getSession).toHaveBeenCalledTimes(1);
  });

  it('SDK 回報錯誤後無法確認 session 時拋錯', async () => {
    sdk.signOut.mockResolvedValue({ error: new Error('遠端連線中斷') });
    sdk.getSession.mockResolvedValue({ data: { session: null }, error: new Error('無法確認 session') });

    await expect(signOutForWorkspace()).rejects.toThrow('無法確認 session');
    expect(sdk.getSession).toHaveBeenCalledTimes(1);
  });
});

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
