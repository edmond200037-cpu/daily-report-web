import { loadDailyDraftForDate, loadEarlierDailyDrafts } from '../data/daily-repository';
import { createDailyDraft } from '../domain/daily';
import { localToday } from '../format/date-format';
import { createAutoDateRollover } from '../daily/auto-date';
import { prepareTodayDraft } from '../daily/carry-forward';
import { loadActiveSharedScope } from '../sync/context';
import { runSyncOnce } from '../sync/engine';
import { renderApp } from '../main';
import { app, appState } from './state';
import { isReadOnlySite, scheduleBackgroundSync, refreshDailySyncStatus } from './sync-runtime';
import { readOnlyDailyActions } from '../daily/views/daily-view';
import { persistEntryDraft, capturePendingWork, showEntrySaveError } from '../daily/views/daily-entry';
import { notifyReact } from './react-store';
export const automaticDateNotice = { pending: false, carried: false, contactsApplied: 0 };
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
  switchDate: (date) => switchDailyDate(date, true),
});
export async function startAutomaticDailyDate(): Promise<void> {
  // Sheets portal outside the workspace root, including special-item state owned by React.
  new MutationObserver(() => { if (automaticDateNotice.pending) void automaticDailyDate.resume(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'role', 'aria-label', 'aria-labelledby'] });
  await automaticDailyDate.check(true);
}
export async function switchDailyDate(nextDate: string, automatic = false): Promise<void> {
  if (!nextDate || nextDate === appState.daily.report.date || appState.dateSwitching || appState.workspaceSwitching || appState.workspaceLoadError) return;
  appState.dateSwitching = true;
  const epoch = ++appState.activeSyncEpoch;
  const sameWorkspace = () => epoch === appState.activeSyncEpoch && !appState.workspaceLoadError;
  app.inert = true; notifyReact();
  try {
    persistEntryDraft();
    if (!isReadOnlySite()) { capturePendingWork(); await appState.daily.flush(); }
    if (!sameWorkspace()) return;
    automaticDateNotice.carried = false;
    automaticDateNotice.contactsApplied = 0;
    if (automatic) {
      const scope = await loadActiveSharedScope();
      if (!sameWorkspace()) return;
      const prepared = await prepareTodayDraft(nextDate, {
        loadToday: () => loadDailyDraftForDate(nextDate),
        loadEarlier: () => loadEarlierDailyDrafts(nextDate),
        pull: scope && navigator.onLine ? async () => { if (sameWorkspace()) await runSyncOnce(scope, false); } : undefined,
      });
      if (!sameWorkspace()) return;
      appState.daily.replaceReport(prepared.report);
      if (prepared.carried.length && !isReadOnlySite()) {
        appState.daily.update(() => { appState.daily.report.tradeSections = prepared.carried; });
        await appState.daily.flush();
        if (!sameWorkspace()) return;
        automaticDateNotice.carried = true;
        automaticDateNotice.contactsApplied = prepared.contactsApplied;
        window.setTimeout(() => { automaticDateNotice.carried = false; notifyReact(); }, 8_000);
      }
    } else {
      const draft = await loadDailyDraftForDate(nextDate);
      if (!sameWorkspace()) return;
      appState.daily.replaceReport(draft ?? createDailyDraft(null, '', nextDate));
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
