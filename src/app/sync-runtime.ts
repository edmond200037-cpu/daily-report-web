import type { SharedScope } from '../domain/shared';
import { setWorkspaceAuthReadGuard, type AuthSnapshot } from '../auth/auth-service';
import { listMemories, listMaterialTypes, listMaterialMemory, loadDailyDraftForDate } from '../data/daily-repository';
import { createDailyDraft } from '../domain/daily';
import { listAccessibleSites } from '../data/remote/site-repository';
import { cacheActiveSiteRole } from '../data/local/shared-context';
import { dailyOperationDate, listAllOperations } from '../sync/outbox';
import type { SyncOperation } from '../sync/types';
import { loadLastPulledAt, type SyncRunResult, runSyncOnce } from '../sync/engine';
import { loadActiveSharedScope } from '../sync/context';
import { persistActiveMemoryPartition, restoreActiveMemoryPartition } from '../data/memory-partition';
import { authStorageKey, getSupabaseClient, sharedBackendEnabled, storedSessionUserId } from '../data/remote/supabase-client';
import type { RemoteMemoryEntry } from '../sync/memory-entries';
import { persistActiveWaterPartition, restoreActiveWaterPartition } from '../data/water-partition';
import { subscribeToSiteChanges } from '../sync/realtime';
import { withWorkspaceLock } from '../sync/workspace-lock';
import { parseRoute, renderApp } from '../main';
import { appState, settingsState } from './state';
import { updateDailySaveStatus } from '../daily/views/daily-view';
import { materialDirty } from '../daily/views/material-view';
import { contactDirty } from '../daily/views/contact-view';
import { capturePendingWork, commitInputMemories } from '../daily/views/daily-entry';
import { automaticDailyDate, automaticDateNotice, clearCarriedNotice } from './workspace-events';
import { notifyReact } from './react-store';
import { clearPwaUpdateTimeout } from './shell';

function assertWorkspaceAvailable(): void {
  if (appState.workspaceLoadError) throw new Error(appState.workspaceLoadError);
}

function workspaceUserId(): string | null {
  return appState.daily?.report.shared?.userId ?? appState.accountAuth.user?.id ?? null;
}

function assertWorkspaceAuthReadable(auth?: AuthSnapshot): void {
  assertWorkspaceAvailable();
  // Storage updates are visible before their event reaches this tab.
  if (auth && !appState.workspaceSwitching && (auth.user?.id ?? null) !== workspaceUserId()) {
    throw new Error('登入狀態已變更，請重新載入。');
  }
}

