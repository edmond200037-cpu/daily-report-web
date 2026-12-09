import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createDailyDraft, createMaterialEntry, createTrade, createWorkItem } from '../../src/domain/daily';
import { loadDailyDraftForDate, loadPreviousDailyDraft, saveDailyDraft } from '../../src/data/daily-repository';
import { list, put } from '../../src/data/db.js';
import { carryForwardTrades, possibleDuplicateTradeIds, prepareTodayDraft } from '../../src/daily/carry-forward';
import { createAutoDateRollover } from '../../src/daily/auto-date';
import type { SharedScope } from '../../src/domain/shared';

const context = vi.hoisted(() => ({ scope: null as SharedScope | null }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => context.scope }));
vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: { mode: 'local' } }));
beforeEach(() => { context.scope = null; vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const source = () => {
  const report = createDailyDraft('site', '工地', '2026-12-06');
  const trade = createTrade('泥作', '甲廠商', 0, 'trade-memory', 'vendor-memory');
  trade.workerCount = '5'; trade.safetyCardHolders = '3'; trade.status = 'complete';
  trade.workItems = [{ ...createWorkItem(0), taskId: 'task', taskTextSnapshot: '砌牆', locationId: 'location', locationTextSnapshot: 'A棟', startFloorRaw: '2F', startFloorNormalized: '2', endFloorRaw: '3F', endFloorNormalized: '3', note: '備註' }];
  trade.materialEntries = [createMaterialEntry(0)]; report.tradeSections = [trade];
  report.standaloneMaterialEntries = [createMaterialEntry(0)];
  return report;
};

describe('自動換日帶入', () => {
  it('以日期選最近的更早草稿，較晚更新的舊日與未來日不優先', async () => {
    await saveDailyDraft(source());
    await saveDailyDraft(createDailyDraft(null, '較舊', '2026-12-01'));
    await saveDailyDraft(createDailyDraft(null, '未來', '2026-12-12'));
    expect((await loadPreviousDailyDraft('2026-12-09'))?.date).toBe('2026-12-06');
  });
  it('不跨本機、使用者或共用工地取得來源', async () => {
    const report = source(); await saveDailyDraft(report);
    await put('draft_partitions', { id: 'u:s:2026-12-08', userId: 'u', siteId: 's', reportDate: '2026-12-08', report: { ...report, date: '2026-12-08' }, updatedAt: report.updatedAt });
    expect((await loadPreviousDailyDraft('2026-12-09'))?.date).toBe('2026-12-06');
    context.scope = { userId: 'u', siteId: 's' };
    expect((await loadPreviousDailyDraft('2026-12-09'))?.date).toBe('2026-12-08');
    context.scope = { userId: 'other', siteId: 's' }; expect(await loadPreviousDailyDraft('2026-12-09')).toBeUndefined();
    context.scope = { userId: 'u', siteId: 'other' }; expect(await loadPreviousDailyDraft('2026-12-09')).toBeUndefined();
  });
  it('保留工種、廠商、工項、位置、樓層及備註，重建所有項目 ID 並清空當日數量', () => {
    const old = source(); const before = structuredClone(old); const [trade] = carryForwardTrades(old);
    expect(trade).toMatchObject({ tradeTypeId: 'trade-memory', tradeNameSnapshot: '泥作', vendorId: 'vendor-memory', vendorNameSnapshot: '甲廠商', workerCount: '', safetyCardHolders: '', status: 'draft', materialEntries: [] });
    const { id: oldId, createdAt: _created, updatedAt: _updated, ...work } = old.tradeSections[0].workItems[0];
    expect(trade.workItems[0]).toMatchObject(work);
    expect(trade.id).not.toBe(old.tradeSections[0].id); expect(trade.workItems[0].id).not.toBe(oldId);
    expect(carryForwardTrades(old)[0].id).not.toBe(trade.id); expect(old).toEqual(before);
  });
  it('經正常保存產生穩定 ID mutation，不寫入主檔記憶或進料聯絡特殊事項', async () => {
    await saveDailyDraft(source());
    const prepared = await prepareTodayDraft('2026-12-09', { loadToday: () => loadDailyDraftForDate('2026-12-09'), loadPrevious: () => loadPreviousDailyDraft('2026-12-09') });
    expect(prepared.report).toMatchObject({ standaloneMaterialEntries: [], supplies: [], contacts: [], specialItems: [] });
    context.scope = { userId: 'u', siteId: 's' };
    prepared.report.tradeSections = prepared.carried; await saveDailyDraft(prepared.report);
    const operations = await list('sync_outbox');
    expect(operations).toHaveLength(1); expect(operations[0].entity).toBe('daily-patch');
    expect(JSON.stringify(operations[0].payload)).toContain(prepared.carried[0].id);
    for (const store of ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'location_memories']) expect(await list(store)).toEqual([]);
  });
  it('今天已有草稿（即使空白）不帶入', async () => {
    const today = createDailyDraft(null, '', '2026-12-09'); const previous = vi.fn(async () => source());
    expect((await prepareTodayDraft(today.date, { loadToday: async () => today, loadPrevious: previous })).carried).toEqual([]);
    expect(previous).not.toHaveBeenCalled();
  });
  it('先接收雲端今天的施工紀錄，再決定不帶入', async () => {
    const today = { ...source(), date: '2026-12-09' }; let pulled = false;
    const result = await prepareTodayDraft(today.date, { loadToday: async () => pulled ? today : undefined, loadPrevious: async () => source(), pull: async () => { pulled = true; } });
    expect(result.report).toEqual(today); expect(result.carried).toEqual([]);
  });
  it('離線拉取失敗仍可帶入最近的前稿', async () => {
    const result = await prepareTodayDraft('2026-12-09', { loadToday: async () => undefined, loadPrevious: async () => source(), pull: async () => { throw new Error('offline'); } });
    expect(result.carried).toHaveLength(1); expect(result.report.date).toBe('2026-12-09');
  });
  it('同名工種與廠商可跨不同記憶 ID 顯示可能重複，計算不改資料', () => {
    const report = source(); report.tradeSections.push({ ...createTrade(' 泥作 ', '甲廠商', 1, 'other', 'other'), id: 'duplicate' }, createTrade('泥作', '乙廠商', 2));
    const before = structuredClone(report);
    expect(possibleDuplicateTradeIds(report)).toEqual(new Set([report.tradeSections[0].id, 'duplicate'])); expect(report).toEqual(before);
  });
  it('預設日期採本機日曆，臺灣凌晨不退回 UTC 前一日', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-08T17:00:00Z'));
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-480);
    expect(createDailyDraft().date).toBe('2026-12-09');
  });
});

describe('自動換日生命週期', () => {
  it('冷啟動切今天、當天手動選舊日保留、跨午夜在編輯器關閉後只切一次', async () => {
    let today = '2026-12-09'; let current = '2026-12-06'; let blocked = false; let pending = false;
    const switchDate = vi.fn(async (date: string) => { current = date; });
    const rollover = createAutoDateRollover({ today: () => today, currentDate: () => current, blocked: () => blocked, setPending: (value) => { pending = value; }, switchDate });
    await rollover.check(true); expect(current).toBe(today);
    current = '2026-12-01'; await rollover.check(); expect(current).toBe('2026-12-01');
    today = '2026-12-10'; blocked = true; await rollover.check(); expect(pending).toBe(true); expect(current).toBe('2026-12-01');
    blocked = false; await Promise.all([rollover.resume(), rollover.resume()]);
    expect(current).toBe(today); expect(pending).toBe(false); expect(switchDate).toHaveBeenCalledTimes(2);
  });
});
