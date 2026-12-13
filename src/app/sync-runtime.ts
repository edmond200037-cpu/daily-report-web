import type { SharedScope } from '../domain/shared';
import { listMemories, listMaterialTypes, listMaterialMemory, loadDailyDraftForDate } from '../data/daily-repository';
import { createDailyDraft } from '../domain/daily';
import { listAccessibleSites } from '../data/remote/site-repository';
import { cacheActiveSiteRole } from '../data/local/shared-context';
import { dailyOperationDate, listAllOperations } from '../sync/outbox';
import type { SyncOperation } from '../sync/types';
import { loadLastPulledAt, type SyncRunResult, runSyncOnce } from '../sync/engine';
import { loadActiveSharedScope } from '../sync/context';
import { persistActiveMemoryPartition, restoreActiveMemoryPartition } from '../data/memory-partition';
import { getSupabaseClient } from '../data/remote/supabase-client';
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
import { automaticDailyDate } from './workspace-events';
export async function refreshDailySyncStatus(): Promise<void> {
  const epoch = appState.activeSyncEpoch;
  const date = appState.daily.report.date;
  try {
    const scope = await loadActiveSharedScope();
    const operations = scope ? await listAllOperations(scope) : [];
    if (epoch !== appState.activeSyncEpoch || date !== appState.daily.report.date) return;
    const daily = operations.filter((row) => dailyOperationDate(row) === date);
    const memories = operations.filter((row) => row.entity === 'memory' || row.entity === 'memory-entry');
    const problems = memories.filter((row) => ['blocked', 'failed', 'conflict'].includes(row.status)).length;
    appState.memoryQueueSummary = memories.length ? `・工地記憶待同步 ${memories.length} 筆${problems ? `（${problems} 筆需處理）` : ''}` : '';
    appState.dailySyncConflictCount = daily.filter((row) => row.status === 'conflict').length;
    appState.dailySyncPendingCount = daily.length - appState.dailySyncConflictCount;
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
  if (appState.workspaceLoadError) throw new Error(appState.workspaceLoadError);
  if (appState.workspaceSwitching) throw new Error('工地切換中，請稍候。');
  if (materialDirty() || contactDirty() || settingsState.dirty) throw new Error('請先儲存目前表單，再切換工地。');
  appState.workspaceSwitching = true; appState.activeSyncEpoch += 1;
  try {
    if (!isReadOnlySite()) { capturePendingWork(); await appState.daily.flush(); await commitInputMemories(); }
    await appState.memoryCommitTail;
    await withWorkspaceLock(async () => {
      await Promise.all([persistActiveMemoryPartition(), persistActiveWaterPartition()]);
      const date = appState.daily.report.date;
      await changeContext();
      // The active scope has changed. Never persist the previous workspace under its key.
      try {
        await Promise.all([restoreActiveMemoryPartition(), restoreActiveWaterPartition()]);
        appState.daily.replaceReport((await loadDailyDraftForDate(date)) ?? createDailyDraft(null, '', date));
        appState.daily.expandedId = null;
        appState.activeWorkAuxEditor = null;
        await refreshActiveMemoryCache();
        const scope = await loadActiveSharedScope();
        appState.lastPulledAt = scope ? await loadLastPulledAt(scope) : null;
        appState.syncFeedback = '';
      } catch (error) {
        appState.workspaceLoadError = '工地已切換，但資料尚未載入完成。已暫停寫入，請重新載入。';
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
  }
  if (result.waterPulled && appState.water) await appState.water.refresh();
  if (epoch !== appState.activeSyncEpoch) return false;
  await refreshDailySyncStatus();
  return epoch === appState.activeSyncEpoch;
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
    const scope = await loadActiveSharedScope();
    if (!scope) { appState.syncFeedback = '請先登入並選擇共用工地。'; return null; }
    await Promise.all([persistActiveMemoryPartition(), persistActiveWaterPartition()]);
    const result = await runSyncOnce(scope);
    if (!await refreshAfterSync(scope, result, epoch)) return null;
    const operations = await listAllOperations(scope);
    if (epoch !== appState.activeSyncEpoch) return null;
    appState.syncFeedback = formatSyncFeedback(result, operations);
    appState.accountFeedback = `同步結果：${appState.syncFeedback}`;
    return result;
  } catch (error) {
    if (epoch !== appState.activeSyncEpoch) return null;
    appState.syncFeedback = error instanceof Error ? `同步失敗：${error.message}` : '同步失敗，請查看共用工地的診斷資訊。';
    appState.accountLoadError = appState.syncFeedback;
    return null;
  } finally { appState.syncInFlight = false; }
}
export function scheduleBackgroundSync(): void {
  if (appState.backgroundSyncTimer) window.clearTimeout(appState.backgroundSyncTimer);
  appState.backgroundSyncTimer = window.setTimeout(() => { appState.backgroundSyncTimer = undefined; void runBackgroundSync(); }, 350);
}
async function runBackgroundSync(): Promise<void> {
  if (appState.workspaceSwitching || appState.dateSwitching || appState.syncInFlight || !navigator.onLine || document.hidden) return;
  const epoch = appState.activeSyncEpoch;
  const scope = await loadActiveSharedScope().catch(() => null);
  if (!scope) { appState.unsubscribeSiteChanges?.(); appState.unsubscribeSiteChanges = null; appState.subscribedSiteId = null; return; }
  if (epoch !== appState.activeSyncEpoch) return;
  if (!appState.accountSites.length) {
    try {
      const sites = await listAccessibleSites(scope.userId);
      if (epoch !== appState.activeSyncEpoch) return;
      appState.accountSites = sites;
      appState.accountActiveSiteId = scope.siteId;
      appState.accountActiveSiteRole = appState.accountSites.find((site) => site.id === scope.siteId)?.role ?? null;
      await cacheActiveSiteRole(scope.userId, appState.accountActiveSiteRole);
    } catch { /* Cached role remains available while offline. */ }
  }
  if (epoch !== appState.activeSyncEpoch || appState.syncInFlight) return;
  if (appState.subscribedSiteId !== scope.siteId) {
    appState.unsubscribeSiteChanges?.(); appState.subscribedSiteId = scope.siteId;
    appState.unsubscribeSiteChanges = subscribeToSiteChanges(scope, scheduleBackgroundSync);
  }
  appState.syncInFlight = true;
  try {
    await persistActiveMemoryPartition();
    const result = await runSyncOnce(scope, false);
    if (!await refreshAfterSync(scope, result, epoch)) return;
    const focused = document.activeElement;
    if ((result.memoryPulled || result.dailyPulled) && !(focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement || focused instanceof HTMLSelectElement) && !(parseRoute(location.hash).module === 'account' && appState.memoryImportPreview) && !appState.daily.expandedId && !appState.tradePickerOpen && !settingsState.dirty && !materialDirty() && !contactDirty()) await renderApp();
  } catch (error) {
    console.warn('背景同步失敗；本機佇列保留供重試。', error);
  } finally { appState.syncInFlight = false; }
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
export function bindBackgroundSync(): void {
  window.addEventListener('memory-outbox-changed', scheduleBackgroundSync);
  window.addEventListener('online', scheduleBackgroundSync);
  document.addEventListener('visibilitychange', () => {
    if (appState.workspaceSwitching) return;
    if (document.hidden) {
      void Promise.all([appState.daily.flush(), persistActiveMemoryPartition(), persistActiveWaterPartition()])
        .catch((error) => console.warn('離開頁面時保存失敗。', error));
    } else void automaticDailyDate.check().finally(scheduleBackgroundSync);
  });
  window.setInterval(scheduleBackgroundSync, 30_000);
}