export async function refreshDailySyncStatus(knownScope?: SharedScope | null): Promise<void> {
  const epoch = appState.activeSyncEpoch;
  const date = appState.daily.report.date;
  try {
    const scope = knownScope === undefined ? await loadActiveSharedScope() : knownScope;
    if (epoch !== appState.activeSyncEpoch || date !== appState.daily.report.date) return;
    const operations = scope ? await listAllOperations(scope) : [];
    if (epoch !== appState.activeSyncEpoch || date !== appState.daily.report.date) return;
    // 工地記憶併入日報的狀態列，分類與同步頁一致。
    const rows = operations.filter((row) => dailyOperationDate(row) === date || row.entity === 'memory' || row.entity === 'memory-entry');
    appState.dailySyncConflictCount = rows.filter((row) => row.status === 'conflict').length;
    appState.dailySyncBlockedCount = rows.filter((row) => row.status === 'blocked' && row.entity !== 'memory').length;
    appState.dailySyncPendingCount = rows.length - appState.dailySyncConflictCount - appState.dailySyncBlockedCount;
    appState.dailySyncStatusUnknown = false;
  } catch {
    if (epoch !== appState.activeSyncEpoch || date !== appState.daily.report.date) return;
    appState.dailySyncStatusUnknown = true;
  }
  updateDailySaveStatus();
}
export async function refreshActiveMemoryCache(): Promise<void> {
  const epoch = appState.activeSyncEpoch;
  const rows = await Promise.all([
    listMemories('sites'), listMemories('trades', undefined, 'all'), listMemories('vendors', undefined, 'all'), listMemories('tasks', undefined, 'all'), listMemories('locations'), listMaterialTypes(), listMaterialMemory(),
  ]);
  if (epoch !== appState.activeSyncEpoch) return;
  [appState.dailySites, appState.dailyTrades, appState.dailyVendors, appState.dailyTasks, appState.dailyLocations, appState.materialTypes, appState.materialMemory] = rows;
}
export async function switchActiveDataPartition(changeContext: () => Promise<void>): Promise<void> {
  assertWorkspaceAvailable();
  if (appState.workspaceSwitching) throw new Error('工地切換中，請稍候。');
  if (materialDirty() || contactDirty() || settingsState.dirty) throw new Error('請先儲存目前表單，再切換工地。');
  appState.workspaceSwitching = true; appState.activeSyncEpoch += 1;
  clearCarriedNotice();
  try {
    if (!isReadOnlySite()) {
      capturePendingWork();
      await appState.daily.flush();
      assertWorkspaceAvailable();
      await commitInputMemories();
    }
    await appState.memoryCommitTail;
    await withWorkspaceLock(async () => {
      assertWorkspaceAvailable();
      await Promise.all([persistActiveMemoryPartition(), persistActiveWaterPartition()]);
      assertWorkspaceAvailable();
      const date = appState.daily.report.date;
      await changeContext();
      // The active scope has changed. Never persist the previous workspace under its key.
      try {
        const scope = await loadActiveSharedScope();
        await Promise.all([restoreActiveMemoryPartition(), restoreActiveWaterPartition()]);
        const draft = await loadDailyDraftForDate(date);
        assertWorkspaceAvailable();
        appState.daily.replaceReport(draft ?? createDailyDraft(null, '', date));
        appState.daily.expandedId = null;
        appState.activeWorkAuxEditor = null;
        await refreshActiveMemoryCache();
        const lastPulledAt = scope ? await loadLastPulledAt(scope) : null;
        assertWorkspaceAvailable();
        appState.lastPulledAt = lastPulledAt;
        appState.syncFeedback = '';
      } catch (error) {
        appState.workspaceLoadError ||= '工地已切換，但資料尚未載入完成。已暫停寫入，請重新載入。';
        throw error;
      }
    });
  } finally {
    if (!appState.workspaceLoadError) {
      appState.workspaceSwitching = false;
      scheduleBackgroundSync();
    }
  }
}
export function isReadOnlySite(): boolean {
  return Boolean(appState.accountActiveSiteId) && (appState.accountSites.find((site) => site.id === appState.accountActiveSiteId)?.role ?? appState.accountActiveSiteRole) === 'viewer';
}
function formatSyncFeedback(result: SyncRunResult, operations: SyncOperation[]): string {
  const pending = operations.length; const blocked = operations.filter((row) => ['blocked', 'failed', 'conflict'].includes(row.status)).length;
  return `日報：送出 ${result.dailyApplied}／接收 ${result.dailyPulled}；水位：送出 ${result.waterApplied}／接收 ${result.waterPulled}；工地記憶：送出 ${result.memoryApplied}／接收 ${result.memoryPulled}；本輪衝突 ${result.conflicts}、失敗 ${result.failed}；尚未送達 ${pending} 筆，其中 ${blocked} 筆需處理。${result.pullError ? ` 接收失敗：${result.pullError}` : ''}`;
}
async function refreshAfterSync(scope: SharedScope, result: SyncRunResult, epoch: number): Promise<boolean> {
  if (epoch !== appState.activeSyncEpoch) return false;
  const cursor = await loadLastPulledAt(scope);
  if (epoch !== appState.activeSyncEpoch) return false;
  appState.lastPulledAt = cursor;
  if (result.memoryPulled) await refreshActiveMemoryCache();
  if (epoch !== appState.activeSyncEpoch) return false;
  if (result.dailyPulled) {
    const date = appState.daily.report.date;
    const report = await loadDailyDraftForDate(date);
    if (epoch !== appState.activeSyncEpoch) return false;
    if (report && appState.daily.report.date === date) appState.daily.mergeRemote(report);
    // A pull may only touch an earlier day, which changes the due-contact hints.
    automaticDateNotice.historyVersion += 1; notifyReact();
  }
  if (result.waterPulled && appState.water) await appState.water.refresh();
  if (epoch !== appState.activeSyncEpoch) return false;
  await refreshDailySyncStatus(scope);
  return epoch === appState.activeSyncEpoch;
}

