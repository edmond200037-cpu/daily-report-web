import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { openDatabase } from '../../src/data/db.js';
import { createDailyDraft, createTrade, createWorkItem, type DailyReportV3 } from '../../src/domain/daily';
import { finalizeDailyReport, outputFingerprint, pruneExpiredReports } from '../../src/data/daily-repository';

const reference = new Date('2026-12-11T04:00:00Z');
const memoryStores = ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'location_memories', 'material_types', 'material_memory_items'];
async function rows(store: string): Promise<unknown[]> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
  } finally { database.close(); }
}
const memories = () => Promise.all(memoryStores.map(rows));
function draft(date = '2026-12-11', userId?: string, siteId = 'site-1'): DailyReportV3 {
  const report = createDailyDraft(null, '', date); report.siteNameSnapshot = '測試工地';
  const trade = createTrade('模板', '測試廠商', 0); const work = createWorkItem(0);
  work.taskTextSnapshot = '組模'; trade.workItems.push(work); report.tradeSections.push(trade);
  if (userId) report.shared = { userId, siteId, cloudId: 'cloud-1', reportDate: date, revision: 1 };
  return report;
}
beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(reference); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('定稿同範圍同日期內容去重', () => {
  it.each([['A'], ['A', 'B'], ['A', 'B', 'C']])('回到 A 不新增快照、不再寫記憶：%j', async (...outputs) => {
    const report = draft(); const first = await finalizeDailyReport(report, 'A');
    for (const output of outputs.slice(1)) await finalizeDailyReport(report, output);
    const beforeSnapshots = await rows('daily_reports'); const beforeMemories = await memories();
    vi.setSystemTime(new Date(reference.valueOf() + 1000));
    const repeated = await finalizeDailyReport(report, 'A');
    expect(repeated.created).toBe(false); expect(repeated.snapshot).toEqual(first.snapshot);
    expect(await rows('daily_reports')).toEqual(beforeSnapshots);
    expect(await memories()).toEqual(beforeMemories);
    expect(await rows('daily_memory_commits')).toEqual([expect.objectContaining({ snapshotId: first.snapshot.id, fingerprint: await outputFingerprint('A'), outputText: 'A' })]);
  });

  it('相同文字不同日期仍建立各自快照', async () => {
    await finalizeDailyReport(draft(), 'A');
    expect((await finalizeDailyReport(draft('2026-12-10'), 'A')).created).toBe(true);
    expect(await rows('daily_reports')).toHaveLength(2);
  });

  it('本機、不同共用工地與不同帳號互不去重', async () => {
    const reports = [draft(), draft(undefined, 'user-1'), draft(undefined, 'user-1', 'site-2'), draft(undefined, 'user-2')];
    for (const report of reports) expect((await finalizeDailyReport(report, 'A')).created).toBe(true);
    for (const report of reports) {
      await finalizeDailyReport(report, 'B');
      expect((await finalizeDailyReport(report, 'A')).created).toBe(false);
    }
    expect(await rows('daily_reports')).toHaveLength(8);
  });

  it('較早快照過期但尚未清除時不得拿來去重', async () => {
    const report = draft(); const first = await finalizeDailyReport(report, 'A');
    await finalizeDailyReport(report, 'B');
    vi.setSystemTime(new Date('2026-12-18T04:00:00Z'));
    const result = await finalizeDailyReport(report, 'A');
    expect(result.created).toBe(true); expect(result.snapshot.id).not.toBe(first.snapshot.id);
    expect(await rows('daily_reports')).toHaveLength(1);
  });

  it.each([false, true])('最近提交快照過期後仍去重，已清除=%s', async (prune) => {
    const report = draft(); const first = await finalizeDailyReport(report, 'A');
    await finalizeDailyReport(report, 'B'); await finalizeDailyReport(report, 'A');
    const beforeMemories = await memories();
    vi.setSystemTime(new Date('2026-12-18T04:00:00Z'));
    if (prune) await pruneExpiredReports();
    const repeated = await finalizeDailyReport(report, 'A');
    expect(repeated.created).toBe(false); expect(repeated.snapshot.id).toBe(first.snapshot.id);
    expect(await memories()).toEqual(beforeMemories);
    expect(await rows('daily_reports')).toHaveLength(prune ? 0 : 2);
  });

  it('同時提交相同內容僅一個交易新增快照', async () => {
    const results = await Promise.all([finalizeDailyReport(draft(), 'A'), finalizeDailyReport(draft(), 'A')]);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await rows('daily_reports')).toHaveLength(1);
  });

  it('交易失敗時草稿、快照、記憶與提交指標全部回復', async () => {
    const report = draft(); await finalizeDailyReport(report, 'A');
    const stores = [...memoryStores, 'daily_reports', 'daily_memory_commits', 'live_report_draft'];
    const before = await Promise.all(stores.map(rows));
    const original = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof original>) {
      const request = original.apply(this, args);
      if (this.name === 'daily_memory_commits') this.transaction.abort();
      return request;
    });
    await expect(finalizeDailyReport(report, 'B')).rejects.toBeDefined();
    expect(await Promise.all(stores.map(rows))).toEqual(before);
  });
});
