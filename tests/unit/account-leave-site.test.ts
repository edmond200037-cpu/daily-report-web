import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { get, list, put } from '../../src/data/db.js';
import { clearLeftSiteCache } from '../../src/data/local/leave-site-cache';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), sites: vi.fn(), members: vi.fn(), people: vi.fn(), remove: vi.fn(), role: vi.fn(), confirm: vi.fn(), select: vi.fn(), switch: vi.fn(), rpc: vi.fn(),
}));
vi.mock('../../src/app/state', () => ({ app: {}, appState: {}, settingsState: {}, memoryReviewState: {} }));
vi.mock('../../src/auth/auth-service', () => ({ loadAuthSnapshot: mocks.auth, loadWorkspaceAuth: mocks.auth, signInWithGoogle: vi.fn(), signOutForWorkspace: vi.fn() }));
vi.mock('../../src/main', () => ({ renderApp: vi.fn(), parseRoute: () => ({ module: 'account' }) }));
vi.mock('../../src/app/react-settings-route', () => ({ mountSettingsPage: vi.fn() }));
vi.mock('../../src/app/react-store', () => ({ notifyReact: vi.fn() }));
vi.mock('../../src/app/react-confirm', () => ({ confirmAction: mocks.confirm }));
vi.mock('../../src/app/sync-runtime', () => ({ switchActiveDataPartition: mocks.switch, scheduleBackgroundSync: vi.fn(), readCloudMemoryEntries: vi.fn(), cloudMemorySignature: vi.fn(), syncActiveSiteNow: vi.fn(), isReadOnlySite: vi.fn() }));
vi.mock('../../src/data/remote/supabase-client', () => ({ getSupabaseClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('../../src/data/remote/site-repository', () => ({ listAccessibleSites: mocks.sites, listSiteMembers: mocks.members, listSitePeople: mocks.people, listPendingJoinRequests: vi.fn(async () => []), removeSiteMember: mocks.remove, approveSiteMember: vi.fn(), rejectSiteMember: vi.fn(), updateSiteMemberRole: mocks.role, createSharedSite: vi.fn(), requestSiteAccess: vi.fn(), renameSite: vi.fn() }));
vi.mock('../../src/data/local/shared-context', () => ({ selectActiveSharedSite: mocks.select, loadSharedContext: vi.fn(async () => ({ activeSiteId: null })), cacheActiveSiteRole: vi.fn(async () => {}) }));

import { appState } from '../../src/app/state';
import { changeSharedSiteMemberRole, leaveSharedSite, refreshAccount } from '../../src/account/account-controller';

const site = { id: 'site-a', name: '甲工地', joinCode: 'code', role: 'editor' as const, createdAt: '' };
const auth = { enabled: true, session: null, user: { id: 'user-a' } as never };
const stores = ['draft_partitions', 'memory_partitions', 'water_partitions', 'sync_cursors'];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
  Object.assign(appState, { accountAuth: auth, accountSites: [site], accountActiveSiteId: site.id, accountLoadVersion: 0, accountActionBusy: false });
  mocks.auth.mockResolvedValue(auth);
  mocks.sites.mockResolvedValue([]);
  mocks.members.mockResolvedValue([]);
  mocks.people.mockResolvedValue([]);
  mocks.confirm.mockResolvedValue(true);
  mocks.switch.mockImplementation(async (change: () => Promise<void>) => change());
});
afterEach(() => vi.unstubAllGlobals());

describe('離開共用工地', () => {
  it('只清除同帳號同工地分區與游標，保留其他工地、帳號、本機資料與歷史證據', async () => {
    for (const store of stores) {
      for (const [id, userId, siteId] of [
        ['user-a:site-a', 'user-a', 'site-a'], ['user-a:site-a:2026-12-09', 'user-a', 'site-a'],
        ['user-a:site-ab', 'user-a', 'site-ab'], ['user-b:site-a', 'user-b', 'site-a'], ['local', null, null],
      ]) await put(store, { id, userId, siteId });
    }
    const preserved = ['daily_reports', 'sync_outbox', 'sync_conflicts', 'sync_recovery_backups', 'memory_application_events'];
    for (const store of preserved) await put(store, { id: 'evidence', userId: 'user-a', siteId: 'site-a', payload: '不可刪除' });
    await clearLeftSiteCache({ userId: 'user-a', siteId: 'site-a' });
    for (const store of stores) expect((await list(store)).map((row: { id: string }) => row.id).sort()).toEqual(['local', 'user-a:site-ab', 'user-b:site-a']);
    for (const store of preserved) expect(await get(store, 'evidence')).toEqual({ id: 'evidence', userId: 'user-a', siteId: 'site-a', payload: '不可刪除' });
  });

  it.each(['pending', 'sending', 'failed', 'blocked', 'conflict'])('outbox 為 %s 時禁止離開，保留快取與成員資格', async (status) => {
    await put('sync_outbox', { id: 'op', userId: 'user-a', siteId: 'site-a', status });
    await expect(leaveSharedSite(site.id)).rejects.toThrow('請先同步，還有 1 筆待同步');
    expect(mocks.remove).not.toHaveBeenCalled(); expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('最後一位管理員不能離開', async () => {
    appState.accountSites = [{ ...site, role: 'owner' }];
    mocks.members.mockResolvedValue([{ userId: 'user-a', siteId: 'site-a', role: 'owner' }]);
    await expect(leaveSharedSite(site.id)).rejects.toThrow('請先把另一位成員設為管理員');
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('取消確認不移除成員、不切換或刪除資料', async () => {
    mocks.confirm.mockResolvedValue(false);
    expect(await leaveSharedSite(site.id)).toBe(false);
    expect(mocks.confirm).toHaveBeenCalledWith('確定離開 甲工地？此裝置上這個工地的草稿與記憶快取會刪除（雲端仍保留），之後需要重新申請。');
    expect(mocks.remove).not.toHaveBeenCalled(); expect(mocks.switch).not.toHaveBeenCalled();
  });

  it('切換流程保存產生新的 outbox 時，重新阻擋離開', async () => {
    mocks.switch.mockImplementation(async (change: () => Promise<void>) => {
      await put('sync_outbox', { id: 'late-op', userId: 'user-a', siteId: site.id, status: 'pending' });
      await change();
    });
    await expect(leaveSharedSite(site.id)).rejects.toThrow('還有 1 筆待同步');
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it.each([true, false])('離開目前工地後切到下一工地或 null，切換保存後才刪除快取：%s', async (hasNext) => {
    const next = { ...site, id: 'site-b', role: 'viewer' as const };
    if (hasNext) appState.accountSites.push(next);
    mocks.switch.mockImplementation(async (change: () => Promise<void>) => {
      await put('memory_partitions', { id: 'user-a:site-a', userId: 'user-a', siteId: site.id });
      await change();
      expect(await get('memory_partitions', 'user-a:site-a')).toBeDefined();
    });
    expect(await leaveSharedSite(site.id)).toBe(true);
    expect(mocks.remove).toHaveBeenCalledWith(site.id, 'user-a');
    expect(mocks.select).toHaveBeenCalledWith('user-a', hasNext ? next.id : null, hasNext ? 'viewer' : null);
    expect(await get('memory_partitions', 'user-a:site-a')).toBeUndefined();
    expect(mocks.sites).toHaveBeenCalled();
  });

  it('非目前工地離開時不切換目前表單', async () => {
    appState.accountActiveSiteId = 'site-b';
    await leaveSharedSite(site.id);
    expect(mocks.switch).not.toHaveBeenCalled(); expect(mocks.select).not.toHaveBeenCalled();
  });

  it('雲端拒絕離開時保留本機快取', async () => {
    await put('memory_partitions', { id: 'user-a:site-a', userId: 'user-a', siteId: site.id });
    mocks.remove.mockRejectedValueOnce(new Error('權限已變更'));
    await expect(leaveSharedSite(site.id)).rejects.toThrow('權限已變更');
    expect(await get('memory_partitions', 'user-a:site-a')).toBeDefined();
  });
});

describe('管理員 email 相容載入', () => {
  it('角色 Selector 的 controller 使用選定工地與成員，成功後更新列表', async () => {
    await changeSharedSiteMemberRole(site.id, 'member', 'viewer');
    expect(mocks.role).toHaveBeenCalledWith(site.id, 'member', 'viewer');
    expect(mocks.sites).toHaveBeenCalled();
    expect(appState.accountActionBusy).toBe(false); expect(appState.accountFeedback).toBe('成員角色已更新。');
  });

  it('角色變更失敗可見且恢復操作，忙碌時不重複送出', async () => {
    appState.accountActionBusy = true;
    await changeSharedSiteMemberRole(site.id, 'member', 'viewer');
    expect(mocks.role).not.toHaveBeenCalled();
    appState.accountActionBusy = false;
    mocks.role.mockRejectedValueOnce(new Error('不能降級最後一位管理員'));
    await changeSharedSiteMemberRole(site.id, 'member', 'viewer');
    expect(appState.accountError).toBe('不能降級最後一位管理員'); expect(appState.accountActionBusy).toBe(false);
  });

  it('repository 使用指定 RPC 並轉換 user_id', async () => {
    const repository = await vi.importActual<typeof import('../../src/data/remote/site-repository')>('../../src/data/remote/site-repository');
    mocks.rpc.mockResolvedValueOnce({ data: [{ user_id: 'member', email: 'member@example.com' }], error: null });
    expect(await repository.listSitePeople(site.id)).toEqual([{ userId: 'member', email: 'member@example.com' }]);
    expect(mocks.rpc).toHaveBeenCalledWith('list_site_people', { p_site_id: site.id });
  });

  it.each([null, 'PGRST202', '42883'])('只載入管理員工地，缺少 RPC 保留診斷與 userId：%s', async (code) => {
    const sites = [{ ...site, role: 'owner' }, { ...site, id: 'site-b' }];
    mocks.sites.mockResolvedValue(sites);
    mocks.members.mockResolvedValue([{ userId: 'member', siteId: site.id, role: 'editor' }]);
    if (code) mocks.people.mockRejectedValueOnce({ code });
    else mocks.people.mockResolvedValueOnce([{ userId: 'member', email: 'member@example.com' }]);
    await refreshAccount();
    expect(mocks.people).toHaveBeenCalledTimes(1); expect(mocks.people).toHaveBeenCalledWith(site.id);
    expect(appState.accountLoadCoreReady).toBe(true); expect(appState.accountLoadError).toBe('');
    expect(appState.accountMembers[0].userId).toBe('member');
    expect(appState.accountPeople[site.id]).toEqual(code ? undefined : [{ userId: 'member', email: 'member@example.com' }]);
    if (code) expect(appState.accountLoadEvents).toContainEqual(expect.objectContaining({ stage: '成員信箱', status: 'error', code }));
  });
});