async function persistForSync(epoch: number, manual: boolean): Promise<void> {
  if (epoch !== appState.activeSyncEpoch) throw new Error('工作區已切換，取消同步。');
  if (manual) await Promise.all([persistActiveMemoryPartition(), persistActiveWaterPartition()]);
  else await persistActiveMemoryPartition();
  if (epoch !== appState.activeSyncEpoch) throw new Error('工作區已切換，取消同步。');
}

export async function syncActiveSiteNow(): Promise<SyncRunResult | null> {
  if (appState.workspaceSwitching || appState.dateSwitching || appState.syncInFlight) return null;
  const route = parseRoute(location.hash);
  if ((route.module === 'daily' && route.page === 'settings' && settingsState.dirty) || (route.module === 'daily' && route.page === 'main' && (materialDirty() || contactDirty()))) {
    appState.syncFeedback = '請先儲存目前編輯中的表單，再按立即同步。';
    return null;
  }
  const epoch = appState.activeSyncEpoch;
  appState.syncInFlight = true;
  try {
    await appState.daily.flush();
    if (epoch !== appState.activeSyncEpoch) return null;
    const scope = await loadActiveSharedScope();
    if (epoch !== appState.activeSyncEpoch) return null;
    if (!scope) { appState.syncFeedback = '請先登入並選擇共用工地。'; return null; }
    const result = await runSyncOnce(scope, true, () => persistForSync(epoch, true));
    if (!await refreshAfterSync(scope, result, epoch)) return null;
    const operations = await listAllOperations(scope);
    if (epoch !== appState.activeSyncEpoch) return null;
    appState.syncFeedback = formatSyncFeedback(result, operations);
    appState.accountFeedback = result.pullError ? '收不到雲端資料，請確認網路後再試。' : operations.length ? `同步完成，還有 ${operations.length} 筆沒上傳。` : '同步完成。';
    return result;
  } catch (error) {
    if (epoch !== appState.activeSyncEpoch) return null;
    appState.syncFeedback = error instanceof Error ? `同步失敗：${error.message}` : '同步失敗，請查看共用工地的診斷資訊。';
    appState.accountLoadError = appState.syncFeedback;
    return null;
  } finally { appState.syncInFlight = false; }
}
export function scheduleBackgroundSync(): void {
  if (appState.workspaceLoadError) return;
  if (appState.backgroundSyncTimer) window.clearTimeout(appState.backgroundSyncTimer);
  appState.backgroundSyncTimer = window.setTimeout(() => { appState.backgroundSyncTimer = undefined; void runBackgroundSync(); }, 350);
}
function canRunBackgroundSync(): boolean {
  return !appState.workspaceSwitching && !appState.dateSwitching && !appState.syncInFlight && navigator.onLine && !document.hidden;
}

function clearSiteSubscription(): void {
  const unsubscribe = appState.unsubscribeSiteChanges;
  appState.unsubscribeSiteChanges = null;
  appState.subscribedSiteId = null;
  unsubscribe?.();
}

async function refreshBackgroundSiteRole(scope: SharedScope, epoch: number): Promise<boolean> {
  const sites = await listAccessibleSites(scope.userId).catch(() => null);
  if (!sites) return true; // Cached role remains available while offline.
  return withWorkspaceLock(async () => {
    if (epoch !== appState.activeSyncEpoch || !canRunBackgroundSync()) return false;
    const active = await loadActiveSharedScope();
    if (epoch !== appState.activeSyncEpoch || !canRunBackgroundSync()
      || active?.userId !== scope.userId || active.siteId !== scope.siteId) return false;
    appState.accountSites = sites;
    appState.accountActiveSiteId = scope.siteId;
    appState.accountActiveSiteRole = sites.find((site) => site.id === scope.siteId)?.role ?? null;
    try { await cacheActiveSiteRole(scope.userId, appState.accountActiveSiteRole); }
    catch { /* Keep the role loaded for the current workspace. */ }
    return true;
  });
}

