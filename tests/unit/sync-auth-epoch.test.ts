// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SharedScope } from '../../src/domain/shared';
import type { DailyController } from '../../src/daily/daily-controller';
import type { Session } from '@supabase/supabase-js';
import { createDailyDraft } from '../../src/domain/daily';
import type { SyncRunResult } from '../../src/sync/engine';
import { subscribeToSiteChanges } from '../../src/sync/realtime';
import { authStorageKey, getSupabaseClient, storedSessionUserId } from '../../src/data/remote/supabase-client';
import { persistActiveMemoryPartition } from '../../src/data/memory-partition';
import { persistActiveWaterPartition } from '../../src/data/water-partition';
import { renderApp } from '../../src/main';

const sync = vi.hoisted(() => ({ scope: null as SharedScope | null, loadScope: vi.fn<() => Promise<SharedScope | null>>(), run: vi.fn(), cursor: vi.fn(), draft: vi.fn(), memories: vi.fn(), operations: vi.fn() }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: sync.loadScope }));
vi.mock('../../src/sync/engine', () => ({ runSyncOnce: sync.run, loadLastPulledAt: sync.cursor }));
vi.mock('../../src/data/daily-repository', () => ({ loadDailyDraftForDate: sync.draft, listMemories: sync.memories, listMaterialTypes: vi.fn(async () => []), listMaterialMemory: vi.fn(async () => []) }));
vi.mock('../../src/data/memory-partition', () => ({ persistActiveMemoryPartition: vi.fn(async () => {}), restoreActiveMemoryPartition: vi.fn(async () => {}) }));
vi.mock('../../src/data/water-partition', () => ({ persistActiveWaterPartition: vi.fn(async () => {}), restoreActiveWaterPartition: vi.fn(async () => {}) }));
vi.mock('../../src/data/remote/site-repository', () => ({ listAccessibleSites: vi.fn(async () => []) }));
vi.mock('../../src/data/local/shared-context', () => ({ cacheActiveSiteRole: vi.fn() }));
const config = vi.hoisted(() => ({ mode: 'shared', supabaseUrl: 'https://test.supabase.co' }));
vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: config }));
vi.mock('../../src/data/remote/supabase-client', async (original) => ({
  ...await original<typeof import('../../src/data/remote/supabase-client')>(),
  getSupabaseClient: vi.fn(() => { throw new Error('測試環境禁止初始化 Supabase SDK'); }),
}));
vi.mock('../../src/sync/outbox', () => ({ dailyOperationDate: vi.fn(), listAllOperations: sync.operations }));
vi.mock('../../src/sync/realtime', () => ({ subscribeToSiteChanges: vi.fn() }));
vi.mock('../../src/main', () => ({ parseRoute: () => ({ module: 'daily', page: 'main' }), renderApp: vi.fn() }));
vi.mock('../../src/daily/views/daily-view', () => ({ updateDailySaveStatus: vi.fn() }));
vi.mock('../../src/daily/views/material-view', () => ({ materialDirty: () => false }));
vi.mock('../../src/daily/views/contact-view', () => ({ contactDirty: () => false }));
vi.mock('../../src/daily/views/daily-entry', () => ({ capturePendingWork: vi.fn(), commitInputMemories: vi.fn(async () => {}) }));

vi.stubGlobal('document', { createElement: () => ({ dataset: {} }) });
const { appState, settingsState } = await import('../../src/app/state');
const { bindBackgroundSync, syncActiveSiteNow, scheduleBackgroundSync, switchActiveDataPartition } = await import('../../src/app/sync-runtime');
let resolveSync: (result: SyncRunResult) => void;
const result = { dailyApplied: 1, dailyPulled: 1, memoryApplied: 1, memoryPulled: 1, waterApplied: 1, waterPulled: 1, conflicts: 0, failed: 0 } as SyncRunResult;

beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers();
  config.mode = 'shared';
  config.supabaseUrl = 'https://test.supabase.co';
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', { hidden: false, activeElement: null });
  vi.stubGlobal('location', { hash: '#daily' });
  settingsState.dirty = false;
  sync.scope = { userId: 'user-a', siteId: 'site-a' };
  sync.loadScope.mockImplementation(async () => sync.scope);
  sync.run.mockImplementation(() => new Promise<SyncRunResult>((resolve) => { resolveSync = resolve; }));
  sync.cursor.mockImplementation(async (scope: SharedScope) => `${scope.userId}-cursor`);
  sync.memories.mockResolvedValue([]); sync.operations.mockResolvedValue([]);
  const report = createDailyDraft('site-a', 'A 的草稿', '2026-11-30');
  appState.daily = { report, expandedId: null, flush: vi.fn(async () => {}), replaceReport: vi.fn((next) => { appState.daily.report = next; }), mergeRemote: vi.fn() } as unknown as DailyController;
  Object.assign(appState, { activeSyncEpoch: 0, workspaceLoadError: '', syncInFlight: false, workspaceSwitching: false, dateSwitching: false, backgroundSyncTimer: undefined, memoryCommitTail: Promise.resolve(), lastPulledAt: 'a-cursor', syncFeedback: 'A 同步中', accountFeedback: '', accountError: '', subscribedSiteId: 'site-a', unsubscribeSiteChanges: null, accountActiveSiteId: 'site-a', accountActiveSiteRole: 'owner', accountSites: [{ id: 'site-a', role: 'owner' }], water: { refresh: vi.fn() } });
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

  it.each(['無 scope', '讀取失敗', '舊 scope'])('A 的背景 scope 延遲回傳「%s」時保留 B 的 Realtime 訂閱', async (outcome) => {
    const oldScope = { userId: 'user-a', siteId: 'site-a' };
    const newScope = { userId: 'user-b', siteId: 'site-b' };
    let finishOldLookup!: () => void;
    sync.loadScope.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finishOldLookup = () => {
        if (outcome === '讀取失敗') reject(new Error('舊 scope 無法取得'));
        else resolve(outcome === '舊 scope' ? oldScope : null);
      };
    }));
    const unsubscribeOld = vi.fn();
    const unsubscribeNew = vi.fn();
    appState.unsubscribeSiteChanges = unsubscribeOld;
    vi.mocked(subscribeToSiteChanges).mockReturnValue(unsubscribeNew);
    sync.run.mockResolvedValue({ ...result, dailyPulled: 0, memoryPulled: 0, waterPulled: 0 });

    scheduleBackgroundSync();
    await vi.advanceTimersByTimeAsync(350);
    expect(sync.loadScope).toHaveBeenCalledTimes(1);
    expect(sync.run).not.toHaveBeenCalled();

    await switchActiveDataPartition(async () => { sync.scope = newScope; });
    await vi.advanceTimersByTimeAsync(350);
    expect(subscribeToSiteChanges).toHaveBeenCalledExactlyOnceWith(newScope, expect.any(Function));
    expect(unsubscribeOld).toHaveBeenCalledTimes(1);
    const newSubscription = appState.subscribedSiteId;
    expect(newSubscription).not.toBeNull();

    finishOldLookup();
    await vi.advanceTimersByTimeAsync(0);
    expect(appState.subscribedSiteId).toBe(newSubscription);
    expect(appState.unsubscribeSiteChanges).toBe(unsubscribeNew);
    expect(unsubscribeNew).not.toHaveBeenCalled();
    expect(subscribeToSiteChanges).toHaveBeenCalledTimes(1);
    expect(sync.run).toHaveBeenCalledExactlyOnceWith(newScope, false, expect.any(Function));
  });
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

