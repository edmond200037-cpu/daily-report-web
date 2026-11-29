import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: { mode: 'shared', supabaseUrl: 'https://abcd.supabase.co', supabasePublishableKey: 'k' } }));
import { authStorageKey, storedSession, storedSessionUserId } from '../../src/data/remote/supabase-client';

const stub = (value: string | null) => vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'sb-abcd-auth-token' ? value : null) });

describe('storedSessionUserId', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('storage key 與 supabase-js 預設一致', () => expect(authStorageKey()).toBe('sb-abcd-auth-token'));
  it('讀出本機 session 的使用者 id', () => { stub(JSON.stringify({ access_token: 'x', user: { id: 'u1' } })); expect(storedSessionUserId()).toBe('u1'); });
  it('storedSession 回傳完整 session，缺 user id 時為 null', () => { stub(JSON.stringify({ access_token: 'x', user: { id: 'u1' } })); expect(storedSession()?.user.id).toBe('u1'); expect(storedSession()).toMatchObject({ access_token: 'x' }); stub(JSON.stringify({ access_token: 'x' })); expect(storedSession()).toBeNull(); });
  it('JSON 損毀、缺 user id、無資料皆回傳 null', () => {
    stub('{bad'); expect(storedSessionUserId()).toBeNull();
    stub(JSON.stringify({ user: {} })); expect(storedSessionUserId()).toBeNull();
    stub(JSON.stringify({ user: { id: '' } })); expect(storedSessionUserId()).toBeNull();
    stub(null); expect(storedSessionUserId()).toBeNull();
  });
  it('沒有 localStorage 時回傳 null', () => { vi.stubGlobal('localStorage', undefined); expect(storedSessionUserId()).toBeNull(); });
});
