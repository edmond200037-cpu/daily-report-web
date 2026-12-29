import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createContact, createDailyDraft, createMaterialEntry, createTrade, createWorkItem } from '../../src/domain/daily';
import { loadDailyDraftForDate, loadEarlierDailyDrafts, loadPreviousDailyDraft, saveDailyDraft } from '../../src/data/daily-repository';
import { list, put } from '../../src/data/db.js';
import { applyDueContacts, carryForwardTrades, dueCandidates, pendingDue, possibleDuplicateTradeIds, prepareTodayDraft } from '../../src/daily/carry-forward';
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
const scheduled = (content = '預定12/12(六)澆置（數量／規格：30方）', date = '2026-12-05') => {
  const report = createDailyDraft('site', '工地', date);
  const stamp = report.updatedAt;
  report.contacts = [{ ...createContact(0), tradeTypeId: 'concrete', tradeNameSnapshot: '混凝土', vendorId: 'vendor', vendorNameSnapshot: '乙廠商', items: [{ id: 'contact-task', content, sortOrder: 0, createdAt: stamp, updatedAt: stamp }] }];
  return report;
};

describe('預定聯絡事項到期套用', () => {
  it('只從最近一份草稿自動套用，非最近的 12/05 預定改列提示', async () => {
    const old = scheduled();
    await saveDailyDraft(old);
    await saveDailyDraft(createDailyDraft('site', '工地', '2026-12-11'));
    await saveDailyDraft(scheduled('預定12/12(六)未來來源', '2026-12-13'));
    const earlier = await loadEarlierDailyDrafts('2026-12-12');
    expect(earlier.map((report) => report.date)).toEqual(['2026-12-11', '2026-12-05']);
    const loadEarlier = vi.fn(() => loadEarlierDailyDrafts('2026-12-12'));
    const result = await prepareTodayDraft('2026-12-12', {
      loadToday: () => loadDailyDraftForDate('2026-12-12'),
      loadEarlier,
    });
    expect(loadEarlier).toHaveBeenCalledTimes(1);
    expect(result.report.siteNameSnapshot).toBe('工地');
    expect(result.contactsApplied).toBe(0); expect(result.carried).toEqual([]); expect(result.carriedContacts).toEqual([]);
    expect(dueCandidates(earlier, result.report)).toMatchObject([{ sourceDate: '2026-12-05', text: '澆置', note: '30方', older: true }]);
  });
  it('最近一份草稿的到期預定新增工種工項，拆出數量且不改來源', async () => {
    const old = scheduled(); const before = structuredClone(old);
    await saveDailyDraft(old);
    const result = await prepareTodayDraft('2026-12-12', {
      loadToday: () => loadDailyDraftForDate('2026-12-12'),
      loadEarlier: () => loadEarlierDailyDrafts('2026-12-12'),
    });
    expect(result.contactsApplied).toBe(1); expect(result.carried).toHaveLength(1);
    expect(result.carried[0]).toMatchObject({ tradeTypeId: 'concrete', tradeNameSnapshot: '混凝土', vendorId: 'vendor', vendorNameSnapshot: '乙廠商', status: 'draft', workerCount: '', sortOrder: 0 });
    expect(result.carried[0].workItems[0]).toMatchObject({ taskTextSnapshot: '澆置', note: '30方', sortOrder: 0, startFloorRaw: '', locationTextSnapshot: '' });
    expect(result.carried[0].workItems[0].id).not.toBe(old.contacts[0].items[0].id);
    expect(result.report.contacts).toEqual([]); expect(old).toEqual(before);
    expect((await loadDailyDraftForDate('2026-12-05'))?.contacts).toEqual(before.contacts);
  });
  it('依正規化工種與廠商名稱合併，不受不同記憶 ID 影響，輸入工種不變', () => {
    const trade = createTrade(' 混凝土 ', '乙廠商', 0, 'other-trade', 'other-vendor');
    const before = structuredClone(trade);
    const result = applyDueContacts([trade], [scheduled()], '2026-12-12');
    expect(result.trades).toHaveLength(1); expect(result.trades[0].id).toBe(trade.id);
    expect(result.contactsApplied).toBe(1); expect(trade).toEqual(before);
  });
  it('相同記憶 ID 即使改名仍合併；不同廠商另增工種並排在最後', () => {
    const trades = [createTrade('新名稱', '新廠商名', 0, 'concrete', 'vendor')];
    const other = scheduled('預定12/12(六)養護'); other.contacts[0].vendorId = 'other'; other.contacts[0].vendorNameSnapshot = '丙廠商';
    const result = applyDueContacts(trades, [scheduled(), other], '2026-12-12');
    expect(result.contactsApplied).toBe(2); expect(result.trades).toHaveLength(2);
    expect(result.trades[0].workItems[0].taskTextSnapshot).toBe('澆置');
    expect(result.trades[1]).toMatchObject({ vendorNameSnapshot: '丙廠商', sortOrder: 1 });
  });
  it('多份舊稿的同名任務只新增一次，已有施工項目不覆寫備註', () => {
    const old = scheduled(); const duplicate = scheduled('預定12/12(六) 澆置 （數量／規格：60方）', '2026-12-06');
    const result = applyDueContacts([], [old, duplicate], '2026-12-12');
    expect(result.contactsApplied).toBe(1); expect(result.trades[0].workItems).toHaveLength(1);
    const existing = applyDueContacts(result.trades, [duplicate], '2026-12-12');
    expect(existing.contactsApplied).toBe(0); expect(existing.trades[0].workItems[0].note).toBe('30方');
  });
  it('今天已有空草稿時不讀舊稿、不套用', async () => {
    const today = createDailyDraft(null, '', '2026-12-12'); const loadEarlier = vi.fn(async () => [scheduled()]);
    const loadToday = vi.fn(async () => today);
    const result = await prepareTodayDraft(today.date, { loadToday, loadEarlier });
    expect(result.report).toEqual(today); expect(result.contactsApplied).toBe(0); expect(result.carried).toEqual([]);
    expect(loadToday).toHaveBeenCalledTimes(1);
    expect(loadEarlier).not.toHaveBeenCalled();
  });
  it('雲端拉下今天草稿後不套用聯絡事項', async () => {
    const today = createDailyDraft(null, '', '2026-12-12'); let pulled = false;
    const loadEarlier = vi.fn(async () => [scheduled()]);
    const result = await prepareTodayDraft(today.date, { loadToday: async () => pulled ? today : undefined, loadEarlier, pull: async () => { pulled = true; } });
    expect(result.contactsApplied).toBe(0); expect(result.carried).toEqual([]); expect(loadEarlier).not.toHaveBeenCalled();
  });
  it('其他預定日期、沒有日期、空任務與當天或未來來源均不套用', () => {
    const result = applyDueContacts([], [scheduled('預定12/13(日)澆置'), scheduled('澆置'), scheduled('預定12/12(六)（數量／規格：30方）'), scheduled(undefined, '2026-12-12'), scheduled(undefined, '2026-12-13')], '2026-12-12');
    expect(result).toEqual({ trades: [], contactsApplied: 0 });
  });
  it('A7 只帶入未到期項目，今日到期轉施工，無日期與過期忽略，不留空殼', async () => {
    const old = scheduled('預定12/12(六)未到期', '2026-12-05');
    const contact = old.contacts[0]; const item = contact.items[0];
    contact.items = ['預定12/12(六)未到期', '預定12/06(日)今日', '無日期', '預定12/04(五)2026/12/04 過期', '預定2026/02/30 無效日期'].map((content, index) => ({ ...item, id: `task-${index}`, content, sortOrder: index }));
    contact.items[3].content = '預定2026/12/04(五)過期';
    old.contacts.push({ ...contact, id: 'empty', sortOrder: 1, items: [{ ...item, id: 'stale', content: '無日期' }] });
    const before = structuredClone(old);
    const result = await prepareTodayDraft('2026-12-06', { loadToday: async () => undefined, loadEarlier: async () => [old] });
    expect(result.carriedContacts).toHaveLength(1);
    expect(result.carriedContacts[0]).toMatchObject({ tradeTypeId: 'concrete', vendorId: 'vendor', sortOrder: 0 });
    expect(result.carriedContacts[0].items).toMatchObject([{ content: '預定12/12(六)未到期', sortOrder: 0 }]);
    expect(result.carriedContacts[0].id).not.toBe(contact.id); expect(result.carriedContacts[0].items[0].id).not.toBe('task-0');
    expect(result.carried[0].workItems.map((work) => work.taskTextSnapshot)).toEqual(['今日']);
    expect(old).toEqual(before);
  });
  it('A11 略過數日時以來源日期解析，過期的 12/31 不當成隔年', async () => {
    const old = scheduled('預定12/31(四)澆置', '2026-12-30');
    const result = await prepareTodayDraft('2027-01-02', { loadToday: async () => undefined, loadEarlier: async () => [old] });
    expect(result).toMatchObject({ carried: [], contactsApplied: 0, carriedContacts: [] });
    expect(dueCandidates([old], result.report)).toEqual([]);
  });
  it('歷史提示跳過另一個本機工地，同名不同日期並存', () => {
    const other = scheduled(); other.siteId = 'other'; other.siteNameSnapshot = '別的工地';
    const target = createDailyDraft('site', '工地', '2026-12-12');
    expect(dueCandidates([other], target)).toEqual([]);
    const both = scheduled();
    both.contacts[0].items.push({ ...both.contacts[0].items[0], id: 'later', content: '預定12/13(日)澆置', sortOrder: 1 });
    target.contacts = [{ ...both.contacts[0], items: [both.contacts[0].items[1]] }];
    expect(pendingDue(target, dueCandidates([both], target))).toHaveLength(1);
  });
  it('跨年用來源草稿日期解析 12/30 的預定 01/02', () => {
    const old = scheduled('預定01/02(六)澆置', '2026-12-30'); const before = structuredClone(old);
    const result = applyDueContacts([], [old], '2027-01-02');
    expect(result.contactsApplied).toBe(1); expect(result.trades[0].workItems[0]).toMatchObject({ taskTextSnapshot: '澆置', note: '' });
    expect(old).toEqual(before);
  });
  it('同一天有舊本機鍵與新版分區時，不帶回已移除的聯絡事項', async () => {
    const old = scheduled();
    const edited = { ...old, contacts: [] };
    await put('draft_partitions', { id: 'local', reportDate: old.date, report: old, updatedAt: '2026-12-05T01:00:00Z' });
    await put('draft_partitions', { id: 'local:' + old.date, reportDate: old.date, report: edited, updatedAt: '2026-12-05T02:00:00Z' });
    const earlier = await loadEarlierDailyDrafts('2026-12-12');
    expect(earlier).toHaveLength(1);
    expect(applyDueContacts([], earlier, '2026-12-12').contactsApplied).toBe(0);
  });
  it('全部舊稿查詢保留本機、帳號與工地分區隔離', async () => {
    await saveDailyDraft(scheduled()); await saveDailyDraft(scheduled(undefined, '2026-12-06'));
    context.scope = { userId: 'u', siteId: 's' }; await saveDailyDraft(scheduled(undefined, '2026-12-07'));
    expect((await loadEarlierDailyDrafts('2026-12-12')).map((report) => report.date)).toEqual(['2026-12-07']);
    context.scope = { userId: 'other', siteId: 's' }; expect(await loadEarlierDailyDrafts('2026-12-12')).toEqual([]);
    context.scope = { userId: 'u', siteId: 'other' }; expect(await loadEarlierDailyDrafts('2026-12-12')).toEqual([]);
    context.scope = null;
    expect((await loadEarlierDailyDrafts('2026-12-12')).map((report) => report.date)).toEqual(['2026-12-06', '2026-12-05']);
  });
  it('只有到期聯絡事項也透過一般保存建立穩定 ID mutation，不建立記憶', async () => {
    const old = scheduled();
    const prepared = await prepareTodayDraft('2026-12-12', { loadToday: async () => undefined, loadEarlier: async () => [old] });
    expect(prepared.contactsApplied).toBe(1);
    context.scope = { userId: 'u', siteId: 's' };
    prepared.report.tradeSections = prepared.carried; await saveDailyDraft(prepared.report);
    const operations = await list('sync_outbox');
    expect(operations).toHaveLength(1); expect(operations[0].entity).toBe('daily-patch');
    expect(JSON.stringify(operations[0].payload)).toContain(prepared.carried[0].workItems[0].id);
    for (const store of ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'location_memories']) expect(await list(store)).toEqual([]);
    expect((await loadDailyDraftForDate('2026-12-12'))?.contacts).toEqual([]);
  });
});

