import { loadAuthSnapshot, signInWithGoogle, signOutForWorkspace } from '../auth/auth-service';
import { listAccessibleSites, listPendingJoinRequests, listSiteMembers, listSitePeople, approveSiteMember, rejectSiteMember, updateSiteMemberRole, removeSiteMember, createSharedSite, requestSiteAccess, renameSite } from '../data/remote/site-repository';
import { clearLeftSiteCache } from '../data/local/leave-site-cache';
import { withWorkspaceLock } from '../sync/workspace-lock';
import { selectActiveSharedSite, loadSharedContext, cacheActiveSiteRole } from '../data/local/shared-context';
import { confirmAction } from '../app/react-confirm';
import { notifyReact } from '../app/react-store';
import { withAccountDeadline, AccountLoadTimeoutError } from './load-timeout';
import { listAllOperations, retryMissingRpcOperations, retryBlockedOperations, discardBlockedOperations } from '../sync/outbox';
import { runSyncOnce, refreshCloudMemoryLibrary, resetSiteFromCloud } from '../sync/engine';
import { persistActiveMemoryPartition, readLocalMemoryImportSource, queueMemoryImport } from '../data/memory-partition';
import { previewMemoryImport } from '../sync/memory-import';
import { persistActiveWaterPartition } from '../data/water-partition';
import { listConflictReviews, exportConflictBackups, queueConflictResolution } from '../sync/conflict-review';
import { previewSyncRecovery, applySyncRecovery } from '../sync/recovery';
import { renderApp, parseRoute } from '../main';
import { appState, type AccountLoadStage, app } from '../app/state';
import { switchActiveDataPartition, scheduleBackgroundSync, readCloudMemoryEntries, cloudMemorySignature, syncActiveSiteNow, isReadOnlySite } from '../app/sync-runtime';
export async function renameSharedSite(siteId: string, name: string): Promise<void> {
  const userId = appState.accountAuth.user?.id;
  if (!userId || appState.accountSites.find((site) => site.id === siteId)?.role !== 'owner') throw new Error('只有工地管理員可以改名。');
  if (appState.accountActionBusy) throw new Error('請等待目前操作完成。');
  appState.accountActionBusy = true;
  notifyReact();
  try {
    await renameSite(siteId, name);
    if (appState.accountAuth.user?.id !== userId) return;
    // Use the committed name immediately, then read the authoritative list again.
    appState.accountSites = appState.accountSites.map((site) => site.id === siteId ? { ...site, name: name.trim() } : site);
    await refreshAccount();
    appState.accountFeedback = '工地名稱已更新；其他成員重新載入後會使用新名稱，既有定稿保留原名。';
    appState.accountError = '';
  } finally {
    appState.accountActionBusy = false;
    notifyReact();
  }
}

