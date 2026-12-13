import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { get, list, put, withTransaction } from '../../src/data/db.js';
import { persistActiveMemoryPartition, restoreActiveMemoryPartition } from '../../src/data/memory-partition';
import { persistActiveWaterPartition, restoreActiveWaterPartition, commitActiveWaterPartition } from '../../src/data/water-partition';
import { createDailyDraft } from '../../src/domain/daily';
import { loadDailyDraft, saveDailyDraft } from '../../src/data/daily-repository';
import { loadActiveSharedScope } from '../../src/sync/context';
import { buildSyncOperation, markOperationSending } from '../../src/sync/outbox';

vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: vi.fn() }));
const scope = { userId: 'u', siteId: 's' };
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.mocked(loadActiveSharedScope).mockResolvedValue(scope);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('分區識別讀取出錯時，不得拿本機當作共用工地', async () => {
  await put('sites', { id: 'shared' });
  await put('water_level_points', { id: 'shared' });
  vi.mocked(loadActiveSharedScope).mockRejectedValue(new Error('無法辨識工地'));
  for (const action of [persistActiveMemoryPartition, restoreActiveMemoryPartition, persistActiveWaterPartition, restoreActiveWaterPartition, loadDailyDraft]) {
    await expect(action()).rejects.toThrow('無法辨識工地');
  }
  expect(await list('memory_partitions')).toEqual([]);
  expect(await list('water_partitions')).toEqual([]);
  expect(await list('sites')).toEqual([{ id: 'shared' }]);
  expect(await list('water_level_points')).toEqual([{ id: 'shared' }]);
});

it('本機沒有分區時不顯示上一個共用工地的草稿', async () => {
  vi.mocked(loadActiveSharedScope).mockResolvedValue(null);
  await put('live_report_draft', { id: 'current', shared: scope });
  expect(await loadDailyDraft()).toBeUndefined();
});

it('寫入一半發生程式例外，交易必須回復', async () => {
  await expect(withTransaction(['sites'], async (tx) => {
    tx.objectStore('sites').put({ id: 'partial' });
    throw new Error('中斷');
  })).rejects.toThrow('中斷');
  expect(await list('sites')).toEqual([]);
});

it('水位與待送操作同時回復，不得只留下量測', async () => {
  const original = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof original>) {
    if (this.name === 'sync_outbox') throw new Error('待送寫入失敗');
    return original.apply(this, args);
  });
  await expect(commitActiveWaterPartition((payload) => { payload.points.push({ id: 'p', name: '井1' }); })).rejects.toThrow('待送寫入失敗');
  for (const name of ['water_level_points', 'water_partitions', 'sync_outbox']) expect(await list(name)).toEqual([]);
});

it('同一筆操作只允許一個送出者，已刪除或衝突的操作不可復活', async () => {
  const item = buildSyncOperation({ ...scope, entity: 'daily-patch', entityId: 'r', baseRevision: 1, payload: {} });
  const claim = () => markOperationSending(item, new Set(), true);
  expect(await claim()).toBeUndefined();
  await put('sync_outbox', { ...item, status: 'conflict' });
  expect(await claim()).toBeUndefined();
  await put('sync_outbox', item);
  expect((await Promise.all([claim(), claim()])).filter(Boolean)).toHaveLength(1);
  expect(await get('sync_outbox', item.id)).toMatchObject({ status: 'sending', mutationId: item.mutationId });
});

it('日報的待送操作無法建立時，不可單獨覆寫草稿與日期分區', async () => {
  const original = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof original>) {
    if (this.name === 'sync_outbox') throw new Error('待送寫入失敗');
    return original.apply(this, args);
  });
  await expect(saveDailyDraft(createDailyDraft(null, '測試'))).rejects.toThrow('待送寫入失敗');
  for (const name of ['live_report_draft', 'draft_partitions', 'sync_outbox']) expect(await list(name)).toEqual([]);
});
