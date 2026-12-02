import { describe, expect, it } from 'vitest';
import { searchTradeManagement } from '../../src/settings/trade-management';
import { searchMasterItems } from '../../src/settings/master-search';
import type { NamedMemory } from '../../src/data/daily-repository';
const row = (id: string, name: string, tradeTypeId?: string): NamedMemory => ({ id, name, normalizedName: name.trim().toLowerCase(), usageCount: 0, finalizedUsageCount: 0, lastUsedAt: null, createdAt: '', updatedAt: '', status: 'confirmed', tradeTypeId });
describe('工種管理搜尋', () => {
  const trades = [row('t1', '土方工程'), row('t2', '連續壁工程')]; const tasks = [row('w1', '開挖作業', 't1'), row('w2', '導牆施作', 't2')];
  it('以工種或子工項命中父工種，並正規化空白與英文大小寫', () => { expect(searchTradeManagement(trades, tasks, ' 導牆 ').map((item) => item.trade.id)).toEqual(['t2']); expect(searchTradeManagement([row('t3', 'Main   Site')], [], 'main site')).toHaveLength(1); });
  it('空搜尋保留全部工種', () => expect(searchTradeManagement(trades, tasks, '').map((item) => item.trade.id)).toEqual(['t1', 't2']));
  const vendors = [row('v1', 'Main   Vendor', 't1'), row('v2', '乙公司', 't2')];
  const groups = ([['tasks', '工項', tasks], ['vendors', '廠商', vendors]] as const).map(([key, label, children]) => ({ key, label, items: (parent: NamedMemory) => children.filter((child) => child.tradeTypeId === parent.id).map((child) => ({ id: child.id, value: child.name })) }));
  it('新頁面搜尋廠商包含正規化、穩定父項及直達編輯識別', () => {
    expect(searchMasterItems(trades, groups, ' main　 vendor ')).toEqual([expect.objectContaining({ kind: 'child', parentId: 't1', groupKey: 'vendors', childId: 'v1', field: '廠商', value: 'Main   Vendor' })]);
  });
  it('新頁面搜尋工項平鋪，空查詢只回傳工種並計入廠商數量', () => {
    expect(searchMasterItems(trades, groups, '導牆')).toEqual([expect.objectContaining({ kind: 'child', parentId: 't2', groupKey: 'tasks', childId: 'w2' })]);
    expect(searchMasterItems(trades, groups, '').map(({ kind, parentId }) => [kind, parentId])).toEqual([['parent', 't1'], ['parent', 't2']]);
    expect(searchMasterItems(trades, groups, '')[0]).toHaveProperty('count', 2);
  });
});
