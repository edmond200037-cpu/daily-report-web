import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { get, list, put } from '../../src/data/db.js';
import { createDailyDraft, type DailyReportV3 } from '../../src/domain/daily';
import { buildSyncOperation } from '../../src/sync/outbox';
import { exportConflictBackups } from '../../src/sync/conflict-review';
import { resetSiteFromCloud } from '../../src/sync/engine';

const scope = { userId: 'member', siteId: 'site-a' };
const other = { userId: 'member', siteId: 'site-b' };
const date = '2026-12-20';
const draft = (name: string): DailyReportV3 => createDailyDraft(null, name, date);
const fake = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]>, failing: '' }));

vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => ({ userId: 'member', siteId: 'site-a' }) }));
vi.mock('../../src/data/remote/supabase-client', () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      const answer = (single: boolean) => table === fake.failing
        ? { data: null, error: { message: '連線中斷' } }
        : { data: single ? fake.tables[table]?.[0] ?? null : fake.tables[table] ?? [], error: null };
      const query = {
        select: () => query, eq: () => query, order: () => query,
        limit: async () => answer(false), range: async () => answer(false),
        single: async () => answer(true), maybeSingle: async () => answer(true),
      };
      return query;
    },
  }),
}));

const seed = async () => {
  const local = { ...draft('本機壞掉的內容'), shared: { ...scope, cloudId: 'cloud-id', reportDate: date, revision: 1 } };
  await put('live_report_draft', local);
  await put('draft_partitions', { id: `member:site-a:${date}`, ...scope, reportDate: date, report: local, updatedAt: date });
  await put('draft_partitions', { id: `member:site-b:${date}`, ...other, reportDate: date, report: draft('其他工地'), updatedAt: date });
  await put('sync_outbox', buildSyncOperation({ ...scope, entity: 'daily-patch', entityId: 'cloud-id', baseRevision: 1, payload: { reportDate: date, changes: [] } }));
  await put('sync_outbox', buildSyncOperation({ ...other, entity: 'daily-patch', entityId: 'b', baseRevision: 1, payload: { reportDate: date, changes: [] } }));
  await put('daily_reports', { id: 'final', outputText: '定稿' });
  await put('location_memories', { id: 'stale', name: '本機殘留' });
  await put('app_settings', { id: 'device-only', value: 1 });
  await put('memory_partitions', { id: 'member:site-a', ...scope, revision: 0, payload: { schemaVersion: 1, stores: { app_settings: [{ id: 'device-only', value: 1 }] } } });
};

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  fake.failing = '';
  fake.tables = {
    sites: [{ id: 'site-a' }],
    site_changes: [{ sequence: 7 }],
    daily_drafts: [{ id: 'cloud-id', report_date: date, payload: draft('雲端版本'), revision: 5 }],
    water_snapshots: [],
    memory_entries: [{ id: 'loc', kind: 'location', parent_id: null, normalized_name: '一樓', payload: { id: 'loc', name: '一樓' }, revision: 2, deleted_at: null }],
  };
});
afterEach(() => vi.unstubAllGlobals());

describe('備份並重抓雲端資料', () => {
  it('只把目前工地換成雲端版本，原資料進備份，定稿與其他工地不動', async () => {
    await seed();
    await resetSiteFromCloud(scope);

    expect(await get('live_report_draft', 'current')).toMatchObject({ siteNameSnapshot: '雲端版本', shared: { revision: 5 } });
    expect(await get('draft_partitions', `member:site-b:${date}`)).toMatchObject({ report: { siteNameSnapshot: '其他工地' } });
    expect((await list('sync_outbox') as Array<{ siteId: string }>).map((row) => row.siteId)).toEqual(['site-b']);
    expect(await list('daily_reports')).toEqual([{ id: 'final', outputText: '定稿' }]);
    expect(await list('location_memories')).toEqual([{ id: 'loc', name: '一樓' }]);
    expect(await list('app_settings')).toEqual([{ id: 'device-only', value: 1 }]);
    expect(await get('sync_cursors', 'member:site-a')).toMatchObject({ cursor: 7 });
    expect(await exportConflictBackups(scope)).toEqual([expect.objectContaining({
      currentDraft: expect.objectContaining({ siteNameSnapshot: '本機壞掉的內容' }),
      operations: [expect.objectContaining({ entity: 'daily-patch' })],
    })]);
  });

  it.each(['sites', 'site_changes', 'daily_drafts', 'water_snapshots', 'memory_entries'])('%s 讀取失敗時本機完全不變', async (table) => {
    await seed();
    fake.failing = table;
    await expect(resetSiteFromCloud(scope)).rejects.toThrow('本機資料未變更');
    expect(await get('live_report_draft', 'current')).toMatchObject({ siteNameSnapshot: '本機壞掉的內容' });
    expect(await list('sync_outbox')).toHaveLength(2);
    expect(await list('sync_recovery_backups')).toEqual([]);
  });
});