export async function selectSharedSiteFromWorkspace(siteId: string): Promise<void> {
  if (!appState.accountAuth.user || siteId === appState.accountActiveSiteId || !appState.accountSites.some((site) => site.id === siteId)) return;
  const role = appState.accountSites.find((site) => site.id === siteId)?.role ?? null;
  await switchActiveDataPartition(async () => { await selectActiveSharedSite(appState.accountAuth.user!.id, siteId, role); });
  appState.accountActiveSiteId = siteId;
  appState.accountActiveSiteRole = role;
  await refreshAccount();
  await renderApp();
}
export async function leaveSharedSite(siteId: string): Promise<boolean> {
  const userId = appState.accountAuth.user?.id;
  const site = appState.accountSites.find((row) => row.id === siteId);
  if (!userId || !site) throw new Error('請重新載入工地清單後再試。');
  const scope = { userId, siteId };
  const check = async () => {
    if (appState.accountAuth.user?.id !== userId) throw new Error('帳號已變更，請重新操作。');
    const count = (await listAllOperations(scope)).length;
    if (count) throw new Error(`請先同步，還有 ${count} 筆待同步`);
    if (site.role === 'owner') {
      const members = await listSiteMembers([site]);
      if (!members.some((row) => row.role === 'owner' && row.userId !== userId)) throw new Error('請先把另一位成員設為管理員');
    }
  };
  await check();
  if (!await confirmAction(`確定離開 ${site.name}？此裝置上這個工地的草稿與記憶快取會刪除（雲端仍保留），之後需要重新申請。`)) return false;
  const active = appState.accountActiveSiteId === siteId;
  const next = appState.accountSites.find((row) => row.id !== siteId);
  const remove = async () => {
    await check();
    await removeSiteMember(siteId, userId);
    if (active) {
      await selectActiveSharedSite(userId, next?.id ?? null, next?.role ?? null);
      appState.accountActiveSiteId = next?.id ?? null;
      appState.accountActiveSiteRole = next?.role ?? null;
      appState.syncRecoveryPreview = null; appState.syncRecoverySiteId = null;
    }
  };
  // The switch flushes edits and invalidates old sync before the final queue check.
  // Delete after it finishes persisting the old partition, so it cannot recreate it.
  if (active) {
    await switchActiveDataPartition(remove);
    await clearLeftSiteCache(scope);
  } else {
    await withWorkspaceLock(async () => { await remove(); await clearLeftSiteCache(scope); });
  }
  await refreshAccount();
  appState.accountFeedback = `已離開「${site.name}」，此裝置上的工地快取已清除。`;
  return true;
}

export async function changeSharedSiteMemberRole(siteId: string, userId: string, role: 'owner' | 'editor' | 'viewer'): Promise<void> {
  if (appState.accountActionBusy) return;
  appState.accountActionBusy = true; notifyReact();
  try {
    await updateSiteMemberRole(siteId, userId, role);
    await refreshAccount();
    appState.accountFeedback = '成員角色已更新。'; appState.accountError = '';
  } catch (error) { appState.accountError = error instanceof Error ? error.message : '成員角色更新失敗。'; }
  finally { appState.accountActionBusy = false; notifyReact(); }
}

function clearAccountWorkspace(): void {
  appState.accountSites = [];
  appState.accountActiveSiteId = null;
  appState.accountActiveSiteRole = null;
  appState.accountRequests = [];
  appState.accountMembers = [];
  appState.accountPeople = {};
  appState.accountSitePendingCounts = {};
  appState.accountPendingCount = 0;
  appState.accountSyncOperations = [];
  appState.accountSyncDiagnostics = [];
  appState.accountConflictReviews = [];
  appState.accountQueueStatus = 'ready';
  appState.memoryImportPreview = null;
  appState.memoryImportSiteId = null;
  appState.memoryImportSource = 'local';
  appState.memoryImportRemoteSignature = '';
  appState.syncRecoveryPreview = null;
  appState.syncRecoverySiteId = null;
}

