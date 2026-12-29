import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { DailyController } from '../../src/daily/daily-controller';
import { createContact, createDailyDraft, createTrade, createWorkItem } from '../../src/domain/daily';
import { loadDailyDraftForDate, saveDailyDraft } from '../../src/data/daily-repository';
import { list, put } from '../../src/data/db.js';
import { withWorkspaceLock } from '../../src/sync/workspace-lock';
import type { SharedScope } from '../../src/domain/shared';

vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: { mode: 'local' } }));
const env = vi.hoisted(() => ({ readOnly: false, scope: null as SharedScope | null }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => env.scope }));
vi.mock('../../src/main', () => ({ renderApp: vi.fn() }));
vi.mock('../../src/app/state', () => ({ app: { inert: false }, appState: { daily: null, activeSyncEpoch: 0 } }));
vi.mock('../../src/app/sync-runtime', () => ({ isReadOnlySite: () => env.readOnly, scheduleBackgroundSync: vi.fn(), refreshDailySyncStatus: vi.fn() }));
vi.mock('../../src/daily/views/daily-entry', () => ({ persistEntryDraft: vi.fn(), capturePendingWork: vi.fn(), showEntrySaveError: vi.fn() }));
vi.mock('../../src/app/react-store', () => ({ notifyReact: vi.fn() }));
import { appState } from '../../src/app/state';
import { addDueContact, automaticDateNotice, readDueCandidates, switchDailyDate } from '../../src/app/workspace-events';
import { pendingDue } from '../../src/daily/carry-forward';
import { showEntrySaveError } from '../../src/daily/views/daily-entry';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', { setTimeout: vi.fn(() => 0), clearTimeout: vi.fn(), dispatchEvent: vi.fn() });
  appState.dateSwitching = false; appState.workspaceSwitching = false;
  env.readOnly = false; env.scope = null; vi.stubGlobal('navigator', { onLine: false });
  Object.assign(appState, { accountSites: [], accountActiveSiteId: null, accountActiveSiteRole: null, workspaceLoadError: '', finalizeInFlight: false });
  const old = createDailyDraft(null, '工地', '2026-12-06'); old.tradeSections.push(createTrade('泥作', '甲公司', 0));
  appState.daily = new DailyController(old); vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

it('自動切日先 flush 舊草稿，再正常保存新 ID 的帶入資料與提示', async () => {
  const oldId = appState.daily.report.tradeSections[0].id;
  await switchDailyDate('2026-12-09');
  expect(showEntrySaveError).not.toHaveBeenCalled();
  expect((await loadDailyDraftForDate('2026-12-06'))?.tradeSections[0].id).toBe(oldId);
  const today = await loadDailyDraftForDate('2026-12-09');
  expect(today?.tradeSections[0].tradeNameSnapshot).toBe('泥作'); expect(today?.tradeSections[0].id).not.toBe(oldId);
  expect(automaticDateNotice.carried).toBe(true);
});
it('手動選沒有草稿的日期，比照自動換日帶入工地與工種', async () => {
  await switchDailyDate('2026-12-09');
  expect(appState.daily.report.date).toBe('2026-12-09'); expect(appState.daily.report.siteNameSnapshot).toBe('工地');
  expect(appState.daily.report.tradeSections[0].tradeNameSnapshot).toBe('泥作');
});
it('手動選已有草稿的日期，直接載入該草稿不帶入', async () => {
  await switchDailyDate('2026-12-09');
  appState.daily.update(() => { appState.daily.report.tradeSections = []; }); await appState.daily.flush();
  await switchDailyDate('2026-12-06');
  await switchDailyDate('2026-12-09');
  expect(appState.daily.report.tradeSections).toEqual([]);
});

const contact = (...contents: string[]) => {
  const stamp = new Date().toISOString();
  return { ...createContact(0), tradeNameSnapshot: '混凝土', vendorNameSnapshot: '乙廠商', items: contents.map((content, index) => ({ id: crypto.randomUUID(), content, sortOrder: index, createdAt: stamp, updatedAt: stamp })) };
};
const planned = '預定12/31(四)澆置（數量／規格：30方）';
/** A saved draft of `date` becomes the open one. */
async function start(date: string, ...contents: string[]) {
  const report = createDailyDraft(null, '工地', date);
  if (contents.length) report.contacts = [contact(...contents)];
  appState.daily = new DailyController(await saveDailyDraft(report), undefined, true);
}
const contents = () => appState.daily.report.contacts.flatMap((row) => row.items.map((item) => item.content));
const works = () => appState.daily.report.tradeSections.flatMap((row) => row.workItems.map((work) => work.taskTextSnapshot));
const hints = async () => pendingDue(appState.daily.report, await readDueCandidates());
async function snapshot() {
  return JSON.stringify(await Promise.all(['draft_partitions', 'live_report_draft', 'sync_outbox', 'memory_application_events'].map((store) => list(store))));
}

