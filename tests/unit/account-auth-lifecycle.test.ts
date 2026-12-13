// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { Session } from '@supabase/supabase-js';
import { DailyController } from '../../src/daily/daily-controller';
import { createDailyDraft } from '../../src/domain/daily';
import { get, list, put } from '../../src/data/db.js';
import { saveDailyDraft, saveMemory } from '../../src/data/daily-repository';
import { persistActiveMemoryPartition } from '../../src/data/memory-partition';
import { persistActiveWaterPartition } from '../../src/data/water-partition';
import { renameSite, listAccessibleSites } from '../../src/data/remote/site-repository';

const auth = vi.hoisted(() => ({ session: null as Session | null, getSession: vi.fn(), signOut: vi.fn() }));
vi.mock('../../src/data/remote/supabase-client', () => ({ sharedBackendEnabled: () => true, storedSession: () => null, getSupabaseClient: () => ({ auth }) }));
vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => auth.session ? { userId: auth.session.user.id, siteId: 'site-a' } : null }));
vi.mock('../../src/data/remote/site-repository', () => ({ listAccessibleSites: vi.fn(async () => []), listPendingJoinRequests: vi.fn(async () => []), listSiteMembers: vi.fn(async () => []), approveSiteMember: vi.fn(), rejectSiteMember: vi.fn(), updateSiteMemberRole: vi.fn(), removeSiteMember: vi.fn(), createSharedSite: vi.fn(), requestSiteAccess: vi.fn(), renameSite: vi.fn() }));
vi.mock('../../src/app/react-settings-route', () => ({ mountSettingsPage: vi.fn() }));
vi.mock('../../src/app/react-confirm', () => ({ confirmAction: vi.fn() }));
vi.mock('../../src/app/react-store', () => ({ notifyReact: vi.fn() }));
vi.mock('../../src/daily/views/daily-view', () => ({ updateDailySaveStatus: vi.fn() }));
vi.mock('../../src/daily/views/material-view', () => ({ materialDirty: () => false }));
vi.mock('../../src/daily/views/contact-view', () => ({ contactDirty: () => false }));
vi.mock('../../src/daily/views/daily-entry', () => ({ capturePendingWork: vi.fn(), commitInputMemories: vi.fn(async () => {}) }));
vi.mock('../../src/sync/engine', () => ({ runSyncOnce: vi.fn(), refreshCloudMemoryLibrary: vi.fn(), loadLastPulledAt: vi.fn(async () => null) }));
// renderApp 在帳號路由會啟動 refreshAccount；只替換畫面掛載，保留實際 refresh 行為。
vi.mock('../../src/main', () => ({ parseRoute: () => ({ module: 'account', page: 'main' }), renderApp: vi.fn(async () => { const { refreshAccount } = await import('../../src/account/account-controller'); await refreshAccount(); }) }));

