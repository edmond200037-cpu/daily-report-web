import { confirmAction } from '../app/react-confirm';
import { listMemories, deleteMemory, saveMemory, saveLocationMemory, saveTemplate, loadDailyDraft, createMaterialType, renameMaterialType, updateMaterialMemoryItem, rejectMaterialMemoryItem } from '../data/daily-repository';
import { persistActiveMemoryPartition } from '../data/memory-partition';
import { renderApp } from '../main';
import { appState, settingsState } from '../app/state';
import { normalizeSearch } from '../app/shell';
import { refreshSettings } from './views/settings-view';

// Outcome metadata lets the Sheet retain its editor on cancellation/failure.
// Legacy delegates ignore it; confirmations, errors and side effects remain unchanged.

export async function deleteTradeWithConfirm(id: string): Promise<boolean> { const trade = appState.settingsTrades.find((item) => item.id === id); if (!trade) return false; const [vendors, tasks] = await Promise.all([listMemories('vendors', id), listMemories('tasks', id)]); const sections = appState.daily.report.tradeSections.filter((item) => item.tradeTypeId === id).length; const contacts = appState.daily.report.contacts.filter((item) => item.tradeTypeId === id).length; if (!await confirmAction(`刪除工種「${trade.name}」？\n\n將刪除主檔：${vendors.length} 個廠商、${tasks.length} 個工項\n目前草稿：${sections} 筆工程、${contacts} 筆聯絡事項\n定稿不會變更。`)) return false; if (!await confirmAction('再次確認：確定刪除工種及上述目前草稿關聯資料？')) return false; const next = await deleteMemory('trades', id); if (next) appState.daily.report = next; if (settingsState.selectedTradeTypeId === id) settingsState.selectedTradeTypeId = null; settingsState.editingId = null; settingsState.editingKind = null; await renderApp(); return true; }

export async function rejectMaterialItemWithConfirm(id: string): Promise<boolean> { let succeeded = true; const row = appState.settingsMaterialMemory.find((item) => item.id === id); if (!row || !await confirmAction(`刪除「${row.value}」？

目前草稿中使用此值的進料欄位會被清空；既有定稿不受影響。`)) return false; try { appState.daily.report = await rejectMaterialMemoryItem(appState.daily.report, id); await persistActiveMemoryPartition(); settingsState.editingMaterialItemId = null; } catch (error) { alert(error instanceof Error ? error.message : '刪除失敗。'); succeeded = false; } await refreshSettings(); await renderApp(); return succeeded; }

export async function saveMaterialMemoryItem(id: string, value: string): Promise<boolean> { try { appState.daily.report = await updateMaterialMemoryItem(appState.daily.report, id, value); await persistActiveMemoryPartition(); settingsState.editingMaterialItemId = null; await refreshSettings(); await renderApp(); return true; } catch (error) { alert(error instanceof Error ? error.message : '儲存失敗。'); return false; } }

export type SettingsSaveContext = Pick<typeof settingsState, 'activeSection' | 'editingKind' | 'editingId' | 'selectedTradeTypeId'>;

/** Shared submission path; preserves legacy state cleanup and persistence order. */
export async function saveSettingsForm(values: FormData, mode: string | undefined, context: SettingsSaveContext = settingsState): Promise<boolean> { try { const name = String(values.get('name') ?? ''); const section = context.activeSection; if (section === 'trade-tasks') { const kind = context.editingKind ?? 'trade'; const editId = mode === 'edit' ? context.editingId ?? undefined : undefined; if (kind === 'trade') await saveMemory('trades', name, undefined, editId); else await saveMemory(kind, name, context.selectedTradeTypeId ?? undefined, editId); if (kind === 'trade' && !editId) { const created = (await listMemories('trades', undefined, 'all')).find((item) => item.normalizedName === normalizeSearch(name)); settingsState.selectedTradeTypeId = created?.id ?? null; } } else if (section === 'materials') { if (mode === 'edit' && context.editingId) appState.daily.report = await renameMaterialType(appState.daily.report, context.editingId, name); else await createMaterialType(name); } else if (section === 'templates') await saveTemplate(name, mode === 'edit' ? context.editingId ?? undefined : undefined); else if (section === 'locations') { await saveLocationMemory(name, String(values.get('startFloor') ?? ''), String(values.get('endFloor') ?? ''), mode === 'edit' ? context.editingId ?? undefined : undefined); } else await saveMemory(section as 'sites', name, undefined, mode === 'edit' ? context.editingId ?? undefined : undefined); const savedDraft = await loadDailyDraft(); if (savedDraft) appState.daily.mergeRemote(savedDraft); await persistActiveMemoryPartition(); settingsState.adding = false; settingsState.editingId = null; settingsState.editingKind = null; settingsState.dirty = false; await renderApp(); return true; } catch (error) { alert(error instanceof Error ? error.message : '儲存設定失敗。'); return false; } }

/** Direct React caller: no need to write local editor state into settingsState. */
export async function saveTradeSettings(name: string, kind: 'trade' | 'tasks' | 'vendors', id?: string, tradeTypeId?: string): Promise<boolean> {
  const values = new FormData();
  values.set('name', name);
  return await saveSettingsForm(values, id ? 'edit' : 'add', { activeSection: 'trade-tasks', editingKind: kind, editingId: id ?? null, selectedTradeTypeId: tradeTypeId ?? null });
}

export async function saveMaterialTypeSettings(name: string, id?: string): Promise<boolean> {
  const values = new FormData();
  values.set('name', name);
  return await saveSettingsForm(values, id ? 'edit' : 'add', { activeSection: 'materials', editingKind: null, editingId: id ?? null, selectedTradeTypeId: null });
}
