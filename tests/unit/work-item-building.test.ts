import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { openDatabase } from '../../src/data/db.js';
import { createDailyDraft, createTrade, createWorkItem } from '../../src/domain/daily';
import { loadDailyDraft, saveDailyDraft, saveLocationMemory, listMemories, exportMemories, mergeMemoryBackup, saveMemory } from '../../src/data/daily-repository';
import { normalizeBuilding, applyLocationMemory } from '../../src/daily/floor';
import { formatDailyReport } from '../../src/daily/daily-formatter';
import { previewTradeEntry } from '../../src/daily/entry-preview';
import { carryForwardTrades } from '../../src/daily/carry-forward';
import { clearWorkItemDetails } from '../../src/daily/work-input';
import { snapshotDetails } from '../../src/daily/work-detail-undo';
import { buildFieldMutations } from '../../src/sync/field-mutations';
import { assertRenderablePayload } from '../../src/sync/payload-safety';

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.unstubAllGlobals(); });
const draft = () => {
  const report = createDailyDraft(); const trade = createTrade('鋼筋', '甲', 0); const work = createWorkItem(0);
  Object.assign(work, { buildingRaw: 'A', locationTextSnapshot: '北側', taskTextSnapshot: '綁鋼筋' });
  trade.workerCount = '2'; trade.status = 'complete'; trade.workItems.push(work); report.tradeSections.push(trade);
  return report;
};

describe('工項棟號', () => {
  it.each([[' A棟 ', 'A'], [' 2 ', '2'], ['棟', ''], ['', '']])('正規化 %s 為 %s', (value, expected) => {
    expect(normalizeBuilding(value)).toBe(expected);
  });
  it('有無樓層均輸出棟號，預覽沿用同一 formatter', () => {
    const report = draft(); const work = report.tradeSections[0].workItems[0];
    expect(formatDailyReport(report)).toContain('A棟北側綁鋼筋');
    Object.assign(work, { startFloorRaw: '3FL', endFloorRaw: '5FL', note: '夜間' });
    expect(formatDailyReport(report)).toContain('A棟3FL～5FL北側綁鋼筋（夜間）');
    expect(previewTradeEntry(report, report.tradeSections[0].id)).toContain('A棟3FL～5FL北側綁鋼筋');
  });
  it('舊草稿載入補空字串，儲存去除尾端棟字', async () => {
    const report = draft(); delete (report.tradeSections[0].workItems[0] as Partial<ReturnType<typeof createWorkItem>>).buildingRaw;
    const database = await openDatabase();
    await new Promise<void>((resolve, reject) => { const tx = database.transaction('live_report_draft', 'readwrite'); tx.objectStore('live_report_draft').put(report); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
    database.close();
    expect((await loadDailyDraft())?.tradeSections[0].workItems[0].buildingRaw).toBe('');
    report.tradeSections[0].workItems[0].buildingRaw = ' A棟 ';
    await saveDailyDraft(report);
    expect((await loadDailyDraft())?.tradeSections[0].workItems[0].buildingRaw).toBe('A');
  });
  it('沿用昨日與清空復原快照均保留棟欄位', () => {
    const report = draft(); const source = report.tradeSections[0].workItems[0];
    const carried = carryForwardTrades(report)[0].workItems[0];
    expect(carried.buildingRaw).toBe('A'); expect(carried.id).not.toBe(source.id);
    const before = snapshotDetails(source); clearWorkItemDetails(source); expect(source.buildingRaw).toBe('');
    Object.assign(source, before); expect(source.buildingRaw).toBe('A');
  });
  it('欄位 mutation 包含棟號，遠端非文字值會拒絕', () => {
    const before = draft(); const after = structuredClone(before); after.tradeSections[0].workItems[0].buildingRaw = '2';
    expect(buildFieldMutations('daily', before as never, after as never)).toContainEqual({ op: 'set', collection: 'workItems', parentId: before.tradeSections[0].id, id: before.tradeSections[0].workItems[0].id, field: 'buildingRaw', value: '2' });
    expect(() => assertRenderablePayload({ buildingRaw: 2 })).toThrow('buildingRaw');
  });
});

describe('位置記憶棟號', () => {
  it('棟號與樓層獨立套用，只填空白且不覆蓋', () => {
    const memory = { id: 'east', name: '北側', buildingRaw: ' A棟 ', startFloorRaw: '3FL', endFloorRaw: '5FL' };
    const work = createWorkItem(0); work.startFloorRaw = '8FL'; applyLocationMemory(work, memory);
    expect(work).toMatchObject({ buildingRaw: 'A', startFloorRaw: '8FL', endFloorRaw: '' });
    work.buildingRaw = 'B'; work.startFloorRaw = ''; applyLocationMemory(work, memory);
    expect(work).toMatchObject({ buildingRaw: 'B', startFloorRaw: '3FL', endFloorRaw: '5FL' });
  });
  it('手動存檔、改名與備份保留正規化棟號，舊備份仍可匯入', async () => {
    await saveLocationMemory('北側', '3', '5', undefined, ' A棟 ');
    const row = (await listMemories('locations'))[0];
    expect(row.buildingRaw).toBe('A');
    await saveMemory('locations', '東北側', undefined, row.id);
    const backup = await exportMemories();
    expect(backup.data.location_memories[0]).toMatchObject({ buildingRaw: 'A' });
    vi.stubGlobal('indexedDB', new IDBFactory()); await mergeMemoryBackup(backup);
    expect((await listMemories('locations'))[0].buildingRaw).toBe('A');
    delete (backup.data.location_memories[0] as { buildingRaw?: string }).buildingRaw;
    vi.stubGlobal('indexedDB', new IDBFactory()); await mergeMemoryBackup(backup);
    const legacy = (await listMemories('locations'))[0];
    expect(legacy.buildingRaw).toBeUndefined(); const work = createWorkItem(0); applyLocationMemory(work, legacy); expect(work.buildingRaw).toBe('');
  });
});
