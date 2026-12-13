// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SharedScope } from '../../src/domain/shared';
import type { DailyController } from '../../src/daily/daily-controller';
import { createDailyDraft } from '../../src/domain/daily';
import type { SyncRunResult } from '../../src/sync/engine';

const sync = vi.hoisted(() => ({ scope: null as SharedScope | null, run: vi.fn(), cursor: vi.fn(), draft: vi.fn(), memories: vi.fn(), operations: vi.fn() }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => sync.scope }));
vi.mock('../../src/sync/engine', () => ({ runSyncOnce: sync.run, loadLastPulledAt: sync.cursor }));
vi.mock('../../src/data/daily-repository', () => ({ loadDailyDraftForDate: sync.draft, listMemories: sync.memories, listMaterialTypes: vi.fn(async () => []), listMaterialMemory: vi.fn(async () => []) }));
vi.mock('../../src/data/memory-partition', () => ({ persistActiveMemoryPartition: vi.fn(async () => {}), restoreActiveMemoryPartition: vi.fn(async () => {}) }));
vi.mock('../../src/data/water-partition', () => ({ persistActiveWaterPartition: vi.fn(async () => {}), restoreActiveWaterPartition: vi.fn(async () => {}) }));
vi.mock('../../src/data/remote/site-repository', () => ({ listAccessibleSites: vi.fn(async () => []) }));
vi.mock('../../src/data/local/shared-context', () => ({ cacheActiveSiteRole: vi.fn() }));
vi.mock('../../src/data/remote/supabase-client', () => ({ getSupabaseClient: vi.fn() }));
vi.mock('../../src/sync/outbox', () => ({ dailyOperationDate: vi.fn(), listAllOperations: sync.operations }));
vi.mock('../../src/sync/realtime', () => ({ subscribeToSiteChanges: vi.fn() }));
vi.mock('../../src/main', () => ({ parseRoute: () => ({ module: 'daily', page: 'main' }), renderApp: vi.fn() }));
vi.mock('../../src/daily/views/daily-view', () => ({ updateDailySaveStatus: vi.fn() }));
vi.mock('../../src/daily/views/material-view', () => ({ materialDirty: () => false }));
vi.mock('../../src/daily/views/contact-view', () => ({ contactDirty: () => false }));
vi.mock('../../src/daily/views/daily-entry', () => ({ capturePendingWork: vi.fn(), commitInputMemories: vi.fn(async () => {}) }));

vi.stubGlobal('document', { createElement: () => ({ dataset: {} }) });
const { appState, settingsState } = await import('../../src/app/state');
const { syncActiveSiteNow, scheduleBackgroundSync, switchActiveDataPartition } = await import('../../src/app/sync-runtime');
let resolveSync: (result: SyncRunResult) => void;
const result = { dailyApplied: 1, dailyPulled: 1, memoryApplied: 1, memoryPulled: 1, waterApplied: 1, waterPulled: 1, conflicts: 0, failed: 0 } as SyncRunResult;

beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', { hidden: false, activeElement: null });
  vi.stubGlobal('location', { hash: '#daily' });
  settingsState.dirty = false;
  sync.scope = { userId: 'user-a', siteId: 'site-a' };
  sync.run.mockImplementation(() => new Promise<SyncRunResult>((resolve) => { resolveSync = resolve; }));
  sync.cursor.mockImplementation(async (scope: SharedScope) => `${scope.userId}-cursor`);
  sync.memories.mockResolvedValue([]); sync.operations.mockResolvedValue([]);
  const report = createDailyDraft('site-a', 'A 的草稿', '2026-11-30');
  appState.daily = { report, expandedId: null, flush: vi.fn(async () => {}), replaceReport: vi.fn((next) => { appState.daily.report = next; }), mergeRemote: vi.fn() } as unknown as DailyController;
  Object.assign(appState, { activeSyncEpoch: 0, workspaceLoadError: '', syncInFlight: false, workspaceSwitching: false, dateSwitching: false, backgroundSyncTimer: undefined, memoryCommitTail: Promise.resolve(), lastPulledAt: 'a-cursor', syncFeedback: 'A 同步中', accountFeedback: '', accountError: '', subscribedSiteId: 'site-a', accountActiveSiteId: 'site-a', accountActiveSiteRole: 'owner', accountSites: [{ id: 'site-a', role: 'owner' }], water: { refresh: vi.fn() } });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('同步認證 epoch 作廢', () => {
  it('同步完成後讀取游標途中切換帳號，舊回應不回寫', async () => {
    sync.run.mockResolvedValue(result);
    let finish!: (value: string) => void;
    sync.cursor.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    const pending = syncActiveSiteNow();
    await vi.waitFor(() => expect(sync.cursor).toHaveBeenCalledTimes(1));
    appState.activeSyncEpoch++;
    appState.lastPulledAt = 'b-cursor';
    finish('stale');
    expect(await pending).toBeNull();
    expect(appState.lastPulledAt).toBe('b-cursor');
    expect(sync.draft).not.toHaveBeenCalled();
  });

  for (const mode of ['立即同步', '背景同步'] as const) {
    it.each(['切換帳號', '登出'] as const)(`${mode}：A 的同步在%s後才完成，不能覆寫新草稿、cursor 與 feedback`, async (action) => {
      const manual = mode === '立即同步' ? syncActiveSiteNow() : null;
      if (!manual) { scheduleBackgroundSync(); await vi.advanceTimersByTimeAsync(350); }
      await vi.waitFor(() => expect(sync.run).toHaveBeenCalledTimes(1));
      expect(sync.run.mock.calls[0][0]).toEqual({ userId: 'user-a', siteId: 'site-a' });
      const nextReport = createDailyDraft(null, action === '登出' ? '本機草稿' : 'B 的草稿', '2026-11-30');
      sync.draft.mockResolvedValue(nextReport);
      await switchActiveDataPartition(async () => { sync.scope = action === '登出' ? null : { userId: 'user-b', siteId: 'site-b' }; });
      expect(appState.activeSyncEpoch).toBe(1);
      expect(appState.daily.report).toEqual(nextReport);
      const cursorAfterSwitch = appState.lastPulledAt;
      expect(cursorAfterSwitch).toBe(action === '登出' ? null : 'user-b-cursor');
      appState.syncFeedback = '新工作區提示'; appState.accountFeedback = '新帳號提示';
      sync.cursor.mockClear(); sync.draft.mockClear(); sync.memories.mockClear();
      resolveSync(result);
      if (manual) expect(await manual).toBeNull();
      else await vi.waitFor(() => expect(appState.syncInFlight).toBe(false));
      expect(appState.daily.report).toEqual(nextReport); expect(appState.daily.mergeRemote).not.toHaveBeenCalled();
      expect(appState.lastPulledAt).toBe(cursorAfterSwitch);
      expect(appState.syncFeedback).toBe('新工作區提示'); expect(appState.accountFeedback).toBe('新帳號提示'); expect(appState.accountError).toBe('');
      expect(sync.cursor).not.toHaveBeenCalled(); expect(sync.draft).not.toHaveBeenCalled(); expect(sync.memories).not.toHaveBeenCalled();
      expect(appState.water!.refresh).not.toHaveBeenCalled(); expect(appState.syncInFlight).toBe(false);
    });
  }
});

it('切換後分區還原失敗，不得排程背景同步或啟動手動同步', async () => {
  const { restoreActiveWaterPartition } = await import('../../src/data/water-partition');
  vi.mocked(restoreActiveWaterPartition).mockRejectedValueOnce(new Error('水位分區無法讀取'));
  await expect(switchActiveDataPartition(async () => { sync.scope = null; })).rejects.toThrow('水位分區無法讀取');
  expect(appState.workspaceLoadError).toContain('重新載入');
  expect(appState.workspaceSwitching).toBe(true);
  expect(appState.backgroundSyncTimer).toBeUndefined();
  expect(await syncActiveSiteNow()).toBeNull();
  expect(sync.run).not.toHaveBeenCalled();
});