export async function refreshAccount(onProgress?: () => void): Promise<void> {
  const version = ++appState.accountLoadVersion;
  appState.accountLoadError = '';
  appState.accountLoadEvents = [];
  appState.accountLoadStartedAt = Date.now();
  appState.accountLoadCoreReady = false;
  appState.accountLoadExtrasPending = false;
  const current = () => version === appState.accountLoadVersion;
  const run = async <T,>(stage: AccountLoadStage, task: Promise<T>): Promise<T> => {
    const started = Date.now();
    const remaining = Math.max(1, 15_000 - (started - appState.accountLoadStartedAt));
    if (current()) { appState.accountLoadStage = stage; appState.accountLoadEvents.push({ stage, status: 'loading', durationMs: 0 }); onProgress?.(); }
    try {
      const result = await withAccountDeadline(task, remaining);
      if (!current()) throw new Error('ACCOUNT_LOAD_STALE');
      const event = appState.accountLoadEvents.findLast((row) => row.stage === stage && row.status === 'loading');
      if (event) { event.status = 'ok'; event.durationMs = Date.now() - started; }
      onProgress?.();
      return result;
    } catch (error) {
      if (current()) {
        const event = appState.accountLoadEvents.findLast((row) => row.stage === stage && row.status === 'loading');
        if (event) { event.status = error instanceof AccountLoadTimeoutError ? 'timeout' : 'error'; event.durationMs = Date.now() - started; const code = (error as { code?: unknown })?.code; if (typeof code === 'string' && /^[A-Z0-9_]{2,20}$/.test(code)) event.code = code; }
        onProgress?.();
      }
      throw error;
    }
  };
  try {
    const auth = await run('帳號驗證', loadAuthSnapshot());
    if (!current()) return;
    if (auth.user && !appState.accountAuth.user) appState.accountError = '';
    appState.accountAuth = auth;
    if (!auth.user) {
      clearAccountWorkspace();
      appState.accountLoadCoreReady = true; appState.accountLoadStage = null; onProgress?.(); return;
    }
    const [sites, context] = await run('工地清單', Promise.all([listAccessibleSites(auth.user.id), loadSharedContext(auth.user.id)]));
    if (!current()) return;
    appState.accountSites = sites;
    appState.accountPeople = {}; appState.accountSitePendingCounts = {};
    appState.accountActiveSiteId = sites.some((site) => site.id === context.activeSiteId) ? context.activeSiteId : null;
    appState.accountActiveSiteRole = sites.find((site) => site.id === appState.accountActiveSiteId)?.role ?? null;
    void cacheActiveSiteRole(auth.user.id, appState.accountActiveSiteRole).catch(() => {});
    appState.accountRequests = []; appState.accountMembers = []; appState.accountSyncOperations = []; appState.accountSyncDiagnostics = []; appState.accountPendingCount = 0; appState.accountConflictReviews = [];
    appState.accountQueueStatus = appState.accountActiveSiteId ? 'loading' : 'ready';
    appState.accountLoadCoreReady = true;
    appState.accountLoadExtrasPending = true;
    onProgress?.();
    if (context.activeSiteId && !appState.accountActiveSiteId) void selectActiveSharedSite(auth.user.id, null).catch(() => {});
    const scope = appState.accountActiveSiteId ? { userId: auth.user.id, siteId: appState.accountActiveSiteId } : null;
    const queueTask = run('本機同步佇列', scope ? listAllOperations(scope) : Promise.resolve([])).then((operations) => { if (current()) { appState.accountSyncOperations = operations; appState.accountPendingCount = operations.length; appState.accountSyncDiagnostics = operations.filter((row) => row.status === 'failed' || row.status === 'conflict' || row.status === 'blocked'); appState.accountQueueStatus = 'ready'; } return operations; }).catch((error) => { if (current()) appState.accountQueueStatus = 'error'; throw error; });
    const optional = await Promise.allSettled([
      ...sites.filter((site) => site.role === 'owner').map((site) => run('成員信箱', listSitePeople(site.id)).then((people) => { if (current()) appState.accountPeople[site.id] = people; }).catch(() => { /* Optional RPC: diagnostics retain failure; identifiers remain visible. */ })),
      ...sites.map((site) => (site.id === scope?.siteId ? queueTask : listAllOperations({ userId: auth.user!.id, siteId: site.id })).then((operations) => { if (current()) appState.accountSitePendingCounts[site.id] = operations.length; })),
      run('成員資料', Promise.all([listPendingJoinRequests(sites), listSiteMembers(sites)])).then(([requests, members]) => { if (current()) { appState.accountRequests = requests; appState.accountMembers = members; } }),
      queueTask,
      run('衝突資料', scope ? queueTask.then(async (operations) => {
        const reviews = await listConflictReviews(scope, operations);
        if (operations.some((row) => row.status === 'conflict') && !reviews.length) throw new Error('本機衝突操作未產生衝突明細。');
        return reviews;
      }) : Promise.resolve([])).then((reviews) => { if (current()) appState.accountConflictReviews = reviews; }),
    ]);
    if (!current()) return;
    appState.accountLoadExtrasPending = false;
    appState.accountLoadStage = null;
    if (optional.some((result) => result.status === 'rejected')) appState.accountLoadError = '部分工地資料讀取失敗或逾時；可查看偵錯資訊並重新讀取。';
    onProgress?.();
  } catch (error) {
    if (!current()) return;
    appState.accountLoadStage = null;
    appState.accountLoadExtrasPending = false;
    const timeout = error instanceof AccountLoadTimeoutError;
    appState.accountLoadError = timeout ? '讀取共用工地超過 15 秒，請查看偵錯資訊並重新讀取。' : '無法讀取共用工地，請查看偵錯資訊並重新讀取。';
    onProgress?.();
  }
}
export function bindAccountEvents(): void {
  app.addEventListener('click', handleAccountClick);
  app.addEventListener('submit', handleAccountSubmit);
}

