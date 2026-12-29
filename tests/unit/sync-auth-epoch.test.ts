// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SharedScope } from '../../src/domain/shared';
import type { DailyController } from '../../src/daily/daily-controller';
import type { Session } from '@supabase/supabase-js';
import { createContact, createDailyDraft, createTrade, createWorkItem, type DailyReportV3 } from '../../src/domain/daily';
import type { SyncRunResult } from '../../src/sync/engine';
import { subscribeToSiteChanges } from '../../src/sync/realtime';
import { authStorageKey, getSupabaseClient, storedSessionUserId } from '../../src/data/remote/supabase-client';
import { persistActiveMemoryPartition } from '../../src/data/memory-partition';
import { persistActiveWaterPartition } from '../../src/data/water-partition';
import { renderApp } from '../../src/main';

const sync = vi.hoisted(() => ({ scope: null as SharedScope | null, loadScope: vi.fn<() => Promise<SharedScope | null>>(), run: vi.fn(), cursor: vi.fn(), draft: vi.fn(), memories: vi.fn(), operations: vi.fn(), earlier: vi.fn(), save: vi.fn(), notify: vi.fn() }));
vi.mock('../../src/app/react-store', () => ({ notifyReact: sync.notify }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: sync.loadScope }));
vi.mock('../../src/sync/engine', () => ({ runSyncOnce: sync.run, loadLastPulledAt: sync.cursor }));
vi.mock('../../src/data/daily-repository', () => ({ loadDailyDraftForDate: sync.draft, loadEarlierDailyDrafts: sync.earlier, saveDailyDraft: sync.save, listMemories: sync.memories, listMaterialTypes: vi.fn(async () => []), listMaterialMemory: vi.fn(async () => []) }));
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
const { app, appState, settingsState } = await import('../../src/app/state');
const { addDueContact, automaticDateNotice } = await import('../../src/app/workspace-events');
const { DailyController: Controller } = await import('../../src/daily/daily-controller');
const { dueCandidates } = await import('../../src/daily/carry-forward');
const { withWorkspaceLock } = await import('../../src/sync/workspace-lock');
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