vi.stubGlobal('document', { createElement: () => ({ dataset: {} }) });
const { appState, settingsState } = await import('../../src/app/state');
const { runAuthAction, refreshAccount, renameSharedSite } = await import('../../src/account/account-controller');
const sessionFor = (id: string) => ({ user: { id } } as Session);
const date = '2026-11-30';

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', { setTimeout: vi.fn(() => 0), clearTimeout: vi.fn(), dispatchEvent: vi.fn() });
  vi.stubGlobal('location', { hash: '#settings/account' });
  settingsState.dirty = false;
  Object.assign(appState, { accountActionBusy: false, workspaceSwitching: false, workspaceLoadError: '', activeSyncEpoch: 0, accountLoadVersion: 0, memoryCommitTail: Promise.resolve(), accountError: '', accountFeedback: '', syncFeedback: '', lastPulledAt: 'old-cursor' });
  auth.getSession.mockImplementation(async () => ({ data: { session: auth.session }, error: null }));
  auth.signOut.mockImplementation(async () => { auth.session = null; return { error: null }; });
  auth.session = null;
  const local = createDailyDraft(null, '本機草稿', date);
  await saveDailyDraft(local);
  await saveMemory('sites', '本機記憶工地');
  await put('water_level_points', { id: 'local-point', name: '本機水位點' });
  await persistActiveMemoryPartition(); await persistActiveWaterPartition();
  auth.session = sessionFor('user-a');
  appState.accountAuth = { enabled: true, session: auth.session, user: auth.session.user };
  appState.accountSites = [{ id: 'site-a', role: 'owner', name: '共用工地' }] as typeof appState.accountSites;
  appState.accountActiveSiteId = 'site-a'; appState.accountActiveSiteRole = 'owner';
  appState.accountRequests = [{ id: 'request-a' }] as typeof appState.accountRequests;
  appState.accountMembers = [{ userId: 'user-a' }] as typeof appState.accountMembers;
  appState.accountPendingCount = 1;
  appState.accountSyncOperations = [{ id: 'operation-a' }] as typeof appState.accountSyncOperations;
  appState.accountSyncDiagnostics = [...appState.accountSyncOperations];
  appState.accountConflictReviews = [{ id: 'conflict-a' }] as typeof appState.accountConflictReviews;
  appState.daily = new DailyController(createDailyDraft('site-a', '共用草稿', date));
  await appState.daily.flush();
});
afterEach(() => vi.unstubAllGlobals());