export async function runAuthAction(action: 'sign-in' | 'sign-out'): Promise<void> {
  const auth = appState.accountAuth;
  if (appState.accountActionBusy || !auth.enabled) return;
  if (action === 'sign-in' ? auth.user : !auth.user) return;

  appState.accountActionBusy = true;
  appState.accountFeedback = '';
  notifyReact();
  let warning: string | null = null;
  let signedOut = false;
  try {
    if (action === 'sign-in') {
      await Promise.all([persistActiveMemoryPartition(), persistActiveWaterPartition()]);
      await signInWithGoogle();
      appState.accountError = '';
      return;
    }

    await switchActiveDataPartition(async () => {
      ({ warning } = await signOutForWorkspace());
      signedOut = true;
      // An older refresh may still be waiting for site data while the local partition is restored.
      appState.accountLoadVersion += 1;
      appState.accountAuth = { enabled: auth.enabled, session: null, user: null };
      clearAccountWorkspace();
      appState.accountLoadError = '';
      appState.accountLoadEvents = [];
      appState.accountLoadStartedAt = 0;
      appState.accountLoadStage = null;
      appState.accountLoadCoreReady = true;
      appState.accountLoadExtrasPending = false;
    });
    appState.accountFeedback = '已登出並切回本機草稿與記憶資料；共用工地快取仍保留在此裝置。';
    appState.accountError = warning ?? '';
  } catch (error) {
    const message = error instanceof Error ? error.message : '帳號操作失敗。';
    appState.accountError = warning ? `${warning}；${message}` : message;
  } finally {
    appState.accountActionBusy = false;
    notifyReact();
  }
  if (appState.workspaceLoadError || (signedOut && appState.renderedRoute && appState.renderedRoute.module !== 'account')) await renderApp();
}

