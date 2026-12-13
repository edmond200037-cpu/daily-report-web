import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { list, put } from '../../src/data/db.js';
import { createDailyDraft, type DailyReportV3 } from '../../src/domain/daily';
import type { SharedScope } from '../../src/domain/shared';
import { runSyncOnce } from '../../src/sync/engine';
import { buildSyncOperation } from '../../src/sync/outbox';

const scope = { userId: 'editor', siteId: 'site-a' };
const date = '2026-12-13';
const draft = (name: string, owner?: SharedScope): DailyReportV3 => {
  const report = createDailyDraft(null, name, date);
  if (owner) report.shared = { ...owner, cloudId: 'old-cloud-id', reportDate: date, revision: 1 };
  return report;
};
const state = vi.hoisted(() => ({
  changes: [] as Array<{ sequence: number; entity: string; entity_id: string; operation: 'upsert'; revision: number }>,
  remote: null as { id: string; report_date: string; payload: DailyReportV3; revision: number } | null,
  pulls: 0,
}));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => scope }));
vi.mock('../../src/data/remote/supabase-client', () => ({
  getSupabaseClient: () => ({
    rpc: async (name: string) => ({
      data: name === 'pull_site_changes'
        ? state.pulls++ === 0 ? state.changes : []
        : { status: 'applied', entity_id: 'cloud-id', revision: 2 },
      error: null,
    }),
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({ data: state.remote, error: null }),
      };
      return chain;
    },
  }),
}));
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  state.changes = [];
  state.remote = null;
  state.pulls = 0;
});
afterEach(() => vi.unstubAllGlobals());

const queueDraftPatch = () => put('sync_outbox', buildSyncOperation({
  ...scope, entity: 'daily-patch', entityId: 'old-cloud-id', baseRevision: 1, payload: { reportDate: date, changes: [] },
}));
const offerRemoteDraft = () => {
  state.remote = { id: 'cloud-id', report_date: date, payload: draft('A 工地雲端'), revision: 2 };
  state.changes = [{ sequence: 1, entity: 'daily-draft', entity_id: 'cloud-id', operation: 'upsert', revision: 2 }];
};

describe('草稿同步隔離', () => {
  it.each([
    { name: '本機草稿', owner: undefined },
    { name: '另一工地草稿', owner: { ...scope, siteId: 'site-b' } },
    { name: '另一帳號草稿', owner: { ...scope, userId: 'another-editor' } },
  ])('同步確認不能將 $name 重新歸入目前共用工地', async ({ name, owner }) => {
    const current = draft(name, owner);
    await put('live_report_draft', current);
    await queueDraftPatch();

    expect((await runSyncOnce(scope)).dailyApplied).toBe(1);
    expect(await list('sync_outbox')).toEqual([]);
    expect(await list('live_report_draft')).toEqual([current]);
    expect(await list('draft_partitions')).toEqual([]);
  });

  it('同一帳號、工地及日期的舊共用草稿可建立分區', async () => {
    const current = draft('A 工地舊草稿', scope);
    await put('live_report_draft', current);
    await queueDraftPatch();

    expect((await runSyncOnce(scope)).dailyApplied).toBe(1);
    const matched = { ...current, shared: { ...current.shared, cloudId: 'cloud-id', revision: 2 } };
    expect(await list('live_report_draft')).toEqual([matched]);
    expect(await list('draft_partitions')).toEqual([expect.objectContaining({ ...scope, reportDate: date, report: matched })]);
  });

  it('有共用草稿分區時確認只更新該分區，不碰本機草稿', async () => {
    const current = draft('本機草稿');
    const shared = draft('A 工地草稿', scope);
    await put('live_report_draft', current);
    await put('draft_partitions', { ...scope, id: `${scope.userId}:${scope.siteId}:${date}`, reportDate: date, report: shared, updatedAt: shared.updatedAt });
    await queueDraftPatch();

    expect((await runSyncOnce(scope)).dailyApplied).toBe(1);
    expect(await list('live_report_draft')).toEqual([current]);
    expect(await list('draft_partitions')).toEqual([expect.objectContaining({ report: { ...shared, shared: { ...shared.shared, cloudId: 'cloud-id', revision: 2 } } })]);
  });

  it('下載並重播待同步操作時保留同一天的本機草稿', async () => {
    const current = draft('本機草稿');
    await put('live_report_draft', current);
    await queueDraftPatch();
    offerRemoteDraft();

    expect(await runSyncOnce(scope)).toMatchObject({ dailyPulled: 1, dailyApplied: 1 });
    expect(await list('live_report_draft')).toEqual([current]);
    expect(await list('draft_partitions')).toEqual([expect.objectContaining({ ...scope, reportDate: date, report: expect.objectContaining({ siteNameSnapshot: 'A 工地雲端' }) })]);
  });

  it('沒有本機操作的下載仍保留既有本機衝突流程', async () => {
    const current = draft('本機草稿');
    await put('live_report_draft', current);
    offerRemoteDraft();

    expect(await runSyncOnce(scope)).toMatchObject({ conflicts: 1, dailyPulled: 0 });
    expect(await list('live_report_draft')).toEqual([current]);
    expect(await list('sync_conflicts')).toEqual([expect.objectContaining({ ...scope, localPayload: current })]);
  });
});
