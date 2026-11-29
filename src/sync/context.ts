import { getSupabaseClient, sharedBackendEnabled, storedSessionUserId } from '../data/remote/supabase-client';
import { loadSharedContext } from '../data/local/shared-context';
import type { SharedScope } from '../domain/shared';

export async function loadActiveSharedScope(): Promise<SharedScope | null> {
  if (!sharedBackendEnabled()) return null;
  // 先讀本機已存 session，避免首屏前 getSession() 因 token 過期而等網路刷新
  let userId = storedSessionUserId();
  if (!userId) {
    const { data, error } = await getSupabaseClient().auth.getSession();
    if (error) throw error;
    userId = data.session?.user.id ?? null;
  }
  if (!userId) return null;
  const context = await loadSharedContext(userId);
  return context.activeSiteId ? { userId, siteId: context.activeSiteId } : null;
}