export async function handleAccountClick(event: MouseEvent): Promise<void> {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-account-action]');
  if (!button) return;
  event.stopImmediatePropagation();
  if (button.disabled || button.getAttribute?.('aria-disabled') === 'true') return;
  if (appState.accountActionBusy) return;
  appState.accountActionBusy = true;
  notifyReact();
  const previousError = appState.accountError;
  appState.accountFeedback = '';
  try {
    if (button.dataset.accountAction === 'leave-site' && button.dataset.siteId) {
      await leaveSharedSite(button.dataset.siteId);
    }
    if (button.dataset.accountAction === 'retry-load-account') {
      const token = ++appState.renderToken; notifyReact();
      await refreshAccount(() => { if (token !== appState.renderToken || parseRoute(location.hash).module !== 'account') return; notifyReact(); });
      return;
    }
    if (button.dataset.accountAction === 'load-conflict-reviews' && appState.accountAuth.user && appState.accountActiveSiteId) {
      const token = appState.renderToken;
      try {
        const scope = { userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId };
        const operations = await listAllOperations(scope);
        const reviews = await listConflictReviews(scope, operations);
        if (token !== appState.renderToken || parseRoute(location.hash).module !== 'account') return;
        appState.accountSyncOperations = operations; appState.accountPendingCount = operations.length;
        appState.accountSyncDiagnostics = operations.filter((row) => row.status === 'failed' || row.status === 'conflict' || row.status === 'blocked');
        appState.accountConflictReviews = reviews;
        if (operations.some((row) => row.status === 'conflict') && !reviews.length) appState.accountError = '本機有衝突操作，但仍無法產生衝突明細；備份與原始操作均已保留。';
      } catch (error) {
        if (token !== appState.renderToken || parseRoute(location.hash).module !== 'account') return;
        appState.accountError = `讀取衝突明細失敗：${error instanceof Error ? error.message : '未知錯誤'}。本機操作仍保留。`;
      }
      notifyReact();
      return;
    }
    if (button.dataset.accountAction === 'copy-join-code' && button.dataset.siteId) {
      const site = appState.accountSites.find((row) => row.id === button.dataset.siteId);
      if (!site) { appState.accountError = '找不到此工地的加入碼，請重新載入頁面後再試。'; await renderApp(); return; }
      try {
        await navigator.clipboard.writeText(site.joinCode);
        appState.accountError = '';
        appState.accountFeedback = `已複製「${site.name}」加入碼`;
        await renderApp();
      } catch {
        appState.accountError = '無法自動複製，請手動選取加入碼';
        await renderApp();
      }
      return;
    }
    if (button.dataset.accountAction === 'select-site' && appState.accountAuth.user && button.dataset.siteId) {
      const role = appState.accountSites.find((site) => site.id === button.dataset.siteId)?.role ?? null;
      await switchActiveDataPartition(async () => { await selectActiveSharedSite(appState.accountAuth.user!.id, button.dataset.siteId!, role); });
      appState.accountActiveSiteId = button.dataset.siteId;
      appState.accountActiveSiteRole = role;
      appState.syncRecoveryPreview = null; appState.syncRecoverySiteId = null;
      appState.accountFeedback = '已切換目前共用工地、獨立草稿與記憶快取。';
      scheduleBackgroundSync();
    }
    if (button.dataset.accountAction === 'preview-sync-recovery' && appState.accountAuth.user && appState.accountActiveSiteId) {
      appState.syncRecoveryPreview = await previewSyncRecovery({ userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId });
      appState.syncRecoverySiteId = appState.accountActiveSiteId;
      appState.accountFeedback = `修復預覽完成：將封存 ${appState.syncRecoveryPreview.legacyDaily + appState.syncRecoveryPreview.legacyWater + appState.syncRecoveryPreview.legacyMemory + appState.syncRecoveryPreview.memoryProblems} 筆舊操作，接管 ${appState.syncRecoveryPreview.cloudMemoryMatches} 筆雲端記憶，重新排送 ${appState.syncRecoveryPreview.memoryToResend} 筆。`;
    }
    if (button.dataset.accountAction === 'export-sync-recovery-backup' && appState.accountAuth.user && appState.accountActiveSiteId) {
      if (appState.syncRecoverySiteId !== appState.accountActiveSiteId || !appState.syncRecoveryPreview) throw new Error('請先重新預覽修復內容。');
      const local = await exportConflictBackups({ userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId });
      const backup = { exportedAt: new Date().toISOString(), siteId: appState.accountActiveSiteId, local, preview: appState.syncRecoveryPreview };
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `施工日報-同步修復前備份-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url);
      appState.accountFeedback = `已下載處理前備份，包含 ${local.length} 筆本機問題資料與目前雲端比對內容。`;
    }
    if (button.dataset.accountAction === 'apply-sync-recovery' && appState.accountAuth.user && appState.accountActiveSiteId) {
      if (appState.syncRecoverySiteId !== appState.accountActiveSiteId || !appState.syncRecoveryPreview) throw new Error('請先重新預覽修復內容。');
      if (!await confirmAction('執行前請先下載處理前備份。修復會封存舊操作（卡住的舊日報與水位內容，雲端已有資料時本機會改用雲端版本）、接管雲端同名記憶並重新排列可安全送出的項目，Supabase 現有資料不會刪除。是否繼續？')) return;
      const scope = { userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId };
      const result = await applySyncRecovery(scope, appState.syncRecoveryPreview.fingerprint);
      appState.syncRecoveryPreview = null; appState.syncRecoverySiteId = null;
      if (result.requeued) await runSyncOnce(scope);
      await refreshAccount();
      appState.accountFeedback = `修復完成：已封存 ${result.archived} 筆、接管雲端記憶 ${result.adoptedCloudMemory} 筆、重新排送 ${result.requeued} 筆、仍需人工處理 ${result.remainingManual} 筆。`;
    }
    if (button.dataset.accountAction === 'preview-memory-import' && appState.accountAuth.user && appState.accountActiveSiteId) {
      const site = appState.accountSites.find((row) => row.id === appState.accountActiveSiteId);
      if (site?.role !== 'owner') throw new Error('只有工地管理員可以匯入舊本機記憶。');
      const source = await readLocalMemoryImportSource();
      if (!source) throw new Error('這台裝置沒有可匯入的舊本機記憶。');
      const remote = await readCloudMemoryEntries(appState.accountActiveSiteId);
      appState.memoryImportPreview = previewMemoryImport(source, remote);
      appState.memoryImportSource = 'local';
      appState.memoryImportSiteId = appState.accountActiveSiteId;
      appState.memoryImportRemoteSignature = cloudMemorySignature(remote);
      appState.accountFeedback = `預覽完成：新增 ${appState.memoryImportPreview.add.length} 筆、相同 ${appState.memoryImportPreview.duplicate.length} 筆、內容衝突 ${appState.memoryImportPreview.conflict.length} 筆。`;
    }
    if (button.dataset.accountAction === 'preview-legacy-memory-import' && appState.accountAuth.user && appState.accountActiveSiteId) {
      const site = appState.accountSites.find((row) => row.id === appState.accountActiveSiteId);
      if (site?.role !== 'owner') throw new Error('只有工地管理員可以匯入舊快照。');
      const old = (await listAllOperations({ userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId })).find((row) => row.entity === 'memory');
      if (!old) throw new Error('找不到舊版待送快照。');
      const remote = await readCloudMemoryEntries(appState.accountActiveSiteId);
      appState.memoryImportPreview = previewMemoryImport(old.payload as import('../data/memory-partition').MemorySnapshotPayload, remote);
      appState.memoryImportSource = 'legacy';
      appState.memoryImportSiteId = appState.accountActiveSiteId;
      appState.memoryImportRemoteSignature = cloudMemorySignature(remote);
      appState.accountFeedback = `舊快照預覽完成：新增 ${appState.memoryImportPreview.add.length} 筆、相同 ${appState.memoryImportPreview.duplicate.length} 筆、衝突 ${appState.memoryImportPreview.conflict.length} 筆。`;
    }
    if (button.dataset.accountAction === 'confirm-memory-import' && appState.accountAuth.user && appState.accountActiveSiteId) {
      const site = appState.accountSites.find((row) => row.id === appState.accountActiveSiteId);
      if (site?.role !== 'owner' || appState.memoryImportSiteId !== appState.accountActiveSiteId || !appState.memoryImportPreview) throw new Error('請先由管理員重新預覽目標工地。');
      const remote = await readCloudMemoryEntries(appState.accountActiveSiteId);
      if (cloudMemorySignature(remote) !== appState.memoryImportRemoteSignature) throw new Error('雲端記憶已變更，請重新預覽後再匯入。');
      const selectedConflicts = [...app.querySelectorAll<HTMLInputElement>('[data-memory-import-conflict]:checked')]
        .map((input) => appState.memoryImportPreview!.conflict.find((entry) => entry.id === input.value)).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
      const entries = [...appState.memoryImportPreview.add, ...selectedConflicts];
      const count = entries.length;
      if (!count && appState.memoryImportSource !== 'legacy') throw new Error('沒有需要新增的舊記憶。');
      if (!await confirmAction(`將 ${count} 筆舊本機記憶加入目前共用工地？原始本機資料會保留；未勾選的衝突不會匯入。`)) return;
      const scope = { userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId };
      await queueMemoryImport(scope, entries, appState.memoryImportSource === 'legacy');
      if (appState.memoryImportSource === 'legacy') await refreshCloudMemoryLibrary(scope);
      appState.memoryImportPreview = null;
      appState.accountFeedback = `已將 ${count} 筆記憶排入逐筆同步；原始本機資料未清除。`;
      scheduleBackgroundSync();
    }
    if (button.dataset.accountAction === 'sync-now' && appState.accountAuth.user && appState.accountActiveSiteId && !appState.syncInFlight) {
      await syncActiveSiteNow();
    }
    if (button.dataset.accountAction === 'reset-from-cloud' && appState.accountAuth.user && appState.accountActiveSiteId) {
      if (!navigator.onLine) throw new Error('目前離線，連上網路後才能重抓雲端資料。本機資料未變更。');
      if (appState.syncInFlight) throw new Error('正在同步中，請稍候再試。');
      const scope = { userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId };
      await syncActiveSiteNow(); // 送得出去的先送出，剩下的才是會被放棄的。
      const unsent = (await listAllOperations(scope)).length;
      const warning = unsent ? `還有 ${unsent} 筆本機修改沒有上傳成功，重抓後畫面上會看不到，只保留在備份檔，目前沒有一鍵還原。` : '目前沒有待上傳的修改。';
      if (!await confirmAction(`此工地的日報草稿、水位與工地記憶會改用雲端版本，定稿紀錄不受影響。${warning}本機原資料會先備份並下載。是否繼續？`)) return;
      let backup: Record<string, unknown> | undefined;
      await switchActiveDataPartition(async () => { backup = await resetSiteFromCloud(scope); });
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `施工日報-重抓雲端前備份-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url);
      await refreshAccount();
      appState.accountFeedback = '已備份本機資料並改用雲端版本。';
    }
    if (button.dataset.accountAction === 'export-conflict-backups' && appState.accountAuth.user && appState.accountActiveSiteId) {
      const rows = await exportConflictBackups({ userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId });
      const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `施工日報-同步衝突備份-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url); appState.accountFeedback = `已下載 ${rows.length} 筆衝突原始備份。`;
    }
    if (button.dataset.accountAction === 'resolve-conflict' && appState.accountAuth.user && appState.accountActiveSiteId && button.dataset.conflictId) {
      const review = appState.accountConflictReviews.find((row) => row.id === button.dataset.conflictId); const form = button.closest<HTMLFormElement>('[data-conflict-review]');
      const choose = button.dataset.choose;
      if (review && form && (!choose || await confirmAction(`${choose === 'local' ? '留下手機的版本' : '留下雲端的版本'}？另一個版本會先備份。`))) {
        // '/' 代表整份採用本機；空清單代表整份採用雲端。
        const localPaths = choose === 'local' ? ['/'] : choose === 'cloud' ? [] : [...form.querySelectorAll<HTMLInputElement>('[data-conflict-choice]')].filter((row) => row.value === 'local').map((row) => row.dataset.conflictChoice!).filter(Boolean);
        try { await queueConflictResolution({ userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId }, review, localPaths); const result = await syncActiveSiteNow(); appState.accountFeedback = result?.failed ? '新同步操作送出失敗；原衝突與備份已保留，可再次重試。' : '已建立並送出新的同步操作；原衝突僅在雲端成功寫入後結案。'; }
        catch (error) { appState.accountError = error instanceof Error ? error.message : '衝突審核建立失敗，原始資料未變更。'; }
      }
    }
    if (button.dataset.accountAction === 'retry-missing-rpc' && appState.accountAuth.user && appState.accountActiveSiteId) {
      const scope = { userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId };
      const retried = await retryMissingRpcOperations(scope, { readOnly: isReadOnlySite() });
      const result = retried ? await runSyncOnce(scope) : null;
      appState.accountFeedback = result?.failed ? `已重新送出 ${retried} 筆，但仍有 ${result.failed} 筆失敗；請查看新的錯誤摘要。` : `已重新送出 ${retried} 筆，請確認待同步數量。`;
    }
    if (button.dataset.accountAction === 'retry-blocked' && appState.accountAuth.user && appState.accountActiveSiteId) {
      if (isReadOnlySite()) throw new Error('檢視者無法重送同步操作；請由編輯者或管理員處理。');
      const scope = { userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId };
      // 先拉回雲端最新內容，再以本機目前的值重送。
      const pulled = await syncActiveSiteNow();
      if (!pulled || pulled.pullError) throw new Error(`尚未取得雲端最新資料，未重送。${pulled?.pullError ?? appState.syncFeedback}`);
      const retried = await retryBlockedOperations(scope);
      const result = await syncActiveSiteNow();
      await refreshAccount();
      appState.accountFeedback = !result || result.failed ? `已重送 ${retried} 筆，仍有項目未成功；請查看錯誤摘要，或捨棄已停止的項目。` : `已重送 ${retried} 筆，請確認待同步數量。`;
    }
    if (button.dataset.accountAction === 'discard-blocked' && appState.accountAuth.user && appState.accountActiveSiteId) {
      const scope = { userId: appState.accountAuth.user.id, siteId: appState.accountActiveSiteId };
      if (!await confirmAction('捨棄後，這些已停止的修改不會送到雲端，之後同步可能以雲端內容為準。原始操作會備份，可用「下載處理前備份」取出。是否繼續？')) return;
      const discarded = await discardBlockedOperations(scope);
      await refreshAccount();
      appState.accountFeedback = `已捨棄 ${discarded} 筆，原始內容已備份。`;
    }
    const requestId = button.dataset.requestId;
    if (requestId && button.dataset.accountAction === 'approve-editor') { await approveSiteMember(requestId, 'editor'); appState.accountFeedback = '已核准為編輯者。'; }
    if (requestId && button.dataset.accountAction === 'approve-viewer') { await approveSiteMember(requestId, 'viewer'); appState.accountFeedback = '已核准為檢視者。'; }
    if (requestId && button.dataset.accountAction === 'reject-request') { await rejectSiteMember(requestId); appState.accountFeedback = '已拒絕加入申請。'; }
    const memberSiteId = button.dataset.siteId; const memberUserId = button.dataset.userId;
    const role = button.dataset.accountAction?.replace('role-', '') as 'owner' | 'editor' | 'viewer' | undefined;
    if (memberSiteId && memberUserId && role && ['owner', 'editor', 'viewer'].includes(role)) { await updateSiteMemberRole(memberSiteId, memberUserId, role); appState.accountFeedback = '成員角色已更新。'; }
    if (memberSiteId && memberUserId && button.dataset.accountAction === 'remove-member') {
      if (!await confirmAction('確定移除此工地成員？對方下次連線後將無法存取雲端資料。')) return;
      await removeSiteMember(memberSiteId, memberUserId); appState.accountFeedback = '成員已移除。';
    }
  } catch (error) { appState.accountError = error instanceof Error ? error.message : '帳號操作失敗。'; }
  finally { if (appState.accountFeedback && appState.accountError === previousError) appState.accountError = ''; appState.accountActionBusy = false; notifyReact(); }
  await renderApp();
}
export async function handleAccountSubmit(event: Event): Promise<void> {
  const form = (event.target as HTMLElement).closest<HTMLFormElement>('[data-account-form]');
  if (!form) return;
  event.preventDefault(); event.stopImmediatePropagation();
  if (appState.accountActionBusy) return;
  const values = new FormData(form);
  appState.accountActionBusy = true;
  notifyReact();
  appState.accountFeedback = '';
  try {
    if (form.dataset.accountForm === 'create-site') {
      const result = await createSharedSite(String(values.get('name') ?? ''));
      if (appState.accountAuth.user) await switchActiveDataPartition(async () => { await selectActiveSharedSite(appState.accountAuth.user!.id, result.siteId, 'owner'); });
      appState.accountActiveSiteRole = 'owner';
      appState.accountFeedback = `工地已建立並設為目前工地。加入碼：${result.joinCode}`;
    } else {
      await requestSiteAccess(String(values.get('joinCode') ?? ''));
      appState.accountFeedback = '加入申請已送出，請由工地管理員核准。';
    }
    form.reset();
    appState.accountError = '';
  } catch (error) { appState.accountError = error instanceof Error ? error.message : '工地操作失敗。'; }
  finally { appState.accountActionBusy = false; notifyReact(); }
  await renderApp();
}