it('A1 到期前每天帶入聯絡事項，日期與內容不變、ID 重建、來源不動', async () => {
  await start('2026-12-28', planned);
  const source = await loadDailyDraftForDate('2026-12-28');
  const ids = new Set([source!.contacts[0].items[0].id]);
  for (const date of ['2026-12-29', '2026-12-30']) {
    await switchDailyDate(date);
    const saved = (await loadDailyDraftForDate(date))!;
    expect(saved.contacts).toHaveLength(1);
    expect(saved.contacts[0]).toMatchObject({ tradeNameSnapshot: '混凝土', vendorNameSnapshot: '乙廠商' });
    expect(saved.contacts[0].items.map((item) => item.content)).toEqual([planned]);
    expect(saved.tradeSections).toEqual([]);
    ids.add(saved.contacts[0].items[0].id);
  }
  expect(ids.size).toBe(3);
  expect(await loadDailyDraftForDate('2026-12-28')).toEqual(source);
});
it('A2 預定日轉為施工紀錄一筆，聯絡事項不再保留', async () => {
  await start('2026-12-28', planned);
  for (const date of ['2026-12-29', '2026-12-30', '2026-12-31']) await switchDailyDate(date);
  expect(works()).toEqual(['澆置']); expect(contents()).toEqual([]);
  expect(appState.daily.report.tradeSections[0].workItems[0].note).toBe('30方');
  await switchDailyDate('2026-12-30'); await switchDailyDate('2026-12-31');
  expect(works()).toEqual(['澆置']); expect(await hints()).toEqual([]);
});
it('A3 刪除後不再自動帶回，預定日只提示', async () => {
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-29');
  appState.daily.update(() => { appState.daily.report.contacts = []; }); await appState.daily.flush();
  await switchDailyDate('2026-12-30');
  expect(contents()).toEqual([]); expect(works()).toEqual([]); expect(await hints()).toEqual([]);
  await switchDailyDate('2026-12-31');
  expect(contents()).toEqual([]); expect(works()).toEqual([]);
  expect((await hints()).map((item) => item.text)).toEqual(['澆置']);
});
it('A4 改期後舊日期不加入也不提示，新日期只加入一次', async () => {
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-29');
  appState.daily.update(() => { appState.daily.report.contacts[0].items[0].content = '預定01/02(六)澆置'; }); await appState.daily.flush();
  await switchDailyDate('2026-12-31');
  expect(contents()).toEqual(['預定01/02(六)澆置']); expect(works()).toEqual([]); expect(await hints()).toEqual([]);
  await switchDailyDate('2027-01-02');
  expect(contents()).toEqual([]); expect(works()).toEqual(['澆置']); expect(await hints()).toEqual([]);
});
it('A4 改期寫在已存在的當日日報時，舊日期也不提示', async () => {
  await start('2026-12-31', '預定01/02(六)澆置'); await start('2026-12-28', planned);
  await switchDailyDate('2026-12-31');
  expect(await hints()).toEqual([]);
});
it('A5 當日已有日報只提示，按加入才新增，連按只有一次且不覆寫既有內容', async () => {
  const today = createDailyDraft(null, '工地', '2026-12-31');
  const trade = createTrade('混凝土', '乙廠商', 0); trade.workerCount = '3'; trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '養護', note: '保留' }];
  today.tradeSections = [trade]; await saveDailyDraft(today);
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-31');
  expect(works()).toEqual(['養護']);
  const [item] = await hints();
  await Promise.all([addDueContact(item), addDueContact(item)]);
  await addDueContact(item);
  expect(showEntrySaveError).not.toHaveBeenCalled();
  const saved = (await loadDailyDraftForDate('2026-12-31'))!;
  expect(saved.tradeSections).toHaveLength(1);
  expect(saved.tradeSections[0]).toMatchObject({ id: trade.id, workerCount: '3', status: 'complete' });
  expect(saved.tradeSections[0].workItems.map((work) => [work.taskTextSnapshot, work.note])).toEqual([['養護', '保留'], ['澆置', '30方']]);
  expect(works()).toEqual(['養護', '澆置']); expect(await hints()).toEqual([]);
  expect(automaticDateNotice).toMatchObject({ carried: true, contactsApplied: 1 });
});
it('A5 加入途中換日則作廢，不寫入新日期', async () => {
  await saveDailyDraft(createDailyDraft(null, '工地', '2026-12-31'));
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-31');
  const [item] = await hints();
  const adding = addDueContact(item);
  appState.activeSyncEpoch += 1;
  await adding;
  expect((await loadDailyDraftForDate('2026-12-31'))?.tradeSections).toEqual([]);
});
it('A6 預定前就存在的空白日報不帶入，預定日改用提示不遺失', async () => {
  await saveDailyDraft(createDailyDraft(null, '工地', '2026-12-29'));
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-29'); await switchDailyDate('2026-12-30');
  expect(contents()).toEqual([]); expect(await hints()).toEqual([]);
  await switchDailyDate('2026-12-31');
  expect(works()).toEqual([]);
  const [item] = await hints();
  expect(item).toMatchObject({ text: '澆置', sourceDate: '2026-12-28', older: true });
  await addDueContact(item);
  expect(works()).toEqual(['澆置']);
});
it('A8 只有聯絡事項也存檔，重新載入後仍在，共用模式走一般 mutation', async () => {
  env.scope = { userId: 'u', siteId: 's' };
  await start('2026-12-28', planned);
  const before = (await list('sync_outbox')).length;
  await switchDailyDate('2026-12-29');
  const saved = (await loadDailyDraftForDate('2026-12-29'))!;
  expect(saved.tradeSections).toEqual([]); expect(saved.contacts).toHaveLength(1);
  const operations = await list('sync_outbox');
  expect(operations).toHaveLength(before + 1);
  expect(JSON.stringify(operations)).toContain(saved.contacts[0].items[0].id);
  expect(await list('memory_application_events')).toEqual([]);
  expect(automaticDateNotice).toMatchObject({ carried: true, contactsApplied: 0, carriedContacts: 1, trades: false });
});
it('A9 唯讀工地不寫入，也不能經舊按鈕加入', async () => {
  await saveDailyDraft(createDailyDraft(null, '工地', '2026-12-31'));
  await start('2026-12-28', planned);
  env.readOnly = true;
  const before = await snapshot();
  await switchDailyDate('2026-12-29');
  expect(contents()).toEqual([]);
  await switchDailyDate('2026-12-31');
  const [item] = await hints();
  await addDueContact(item);
  expect(await snapshot()).toBe(before); expect(works()).toEqual([]);
});
it('A10 只讀提示不改草稿、outbox 與記憶事件', async () => {
  env.scope = { userId: 'u', siteId: 's' };
  await saveDailyDraft(createDailyDraft(null, '工地', '2026-12-31'));
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-31');
  const before = await snapshot(); const flush = vi.spyOn(appState.daily, 'flush'); const update = vi.spyOn(appState.daily, 'update');
  expect(await hints()).toHaveLength(1);
  expect(await snapshot()).toBe(before); expect(appState.daily.hasPendingSave).toBe(false);
  expect(flush).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled();
});

