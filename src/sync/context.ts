import { loadWorkspaceAuth } from '../auth/auth-service';
import { loadSharedContext } from '../data/local/shared-context';
import type { SharedScope } from '../domain/shared';

export async function loadActiveWorkspace() {
  const auth = await loadWorkspaceAuth();
  const userId = auth.user?.id;
  if (!userId) return { auth, scope: null, role: null };
  const context = await loadSharedContext(userId);
  const scope: SharedScope | null = context.activeSiteId ? { userId, siteId: context.activeSiteId } : null;
  return { auth, scope, role: scope ? context.activeSiteRole ?? null : null };
}

export async function loadActiveSharedScope(): Promise<SharedScope | null> {
  return (await loadActiveWorkspace()).scope;
}

