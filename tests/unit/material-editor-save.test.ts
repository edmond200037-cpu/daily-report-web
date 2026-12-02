import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { get } from '../../src/data/db.js';
import { saveMaterialEntry } from '../../src/data/daily-repository';
import { createDailyDraft, createMaterialEntry, createTrade } from '../../src/domain/daily';

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('新進料連接儲存', () => {
  it('新增與連接在同一筆儲存完成，同一工種可以連接多筆進料', async () => {
    const report = createDailyDraft('2026-12-01');
    const trade = createTrade('鋼筋', '甲', 0);
    report.tradeSections.push(trade);
    const entry = {
      ...createMaterialEntry(0, 'independent'), id: '', connectedTradeSectionId: trade.id,
      materialTypeSnapshot: '鋼筋', itemName: 'D13', quantity: '15', unit: '噸', supplierNameSnapshot: '甲',
    };
    const first = await saveMaterialEntry(report, entry);
    expect(report.standaloneMaterialEntries).toEqual([]);
    expect(first.report.standaloneMaterialEntries[0]).toMatchObject({ connectedTradeSectionId: trade.id, entryType: 'independent', itemName: 'D13' });
    const second = await saveMaterialEntry(first.report, { ...entry, itemName: 'D16', quantity: '8' });
    const stored = await get('live_report_draft', 'current');
    expect(stored.standaloneMaterialEntries).toHaveLength(2);
    expect(stored.standaloneMaterialEntries.map((row: typeof entry) => row.connectedTradeSectionId)).toEqual([trade.id, trade.id]);
    expect(second.report.standaloneMaterialEntries[0].id).not.toBe(second.report.standaloneMaterialEntries[1].id);
  });
});