const landed: [string, (report: ReturnType<typeof createDailyDraft>) => void][] = [
  ['空稿收到同項施工', (report) => { report.tradeSections = [done('已填')]; }],
  ['已有養護的工種收到同項施工', (report) => { report.tradeSections[0].workItems.push({ ...done('已填').workItems[0], sortOrder: 1 }); }],
  ['當日聯絡已改期', (report) => { report.contacts = [contact('預定01/02(六)澆置')]; }],
];
const done = (note: string, task = '澆置') => {
  const trade = createTrade('混凝土', '乙廠商', 0); trade.workerCount = '3'; trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: task, note }];
  return trade;
};
it.each(landed)('A5 同步已落庫、尚未合併畫面時不重複寫入：%s', async (name, change) => {
  env.scope = { userId: 'u', siteId: 's' };
  const today = createDailyDraft(null, '工地', '2026-12-31');
  if (name.startsWith('已有')) today.tradeSections = [done('保留', '養護')];
  await saveDailyDraft(today);
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-31');
  automaticDateNotice.carried = false;
  const [item] = await hints();
  const outbox = await list('sync_outbox');
  let release!: () => void;
  const syncing = withWorkspaceLock(() => new Promise<void>((resolve) => { release = resolve; }));
  const adding = addDueContact(item);
  // What a pull does while holding the lock: store today's draft, without touching the screen.
  const row = (await list('draft_partitions')).find((value) => value.reportDate === '2026-12-31')!;
  change(row.report); await put('draft_partitions', row);
  release(); await syncing; await adding;
  expect(showEntrySaveError).not.toHaveBeenCalled();
  expect((await list('draft_partitions')).find((value) => value.reportDate === '2026-12-31')).toEqual(row);
  expect(await list('sync_outbox')).toEqual(outbox);
  // The stored draft is merged into the screen, nothing else changes.
  // (completeness is re-derived by the merge, so compare the content)
  expect(cards(appState.daily.report)).toEqual(cards(row.report));
  expect(appState.daily.report.contacts).toEqual(row.report.contacts);
  expect(automaticDateNotice.carried).toBe(false);
});

