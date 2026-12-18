import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { get, list, openDatabase, put } from '../../src/data/db.js';
import { createMaterialEntry } from '../../src/domain/daily';
import { createMaterialMemoryItem, createMaterialType, linkLegacyMaterialTypes, exportMemories, listMaterialMemory, listMaterialTypes, type MaterialMemoryField } from '../../src/data/daily-repository';
import { persistActiveMemoryPartition } from '../../src/data/memory-partition';
import { selectActiveSharedSite } from '../../src/data/local/shared-context';
import type { SyncOperation } from '../../src/sync/types';
import type { MemoryEntryPayload } from '../../src/sync/memory-entries';

const context = vi.hoisted(() => ({ scope: null as { userId: string; siteId: string } | null }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => context.scope }));

beforeEach(() => {
  context.scope = null;
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

async function seedType(): Promise<string> {
  (await openDatabase()).close();
  await createMaterialType('測試材料');
  return (await listMaterialTypes()).find((row) => row.name === '測試材料')!.id;
}

it('兩個分頁同時補連舊進料時只建一筆，保留候選狀態與設定頁的重名提醒', async () => {
  const id = await seedType();
  await put('material_types', { ...await get('material_types', id), status: 'candidate' });
  const entries = ['測試材料', ' 水泥 A ', '水泥　a', ''].map((materialTypeSnapshot, i) =>
    ({ ...createMaterialEntry(i), materialTypeSnapshot }));
  const second = structuredClone(entries);
  await Promise.all([linkLegacyMaterialTypes(entries), linkLegacyMaterialTypes(second)]);
  expect(entries).toEqual(second);
  expect(entries[0].materialTypeId).toBe(id);
  expect(entries[1].materialTypeId).toBeTruthy();
  expect(entries[2].materialTypeId).toBe(entries[1].materialTypeId);
  expect(entries[3].materialTypeId).toBeNull();
  expect(await listMaterialTypes('candidate')).toMatchObject([{ id }]);
  expect(await listMaterialTypes()).toMatchObject([{ id: entries[1].materialTypeId }]);
  expect(await linkLegacyMaterialTypes(entries)).toBe(false);
  await expect(createMaterialType('水泥 a')).rejects.toThrow('已存在');
});

describe('設定手動新增材料記憶', () => {
  it.each(['itemName', 'specification', 'supplier', 'unit'] as const)('%s 新增後為正式主檔，不累計使用次數', async (field) => {
    const typeId = await seedType();
    await createMaterialMemoryItem(typeId, field, '  ABC　  測試  ');
    expect(await listMaterialMemory()).toMatchObject([{ materialTypeId: typeId, fieldType: field, value: 'ABC 測試', normalizedValue: 'abc 測試', status: 'confirmed', usageCount: 0, finalizedUsageCount: 0 }]);
    expect(await list('memory_application_events')).toEqual([]);
  });

  it('正規化後重複值不新增、不重寫正式值，同值可屬於不同欄位或類型', async () => {
    const typeId = await seedType();
    await createMaterialMemoryItem(typeId, 'unit', 'ABC 測試');
    const original = (await listMaterialMemory())[0];
    await createMaterialMemoryItem(typeId, 'unit', ' abc　 測試 ');
    expect(await listMaterialMemory()).toEqual([original]);
    await createMaterialMemoryItem(typeId, 'supplier', 'ABC 測試');
    await createMaterialType('另一類型');
    const other = (await listMaterialTypes()).find((row) => row.name === '另一類型')!;
    await createMaterialMemoryItem(other.id, 'unit', 'ABC 測試');
    expect(await listMaterialMemory()).toHaveLength(3);
  });

  it('候選同值依完整人工審核效果確認父子，保留 ID、內容與計次', async () => {
    const typeId = await seedType();
    const type = await get('material_types', typeId);
    await put('material_types', { ...type, status: 'candidate' });
    const candidate = { id: 'candidate', materialTypeId: typeId, fieldType: 'unit', value: 'ABC 測試', normalizedValue: 'abc 測試', usageCount: 2, finalizedUsageCount: 1, lastUsedAt: 'used', createdAt: 'created', updatedAt: 'old', status: 'candidate' };
    await put('material_memory_items', candidate);
    await createMaterialMemoryItem(typeId, 'unit', ' abc　測試 ');
    const rows = await listMaterialMemory('all');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ...candidate, status: 'confirmed', manuallyConfirmed: true, updatedAt: expect.any(String) });
    expect(rows[0].updatedAt).not.toBe('old');
    expect(await get('material_types', typeId)).toMatchObject({ ...type, status: 'confirmed', manuallyConfirmed: true, updatedAt: expect.any(String) });
    expect(await list('memory_application_events')).toEqual([]);
  });

  it('新增子項時也一併確認候選父類型，沿用原 ID 與使用歷史', async () => {
    const typeId = await seedType();
    const type = { ...await get('material_types', typeId), status: 'candidate', usageCount: 2, finalizedUsageCount: 1 };
    await put('material_types', type);
    await createMaterialMemoryItem(typeId, 'itemName', '測試品名');
    expect(await get('material_types', typeId)).toMatchObject({ ...type, status: 'confirmed', manuallyConfirmed: true, updatedAt: expect.any(String) });
    expect(await listMaterialMemory()).toMatchObject([{ materialTypeId: typeId, value: '測試品名', status: 'confirmed', usageCount: 0 }]);
  });

  it('拒絕不存在的類型、空白、超長與非法欄位，不留下記憶', async () => {
    const typeId = await seedType();
    await expect(createMaterialMemoryItem('missing', 'unit', '包')).rejects.toThrow('找不到材料類型。');
    await expect(createMaterialMemoryItem(typeId, 'unit', '　 ')).rejects.toThrow('請輸入名稱。');
    await expect(createMaterialMemoryItem(typeId, 'unit', '字'.repeat(51))).rejects.toThrow('名稱不可超過 50 字。');
    await expect(createMaterialMemoryItem(typeId, 'invalid' as MaterialMemoryField, '包')).rejects.toThrow('材料記憶欄位不正確。');
    expect(await listMaterialMemory('all')).toEqual([]);
    await createMaterialMemoryItem(typeId, 'unit', '字'.repeat(50));
    expect(await listMaterialMemory()).toHaveLength(1);
  });

  it('唯讀工地於寫入前拒絕新增及候選確認', async () => {
    const typeId = await seedType();
    await createMaterialMemoryItem(typeId, 'unit', '包');
    const item = (await listMaterialMemory())[0];
    await put('material_memory_items', { ...item, status: 'candidate' });
    context.scope = { userId: 'user', siteId: 'site' };
    await selectActiveSharedSite('user', 'site', 'viewer');
    await expect(createMaterialMemoryItem(typeId, 'unit', '噸')).rejects.toThrow('檢視者無法修改工地記憶。');
    await expect(createMaterialMemoryItem(typeId, 'unit', '包')).rejects.toThrow('檢視者無法修改工地記憶。');
    expect(await listMaterialMemory('all')).toEqual([{ ...item, status: 'candidate' }]);
    expect(await list('sync_outbox')).toEqual([]);
  });

  it('共用工地透過既有分區保存產生唯一操作、穩定項目 ID 與父層依賴，重複新增不再排隊', async () => {
    const typeId = await seedType();
    context.scope = { userId: 'user', siteId: 'site' };
    await selectActiveSharedSite('user', 'site', 'editor');
    await persistActiveMemoryPartition();
    await createMaterialMemoryItem(typeId, 'unit', '包');
    await persistActiveMemoryPartition();
    const item = (await listMaterialMemory())[0];
    const queue = await list('sync_outbox') as SyncOperation[];
    const operation = queue.find((row) => row.entityId === item.id)!;
    expect(operation).toMatchObject({ ...context.scope, entity: 'memory-entry', entityId: item.id, baseRevision: 0, status: 'pending', dependsOnEntityIds: [typeId] });
    expect(operation.id).toBeTruthy();
    expect(operation.mutationId).toBeTruthy();
    expect(new Set(queue.map((row) => row.mutationId)).size).toBe(queue.length);
    expect(operation.payload).toMatchObject({ kind: 'material-item', id: item.id, parent_id: typeId, normalized_name: 'unit:包', status: 'confirmed', usage_count: 0 });
    expect((operation.payload as MemoryEntryPayload).learning_key).toBeUndefined();
    await createMaterialMemoryItem(typeId, 'unit', ' 包 ');
    expect(await persistActiveMemoryPartition()).toBe(false);
    expect(await list('sync_outbox')).toEqual(queue);
  });

  it('備份仍為 memories@2 且只包含可重用主檔，草稿定稿不變', async () => {
    const typeId = await seedType();
    const draft = { id: 'current', content: '原始草稿' };
    const snapshot = { id: 'snapshot', outputText: '既有定稿' };
    await put('live_report_draft', draft);
    await put('daily_reports', snapshot);
    await createMaterialMemoryItem(typeId, 'unit', '包');
    const backup = await exportMemories();
    expect(backup).toMatchObject({ schemaVersion: 2, exportType: 'memories' });
    expect(Object.keys(backup).sort()).toEqual(['appVersion', 'data', 'exportType', 'exportedAt', 'schemaVersion']);
    expect(Object.keys(backup.data).sort()).toEqual(['app_settings', 'location_memories', 'material_memory_items', 'material_types', 'sites', 'trade_job_titles', 'trade_tasks', 'trade_types', 'trade_vendors']);
    expect(backup.data.material_memory_items).toMatchObject([{ value: '包', status: 'confirmed' }]);
    expect(await get('live_report_draft', 'current')).toEqual(draft);
    expect(await get('daily_reports', 'snapshot')).toEqual(snapshot);
  });
});
