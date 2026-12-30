import { mountSettingsPage } from './react-settings-route';
import { loadSettingsHomeCounts, type SettingsHomeCounts } from './settings-home-counts';
import { confirmAction } from './react-confirm';
import { app, appState, memoryReviewState, settingsState, type AppRoute } from './state';
import { parseRoute, renderApp } from './application';
import { clearDebugLogs, confirmMemory, confirmMemoryCandidates, deleteMemory, deleteTemplate, exportMemories, listMemoryCandidates, type MemoryCandidate, type MemoryCandidateKey } from '../data/daily-repository';
import { persistActiveMemoryPartition } from '../data/memory-partition';
import { confirmationSelection, groupMemoryCandidates, memoryCandidateImpact, rejectionSelection } from '../settings/memory-review';
import { bindSettingsShortcutEvents, bindSettingsChangeEvents, bindSettingsFormEvents } from '../settings/views/settings-events';
import { memoryCandidateLabels, performMemoryReviewWrite, prepareNextMemoryGroup, refreshSettings, rejectMemoryCandidate, settingsSectionFromHash } from '../settings/views/settings-view';

export { mountSettingsPage };

// These delegates are mounted once, only after entering a settings/account route.
// The shortcut listener must precede local delegates (copy/clear debug stops propagation).
bindSettingsShortcutEvents();
bindSettingsChangeEvents();
bindSettingsFormEvents();

export async function renderSettingsRoute(route: AppRoute, isCurrent: () => boolean): Promise<void> {
  let counts: SettingsHomeCounts | undefined;
  if (route.module === 'settings' && (route.page === 'home' || route.page === 'memory')) {
    const [candidates, loaded] = await Promise.all([listMemoryCandidates(), route.page === 'home' ? loadSettingsHomeCounts() : undefined]);
    if (!isCurrent()) return;
    counts = loaded;
    appState.memoryCandidates = candidates;
    if (route.page === 'memory') {
      const keys = new Set(candidates.map((row) => row.key));
      memoryReviewState.explicitKeys = new Set([...memoryReviewState.explicitKeys].filter((key) => keys.has(key)));
      memoryReviewState.expandedKeys = new Set([...memoryReviewState.expandedKeys].filter((key) => keys.has(key)));
      const groups = groupMemoryCandidates(candidates);
      if (memoryReviewState.openKind === undefined) memoryReviewState.openKind = groups[0]?.kind ?? null;
      else if (memoryReviewState.openKind !== null && !groups.some((group) => group.kind === memoryReviewState.openKind)) {
        memoryReviewState.openKind = groups.find((group) => group.kind === memoryReviewState.nextKind)?.kind ?? groups[0]?.kind ?? null;
      }
      memoryReviewState.nextKind = null;
    }
  } else if (route.module === 'settings' && route.page === 'data') {
    settingsState.activeSection = 'backup';
    await refreshSettings();
  }
  if (isCurrent()) mountSettingsPage(counts);
}

export async function prepareDailySettings(hash: string): Promise<void> {
  const section = settingsSectionFromHash(hash) ?? 'sites';
  if (section !== settingsState.activeSection) {
    Object.assign(settingsState, { activeSection: section, editingId: null, adding: false, dirty: false, selectedTradeTypeId: null, editingKind: null });
  }
  await refreshSettings();
}