describe('到期聯絡加入的作廢', () => {
  const earlier = () => {
    const report = createDailyDraft('site-a', '', '2026-11-29'); const stamp = report.updatedAt;
    report.contacts = [{ ...createContact(0), tradeNameSnapshot: '混凝土', vendorNameSnapshot: '乙廠商', items: [{ id: 'task', content: '預定11/30(一)澆置', sortOrder: 0, createdAt: stamp, updatedAt: stamp }] }];
    return [report];
  };
  const works = () => appState.daily.report.tradeSections.flatMap((trade) => trade.workItems.map((work) => work.taskTextSnapshot));
  const switchSite = (siteId: string) => switchActiveDataPartition(async () => {
    sync.scope = { userId: 'user-a', siteId }; appState.accountActiveSiteId = siteId;
    appState.accountSites = [{ id: siteId, role: 'owner' }] as typeof appState.accountSites;
  });
  const saved = () => sync.save.mock.calls.flatMap(([report]) => (report as DailyReportV3).tradeSections);
  let finish: () => void;
  /** Presses the real add button handler while its draft query is still unanswered. */
  async function press() {
    const [selected] = dueCandidates(earlier(), appState.daily.report);
    const stale = earlier();
    sync.earlier.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(stale); }));
    return { selected, adding: addDueContact(selected) };
  }
  beforeEach(() => {
    automaticDateNotice.carried = false;
    vi.stubGlobal('window', { setTimeout, clearTimeout, dispatchEvent: vi.fn() });
    sync.earlier.mockImplementation(async () => earlier());
    sync.save.mockImplementation(async (report: DailyReportV3) => structuredClone(report));
    sync.draft.mockResolvedValue(undefined);
    Object.assign(appState, { finalizeInFlight: false });
    appState.daily = new Controller(createDailyDraft(null, '', '2026-11-30'), undefined, true);
  });

  it('查詢未回來時切換工地，不寫入新工地，之後仍可加入', async () => {
    const { selected, adding } = await press();
    await switchSite('site-b');
    finish(); await adding;
    expect(sync.save).not.toHaveBeenCalled(); expect(works()).toEqual([]);
    expect(app.inert).toBeFalsy();
    await addDueContact(selected);
    expect(works()).toEqual(['澆置']); expect(sync.save).toHaveBeenCalledTimes(1);
  });
  it('A→B→A 切換後舊的加入作業仍作廢', async () => {
    const { adding } = await press();
    await switchSite('site-b'); await switchSite('site-a');
    finish(); await adding;
    // Switching itself saves the empty draft it flushes; none of those saves may carry the old job's work.
    expect(saved()).toEqual([]); expect(works()).toEqual([]);
  });
  it('查詢途中由編輯者降為檢視者時不寫入', async () => {
    const { adding } = await press();
    appState.accountSites = [{ id: 'site-a', role: 'viewer' }] as typeof appState.accountSites;
    finish(); await adding;
    expect(sync.save).not.toHaveBeenCalled(); expect(works()).toEqual([]); expect(app.inert).toBeFalsy();
  });
  it('保存排隊期間降為檢視者時，不寫入加入的工項', async () => {
    let release!: () => void;
    sync.save.mockImplementationOnce((report: DailyReportV3) => new Promise((resolve) => { release = () => resolve(structuredClone(report)); }));
    appState.daily.update(() => { appState.daily.report.siteNameSnapshot = '先前的輸入'; });
    const flush = vi.spyOn(appState.daily, 'flush');
    const { adding } = await press();
    finish();
    await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1));
    appState.accountSites = [{ id: 'site-a', role: 'viewer' }] as typeof appState.accountSites;
    release(); await adding;
    expect(works()).toEqual([]);
    expect(saved()).toEqual([]);
  });
  it('同步只拉到前一日資料時遞增 historyVersion 並通知畫面', async () => {
    sync.run.mockResolvedValue(result);
    const before = automaticDateNotice.historyVersion;
    await syncActiveSiteNow();
    expect(appState.daily.report.tradeSections).toEqual([]);
    expect(automaticDateNotice.historyVersion).toBe(before + 1);
    expect(sync.notify).toHaveBeenCalled();
  });

  const changes: [string, (rows: DailyReportV3[]) => void][] = [
    ['改期', (rows) => { rows[0].contacts[0].items[0].content = '預定12/02(三)澆置'; }],
    ['刪除', (rows) => { rows[0].contacts = []; }],
  ];
  const changed = (change: (rows: DailyReportV3[]) => void) => { const rows = earlier(); change(rows); sync.earlier.mockImplementation(async () => structuredClone(rows)); };
  it.each(changes)('查詢未回來時同步收到來源%s，舊回應不寫入也不顯示成功', async (_name, change) => {
    const { adding } = await press();
    changed(change);
    sync.run.mockResolvedValue(result);
    await syncActiveSiteNow();
    automaticDateNotice.carried = false;
    finish(); await adding;
    expect(sync.save).not.toHaveBeenCalled(); expect(works()).toEqual([]);
    expect(automaticDateNotice.carried).toBe(false);
  });
  it.each(changes)('同步持有工作區鎖、資料已%s落庫但版本尚未遞增時，加入會等鎖並重讀', async (_name, change) => {
    let land!: () => void;
    const syncing = withWorkspaceLock(() => new Promise<void>((resolve) => { land = () => { changed(change); resolve(); }; }));
    const [selected] = dueCandidates(earlier(), appState.daily.report);
    const adding = addDueContact(selected);
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.save).not.toHaveBeenCalled();
    land(); await syncing; await adding;
    expect(sync.save).not.toHaveBeenCalled(); expect(works()).toEqual([]);
  });
  it('切換工地清除上一工地的加入成功通知與計時器', async () => {
    await addDueContact(dueCandidates(earlier(), appState.daily.report)[0]);
    expect(automaticDateNotice.carried).toBe(true);
    const timers = vi.getTimerCount();
    await switchSite('site-b');
    expect(automaticDateNotice.carried).toBe(false);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timers);
  });

  /** Holds the workspace lock like a slow sync pass, with an add already waiting behind it. */
  async function addBehindSync() {
    let release!: () => void;
    const syncing = withWorkspaceLock(() => new Promise<void>((resolve) => { release = resolve; }));
    const adding = addDueContact(dueCandidates(earlier(), appState.daily.report)[0]);
    await vi.advanceTimersByTimeAsync(0);
    return async () => { release(); await syncing; await adding; };
  }
  it('等待同步鎖時頁面可輸入，期間手填同工項後不重複加入', async () => {
    app.inert = false;
    const finishSync = await addBehindSync();
    expect(app.inert).toBe(false);
    const trade = createTrade('混凝土', '乙廠商', 0);
    trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '澆置', note: '手填' }];
    appState.daily.update(() => { appState.daily.report.tradeSections = [trade]; });
    await finishSync();
    expect(works()).toEqual(['澆置']);
    expect(appState.daily.report.tradeSections[0].workItems[0].note).toBe('手填');
    expect(automaticDateNotice.carried).toBe(false); expect(app.inert).toBe(false);
  });
  it('等待同步鎖期間開始定稿則不寫入', async () => {
    const finishSync = await addBehindSync();
    appState.finalizeInFlight = true;
    await finishSync();
    expect(sync.save).not.toHaveBeenCalled(); expect(works()).toEqual([]);
  });
  it('加入結束時不解除其他流程設的頁面鎖', async () => {
    app.inert = false;
    const finishSync = await addBehindSync();
    app.inert = true;
    await finishSync();
    expect(app.inert).toBe(true);
    app.inert = false;
  });
});
