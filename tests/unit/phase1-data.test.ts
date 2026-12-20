import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createDailyDraft, createTrade } from '../../src/domain/daily';
import type { SafetyCardGroup } from '../../src/domain/daily';
import { exportMemories, loadDailyDraft, mergeMemoryBackup, saveDailyDraft, validateMemoryBackup } from '../../src/data/daily-repository';
import { DB_VERSION, get, list, openDatabase, put } from '../../src/data/db.js';
import { collectMemoryApplications, linkMemoryIds, recordMemoryApplications } from '../../src/settings/memory-applications';
import { changedMemoryEntries } from '../../src/sync/memory-entries';
import { applyFieldMutations, buildFieldMutations, conflictingFieldMutations } from '../../src/sync/field-mutations';
import { assertRenderablePayload } from '../../src/sync/payload-safety';
import { carryForwardSafetyCards, carryForwardTrades, prepareTodayDraft } from '../../src/daily/carry-forward';
import { loadJobTitleSuggestions, loadNoWorkerCountDefault, loadSafetyCourseDates, rememberSafetyCourseDate, saveNoWorkerCountDefault } from '../../src/data/safety-card-memory';
import type { SharedScope } from '../../src/domain/shared';

const context = vi.hoisted(() => ({ scope: null as SharedScope | null }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => context.scope }));
vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: { mode: 'local' } }));
beforeEach(() => { context.scope = null; vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('window', { setTimeout: vi.fn(), clearTimeout: vi.fn(), dispatchEvent: vi.fn() }); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const stamp = '2026-12-18T00:00:00.000Z';
const group = (over: Partial<SafetyCardGroup> = {}): SafetyCardGroup => ({ id: 'trade-1', tradeTypeId: 'trade-1', tradeNameSnapshot: '模板', sortOrder: 0, createdAt: stamp, updatedAt: stamp,
  safetyRoles: [{ id: 'role-1', jobTitleId: 'jt-1', title: '板模工', workerCount: '5', obtained: '2', registrations: [{ id: 'reg-1', date: '2027-01-15', count: '1' }], sortOrder: 0, createdAt: stamp, updatedAt: stamp }], ...over });
const tradeRow = (id: string, name: string, extra: object = {}) => ({ id, name, normalizedName: name, usageCount: 0, finalizedUsageCount: 0, lastUsedAt: null, createdAt: stamp, updatedAt: stamp, status: 'confirmed', ...extra });

describe('DB 18 → 19', () => {
  it('升級保留舊資料並新增 trade_job_titles', async () => {
    await new Promise<void>((resolve, reject) => { const r = indexedDB.open('construction-daily-report', 18); r.onupgradeneeded = () => {
      r.result.createObjectStore('sites', { keyPath: 'id' }).put(tradeRow('s1', '工地'));
      r.result.createObjectStore('live_report_draft', { keyPath: 'id' }).put({ ...createDailyDraft('s1', '工地', '2026-12-17'), id: 'current' });
    }; r.onsuccess = () => { r.result.close(); resolve(); }; r.onerror = () => reject(r.error); });
    const db = await openDatabase(); expect(db.objectStoreNames.contains('trade_job_titles')).toBe(true); db.close();
    expect(DB_VERSION).toBe(19);
    expect(await get('sites', 's1')).toMatchObject({ name: '工地' });
    expect((await get('live_report_draft', 'current')).date).toBe('2026-12-17');
    expect(await get('migration_metadata', 'schema-18-to-19')).toMatchObject({ fromVersion: 18, toVersion: 19 });
  });
});

describe('草稿 safetyCards 正規化', () => {
  it('舊草稿預設 []，合法內容原樣保留', async () => {
    const draft = createDailyDraft(null, '', '2026-12-18'); delete draft.safetyCards;
    await saveDailyDraft(draft); expect((await loadDailyDraft())?.safetyCards).toEqual([]);
    const next = { ...draft, safetyCards: [group()] }; await saveDailyDraft(next, draft);
    expect((await loadDailyDraft())?.safetyCards).toEqual([group()]);
  });
  it('非法形狀不刪除：補預設並保留原值', async () => {
    const draft = createDailyDraft(null, '', '2026-12-18');
    await put('live_report_draft', { ...draft, id: 'current', safetyCards: [{ id: 'g', tradeNameSnapshot: '模板', safetyRoles: 'oops' }] });
    const loaded = await loadDailyDraft() as any;
    expect(loaded.safetyCards[0].safetyRoles).toEqual([]); expect(loaded.safetyCards[0].invalidSafetyRoles).toBe('oops');
    await put('live_report_draft', { ...draft, id: 'current', safetyCards: 'bad' });
    const bad = await loadDailyDraft() as any; expect(bad.safetyCards).toEqual([]); expect(bad.invalidSafetyCards).toBe('bad');
  });
});

describe('記憶備份：職稱與不計人數預設', () => {
  it('往返匯入，職稱掛到對應工種並去重', async () => {
    await put('trade_types', tradeRow('t1', '模板', { noWorkerCountDefault: true }));
    await put('trade_job_titles', tradeRow('j1', '板模工', { tradeTypeId: 't1' }));
    const backup = await exportMemories(); expect(backup.data.trade_job_titles).toHaveLength(1); validateMemoryBackup(backup);
    vi.stubGlobal('indexedDB', new IDBFactory());
    expect(await mergeMemoryBackup(backup)).toMatchObject({ added: 2, invalid: 0 });
    const [trade] = await list('trade_types'); const [title] = await list('trade_job_titles');
    expect(trade.noWorkerCountDefault).toBe(true); expect(title).toMatchObject({ name: '板模工', tradeTypeId: trade.id });
    expect(await mergeMemoryBackup(backup)).toMatchObject({ added: 0, skipped: 2 });
    expect(await list('trade_job_titles')).toHaveLength(1);
  });
  it('同名工種已存在：補上缺少的 noWorkerCountDefault 與子職稱，不覆蓋本機值', async () => {
    await put('trade_types', tradeRow('local-a', '模板')); await put('trade_types', tradeRow('local-b', '泥作', { noWorkerCountDefault: false }));
    const backup = { schemaVersion: 2, exportType: 'memories', exportedAt: '', appVersion: '', data: {
      trade_types: [tradeRow('x1', '模板', { noWorkerCountDefault: true }), tradeRow('x2', '泥作', { noWorkerCountDefault: true })],
      trade_job_titles: [tradeRow('xj', '板模工', { tradeTypeId: 'x1' })] } };
    expect(await mergeMemoryBackup(backup)).toMatchObject({ added: 1 });
    expect((await get('trade_types', 'local-a')).noWorkerCountDefault).toBe(true);
    expect((await get('trade_types', 'local-b')).noWorkerCountDefault).toBe(false);
    expect((await list('trade_job_titles'))[0].tradeTypeId).toBe('local-a');
  });
  it('找不到工種的職稱計為 invalid', async () => {
    expect(await mergeMemoryBackup({ schemaVersion: 2, exportType: 'memories', exportedAt: '', appVersion: '', data: { trade_job_titles: [tradeRow('j', '板模工', { tradeTypeId: 'nope' })] } })).toMatchObject({ added: 0, invalid: 1 });
  });
});

describe('職稱記憶計次', () => {
  const report = (date: string) => { const r = createDailyDraft(null, '', date); r.safetyCards = [group({ tradeTypeId: null })]; return r; };
  it('收集職稱，parent 為工班名稱', () => {
    expect(collectMemoryApplications(report('2026-12-01')).filter((a) => a.store === 'trade_job_titles')).toEqual([{ store: 'trade_job_titles', name: '板模工', source: 'title:role-1', parent: '模板', fieldType: undefined }]);
  });
  it('候選不列入建議，第 4 次有效套用自動確認並列入建議', async () => {
    for (const [i, date] of ['2026-12-01', '2026-12-02', '2026-12-03'].entries()) {
      await recordMemoryApplications(report(date));
      expect((await list('trade_job_titles'))[0]).toMatchObject({ status: 'candidate', usageCount: i + 1 });
    }
    const [trade] = await list('trade_types'); expect(await loadJobTitleSuggestions(trade.id)).toEqual([]);
    await recordMemoryApplications(report('2026-12-03')); expect((await list('trade_job_titles'))[0].usageCount).toBe(3); // 同日同來源不重複計
    await recordMemoryApplications(report('2026-12-04'));
    expect((await list('trade_job_titles'))[0]).toMatchObject({ status: 'confirmed', usageCount: 4, tradeTypeId: trade.id });
    expect(await loadJobTitleSuggestions(trade.id)).toEqual(['板模工']);
    expect(await loadJobTitleSuggestions(null)).toEqual([]);
  });
  it('linkMemoryIds 回填 tradeTypeId 與 jobTitleId', async () => {
    const r = report('2026-12-01'); const memories = await recordMemoryApplications(r); linkMemoryIds(r, memories);
    expect(r.safetyCards![0].tradeTypeId).toBe((await list('trade_types'))[0].id); expect(r.safetyCards![0].safetyRoles[0].jobTitleId).toBe((await list('trade_job_titles'))[0].id);
  });
  it('職稱產生 job-title memory entry，parent 為工種', () => {
    const a = { schemaVersion: 1 as const, stores: { trade_types: [tradeRow('t1', '模板')], trade_job_titles: [] } };
    const b = { schemaVersion: 1 as const, stores: { trade_types: [tradeRow('t1', '模板')], trade_job_titles: [tradeRow('j1', '板模工', { tradeTypeId: 't1' })] } };
    expect(changedMemoryEntries(a, b)).toEqual([expect.objectContaining({ id: 'j1', kind: 'job-title', parent_id: 't1', normalized_name: '板模工', status: 'confirmed' })]);
  });
});

describe('safetyCards field mutations', () => {
  const base = () => ({ tradeSections: [], standaloneMaterialEntries: [], supplies: [], contacts: [], specialItems: [], safetyCards: [group()] as unknown as Record<string, unknown>[] });
  it('新增、修改、刪除、排序皆以穩定 ID 與 parentId 表示', () => {
    const before = base(); const role2 = { ...group().safetyRoles[0], id: 'role-2', title: '鋼筋工', sortOrder: 1 };
    const after = base(); const g = structuredClone(group()); g.safetyRoles = [{ ...g.safetyRoles[0], workerCount: '6' }, role2]; after.safetyCards = [g as never, { ...group({ id: 'g2', tradeTypeId: null }) } as never];
    const changes = buildFieldMutations('daily', before, after);
    expect(changes).toContainEqual({ op: 'set', collection: 'safetyRoles', parentId: 'trade-1', id: 'role-1', field: 'workerCount', value: '6' });
    expect(changes).toContainEqual(expect.objectContaining({ op: 'upsert', collection: 'safetyRoles', parentId: 'trade-1', id: 'role-2' }));
    expect(changes).toContainEqual(expect.objectContaining({ op: 'upsert', collection: 'safetyCards', id: 'g2' }));
    expect(changes).toContainEqual({ op: 'order', collection: 'safetyCards', ids: ['trade-1', 'g2'] });
    expect(changes).toContainEqual({ op: 'order', collection: 'safetyRoles', parentId: 'trade-1', ids: ['role-1', 'role-2'] });
    expect(applyFieldMutations(before, changes)).toMatchObject({ safetyCards: [{ id: 'trade-1', safetyRoles: [{ id: 'role-1', workerCount: '6' }, { id: 'role-2' }] }, { id: 'g2' }] });
    const removed = buildFieldMutations('daily', after, { ...after, safetyCards: [] });
    expect(removed).toContainEqual({ op: 'delete', collection: 'safetyCards', id: 'trade-1' });
  });
  it('舊快照沒有 safetyCards 也能套用 upsert', () => {
    const { safetyCards: _drop, ...old } = base();
    expect(applyFieldMutations(old, [{ op: 'upsert', collection: 'safetyCards', id: 'g', value: { id: 'g', safetyRoles: [] } }]).safetyCards).toEqual([{ id: 'g', safetyRoles: [] }]);
  });
  it('刪除工班與其職稱修改衝突；不同職稱欄位共存', () => {
    const del = { op: 'delete', collection: 'safetyCards', id: 'g' } as const;
    const set = (id: string, field: string) => ({ op: 'set', collection: 'safetyRoles', parentId: 'g', id, field, value: 'x' }) as const;
    expect(conflictingFieldMutations([set('r', 'title')], [del])).toHaveLength(1);
    expect(conflictingFieldMutations([set('r', 'title')], [set('r', 'obtained')])).toHaveLength(0);
  });
});

describe('payload-safety：職安卡', () => {
  const ok = () => ({ tradeSections: [{ id: 't', noWorkerCount: true, workItems: [] }], safetyCards: [group()] });
  it('接受合法內容與舊草稿', () => { expect(() => assertRenderablePayload(ok())).not.toThrow(); expect(() => assertRenderablePayload({ tradeSections: [] })).not.toThrow(); });
  it.each([[{ noWorkerCount: 'true' }], [{ noWorkerCount: 1 }]])('拒絕非布林 noWorkerCount %j', (extra) => {
    expect(() => assertRenderablePayload({ tradeSections: [{ id: 't', ...extra }] })).toThrow('noWorkerCount');
  });
  it('拒絕非法 safetyCards / safetyRoles / registrations', () => {
    const bad = (mutate: (value: any) => void) => { const v = structuredClone(ok()) as any; mutate(v); return () => assertRenderablePayload(v); };
    expect(bad((v) => { v.safetyCards = {}; })).toThrow('集合');
    expect(bad((v) => { v.safetyCards = ['x']; })).toThrow('非法項目');
    expect(bad((v) => { v.safetyCards[0].safetyRoles = 'x'; })).toThrow('集合');
    expect(bad((v) => { v.safetyCards[0].safetyRoles[0].title = 5; })).toThrow('title');
    expect(bad((v) => { v.safetyCards[0].safetyRoles[0].workerCount = 5; })).toThrow('文字');
    expect(bad((v) => { v.safetyCards[0].safetyRoles[0].registrations = {}; })).toThrow('集合');
    expect(bad((v) => { v.safetyCards[0].safetyRoles[0].registrations[0].count = 1; })).toThrow('count');
    expect(bad((v) => { v.safetyCards[0].safetyRoles[0].registrations[0].date = null; })).toThrow('date');
    expect(bad((v) => { v.safetyCards[0].safetyRoles[0].sortOrder = 'a'; })).toThrow('排序');
  });
});

describe('隔天帶入', () => {
  it('safetyCards：保留職稱，清空人數／已取得／報名，產生新 id；noWorkerCount 跟著卡', () => {
    const source = createDailyDraft('s', '工地', '2026-12-17'); source.safetyCards = [group(), group({ id: 'uuid', tradeTypeId: null, tradeNameSnapshot: '雜項' })];
    const trade = createTrade('模板', '甲', 0, 'trade-1', null); trade.noWorkerCount = true; source.tradeSections = [trade, createTrade('泥作', '乙', 1, 't2', null)];
    const carried = carryForwardSafetyCards(source);
    expect(carried[0]).toMatchObject({ id: 'trade-1', tradeTypeId: 'trade-1', tradeNameSnapshot: '模板', safetyRoles: [{ title: '板模工', jobTitleId: 'jt-1', sortOrder: 0, workerCount: '', obtained: '', registrations: [] }] });
    expect(carried[0].safetyRoles[0].id).not.toBe('role-1'); expect(carried[1].id).not.toBe('uuid'); expect(source.safetyCards[0].safetyRoles[0].workerCount).toBe('5');
    const trades = carryForwardTrades(source); expect(trades[0].noWorkerCount).toBe(true); expect('noWorkerCount' in trades[1]).toBe(false);
  });
  it('prepareTodayDraft 把 safetyCards 放進新草稿；今日已有草稿則不動', async () => {
    const source = createDailyDraft('s', '工地', '2026-12-17'); source.safetyCards = [group()];
    const fresh = await prepareTodayDraft('2026-12-18', { loadToday: async () => undefined, loadEarlier: async () => [source] });
    expect(fresh.report.safetyCards).toHaveLength(1); expect(fresh.report.safetyCards![0].safetyRoles[0].workerCount).toBe('');
    const today = createDailyDraft('s', '工地', '2026-12-18');
    expect((await prepareTodayDraft('2026-12-18', { loadToday: async () => today, loadEarlier: async () => [source] })).report.safetyCards ?? []).toEqual([]);
  });
});

describe('safety-card-memory', () => {
  it('課程日期：只回傳 >= today、由早到晚、去重、忽略非法格式', async () => {
    for (const d of ['2027-02-21', '2027-01-15', '2026-12-01', '2027-01-15', 'bad']) await rememberSafetyCourseDate(d, '模板');
    expect(await loadSafetyCourseDates('2026-12-18', '模板')).toEqual(['2027-01-15', '2027-02-21']);
    expect(await loadSafetyCourseDates('2027-01-15', '模板')).toEqual(['2027-01-15', '2027-02-21']);
    expect(await loadSafetyCourseDates('2027-03-01', '模板')).toEqual([]);
    expect(await loadSafetyCourseDates('2026-12-18', '鋼筋')).toEqual([]);
  });
  it('noWorkerCountDefault 讀寫工種列，不影響其他欄位；無工種時為 false', async () => {
    await put('trade_types', tradeRow('t1', '模板', { usageCount: 3 }));
    expect(await loadNoWorkerCountDefault('t1')).toBe(false);
    await saveNoWorkerCountDefault('t1', true);
    expect(await loadNoWorkerCountDefault('t1')).toBe(true); expect(await get('trade_types', 't1')).toMatchObject({ name: '模板', usageCount: 3, noWorkerCountDefault: true });
    await saveNoWorkerCountDefault('t1', false); expect(await loadNoWorkerCountDefault('t1')).toBe(false);
    expect(await loadNoWorkerCountDefault(null)).toBe(false); await saveNoWorkerCountDefault(null, true); await saveNoWorkerCountDefault('missing', true);
    expect(await list('trade_types')).toHaveLength(1);
  });
  it('共用工地：寫入工種列產生 trade 的 memory-entry outbox，payload 帶 noWorkerCountDefault', async () => {
    context.scope = { userId: 'u1', siteId: 's1' } as SharedScope;
    await put('trade_types', tradeRow('t1', '模板')); await saveNoWorkerCountDefault('t1', true);
    const ops = (await list('sync_outbox')).filter((row: any) => row.entity === 'memory-entry');
    expect(ops).toHaveLength(1); expect(ops[0].payload).toMatchObject({ id: 't1', kind: 'trade', parent_id: null, payload: { noWorkerCountDefault: true } });
    expect(await list('memory_partitions')).toHaveLength(1);
    expect((await list('memory_partitions'))[0].id).toBe('u1:s1');
  });
});

describe('職稱的上層工種落地', () => {
  it('共用工地：只有職安卡的工班，工種與職稱都有 outbox，職稱依賴工種', async () => {
    context.scope = { userId: 'u1', siteId: 's1' } as SharedScope;
    const r = createDailyDraft(null, '', '2026-12-01'); r.safetyCards = [group({ tradeTypeId: null })];
    await recordMemoryApplications(r);
    const ops = (await list('sync_outbox')).filter((row: any) => row.entity === 'memory-entry') as any[];
    const trade = ops.find((o) => o.payload.kind === 'trade'); const title = ops.find((o) => o.payload.kind === 'job-title');
    expect(trade).toBeTruthy(); expect(title.payload).toMatchObject({ parent_id: trade.entityId, learning_delta: { usage: 1, finalized: 0 } }); expect(title.dependsOnEntityIds).toEqual([trade.entityId]);
  });
});

describe('損壞資料備份欄位不上雲', () => {
  it('invalid* 欄位不產生 set，upsert 也會去掉', async () => {
    const { buildFieldMutations } = await import('../../src/sync/field-mutations');
    const role = { id: 'r1', title: 'x', registrations: [], invalidRegistrations: 'bad' };
    const after = { safetyCards: [{ id: 'g1', safetyRoles: [role], invalidSafetyRoles: 'bad' }], invalidSafetyCards: 'bad' };
    const changes = buildFieldMutations('daily', { safetyCards: [] }, after);
    expect(JSON.stringify(changes)).not.toContain('invalid');
  });
});

describe('備份匯入本機偏好', () => {
  it('首頁顯示只在本機沒有時採用；課程日期取聯集', async () => {
    await put('app_settings', { id: 'safety-course-dates', byTrade: { 模板: ['2027-01-15'] } });
    const backup = await exportMemories();
    backup.data.app_settings = [{ id: 'home-visibility', daily: true, safetyCard: false, water: false, finalize: true, junk: 'x' }, { id: 'safety-course-dates', byTrade: { 模板: ['2027-02-21', 'bad'] } }];
    await mergeMemoryBackup(backup);
    expect(await get('app_settings', 'home-visibility')).toEqual({ id: 'home-visibility', daily: true, safetyCard: false, water: false, finalize: true });
    expect((await get('app_settings', 'safety-course-dates') as { byTrade: Record<string, string[]> }).byTrade).toEqual({ 模板: ['2027-01-15', '2027-02-21'] });
    backup.data.app_settings = [{ id: 'home-visibility', daily: false, safetyCard: true, water: true, finalize: true }];
    await mergeMemoryBackup(backup);
    expect((await get('app_settings', 'home-visibility') as { water: boolean }).water).toBe(false);
  });
});
