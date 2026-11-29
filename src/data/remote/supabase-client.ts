import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { runtimeConfig } from '../../config/runtime-config';

let singleton: SupabaseClient | undefined;

export function sharedBackendEnabled(): boolean { return runtimeConfig.mode === 'shared'; }

// 與 supabase-js 預設相同（SupabaseClient.ts defaultStorageKey），既有登入不受影響
export function authStorageKey(): string { return `sb-${new URL(runtimeConfig.supabaseUrl ?? '').hostname.split('.')[0]}-auth-token`; }

// 不經網路、直接讀本機已存的 session（token 可能已過期）；讀不到回傳 null
export function storedSession(): Session | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(authStorageKey());
    const session = raw ? JSON.parse(raw) : null;
    const id = session?.user?.id;
    return typeof id === 'string' && id ? session as Session : null;
  } catch { return null; }
}

export function storedSessionUserId(): string | null { return storedSession()?.user.id ?? null; }

export function getSupabaseClient(): SupabaseClient {
  if (runtimeConfig.mode !== 'shared' || !runtimeConfig.supabaseUrl || !runtimeConfig.supabasePublishableKey) {
    throw new Error('目前是本機模式，尚未設定共享後端。');
  }
  singleton ??= createClient(runtimeConfig.supabaseUrl, runtimeConfig.supabasePublishableKey, {
    auth: { storageKey: authStorageKey(), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' },
  });
  return singleton;
}