describe('跨分頁身分變更', () => {
  const date = '2026-11-30';
  const quietResult = { ...result, dailyPulled: 0, memoryPulled: 0, waterPulled: 0 };
  const sessionFor = (id: string, accessToken: string) => ({
    access_token: accessToken, user: { id, email: `${id}@example.test` },
  } as Session);

  // Node 沒有 StorageEvent。使用 EventTarget 分派與瀏覽器相同的事件欄位，並先更新共用 storage。
  class TabStorageEvent extends Event {
    readonly key: string;
    readonly oldValue: string | null;
    readonly newValue: string | null;
    readonly storageArea: Storage;
    readonly url = 'https://example.test/#settings/account';

    constructor(key: string, oldValue: string | null, newValue: string | null, storageArea: Storage) {
      super('storage');
      this.key = key;
      this.oldValue = oldValue;
      this.newValue = newValue;
      this.storageArea = storageArea;
    }
  }

  function openTab(enabled = true) {
    const key = authStorageKey();
    const oldSession = sessionFor('user-a', 'initial');
    const entries = new Map([[key, JSON.stringify(oldSession)], ['unrelated-setting', JSON.stringify(oldSession)]]);
    const storage: Storage = {
      get length() { return entries.size; },
      clear: () => entries.clear(),
      getItem: (name) => entries.get(name) ?? null,
      key: (index) => [...entries.keys()][index] ?? null,
      removeItem: (name) => { entries.delete(name); },
      setItem: (name, value) => { entries.set(name, value); },
    };
    const tab = Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval, localStorage: storage, location });
    const page = Object.assign(new EventTarget(), { hidden: false, activeElement: null });
    vi.stubGlobal('window', tab);
    vi.stubGlobal('document', page);
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('StorageEvent', TabStorageEvent);
    config.mode = enabled ? 'shared' : 'local';
    if (!enabled) config.supabaseUrl = '';
    appState.accountAuth = { enabled, session: enabled ? oldSession : null, user: enabled ? oldSession.user : null };
    appState.accountLoadVersion = 0;
    appState.renderedRoute = { module: 'account', page: 'main' };
    sync.loadScope.mockImplementation(async () => {
      const userId = enabled ? storedSessionUserId() : null;
      return userId ? { userId, siteId: 'site-a' } : null;
    });
    bindBackgroundSync();

    return {
      tab, page, key,
      updateStorage(name: string, value: string | null) {
        const previous = storage.getItem(name);
        if (value === null) storage.removeItem(name);
        else storage.setItem(name, value);
        tab.dispatchEvent(new TabStorageEvent(name, previous, value, storage));
      },
    };
  }

  it.each(['同帳號 token 更新', '無關的 localStorage 鍵'])('%s時保留目前訂閱並繼續同步', async (change) => {
    const { tab, key, updateStorage } = openTab();
    const unsubscribe = vi.fn();
    vi.mocked(subscribeToSiteChanges).mockReturnValue(unsubscribe);
    tab.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(350);
    expect(sync.run).toHaveBeenCalledTimes(1);
    const epoch = appState.activeSyncEpoch;

    if (change === '同帳號 token 更新') updateStorage(key, JSON.stringify(sessionFor('user-a', 'refreshed')));
    else updateStorage('unrelated-setting', JSON.stringify(sessionFor('user-b', 'unrelated')));
    resolveSync(quietResult);
    await vi.advanceTimersByTimeAsync(0);

    expect(appState.activeSyncEpoch).toBe(epoch);
    expect(appState.accountAuth.user?.id).toBe('user-a');
    expect(appState.workspaceLoadError).toBe('');
    expect(renderApp).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(sync.cursor).toHaveBeenCalledExactlyOnceWith({ userId: 'user-a', siteId: 'site-a' });

    sync.run.mockResolvedValue(quietResult);
    tab.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(350);
    expect(sync.run).toHaveBeenCalledTimes(2);
    expect(subscribeToSiteChanges).toHaveBeenCalledTimes(1);
    expect(getSupabaseClient).not.toHaveBeenCalled();
  });

  it.each([
    ['登出', null],
    ['在同一工地換成 B 帳號', sessionFor('user-b', 'replacement')],
  ] as const)('另一分頁%s時中止舊訂閱和回應，保護新的草稿分區', async (_, nextSession) => {
    const { tab, page, key, updateStorage } = openTab();
    const unsubscribe = vi.fn();
    vi.mocked(subscribeToSiteChanges).mockReturnValue(unsubscribe);
    const oldDraft = appState.daily.report;
    const savedDrafts: string[] = [];
    vi.mocked(appState.daily.flush).mockImplementation(async () => { savedDrafts.push(appState.daily.report.siteNameSnapshot); });
    const nextDraft = createDailyDraft(nextSession ? 'site-a' : null, nextSession ? 'B 的草稿' : '本機草稿', date);
    sync.draft.mockResolvedValue(nextDraft);

    tab.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(350);
    expect(sync.run).toHaveBeenCalledTimes(1);
    expect(sync.run.mock.calls[0][0]).toEqual({ userId: 'user-a', siteId: 'site-a' });
    const oldEpoch = appState.activeSyncEpoch;
    const latePersist = sync.run.mock.calls[0][2] as () => Promise<void>;
    expect(latePersist).toBeTypeOf('function');
    const oldRealtime = vi.mocked(subscribeToSiteChanges).mock.calls[0][1];

    updateStorage(key, nextSession ? JSON.stringify(nextSession) : null);
    await vi.advanceTimersByTimeAsync(0);
    expect(storedSessionUserId()).toBe(nextSession?.user.id ?? null);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(appState.activeSyncEpoch).toBeGreaterThan(oldEpoch);
    expect(renderApp).toHaveBeenCalled();
    const reloadRequired = Boolean(appState.workspaceLoadError);
    if (reloadRequired) expect(appState.workspaceLoadError).toContain('重新載入');
    else {
      expect(appState.accountAuth.user?.id ?? null).toBe(nextSession?.user.id ?? null);
      expect(appState.daily.report).toEqual(nextDraft);
    }

    const activeDraft = appState.daily.report;
    const cursor = appState.lastPulledAt;
    const memoryWrites = vi.mocked(persistActiveMemoryPartition).mock.calls.length;
    const waterWrites = vi.mocked(persistActiveWaterPartition).mock.calls.length;
    // 模擬舊同步拿到鎖後，才嘗試執行它原本拿到的保存回呼。
    await Promise.allSettled([Promise.resolve().then(latePersist)]);
    expect(persistActiveMemoryPartition).toHaveBeenCalledTimes(memoryWrites);
    expect(persistActiveWaterPartition).toHaveBeenCalledTimes(waterWrites);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(savedDrafts).not.toContain('A 的草稿');
    if (reloadRequired) {
      expect(persistActiveMemoryPartition).not.toHaveBeenCalled();
      expect(persistActiveWaterPartition).not.toHaveBeenCalled();
    }

    sync.cursor.mockClear();
    resolveSync(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(appState.daily.mergeRemote).not.toHaveBeenCalled();
    expect(sync.cursor).not.toHaveBeenCalled();
    expect(appState.lastPulledAt).toBe(cursor);
    expect(appState.daily.report).toBe(activeDraft);
    expect(oldDraft.siteNameSnapshot).toBe('A 的草稿');
    expect(appState.water?.refresh).not.toHaveBeenCalled();

    page.hidden = false;
    oldRealtime();
    if (reloadRequired || !nextSession) tab.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(350);
    expect(sync.run).toHaveBeenCalledTimes(1);
    expect(getSupabaseClient).not.toHaveBeenCalled();
  });

  it('本機模式忽略殘留的共用 session 事件，也不初始化 SDK', async () => {
    const { tab, key, updateStorage } = openTab(false);
    const epoch = appState.activeSyncEpoch;
    updateStorage(key, null);
    tab.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(350);

    expect(appState.activeSyncEpoch).toBe(epoch);
    expect(appState.workspaceLoadError).toBe('');
    expect(appState.accountAuth).toEqual({ enabled: false, session: null, user: null });
    expect(renderApp).not.toHaveBeenCalled();
    expect(getSupabaseClient).not.toHaveBeenCalled();
    expect(sync.run).not.toHaveBeenCalled();
    expect(subscribeToSiteChanges).not.toHaveBeenCalled();
  });
});
