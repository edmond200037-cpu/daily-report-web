import { describe, expect, it, vi } from 'vitest';
import type { MasterDetailSheetProps } from '../../src/app/react-master-detail-sheet';
import { settingsMarkup, appState } from './helpers/react-settings';
import { TradeSettings } from '../../src/app/react-settings-trades';

const calls = vi.hoisted(() => ({ sheets: [] as MasterDetailSheetProps[], open: vi.fn(), save: vi.fn(async () => true), deleteChild: vi.fn(async () => true), deleteTrade: vi.fn(async () => true) }));
vi.mock('../../src/settings/settings-actions', () => ({ saveTradeSettings: calls.save, deleteTradeWithConfirm: calls.deleteTrade, deleteTradeChildWithConfirm: calls.deleteChild }));
vi.mock('../../src/app/react-master-detail-sheet', async (importOriginal) => ({ ...await importOriginal<typeof import('../../src/app/react-master-detail-sheet')>(), MasterDetailSheet: (props: MasterDetailSheetProps) => { calls.sheets.push(props); return props.trigger(calls.open); } }));

const render = (query = '') => {
  calls.sheets.length = 0;
  calls.open.mockClear();
  settingsMarkup(() => TradeSettings({ query }), () => {
    appState.accountActiveSiteId = null;
    appState.settingsTrades = [{ id: 'trade', name: '鋼筋' }] as never;
    appState.settingsAllTasks = [{ id: 'task', name: '綁紮', tradeTypeId: 'trade' }] as never;
    appState.settingsAllVendors = [{ id: 'vendor', name: '甲公司', tradeTypeId: 'trade' }] as never;
    appState.settingsAllJobTitles = [{ id: 'title', name: '板模工', tradeTypeId: 'trade' }] as never;
  });
  return calls.sheets[0];
};

describe('工種頁與共用 Sheet API 契約', () => {
  it('編輯及新增子項使用穩定父項識別，刪除傳入原值', async () => {
    const sheet = render();
    expect(sheet.groups.map(({ key, onAdd }) => [key, typeof onAdd])).toEqual([['tasks', 'function'], ['vendors', 'function'], ['job-titles', 'function']]);
    for (const [index, kind, id, name] of [[0, 'tasks', 'task', '綁紮'], [1, 'vendors', 'vendor', '甲公司'], [2, 'job-titles', 'title', '板模工']] as const) {
      await sheet.groups[index].onSave!('新值', id);
      expect(calls.save).toHaveBeenLastCalledWith('新值', kind, id, 'trade');
      await sheet.groups[index].onAdd!('新增值');
      expect(calls.save).toHaveBeenLastCalledWith('新增值', kind, undefined, 'trade');
      await sheet.groups[index].onDelete!(id);
      expect(calls.deleteChild).toHaveBeenLastCalledWith(kind, id, name);
    }
  });
  it('父項改名及刪除使用既有 API', async () => {
    const sheet = render();
    await sheet.onRename!('新工種');
    expect(calls.save).toHaveBeenLastCalledWith('新工種', 'trade', 'trade');
    await sheet.onDelete!();
    expect(calls.deleteTrade).toHaveBeenLastCalledWith('trade');
    expect(sheet.deleteLabel).toBe('刪除工種');
  });
  it.each([['綁紮', 'tasks', 'task'], ['甲公司', 'vendors', 'vendor'], ['板模工', 'job-titles', 'title'], ['鋼筋', null, null]])('搜尋 %s 直接開正確子頁或父項詳情', (query, groupKey, childId) => {
    const sheet = render(query);
    const trigger = sheet.trigger(calls.open) as { props: { onClick: () => void } };
    trigger.props.onClick();
    expect(calls.open).toHaveBeenLastCalledWith(groupKey ? { kind: 'child', groupKey, childId } : undefined);
  });
});
