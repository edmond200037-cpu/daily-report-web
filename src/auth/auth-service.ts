import type { Session, User } from '@supabase/supabase-js';
import { getSupabaseClient, sharedBackendEnabled, storedSession } from '../data/remote/supabase-client';

export interface AuthSnapshot { enabled: boolean; session: Session | null; user: User | null; }

function toAuthSnapshot(enabled: boolean, session: Session | null): AuthSnapshot {
  return { enabled, session, user: session?.user ?? null };
}

export function oauthRedirectUrl(currentHref: string): string {
  const url = new URL(currentHref);
  url.hash = '';
  url.search = '';
  url.searchParams.set('auth_callback', '1');
  return url.toString();
}

export async function completeOAuthRedirect(): Promise<boolean> {
  if (!sharedBackendEnabled()) return false;
  const url = new URL(location.href);
  if (url.searchParams.get('auth_callback') !== '1' && !url.searchParams.has('code')) return false;
  const providerError = url.searchParams.get('error_description') ?? url.searchParams.get('error');
  if (providerError) throw new Error(providerError);
  const code = url.searchParams.get('code');
  if (!code) throw new Error('Google 登入回傳缺少授權碼，請重新登入。');
  const { error } = await getSupabaseClient().auth.exchangeCodeForSession(code);
  if (error) throw error;
  for (const key of ['auth_callback', 'code', 'sb_flow_id', 'error', 'error_code', 'error_description']) url.searchParams.delete(key);
  url.hash = '#settings/account';
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return true;
}

export async function loadAuthSnapshot(): Promise<AuthSnapshot> {
  if (!sharedBackendEnabled()) return toAuthSnapshot(false, null);
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error) throw error;
  return toAuthSnapshot(true, data.session);
}

let checkWorkspaceAuthReadable: ((auth?: AuthSnapshot) => void) | undefined;

export function setWorkspaceAuthReadGuard(check: (auth?: AuthSnapshot) => void): void {
  checkWorkspaceAuthReadable = check;
}

/** 供啟動與本機資料分區選用身分。遠端操作仍由後端驗證。 */
export async function loadWorkspaceAuth(): Promise<AuthSnapshot> {
  if (!sharedBackendEnabled()) return toAuthSnapshot(false, null);
  checkWorkspaceAuthReadable?.();
  const session = storedSession();
  const auth = session ? toAuthSnapshot(true, session) : await loadAuthSnapshot();
  checkWorkspaceAuthReadable?.(auth);
  return auth;
}

export async function signInWithGoogle(): Promise<void> {
  const redirectTo = oauthRedirectUrl(location.href);
  const { error } = await getSupabaseClient().auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  const { error } = await getSupabaseClient().auth.signOut();
  if (error) throw error;
}

function authErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return typeof error === 'string' && error ? error : '未知錯誤';
}

export async function signOutForWorkspace(): Promise<{ warning: string | null }> {
  try {
    await signOut();
    return { warning: null };
  } catch (error) {
    // SDK 可能先清除本機 session，再回報遠端登出失敗。
    const auth = await loadAuthSnapshot().catch((checkError: unknown) => {
      throw new AggregateError(
        [error, checkError],
        `登出失敗（${authErrorMessage(error)}）。無法確認此裝置是否已登出（${authErrorMessage(checkError)}）。`,
      );
    });
    if (!auth.enabled || auth.session !== null) throw error;
    return { warning: `此裝置已登出。遠端登出未確認（${authErrorMessage(error)}）。` };
  }
}
