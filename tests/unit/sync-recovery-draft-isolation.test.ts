import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { list, put } from '../../src/data/db.js';
import { createDailyDraft, type DailyReportV3 } from '../../src/domain/daily';
import type { SharedScope } from '../../src/domain/shared';
import { buildSyncOperation } from '../../src/sync/outbox';
import { applySyncRecovery, previewSyncRecovery } from '../../src/sync/recovery';

const scope = { userId: 'owner', siteId: 'site-a' };
const date = '2026-12-13';
const makeDraft = (name: string, shared?: SharedScope, reportDate = date): DailyReportV3 => {
  const draft = createDailyDraft(null, name, reportDate);
  if (shared) draft.shared = { ...shared, cloudId: 'old-id', reportDate, revision: 1 };
  return draft;
};
const fake = vi.hoisted(() => ({
  dailyRows: [] as Array<{ id: string; report_date: string; payload: DailyReportV3; revision: number }>,
}));
vi.mock('../../src/data/remote/supabase-client', () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        in: async () => {
          if (table !== 'daily_drafts') throw new Error('Unexpected daily recovery table');
          return { data: fake.dailyRows, error: null };
        },
        range: async () => {
          if (table !== 'memory_entries') throw new Error('Unexpected memory recovery table');
          return { data: [], error: null };
        },
      };
      return query;
    },
  }),
}));
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  fake.dailyRows = [];
});
afterEach(() => vi.unstubAllGlobals());

const seedRecovery = async () => {
  const remote = { id: 'new-id', report_date: date, payload: makeDraft('A 工地雲端草稿'), revision: 3 };
  fake.dailyRows = [remote];
  const operation = buildSyncOperation({
    ...scope, entity: 'daily-draft', entityId: 'old-id', baseRevision: 1, payload: makeDraft('A 工地待封存資料'),
  });
  operation.status = 'conflict';
  await put('sync_outbox', operation);
  const conflict = { id: operation.id, operationId: operation.id, ...scope, localPayload: operation.payload, remotePayload: remote.payload, remoteRevision: 3, createdAt: operation.createdAt };
  await put('sync_conflicts', conflict);
  const expectedReport = { ...remote.payload, shared: { ...scope, cloudId: remote.id, reportDate: date, revision: 3 } };
  return { remote, operation, conflict, expectedReport };
};

describe('修復舊日報同步項目的草稿隔離', () => {
  it.each([
    { name: '本機草稿', owner: undefined },
    { name: '其他工地草稿', owner: { ...scope, siteId: 'site-b' } },
    { name: '其他帳號草稿', owner: { ...scope, userId: 'another-owner' } },
  ])('封存舊操作並接管雲端版本時保留同日期的 $name', async ({ name, owner }) => {
    const existing = makeDraft(name, owner);
    await put('live_report_draft', existing);
    const { remote, operation, conflict, expectedReport } = await seedRecovery();

    const preview = await previewSyncRecovery(scope);
    expect(preview.legacyDaily).toBe(1);
    expect(await applySyncRecovery(scope, preview.fingerprint)).toMatchObject({ archived: 1, requeued: 0 });
    expect(await list('live_report_draft')).toEqual([existing]);
    expect(await list('draft_partitions')).toEqual([expect.objectContaining({ ...scope, reportDate: date, report: expectedReport })]);
    expect(await list('sync_recovery_backups')).toEqual([expect.objectContaining({ ...scope, operation, conflict, remotePayload: remote.payload })]);
    expect(await list('sync_outbox')).toEqual([]);
    expect(await list('sync_conflicts')).toEqual([]);
  });

  it.each([
    { name: '沒有即時草稿', existing: undefined },
    { name: '即時草稿屬於同帳號、工地及日期', existing: makeDraft('A 工地既有草稿', scope) },
  ])('$name時仍更新即時草稿', async ({ existing }) => {
    if (existing) await put('live_report_draft', existing);
    const { expectedReport } = await seedRecovery();

    const preview = await previewSyncRecovery(scope);
    expect(await applySyncRecovery(scope, preview.fingerprint)).toMatchObject({ archived: 1, requeued: 0 });
    expect(await list('live_report_draft')).toEqual([expectedReport]);
  });
});
