import { loadDailyDraftForDate, loadEarlierDailyDrafts } from '../data/daily-repository';
import { localToday } from '../format/date-format';
import { createAutoDateRollover } from '../daily/auto-date';
import { applyScheduledItems, dueCandidates, pendingDue, prepareTodayDraft, sameScheduled, type DueItem } from '../daily/carry-forward';
import { timestamp } from '../domain/daily';
import { canEditSite } from '../domain/shared';
import { loadActiveSharedScope } from '../sync/context';
import { runSyncOnce } from '../sync/engine';
import { withWorkspaceLock } from '../sync/workspace-lock';
import { renderApp } from '../main';
import { app, appState } from './state';
import { isReadOnlySite, scheduleBackgroundSync, refreshDailySyncStatus } from './sync-runtime';
import { readOnlyDailyActions } from '../daily/views/daily-view';
import { persistEntryDraft, capturePendingWork, showEntrySaveError } from '../daily/views/daily-entry';
import { notifyReact } from './react-store';
export const automaticDateNotice = { pending: false, carried: false, contactsApplied: 0, carriedContacts: 0, trades: true, historyVersion: 0 };
let noticeTimer: number | undefined;
export function clearCarriedNotice(): void {
  window.clearTimeout(noticeTimer);
  automaticDateNotice.carried = false;
}
function showCarriedNotice(notice: { contactsApplied: number; carriedContacts: number; trades: boolean }): void {
  Object.assign(automaticDateNotice, notice, { carried: true });
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { automaticDateNotice.carried = false; notifyReact(); }, 8_000);
}
export function canAddDueContacts(): boolean {
  if (isReadOnlySite()) return false;
  if (!appState.accountActiveSiteId) return true;
  return canEditSite(appState.accountSites.find((site) => site.id === appState.accountActiveSiteId)?.role ?? appState.accountActiveSiteRole);
}
/** Read-only: earlier drafts that plan work for the open date. Filter with pendingDue before showing. */
export async function readDueCandidates(): Promise<DueItem[]> {
  const report = appState.daily.report;
  return dueCandidates(await loadEarlierDailyDrafts(report.date), report);
}
let addingDue = false;
export async function addDueContact(selected: DueItem): Promise<void> {
  const epoch = appState.activeSyncEpoch;
  const date = appState.daily.report.date;
  const history = automaticDateNotice.historyVersion;
  const sameWorkspace = () => epoch === appState.activeSyncEpoch && date === appState.daily.report.date && !appState.dateSwitching && !appState.workspaceSwitching && !appState.workspaceLoadError;
  const current = () => sameWorkspace() && history === automaticDateNotice.historyVersion && canAddDueContacts() && !appState.finalizeInFlight;
  if (addingDue || !current()) return;
  addingDue = true;
  let ownsInert = false;
  const find = async () => (await readDueCandidates()).find((candidate) => sameScheduled(candidate, selected) && candidate.note === selected.note);
  try {
    if (!await find() || !current()) return;
    let added = false;
    // A sync pass stores pulled drafts before historyVersion moves, but it holds this lock throughout: re-read inside it.
    await withWorkspaceLock(async () => {
      // Lock the page only now: waiting for a slow sync must not stop input.
      if (current() && !app.inert) { app.inert = true; ownsInert = true; }
      const item = current() ? await find() : undefined;
      if (!item || !current()) return;
      // A pull may have stored this day's draft that the screen has not merged yet; the add must pick its card from that.
      // Finish pending saves first, so the draft read next is not older than the screen's baseline.
      if (appState.daily.hasPendingSave) await appState.daily.flush();
      const seen = appState.daily.report;
      const saved = await loadDailyDraftForDate(date);
      if (!current() || appState.daily.report !== seen) return;
      if (saved) appState.daily.mergeRemote(saved);
      if (!pendingDue(appState.daily.report, [item]).length) return;
      await appState.daily.flush((draft) => {
        // The save may run after a queued one; re-check at write time.
        if (!current() || !pendingDue(draft, [item]).length) return;
        draft.tradeSections = applyScheduledItems(draft.tradeSections, [item]).trades;
        draft.updatedAt = timestamp();
        added = true;
      });
    });
    if (!added || !sameWorkspace()) return;
    if (history === automaticDateNotice.historyVersion) showCarriedNotice({ contactsApplied: 1, carriedContacts: 0, trades: false });
    scheduleBackgroundSync(); await renderApp();
  } finally {
    addingDue = false;
    if (ownsInert && !appState.dateSwitching) app.inert = false;
    notifyReact();
  }
}
export function activeDailyEditorDialog(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"][aria-modal="true"]')].find((dialog) => {
    const label = dialog.getAttribute('aria-label') ?? dialog.getAttribute('aria-labelledby')?.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ') ?? '';
    return ['施工紀錄', '進料', '聯絡事項', '特殊事項'].includes(label.trim());
  });
}
export const automaticDailyDate = createAutoDateRollover({
  today: localToday,
  currentDate: () => appState.daily.report.date,
  blocked: () => Boolean(activeDailyEditorDialog() || appState.materialEditor || appState.contactEditor || appState.dateSwitching || appState.workspaceSwitching),
  setPending: (pending) => { if (automaticDateNotice.pending !== pending) { automaticDateNotice.pending = pending; notifyReact(); } },
  switchDate: (date) => switchDailyDate(date),
});
export async function startAutomaticDailyDate(): Promise<void> {
  // Sheets portal outside the workspace root, including special-item state owned by React.
  new MutationObserver(() => { if (automaticDateNotice.pending) void automaticDailyDate.resume(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'role', 'aria-label', 'aria-labelledby'] });
  await automaticDailyDate.check(true);
}
// 手動與自動換日共用同一流程：新日期沒有草稿時帶入前一份的工地、工種、工項、職稱（ADR-024）與預定聯絡事項（ADR-026）。
export async function switchDailyDate(nextDate: string): Promise<void> {
  if (!nextDate || nextDate === appState.daily.report.date || appState.dateSwitching || appState.workspaceSwitching || appState.workspaceLoadError) return;
  appState.dateSwitching = true;
  const epoch = ++appState.activeSyncEpoch;
  const sameWorkspace = () => epoch === appState.activeSyncEpoch && !appState.workspaceLoadError;
  app.inert = true; notifyReact();
  try {
    persistEntryDraft();
    if (!isReadOnlySite()) { capturePendingWork(); await appState.daily.flush(); }
    if (!sameWorkspace()) return;
    clearCarriedNotice();
    {
      const scope = await loadActiveSharedScope();
      if (!sameWorkspace()) return;
      const prepared = await prepareTodayDraft(nextDate, {
        loadToday: () => loadDailyDraftForDate(nextDate),
        loadEarlier: () => loadEarlierDailyDrafts(nextDate),
        pull: scope && navigator.onLine ? async () => { if (sameWorkspace()) await runSyncOnce(scope, false); } : undefined,
      });
      if (!sameWorkspace()) return;
      appState.daily.replaceReport(prepared.report);
      if ((prepared.carried.length || prepared.carriedContacts.length) && !isReadOnlySite()) {
        appState.daily.update(() => { appState.daily.report.tradeSections = prepared.carried; appState.daily.report.contacts = prepared.carriedContacts; });
        await appState.daily.flush();
        if (!sameWorkspace()) return;
        showCarriedNotice({ contactsApplied: prepared.contactsApplied, carriedContacts: prepared.carriedContacts.reduce((sum, contact) => sum + contact.items.length, 0), trades: prepared.previousTrades > 0 });
      }
    }
    appState.daily.expandedId = null; appState.dailyBasicsExpanded = false;
    await refreshDailySyncStatus(); await renderApp();
  } catch (error) { showEntrySaveError(error); await renderApp(); }
  finally { appState.dateSwitching = false; app.inert = false; scheduleBackgroundSync(); notifyReact(); }
}
export function bindWorkspaceEvents(): void {
app.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const dailyMutation = target.closest<HTMLElement>('[data-daily-action],[data-work-commit],[data-work-move],[data-work-suggestion]');
    if (isReadOnlySite() && dailyMutation && !readOnlyDailyActions.has(dailyMutation.dataset.dailyAction ?? '')) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    const mutation = target.closest('[data-memory-confirm],[data-memory-reject],[data-memory-reject-selected],[data-settings-action="confirm"],[data-settings-action="delete"],[data-settings-action="delete-material-type"],[data-settings-action="delete-template"],[data-settings-action="add-material-type"],[data-material-action="delete-item"],[data-site-search-action],[data-daily-action="finalize"]');
    if (!mutation) return;
    const role = appState.accountSites.find((site) => site.id === appState.accountActiveSiteId)?.role ?? appState.accountActiveSiteRole;
    if (role === 'viewer') { event.preventDefault(); event.stopImmediatePropagation(); alert('檢視者無法修改或審核工地記憶。'); return; }
    window.setTimeout(scheduleBackgroundSync, 1000);
  }, true);
app.addEventListener('submit', (event) => {
    if (!(event.target instanceof HTMLFormElement) || !(event.target.dataset.settingsForm || event.target.dataset.materialItemForm)) return;
    const role = appState.accountSites.find((site) => site.id === appState.accountActiveSiteId)?.role ?? appState.accountActiveSiteRole;
    if (role === 'viewer') { event.preventDefault(); event.stopImmediatePropagation(); alert('檢視者無法修改工地記憶。'); return; }
    window.setTimeout(scheduleBackgroundSync, 1000);
  }, true);
app.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement) || !event.target.dataset.memoryBackupImport) return;
    const role = appState.accountSites.find((site) => site.id === appState.accountActiveSiteId)?.role ?? appState.accountActiveSiteRole;
    if (role === 'viewer') { event.preventDefault(); event.stopImmediatePropagation(); event.target.value = ''; alert('檢視者無法匯入工地記憶。'); }
  }, true);
}
