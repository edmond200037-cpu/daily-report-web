import { entryDraftKey, readEntryDraft } from '../entry-workflow';
import { splitWorkInput } from '../input-workflow';
import { validateText } from '../../data/daily-repository';
import { normalizeName, cleanText } from '../../format/normalization';
import { persistActiveMemoryPartition } from '../../data/memory-partition';
import { snapshotWorkDrafts, restoreWorkDrafts, consumeWorkDrafts } from '../work-input';
import type { DailyReportV3 } from '../../domain/daily';
import { linkMemoryIds, recordMemoryApplications } from '../../settings/memory-applications';
import { withWorkspaceLock } from '../../sync/workspace-lock';
import { renderApp } from '../../main';
import { appState, app } from '../../app/state';
import { isReadOnlySite, refreshActiveMemoryCache } from '../../app/sync-runtime';
import { updateDailySaveStatus } from './daily-view';
export async function selectDailySite(value: string): Promise<void> {
  try {
    const error = validateText(value, 50);
    if (error) throw new Error(error);
    if (appState.workspaceSwitching || appState.dateSwitching || appState.daily.report.shared || isReadOnlySite()) return;
    const site = appState.dailySites.find((row) => row.normalizedName === normalizeName(value));
    appState.justAddedEntry = null;
    appState.daily.update(() => {
      appState.daily.report.siteId = site?.id ?? null;
      appState.daily.report.siteNameSnapshot = site?.name ?? cleanText(value);
    });
    await appState.daily.flush();
    appState.siteSearchOpen = false;
    appState.siteSearchQuery = '';
    await renderApp();
  } catch (error) { alert(error instanceof Error ? error.message : '設定工地失敗，請稍後再試。'); }
}
export function showEntrySaveError(error: unknown): void {
  appState.dailyCopyFeedback = error instanceof Error ? error.message : '本機保存失敗，請重試。';
  appState.entrySaveError = appState.dailyCopyFeedback;
  updateDailySaveStatus();

}
export function persistEntryDraft(): boolean {
  if (!appState.entryScopeKey || isReadOnlySite() || appState.entryDraftStorageBlocked) return false;
  try { localStorage.setItem(appState.entryScopeKey, JSON.stringify({ contact: appState.contactEditor, work: snapshotWorkDrafts() })); return true; }
  catch (error) { showEntrySaveError(error); return false; }
}
export function restoreEntryScope(): void {
  const key = entryDraftKey(appState.accountAuth.user?.id, appState.accountActiveSiteId ?? appState.daily.report.siteId, appState.daily.report.date);
  if (key === appState.entryScopeKey) return;
  appState.justAddedEntry = null;
  persistEntryDraft(); appState.entryScopeKey = key; appState.entryDraftStorageBlocked = false;
  appState.contactEditor = null; appState.contactEditorCollapsed = false; restoreWorkDrafts([]); appState.lastContactDate = ''; appState.tradePickerOpen = false;
  try { const stored = readEntryDraft(localStorage, key); appState.contactEditor = stored.contact; restoreWorkDrafts(stored.work); }
  catch (error) { appState.entryDraftStorageBlocked = true; showEntrySaveError(error); }
}
export function capturePendingWork(): void {
  for (const [id, text] of consumeWorkDrafts()) { for (const value of splitWorkInput(text, true).committed) appState.daily.addWorkItem(id, value); const input = app.querySelector<HTMLInputElement>(`[data-continuous-work="${id}"]`); if (input) input.value = ''; }
}
export async function savePendingDailyInput(): Promise<void> { capturePendingWork(); await appState.daily.flush(); persistEntryDraft(); }
export async function commitInputMemories(capture = true, submitted?: DailyReportV3): Promise<void> {
  if (isReadOnlySite()) return;
  const epoch = appState.activeSyncEpoch;
  if (!submitted) {
    if (capture) capturePendingWork();
    await appState.daily.flush();
  }
  const report = submitted ?? structuredClone(appState.daily.report);
  const commit = async () => withWorkspaceLock(async () => {
    if (epoch !== appState.activeSyncEpoch || isReadOnlySite()) return;
    await persistActiveMemoryPartition();
    const memories = await recordMemoryApplications(report);
    await refreshActiveMemoryCache();
    if (epoch !== appState.activeSyncEpoch || report.date !== appState.daily.report.date) return;
    appState.daily.update(() => linkMemoryIds(appState.daily.report, memories));
    await appState.daily.flush();
  });
  const next = appState.memoryCommitTail.then(commit, commit); appState.memoryCommitTail = next.catch(() => undefined); return next;
}