describe('自動換日帶入', () => {
  it('帶入職安卡 true、false 與舊資料未勾選狀態，來源不變且不帶人數', () => {
    const old = source();
    old.tradeSections[0].workItems.push(createWorkItem(1), createWorkItem(2));
    old.tradeSections[0].workItems[0].safetyCard = true;
    old.tradeSections[0].workItems[1].safetyCard = false;
    const before = structuredClone(old);
    const [trade] = carryForwardTrades(old);
    expect(trade.workItems.map((work) => work.safetyCard)).toEqual([true, false, undefined]);
    expect(trade.workItems[0].id).not.toBe(old.tradeSections[0].workItems[0].id);
    expect(trade).toMatchObject({ workerCount: '', safetyCardHolders: '', status: 'draft' });
    expect(old).toEqual(before);
  });
  it('本機已有較早分區時，較新的 legacy 草稿不取代前稿來源', async () => {
    await saveDailyDraft(createDailyDraft(null, '分區工地', '2026-12-05'));
    await put('live_report_draft', createDailyDraft(null, '舊格式工地', '2026-12-08'));
    expect((await loadPreviousDailyDraft('2026-12-09'))?.date).toBe('2026-12-05');
    expect((await loadEarlierDailyDrafts('2026-12-09')).map((report) => report.date)).toEqual(['2026-12-05']);
    const prepared = await prepareTodayDraft('2026-12-09', {
      loadToday: () => loadDailyDraftForDate('2026-12-09'),
      loadEarlier: () => loadEarlierDailyDrafts('2026-12-09'),
    });
    expect(prepared.report.siteNameSnapshot).toBe('分區工地');
  });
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
    const prepared = await prepareTodayDraft('2026-12-09', { loadToday: () => loadDailyDraftForDate('2026-12-09'), loadEarlier: () => loadEarlierDailyDrafts('2026-12-09') });
    expect(prepared.report).toMatchObject({ standaloneMaterialEntries: [], supplies: [], contacts: [], specialItems: [] });
    context.scope = { userId: 'u', siteId: 's' };
    prepared.report.tradeSections = prepared.carried; await saveDailyDraft(prepared.report);
    const operations = await list('sync_outbox');
    expect(operations).toHaveLength(1); expect(operations[0].entity).toBe('daily-patch');
    expect(JSON.stringify(operations[0].payload)).toContain(prepared.carried[0].id);
    for (const store of ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'location_memories']) expect(await list(store)).toEqual([]);
  });
  it('今天已有草稿（即使空白）不帶入', async () => {
    const today = createDailyDraft(null, '', '2026-12-09'); const previous = vi.fn(async () => [source()]);
    expect((await prepareTodayDraft(today.date, { loadToday: async () => today, loadEarlier: previous })).carried).toEqual([]);
    expect(previous).not.toHaveBeenCalled();
  });
  it('先接收雲端今天的施工紀錄，再決定不帶入', async () => {
    const today = { ...source(), date: '2026-12-09' }; let pulled = false;
    const result = await prepareTodayDraft(today.date, { loadToday: async () => pulled ? today : undefined, loadEarlier: async () => [source()], pull: async () => { pulled = true; } });
    expect(result.report).toEqual(today); expect(result.carried).toEqual([]);
  });
  it('離線拉取失敗仍可帶入最近的前稿', async () => {
    const result = await prepareTodayDraft('2026-12-09', { loadToday: async () => undefined, loadEarlier: async () => [source()], pull: async () => { throw new Error('offline'); } });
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