describe('帳號登出生命週期', () => {
  it('改名成功重新讀取工地清單，失敗保留原名並解除忙碌狀態', async () => {
    const original = [...appState.accountSites];
    const failure = new Error('網路失敗');
    vi.mocked(renameSite).mockRejectedValueOnce(failure);
    await expect(renameSharedSite('site-a', '新工地')).rejects.toBe(failure);
    expect(appState.accountSites).toEqual(original);
    expect(appState.accountActionBusy).toBe(false);
    vi.mocked(renameSite).mockResolvedValueOnce();
    vi.mocked(listAccessibleSites).mockResolvedValueOnce([{ ...original[0], name: '新工地' }]);
    await renameSharedSite('site-a', '新工地');
    expect(renameSite).toHaveBeenLastCalledWith('site-a', '新工地');
    expect(listAccessibleSites).toHaveBeenCalledWith('user-a');
    expect(appState.accountSites[0].name).toBe('新工地');
    expect(appState.accountActionBusy).toBe(false);
  });

  it.each(['editor', 'viewer'] as const)('改名拒絕非管理員，沒有送出 RPC：%s', async (role) => {
    appState.accountSites[0].role = role;
    await expect(renameSharedSite('site-a', '新工地')).rejects.toThrow('只有工地管理員');
    expect(renameSite).not.toHaveBeenCalled();
  });

  it('登出成功清除 auth、工地、成員與同步狀態，保留本機分區資料', async () => {
    const localBefore = await Promise.all([get('draft_partitions', `local:${date}`), get('memory_partitions', 'local'), get('water_partitions', 'local')]);
    await runAuthAction('sign-out');
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(appState.accountAuth).toEqual({ enabled: true, session: null, user: null });
    expect(appState.accountActiveSiteId).toBeNull(); expect(appState.accountActiveSiteRole).toBeNull();
    for (const rows of [appState.accountSites, appState.accountRequests, appState.accountMembers, appState.accountSyncOperations, appState.accountSyncDiagnostics, appState.accountConflictReviews]) expect(rows).toEqual([]);
    expect(appState.accountPendingCount).toBe(0); expect(appState.accountActionBusy).toBe(false); expect(appState.workspaceSwitching).toBe(false);
    expect(appState.daily.report.siteNameSnapshot).toBe('本機草稿');
    expect(appState.dailySites.map((site) => site.name)).toContain('本機記憶工地');
    expect(await get('water_level_points', 'local-point')).toMatchObject({ name: '本機水位點' });
    expect(appState.lastPulledAt).toBeNull(); expect(appState.syncFeedback).toBe('');
    expect(await Promise.all([get('draft_partitions', `local:${date}`), get('memory_partitions', 'local'), get('water_partitions', 'local')])).toEqual(localBefore);
    expect((await list('draft_partitions')).length).toBeGreaterThan(1);
  });
  it.each(['仍有 session', '無法讀取 session'])('登出失敗且%s時解除 busy，保留目前草稿與本機分區', async (state) => {
    const error = new Error('SDK signout failed');
    auth.signOut.mockResolvedValueOnce({ error });
    if (state === '無法讀取 session') {
      auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('無法確認 session') });
    }
    const before = structuredClone(appState.daily.report);
    const localBefore = await get('draft_partitions', `local:${date}`);
    await runAuthAction('sign-out');
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(appState.accountActionBusy).toBe(false); expect(appState.workspaceSwitching).toBe(false);
    expect(appState.accountError).toContain(state === '仍有 session' ? error.message : '無法確認 session');
    expect(appState.accountError).not.toContain('已在此裝置登出');
    expect(appState.accountAuth.user?.id).toBe('user-a');
    expect(appState.accountActiveSiteId).toBe('site-a');
    expect(appState.daily.report).toEqual(before);
    expect(await get('draft_partitions', `local:${date}`)).toEqual(localBefore);
  });
  it('舊 refresh 晚到不能復活已登出的帳號', async () => {
    let resolve!: (value: { data: { session: Session | null }; error: null }) => void;
    const oldSession = auth.session;
    auth.getSession.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const oldRefresh = refreshAccount();
    expect(auth.getSession).toHaveBeenCalledTimes(1);
    await runAuthAction('sign-out');
    resolve({ data: { session: oldSession }, error: null }); await oldRefresh;
    expect(appState.accountAuth.user).toBeNull(); expect(appState.accountSites).toEqual([]);
    expect(appState.accountMembers).toEqual([]); expect(appState.accountActiveSiteId).toBeNull();
    expect(appState.daily.report.siteNameSnapshot).toBe('本機草稿');
  });

  it('A 的工地清單晚於 B 的重新讀取完成時，保留 B 的帳號和工地清單', async () => {
    const oldSites = [...appState.accountSites];
    let finishOldSites!: (rows: typeof oldSites) => void;
    vi.mocked(listAccessibleSites).mockImplementationOnce(() => new Promise((resolve) => { finishOldSites = resolve; }));
    const oldRefresh = refreshAccount();
    await vi.waitFor(() => expect(listAccessibleSites).toHaveBeenCalledExactlyOnceWith('user-a'));

    auth.session = sessionFor('user-b');
    const newSites = [{ ...oldSites[0], id: 'site-b', name: 'B 工地', role: 'viewer' as const }];
    vi.mocked(listAccessibleSites).mockResolvedValueOnce(newSites);
    await refreshAccount();
    expect(listAccessibleSites).toHaveBeenLastCalledWith('user-b');
    expect(appState.accountAuth.user?.id).toBe('user-b');
    expect(appState.accountSites).toEqual(newSites);

    finishOldSites(oldSites);
    await oldRefresh;
    expect(appState.accountAuth.user?.id).toBe('user-b');
    expect(appState.accountSites).toEqual(newSites);
    expect(appState.accountLoadError).toBe('');
  });

  it('SDK 已清 session 卻回錯時，登出仍應切回本機草稿', async () => {
    auth.signOut.mockImplementationOnce(async () => { auth.session = null; return { error: new Error('remote signout failed after local clear') }; });
    const localBefore = await Promise.all([get('draft_partitions', `local:${date}`), get('memory_partitions', 'local'), get('water_partitions', 'local')]);
    await runAuthAction('sign-out');
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(appState.accountActionBusy).toBe(false);
    expect(appState.accountError).toContain('遠端登出未確認');
    expect(appState.accountAuth.user).toBeNull();
    expect(appState.daily.report.siteNameSnapshot).toBe('本機草稿');
    expect(await Promise.all([get('draft_partitions', `local:${date}`), get('memory_partitions', 'local'), get('water_partitions', 'local')])).toEqual(localBefore);
  });
});