app.addEventListener('click', async (event) => {
  if (appState.workspaceLoadError) return;
  const target = event.target as HTMLElement;
  const route = parseRoute(location.hash);
  if (route.module === 'settings' && route.page === 'memory') {
    const groupToggle = target.closest<HTMLButtonElement>('[data-memory-group-toggle]'); if (groupToggle) { const kind = groupToggle.dataset.memoryGroupToggle as MemoryCandidate['kind']; memoryReviewState.openKind = memoryReviewState.openKind === kind ? null : kind; memoryReviewState.expandedKeys.clear(); await renderApp(); return; }
    const detailToggle = target.closest<HTMLButtonElement>('[data-memory-detail-toggle]'); if (detailToggle) { const key = detailToggle.dataset.memoryDetailToggle as MemoryCandidateKey; if (memoryReviewState.expandedKeys.has(key)) memoryReviewState.expandedKeys.delete(key); else memoryReviewState.expandedKeys.add(key); await renderApp(); return; }
    const confirmButton = target.closest<HTMLButtonElement>('[data-memory-confirm]'); if (confirmButton) { const selected = appState.memoryCandidates.filter((row) => memoryReviewState.explicitKeys.has(row.key)); const confirmation = confirmationSelection(selected.map((row) => row.key), appState.memoryCandidates); if (!confirmation.keys.length) return; prepareNextMemoryGroup(); if (!await performMemoryReviewWrite(() => confirmMemoryCandidates(confirmation.keys), '確認失敗')) return; memoryReviewState.feedback = `已確認 ${confirmation.keys.length} 筆記憶。`; memoryReviewState.feedbackTone = 'success'; memoryReviewState.explicitKeys.clear(); memoryReviewState.expandedKeys.clear(); await renderApp(); return; }
    const rejectSelected = target.closest<HTMLButtonElement>('[data-memory-reject-selected]'); if (rejectSelected) { const explicit = appState.memoryCandidates.filter((row) => memoryReviewState.explicitKeys.has(row.key)); const rejection = rejectionSelection(explicit.map((row) => row.key), appState.memoryCandidates); const selected = rejection.keys.map((key) => appState.memoryCandidates.find((row) => row.key === key)).filter((row): row is MemoryCandidate => Boolean(row)); if (!selected.length || selected.some((row) => memoryCandidateImpact(appState.daily.report, row) > 0)) return; const summary = [...new Set(selected.map((row) => memoryCandidateLabels[row.kind]))].join('、'); if (!await confirmAction(`駁回所選與關聯的 ${selected.length} 筆候選？\n\n類型：${summary}\n目前草稿不受影響，定稿資料不會變更。`)) return; if (!await confirmAction('再次確認：駁回後無法還原，確定繼續？')) return; prepareNextMemoryGroup(); if (!await performMemoryReviewWrite(async () => { for (const candidate of selected) await rejectMemoryCandidate(candidate); }, '駁回失敗')) return; memoryReviewState.feedback = `已駁回 ${selected.length} 筆候選。`; memoryReviewState.feedbackTone = 'success'; memoryReviewState.explicitKeys.clear(); memoryReviewState.expandedKeys.clear(); await renderApp(); return; }
    const rejectButton = target.closest<HTMLButtonElement>('[data-memory-reject]'); if (rejectButton) { const candidate = appState.memoryCandidates.find((row) => row.key === rejectButton.dataset.memoryReject); if (!candidate) return; const impact = memoryCandidateImpact(appState.daily.report, candidate); if (!await confirmAction(`駁回「${candidate.name}」？\n\n目前草稿將連動處理 ${impact} 筆內容；定稿資料不會變更。`)) return; if (impact && !await confirmAction('再次確認：此操作會立即改寫目前草稿，確定駁回？')) return; prepareNextMemoryGroup(); if (!await performMemoryReviewWrite(() => rejectMemoryCandidate(candidate), '駁回失敗')) return; memoryReviewState.feedback = `已駁回「${candidate.name}」。`; memoryReviewState.feedbackTone = 'success'; memoryReviewState.explicitKeys.delete(candidate.key); memoryReviewState.expandedKeys.delete(candidate.key); await renderApp(); return; }
  }
  if (route.module === 'settings' && route.page === 'data') { const action = target.closest<HTMLButtonElement>('[data-settings-action]')?.dataset.settingsAction; if (action === 'export-memory-backup') { const payload = await exportMemories(); const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `施工日報-記憶備份-${payload.exportedAt.slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url); appState.memoryBackupFeedback = '已下載記憶備份。'; await renderApp(); return; } if (action === 'copy-debug') { await navigator.clipboard.writeText(JSON.stringify(appState.settingsDebug, null, 2)); return; } if (action === 'clear-debug' && await confirmAction('確定清除偵錯紀錄？')) { await clearDebugLogs(); await renderApp(); return; } }
  // The settings action dispatcher intentionally shares one branch across heterogeneous sections.
  if (route.module === 'daily' && route.page === 'settings' && target.closest('[data-settings-action="add"]')) {
    settingsState.adding = true;
    settingsState.editingId = null;
    settingsState.editingKind = null;
    settingsState.dirty = false;
    await renderApp();
    return;
  }
  if (route.module === 'daily' && route.page === 'settings') { const actionButton = target.closest<HTMLButtonElement>('[data-settings-action]'); if (actionButton) { const action = actionButton.dataset.settingsAction!; const id = actionButton.dataset.id!; const kind = actionButton.dataset.settingsKind as 'sites' | 'trades' | 'vendors' | 'tasks' | 'locations' | undefined; if (action === 'export-memory-backup') { const payload = await exportMemories(); const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `施工日報-記憶備份-${payload.exportedAt.slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url); appState.memoryBackupFeedback = '已下載記憶備份。'; await renderApp(); return; } if (action === 'delete-template') { if (!await confirmAction(`確定刪除模板「${actionButton.dataset.name ?? ''}」？`)) return; await deleteTemplate(id); await persistActiveMemoryPartition(); settingsState.editingId = null; await renderApp(); return; } if (action === 'edit-task' || action === 'edit-vendor' || action === 'edit') { settingsState.editingId = id; settingsState.editingKind = action === 'edit-task' ? 'tasks' : action === 'edit-vendor' ? 'vendors' : null; settingsState.adding = false; } else if (action === 'cancel') { settingsState.editingId = null; settingsState.editingKind = null; settingsState.adding = false; settingsState.dirty = false; } else if (action === 'confirm' && kind) await confirmMemory(kind as 'vendors' | 'tasks' | 'locations', id); else if (action === 'delete' && kind) { if (!await confirmAction(`確定刪除「${actionButton.dataset.name ?? ''}」？\n\n此操作將影響設定記憶與目前草稿中的相關內容；既有日報快照與已複製文字不受影響。`)) return; const savedDraft = await deleteMemory(kind, id); if (savedDraft) appState.daily.mergeRemote(savedDraft); settingsState.editingId = null; settingsState.editingKind = null; if (kind === 'trades' && settingsState.selectedTradeTypeId === id) { settingsState.selectedTradeTypeId = null; } } else if (action === 'copy-debug') await navigator.clipboard.writeText(JSON.stringify(appState.settingsDebug, null, 2)); else if (action === 'clear-debug') { if (await confirmAction('確定清除偵錯紀錄？')) await clearDebugLogs(); } await renderApp(); return; } }
});
