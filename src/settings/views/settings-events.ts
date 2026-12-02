import { rejectMaterialItemWithConfirm, saveMaterialMemoryItem, saveSettingsForm } from '../settings-actions';
import { confirmAction } from '../../app/react-confirm';
import { clearDebugLogs, mergeMemoryBackup } from '../../data/daily-repository';
import { persistActiveMemoryPartition } from '../../data/memory-partition';
import { renderApp, parseRoute } from '../../main';
import { app, appState, settingsState } from '../../app/state';
import { debugSnapshot, refreshSettings } from './settings-view';
export { deleteTradeWithConfirm } from '../settings-actions';
export function bindSettingsShortcutEvents(): void {
  app.addEventListener('click', async (event) => {
    const action = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-settings-action]')?.dataset.settingsAction;
    if (action === 'copy-debug') {
      event.stopImmediatePropagation();
      void navigator.clipboard.writeText(JSON.stringify({ ...debugSnapshot(), stores: appState.settingsDebug }, null, 2));
    } else if (action === 'clear-debug' && parseRoute(location.hash).page === 'debug') {
      event.stopImmediatePropagation();
      if (await confirmAction('確定清除偵錯紀錄？')) void clearDebugLogs().then(() => renderApp());
    }
  });
}
export function bindSettingsChangeEvents(): void {
  app.addEventListener('change', async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !target.dataset.memoryBackupImport) return;
    const file = target.files?.[0]; if (!file) return;
    try { const summary = await mergeMemoryBackup(JSON.parse(await file.text())); await persistActiveMemoryPartition(); appState.memoryBackupFeedback = `匯入完成：新增 ${summary.added} 筆、略過 ${summary.skipped} 筆、無效 ${summary.invalid} 筆。`; }
    catch (error) { appState.memoryBackupFeedback = error instanceof Error ? `匯入失敗：${error.message}` : '匯入失敗。'; }
    target.value = ''; await refreshSettings(); await renderApp();
  });
}
export function bindMaterialDetailEvents(): void {
  app.addEventListener('click', async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-material-action]'); if (!button || settingsState.activeSection !== 'materials') return;
    const action = button.dataset.materialAction; const id = button.dataset.id ?? '';
    if (action === 'toggle-type') { settingsState.expandedMaterialTypeId = settingsState.expandedMaterialTypeId === id ? null : id; settingsState.editingMaterialItemId = null; settingsState.editingId = null; settingsState.adding = false; }
    else if (action === 'edit-item') settingsState.editingMaterialItemId = id;
    else if (action === 'cancel-item') settingsState.editingMaterialItemId = null;
    else if (action === 'delete-item') { await rejectMaterialItemWithConfirm(id); return; }
    else return;
    await renderApp();
  });
  app.addEventListener('submit', async (event) => {
    const form = event.target as HTMLFormElement; const id = form.dataset.materialItemForm; if (!id) return; event.preventDefault();
    await saveMaterialMemoryItem(id, String(new FormData(form).get('value') ?? ''));
  });
}
export function bindSettingsFormEvents(): void {
  app.addEventListener('submit', async (event) => { const form = event.target as HTMLFormElement; if (form.dataset.settingsForm) { event.preventDefault(); await saveSettingsForm(new FormData(form), form.dataset.settingsForm); return; } });
}