/** Today's saved draft is open with its hint; `land` stores a pulled version behind a held lock while the add waits. */
async function addDuringPull(trades: ReturnType<typeof done>[], land: (report: ReturnType<typeof createDailyDraft>) => void, meanwhile: () => void = () => {}) {
  env.scope = { userId: 'u', siteId: 's' };
  const today = createDailyDraft(null, '工地', '2026-12-31'); today.tradeSections = trades;
  await saveDailyDraft(today);
  await start('2026-12-28', planned);
  await switchDailyDate('2026-12-31');
  automaticDateNotice.carried = false;
  const [item] = await hints();
  let release!: () => void;
  const syncing = withWorkspaceLock(() => new Promise<void>((resolve) => { release = resolve; }));
  const adding = addDueContact(item);
  const row = await stored(); land(row.report); await put('draft_partitions', row);
  meanwhile();
  release(); await syncing;
  return { adding, row };
}
const stored = async () => (await list('draft_partitions')).find((value) => value.reportDate === '2026-12-31')!;
const cards = (report: ReturnType<typeof createDailyDraft>) => report.tradeSections.map((trade) => [trade.vendorNameSnapshot, trade.workItems.map((work) => work.taskTextSnapshot)]);

it('A5 落庫未合併的同工種同廠商施工卡：併入該卡，不另建重複廠商卡', async () => {
  const { adding } = await addDuringPull([], (report) => { report.tradeSections = [done('保留', '養護')]; });
  await adding;
  expect(cards((await stored()).report)).toEqual([['乙廠商', ['養護', '澆置']]]);
  expect(cards(appState.daily.report)).toEqual([['乙廠商', ['養護', '澆置']]]);
});
it('A5 落庫未合併的廠商變更：不寫進改成丙廠商的卡，之後再合併結果不變', async () => {
  const { adding } = await addDuringPull([done('保留', '養護')], (report) => { report.tradeSections[0].vendorNameSnapshot = '丙廠商'; });
  await adding;
  const expected = [['丙廠商', ['養護']], ['乙廠商', ['澆置']]];
  expect(cards((await stored()).report)).toEqual(expected);
  expect(cards(appState.daily.report)).toEqual(expected);
  const screen = structuredClone(appState.daily.report.tradeSections);
  appState.daily.mergeRemote((await loadDailyDraftForDate('2026-12-31'))!);
  expect(appState.daily.report.tradeSections).toEqual(screen);
});
it('A5 等鎖期間有未存編輯，合併後保留並存檔', async () => {
  const { adding } = await addDuringPull([], (report) => { report.tradeSections = [done('保留', '養護')]; },
    // Changed without update(): still unsaved when the add gets the lock.
    () => { appState.daily.report.siteNameSnapshot = '工地甲'; });
  await adding;
  const saved = (await stored()).report;
  expect(saved.siteNameSnapshot).toBe('工地甲'); expect(appState.daily.report.siteNameSnapshot).toBe('工地甲');
  expect(cards(saved)).toEqual([['乙廠商', ['養護', '澆置']]]);
  expect(cards(appState.daily.report)).toEqual(cards(saved));
  expect(appState.daily.hasPendingSave).toBe(false);
});
it('A5 未存編輯與落庫內容衝突時，兩方都不覆寫也不加入', async () => {
  const { adding, row } = await addDuringPull([done('原', '養護')], (report) => { report.tradeSections[0].workItems[0].note = '雲端'; },
    () => { appState.daily.report.tradeSections[0].workItems[0].note = '本機'; });
  await expect(adding).rejects.toThrow('編輯衝突');
  expect(await stored()).toEqual(row);
  expect(appState.daily.report.tradeSections[0].workItems.map((work) => [work.taskTextSnapshot, work.note])).toEqual([['養護', '本機']]);
  expect(appState.daily.hasPendingSave).toBe(true);
  expect(automaticDateNotice.carried).toBe(false);
});
