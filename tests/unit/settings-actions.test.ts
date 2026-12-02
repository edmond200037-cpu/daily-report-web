import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const order: string[] = [];
  const call = (name: string) => vi.fn(async (..._args: unknown[]) => { order.push(name); });
  const report = { tradeSections: [{ tradeTypeId: 'trade' }], contacts: [{ tradeTypeId: 'trade' }] };
  return {
    order, report,
    repository: { listMemories: vi.fn(), deleteMemory: vi.fn(), saveMemory: call('saveMemory'), saveLocationMemory: call('saveLocationMemory'), saveTemplate: call('saveTemplate'), loadDailyDraft: vi.fn(), createMaterialType: call('createMaterialType'), createMaterialMemoryItem: call('createMaterialMemoryItem'), renameMaterialType: vi.fn(), updateMaterialMemoryItem: vi.fn(), rejectMaterialMemoryItem: vi.fn() },
    persist: call('persist'), render: call('render'), refresh: call('refresh'), confirm: vi.fn(), alert: vi.fn(),
    app: { daily: { report, mergeRemote: vi.fn() }, settingsTrades: [{ id: 'trade', name: '鋼筋' }], settingsMaterialMemory: [{ id: 'item', value: '水泥' }] },
    settings: { activeSection: 'sites', editingId: null as string | null, adding: false, dirty: false, selectedTradeTypeId: null as string | null, editingKind: null as string | null, editingMaterialItemId: null as string | null },
  };
});
vi.mock('../../src/data/daily-repository', () => mocks.repository);
vi.mock('../../src/data/memory-partition', () => ({ persistActiveMemoryPartition: mocks.persist }));
vi.mock('../../src/main', () => ({ renderApp: mocks.render }));
vi.mock('../../src/app/react-confirm', () => ({ confirmAction: mocks.confirm }));
vi.mock('../../src/app/state', () => ({ appState: mocks.app, settingsState: mocks.settings }));
vi.mock('../../src/app/shell', () => ({ normalizeSearch: (name: string) => name.trim().toLowerCase() }));
vi.mock('../../src/settings/views/settings-view', () => ({ refreshSettings: mocks.refresh }));

import { addMaterialMemoryItemSettings, deleteTradeChildWithConfirm, deleteTradeWithConfirm, rejectMaterialItemWithConfirm, saveMaterialMemoryItem, saveMaterialTypeSettings, saveSettingsForm, saveTradeSettings } from '../../src/settings/settings-actions';

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.order.length = 0;
  Object.assign(mocks.settings, { activeSection: 'sites', editingId: null, adding: false, dirty: false, selectedTradeTypeId: null, editingKind: null, editingMaterialItemId: null });
  mocks.app.daily.report = mocks.report;
  mocks.confirm.mockResolvedValue(true);
  mocks.repository.listMemories.mockResolvedValue([]);
  mocks.repository.deleteMemory.mockResolvedValue(mocks.report);
  mocks.repository.loadDailyDraft.mockImplementation(async () => { mocks.order.push('load'); return mocks.report; });
  mocks.app.daily.mergeRemote.mockImplementation(() => { mocks.order.push('merge'); });
  mocks.repository.saveMemory.mockImplementation(async () => { mocks.order.push('saveMemory'); });
  mocks.repository.renameMaterialType.mockImplementation(async () => { mocks.order.push('rename'); return mocks.report; });
  mocks.repository.updateMaterialMemoryItem.mockImplementation(async () => { mocks.order.push('update'); return mocks.report; });
  mocks.repository.rejectMaterialMemoryItem.mockResolvedValue(mocks.report);
  vi.stubGlobal('alert', mocks.alert);
});