async function runBackgroundSync(): Promise<void> {
  if (!canRunBackgroundSync()) return;
  const epoch = appState.activeSyncEpoch;
  const previousSubscriptionKey = appState.subscribedSiteId;
  const current = () => epoch === appState.activeSyncEpoch && previousSubscriptionKey === appState.subscribedSiteId && canRunBackgroundSync();
  try {
    const scope = await loadActiveSharedScope();
    if (!current()) return;
    if (!scope) { clearSiteSubscription(); return; }
    if (!appState.accountSites.length && !await refreshBackgroundSiteRole(scope, epoch)) return;
    if (!current()) return;

    appState.syncInFlight = true;
    try {
      // 同一工地換帳號時也要換訂閱，沿用既有訂閱欄位保存身分與工地。
      const subscriptionKey = JSON.stringify([scope.userId, scope.siteId]);
      if (appState.subscribedSiteId !== subscriptionKey) {
        clearSiteSubscription();
        appState.unsubscribeSiteChanges = subscribeToSiteChanges(scope, () => {
          if (appState.subscribedSiteId === subscriptionKey) scheduleBackgroundSync();
        });
        appState.subscribedSiteId = subscriptionKey;
      }
      const result = await runSyncOnce(scope, false, () => persistForSync(epoch, false));
      if (!await refreshAfterSync(scope, result, epoch)) return;
      const focused = document.activeElement;
      if ((result.memoryPulled || result.dailyPulled) && !(focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement || focused instanceof HTMLSelectElement) && !(parseRoute(location.hash).module === 'account' && appState.memoryImportPreview) && !appState.daily.expandedId && !appState.tradePickerOpen && !settingsState.dirty && !materialDirty() && !contactDirty()) await renderApp();
    } finally { appState.syncInFlight = false; }
  } catch (error) {
    if (epoch === appState.activeSyncEpoch) console.warn('背景同步失敗；本機佇列保留供重試。', error);
  }
}
export async function readCloudMemoryEntries(siteId: string): Promise<RemoteMemoryEntry[]> {
  const all: RemoteMemoryEntry[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await getSupabaseClient().from('memory_entries')
      .select('id,kind,parent_id,normalized_name,payload,status,usage_count,finalized_usage_count,revision,deleted_at')
      .eq('site_id', siteId).order('id').range(offset, offset + 499);
    if (error) throw error;
    all.push(...(data ?? []) as RemoteMemoryEntry[]);
    if (!data || data.length < 500) return all;
  }
}
export const cloudMemorySignature = (rows: RemoteMemoryEntry[]): string => JSON.stringify(rows.map((row) => [row.id, row.revision, row.deleted_at]));
function sessionUserId(value: string | null): string | null {
  try {
    const id: unknown = value ? JSON.parse(value)?.user?.id : null;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

export function bindBackgroundSync(): void {
  window.addEventListener('memory-outbox-changed', scheduleBackgroundSync);
  window.addEventListener('online', scheduleBackgroundSync);
  document.addEventListener('visibilitychange', () => {
    if (appState.workspaceLoadError || appState.workspaceSwitching) return;
    if (document.hidden) {
      void Promise.all([appState.daily.flush(), persistActiveMemoryPartition(), persistActiveWaterPartition()])
        .catch((error) => console.warn('離開頁面時保存失敗。', error));
    } else void automaticDailyDate.check().finally(scheduleBackgroundSync);
  });
  const interval = window.setInterval(scheduleBackgroundSync, 30_000);
  if (!sharedBackendEnabled()) return;

  setWorkspaceAuthReadGuard(assertWorkspaceAuthReadable);
  const storageKey = authStorageKey();
  const handleAuthStorage = (event: StorageEvent) => {
    if (event.storageArea !== window.localStorage) return;
    if (event.key === null) {
      if (workspaceUserId() === storedSessionUserId()) return;
    } else if (event.key !== storageKey || sessionUserId(event.oldValue) === sessionUserId(event.newValue)) return;

    window.removeEventListener('storage', handleAuthStorage);
    appState.workspaceLoadError = '登入狀態已在其他分頁變更。此分頁已暫停儲存與同步，請重新載入。';
    appState.workspaceSwitching = true;
    appState.activeSyncEpoch += 1;
    appState.accountLoadVersion += 1;
    appState.accountAuth = { enabled: true, session: null, user: null };
    appState.accountLoadCoreReady = false;
    appState.accountLoadExtrasPending = false;
    appState.accountLoadStage = null;
    window.clearInterval(interval);
    if (appState.backgroundSyncTimer !== undefined) window.clearTimeout(appState.backgroundSyncTimer);
    appState.backgroundSyncTimer = undefined;
    clearPwaUpdateTimeout();
    appState.pwaUpdateState = 'idle';
    try { clearSiteSubscription(); }
    finally { void renderApp(); }
  };
  window.addEventListener('storage', handleAuthStorage);
}
