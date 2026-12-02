import { describe, expect, it } from 'vitest';
import { searchMasterItems, type MasterSearchGroup } from '../../src/settings/master-search';

const parents = [
  { id: 'steel', name: '鋼筋', tasks: [{ id: 'tie', value: '綁紮' }], vendors: [{ id: 'abc', value: 'ABC　工程' }] },
  { id: 'paint', name: '油漆', tasks: [{ id: 'wall', value: '牆面粉刷' }], vendors: [] },
];
const groups: MasterSearchGroup<typeof parents[number], 'tasks' | 'vendors'>[] = [
  { key: 'tasks', label: '工項', items: (parent) => parent.tasks },
  { key: 'vendors', label: '廠商', items: (parent) => parent.vendors },
];

describe('主檔搜尋', () => {
  it('父項名稱也正規化重複空白與英文大小寫', () => {
    expect(searchMasterItems([{ id: 'main', name: 'Main   Site' }], [], ' main　site ').map((row) => row.parentId)).toEqual(['main']);
  });
  it('空字串只回父項列及子項總數', () => {
    expect(searchMasterItems(parents, groups, '').map((row) => row.kind === 'parent' ? { kind: row.kind, parentId: row.parentId, count: row.count, groupKey: row.groupKey, childId: row.childId } : row)).toEqual([
      { kind: 'parent', parentId: 'steel', count: 2, groupKey: null, childId: null },
      { kind: 'parent', parentId: 'paint', count: 1, groupKey: null, childId: null },
    ]);
  });
  it('空白與全形空白視同空查詢', () => {
    expect(searchMasterItems(parents, groups, '　 \t')).toEqual(searchMasterItems(parents, groups, ''));
  });
  it('全形空白、重複空白與大小寫沿用既有正規化', () => {
    expect(searchMasterItems(parents, groups, ' abc  工程　')).toMatchObject([
      { kind: 'child', parentId: 'steel', groupKey: 'vendors', childId: 'abc', value: 'ABC　工程', field: '廠商' },
    ]);
  });
  it('子項命中而父項不命中時仍回傳可直接定位的子項', () => {
    expect(searchMasterItems(parents, groups, '粉刷')).toMatchObject([
      { kind: 'child', parentId: 'paint', parentName: '油漆', groupKey: 'tasks', childId: 'wall', value: '牆面粉刷' },
    ]);
  });
  it('父項與子項各自比對，保持父項及群組順序', () => {
    const rows = searchMasterItems([{ id: 'p', name: '工程', tasks: [{ id: 't', value: '工程施作' }], vendors: [{ id: 'v', value: '工程行' }] }], groups, '工程');
    expect(rows.map((row) => [row.kind, row.childId])).toEqual([['parent', null], ['child', 't'], ['child', 'v']]);
    expect(searchMasterItems(parents, groups, '鋼筋').map((row) => row.kind)).toEqual(['parent']);
  });
  it('沒有資料或命中時回空陣列，且不改動來源', () => {
    const before = structuredClone(parents);
    expect(searchMasterItems([], groups, '')).toEqual([]);
    expect(searchMasterItems(parents, groups, '不存在')).toEqual([]);
    expect(parents).toEqual(before);
  });
});