describe('設定動作抽離維持既有行為', () => {
  it('新增材料子項依序保存、同步分區、刷新並重繪，不變更草稿', async () => {
    expect(await addMaterialMemoryItemSettings('type', 'supplier', '甲公司')).toBe(true);
    expect(mocks.repository.createMaterialMemoryItem).toHaveBeenCalledWith('type', 'supplier', '甲公司');
    expect(mocks.order).toEqual(['createMaterialMemoryItem', 'persist', 'refresh', 'render']);
    expect(mocks.app.daily.report).toBe(mocks.report);
    expect(mocks.app.daily.mergeRemote).not.toHaveBeenCalled();
  });
  it('新增材料子項失敗回傳 false 並保留原始錯誤', async () => {
    mocks.repository.createMaterialMemoryItem.mockRejectedValueOnce(new Error('找不到材料類型。'));
    expect(await addMaterialMemoryItemSettings('missing', 'unit', '包')).toBe(false);
    expect(mocks.alert).toHaveBeenCalledWith('找不到材料類型。');
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.render).not.toHaveBeenCalled();
  });
  it('新增材料子項的分區保存失敗也回報錯誤，不刷新', async () => {
    mocks.persist.mockRejectedValueOnce(new Error('分區保存失敗。'));
    expect(await addMaterialMemoryItemSettings('type', 'unit', '包')).toBe(false);
    expect(mocks.alert).toHaveBeenCalledWith('分區保存失敗。');
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.render).not.toHaveBeenCalled();
  });
  it('子工項與廠商刪除保留原確認文字及草稿合併流程', async () => {
    for (const kind of ['tasks', 'vendors'] as const) {
      mocks.order.length = 0;
      expect(await deleteTradeChildWithConfirm(kind, 'child', '綁紮')).toBe(true);
      expect(mocks.confirm).toHaveBeenLastCalledWith('確定刪除「綁紮」？\n\n此操作將影響設定記憶與目前草稿中的相關內容；既有日報快照與已複製文字不受影響。');
      expect(mocks.repository.deleteMemory).toHaveBeenLastCalledWith(kind, 'child');
      expect(mocks.order).toEqual(['merge', 'render']);
      expect(mocks.settings.editingId).toBeNull();
    }
  });
  it('取消子項刪除不改草稿、不保存、不清理編輯', async () => {
    mocks.settings.editingId = 'child';
    mocks.confirm.mockResolvedValueOnce(false);
    expect(await deleteTradeChildWithConfirm('vendors', 'child', '甲公司')).toBe(false);
    expect(mocks.repository.deleteMemory).not.toHaveBeenCalled();
    expect(mocks.order).toEqual([]);
    expect(mocks.settings.editingId).toBe('child');
  });
  it('直接儲存工項與廠商不需先改全域編輯狀態，保存順序不變', async () => {
    for (const kind of ['tasks', 'vendors'] as const) {
      mocks.order.length = 0;
      await saveTradeSettings('綁紮', kind, 'child', 'trade');
      expect(mocks.repository.saveMemory).toHaveBeenLastCalledWith(kind, '綁紮', 'trade', 'child');
      expect(mocks.order).toEqual(['saveMemory', 'load', 'merge', 'persist', 'render']);
    }
  });
  it('新增工種後維持既有正規化查找及選取', async () => {
    mocks.repository.listMemories.mockResolvedValue([{ id: 'new', normalizedName: 'abc' }]);
    await saveTradeSettings('ABC', 'trade');
    expect(mocks.repository.saveMemory).toHaveBeenCalledWith('trades', 'ABC', undefined, undefined);
    expect(mocks.repository.listMemories).toHaveBeenCalledWith('trades', undefined, 'all');
    expect(mocks.settings.selectedTradeTypeId).toBe('new');
  });
  it('材料類型新增與改名沿用同一保存流程', async () => {
    await saveMaterialTypeSettings('水泥');
    expect(mocks.repository.createMaterialType).toHaveBeenCalledWith('水泥');
    mocks.order.length = 0;
    await saveMaterialTypeSettings('混凝土', 'type');
    expect(mocks.repository.renameMaterialType).toHaveBeenCalledWith(mocks.report, 'type', '混凝土');
    expect(mocks.order).toEqual(['rename', 'load', 'merge', 'persist', 'render']);
  });
  it('舊表單維持以 settingsState 判斷編輯目標及成功後清理', async () => {
    Object.assign(mocks.settings, { activeSection: 'trade-tasks', editingKind: 'trade', editingId: 'trade', adding: true, dirty: true });
    const values = new FormData(); values.set('name', '改名');
    await saveSettingsForm(values, 'edit');
    expect(mocks.repository.saveMemory).toHaveBeenCalledWith('trades', '改名', undefined, 'trade');
    expect(mocks.settings).toMatchObject({ adding: false, dirty: false, editingId: null, editingKind: null });
  });
  it('儲存錯誤保持原訊息，不執行後續保存', async () => {
    mocks.repository.saveMemory.mockRejectedValueOnce(new Error('原始錯誤'));
    expect(await saveTradeSettings('鋼筋', 'trade')).toBe(false);
    expect(mocks.alert).toHaveBeenCalledWith('原始錯誤');
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.render).not.toHaveBeenCalled();
  });
  it('工種兩段確認文字及取消行為不變', async () => {
    mocks.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await deleteTradeWithConfirm('trade')).toBe(false);
    expect(mocks.confirm.mock.calls.map(([text]) => text)).toEqual([
      '刪除工種「鋼筋」？\n\n將刪除主檔：0 個廠商、0 個工項\n目前草稿：1 筆工程、1 筆聯絡事項\n定稿不會變更。',
      '再次確認：確定刪除工種及上述目前草稿關聯資料？',
    ]);
    expect(mocks.repository.deleteMemory).not.toHaveBeenCalled();
    expect(mocks.render).not.toHaveBeenCalled();
  });
  it('材料子項儲存保持 persist、refresh、render 順序', async () => {
    expect(await saveMaterialMemoryItem('item', '砂漿')).toBe(true);
    expect(mocks.repository.updateMaterialMemoryItem).toHaveBeenCalledWith(mocks.report, 'item', '砂漿');
    expect(mocks.order).toEqual(['update', 'persist', 'refresh', 'render']);
  });
  it('材料子項刪除保留確認文字，取消時不刷新或重繪', async () => {
    mocks.confirm.mockResolvedValueOnce(false);
    expect(await rejectMaterialItemWithConfirm('item')).toBe(false);
    expect(mocks.confirm).toHaveBeenCalledWith('刪除「水泥」？\n\n目前草稿中使用此值的進料欄位會被清空；既有定稿不受影響。');
    expect(mocks.repository.rejectMaterialMemoryItem).not.toHaveBeenCalled();
    expect(mocks.order).toEqual([]);
  });
});
