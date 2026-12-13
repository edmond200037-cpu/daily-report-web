import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps, type MouseEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

type AccountButtonProps = ComponentProps<typeof import('@astryxdesign/core/Button').Button> & { 'data-account-action'?: string };
const mocks = vi.hoisted(() => ({ listeners: new Map<string, (event: unknown) => Promise<void>>(), buttons: new Map<string, AccountButtonProps>(), auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock('@astryxdesign/core/Button', async (original) => {
  const { Button } = await original<typeof import('@astryxdesign/core/Button')>();
  return { Button: (props: AccountButtonProps) => {
    if (typeof props.label === 'string') mocks.buttons.set(props.label, props);
    return createElement(Button, props);
  } };
});
vi.mock('../../src/app/state', () => ({ app: { addEventListener: (name: string, listener: (event: unknown) => Promise<void>) => mocks.listeners.set(name, listener) }, appState: {}, settingsState: {}, memoryReviewState: {} }));
vi.mock('../../src/auth/auth-service', () => ({ loadAuthSnapshot: mocks.auth, loadWorkspaceAuth: mocks.auth, signInWithGoogle: mocks.signIn, signOutForWorkspace: mocks.signOut }));
vi.mock('../../src/main', () => ({ renderApp: vi.fn(), parseRoute: () => ({ module: 'account', page: 'main' }) }));
vi.mock('../../src/app/react-settings-route', () => ({ mountSettingsPage: vi.fn() }));
vi.mock('../../src/app/react-settings', () => ({ SettingsFrame: ({ children }: { children: unknown }) => children, DebugPanel: () => null, preStyle: {} }));
vi.mock('../../src/app/react-store', () => ({ notifyReact: vi.fn() }));
vi.mock('../../src/app/sync-runtime', () => ({ switchActiveDataPartition: async (action: () => Promise<void>) => action(), scheduleBackgroundSync: vi.fn(), readCloudMemoryEntries: vi.fn(), cloudMemorySignature: vi.fn(), syncActiveSiteNow: vi.fn(), isReadOnlySite: vi.fn() }));
vi.mock('../../src/data/memory-partition', () => ({ persistActiveMemoryPartition: vi.fn(), readLocalMemoryImportSource: vi.fn(), queueMemoryImport: vi.fn() }));
vi.mock('../../src/data/water-partition', () => ({ persistActiveWaterPartition: vi.fn() }));
vi.mock('../../src/data/remote/site-repository', () => ({ listAccessibleSites: vi.fn(async () => []), listPendingJoinRequests: vi.fn(async () => []), listSiteMembers: vi.fn(async () => []), approveSiteMember: vi.fn(), rejectSiteMember: vi.fn(), updateSiteMemberRole: vi.fn(), removeSiteMember: vi.fn(), createSharedSite: vi.fn(), requestSiteAccess: vi.fn() }));
vi.mock('../../src/data/local/shared-context', () => ({ selectActiveSharedSite: vi.fn(), loadSharedContext: vi.fn(async () => ({ activeSiteId: null })), cacheActiveSiteRole: vi.fn(async () => {}) }));
vi.mock('../../src/daily/views/daily-view', () => ({ updateDailySaveStatus: vi.fn() }));
vi.mock('../../src/daily/views/material-view', () => ({ materialDirty: () => false }));
vi.mock('../../src/daily/views/contact-view', () => ({ contactDirty: () => false }));
vi.mock('../../src/daily/views/daily-entry', () => ({ capturePendingWork: vi.fn(), commitInputMemories: vi.fn() }));

import { appState } from '../../src/app/state';
import { renderApp } from '../../src/main';
import { bindAccountEvents, refreshAccount, runAuthAction } from '../../src/account/account-controller';
import { AccountRoute } from '../../src/app/react-account';

const markup = () => renderToStaticMarkup(createElement(AccountRoute));
async function clickLegacy(action: string, data: Record<string, string> = {}) {
  await mocks.listeners.get('click')!({ target: { closest: () => ({ dataset: { accountAction: action, ...data } }) }, stopImmediatePropagation: vi.fn() });
}
const authActions = ['sign-in', 'sign-out'] as const;
function prepareAuthAction(action: typeof authActions[number]) {
  if (action === 'sign-out') appState.accountAuth.user = { id: 'user-a' } as never;
  mocks.auth.mockResolvedValue(appState.accountAuth);
}

describe('帳號驗證錯誤的保留與清除', () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.buttons.clear();
    Object.assign(appState, { accountError: '', accountLoadError: '', accountFeedback: '', accountActionBusy: false, accountLoadVersion: 0, accountLoadCoreReady: true, accountSites: [], accountAuth: { enabled: true, session: null, user: null }, renderedRoute: { module: 'account', page: 'main' } });
    mocks.auth.mockResolvedValue({ enabled: true, session: null, user: null });
    mocks.signIn.mockResolvedValue(undefined);
    mocks.signOut.mockResolvedValue({ warning: null });
    vi.mocked(renderApp).mockImplementation(async () => { await refreshAccount(); });
    bindAccountEvents();
  });

  it('OAuth 回呼失敗後，重新讀取仍顯示原本原因', async () => {
    appState.accountError = '登入回傳處理失敗：授權已取消';
    await refreshAccount();
    expect(markup()).toContain('登入回傳處理失敗：授權已取消');
  });

  it.each(authActions)('%s 失敗經 renderApp 重新讀取後仍顯示原因', async (action) => {
    prepareAuthAction(action);
    (action === 'sign-in' ? mocks.signIn : mocks.signOut).mockRejectedValueOnce(new Error('帳號連線失敗'));
    await runAuthAction(action);
    expect(markup()).toContain('帳號連線失敗');
    await renderApp();
    expect(mocks.auth).toHaveBeenCalled();
    expect(markup()).toContain('帳號連線失敗');
  });

  it('本機已登出且遠端結果未確認時，帳號頁顯示警告與重新登入入口', async () => {
    prepareAuthAction('sign-out');
    const warning = '此裝置已登出。遠端登出未確認。';
    mocks.signOut.mockResolvedValueOnce({ warning });

    await runAuthAction('sign-out');

    expect(appState.accountAuth.user).toBeNull();
    const html = markup();
    expect(html).toContain(warning);
    expect(html).toContain('role="alert"');
    expect(html).toContain('使用 Google 登入');
  });

  it('重新讀取只清除載入錯誤，保留操作錯誤', async () => {
    appState.accountError = '登入失敗，請重試';
    mocks.auth.mockRejectedValueOnce(new Error('載入失敗'));
    await refreshAccount();
    expect(markup()).toContain('無法讀取共用工地');
    await refreshAccount();
    expect(markup()).toContain('登入失敗，請重試');
    expect(markup()).not.toContain('無法讀取共用工地');
  });

  it('同步失敗訊息顯示於帳號頁，並在下一次帳號重新讀取後清除', async () => {
    const { syncActiveSiteNow } = await vi.importActual<typeof import('../../src/app/sync-runtime')>('../../src/app/sync-runtime');
    vi.stubGlobal('location', { hash: '#settings/account' });
    await refreshAccount();
    Object.assign(appState, { workspaceSwitching: false, dateSwitching: false, syncInFlight: false, daily: { flush: vi.fn().mockRejectedValueOnce(new Error('連線中斷')) } });
    await syncActiveSiteNow();
    expect(markup()).toContain('同步失敗：連線中斷');
    await refreshAccount();
    expect(markup()).not.toContain('同步失敗：連線中斷');
  });

  it('重新讀取按鈕不會清除操作錯誤', async () => {
    vi.stubGlobal('location', { hash: '#settings/account' });
    appState.accountError = '登入失敗，請重試';
    await clickLegacy('retry-load-account');
    expect(markup()).toContain('登入失敗，請重試');
  });

  it.each(authActions)('%s 成功才清除先前錯誤', async (action) => {
    prepareAuthAction(action);
    appState.accountError = '前一次操作失敗';
    let finish!: () => void;
    (action === 'sign-in' ? mocks.signIn : mocks.signOut).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve(action === 'sign-in' ? undefined : { warning: null });
    }));
    const pending = runAuthAction(action);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const errorWhilePending = appState.accountError;
    finish();
    await pending;
    expect(errorWhilePending).toBe('前一次操作失敗');
    expect(appState.accountError).toBe('');
  });

  it.each([['sign-in', '使用 Google 登入'], ['sign-out', '登出']] as const)('React 的「%s」按鈕直接綁定，忙碌中只觸發一次', async (action, label) => {
    prepareAuthAction(action);
    markup();
    const button = mocks.buttons.get(label);
    expect(button?.onClick).toBeTypeOf('function');
    expect(button?.isDisabled).toBeFalsy();
    const click = () => {
      const accountAction = button?.['data-account-action'];
      const target = { closest: () => accountAction ? { dataset: { accountAction } } : null };
      const nativeEvent = { target, stopImmediatePropagation: vi.fn() };
      const delegated = mocks.listeners.get('click')!(nativeEvent);
      const direct = button!.onClick!({ target, nativeEvent, stopPropagation: vi.fn() } as unknown as MouseEvent<HTMLButtonElement>);
      return Promise.all([delegated, direct]);
    };
    const operation = action === 'sign-in' ? mocks.signIn : mocks.signOut;
    const otherOperation = action === 'sign-in' ? mocks.signOut : mocks.signIn;
    let finish!: () => void;
    operation.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve(action === 'sign-in' ? undefined : { warning: null });
    }));

    const first = click();
    const second = click();
    await vi.waitFor(() => expect(operation).toHaveBeenCalledTimes(1));
    expect(appState.accountActionBusy).toBe(true);
    markup();
    expect(mocks.buttons.get(label)?.isDisabled).toBe(true);

    finish();
    await Promise.all([first, second]);
    await vi.waitFor(() => expect(appState.accountActionBusy).toBe(false));
    expect(operation).toHaveBeenCalledTimes(1);
    expect(otherOperation).not.toHaveBeenCalled();
  });

  it('已登入時的背景重新讀取不會清除操作錯誤', async () => {
    appState.accountAuth = { enabled: true, session: null, user: { id: 'user-1' } as never };
    appState.accountError = '登出失敗，請重試';
    mocks.auth.mockResolvedValueOnce(appState.accountAuth);
    await refreshAccount();
    expect(markup()).toContain('登出失敗，請重試');
  });

  it('其他帳號操作成功後清除先前錯誤', async () => {
    appState.accountError = '前一次操作失敗';
    await clickLegacy('approve-editor', { requestId: 'request-1' });
    expect(appState.accountFeedback).toBe('已核准為編輯者。');
    expect(appState.accountError).toBe('');
  });

  it('重新登入取得使用者後清除先前錯誤', async () => {
    appState.accountError = '登入回傳處理失敗：授權已取消';
    mocks.auth.mockResolvedValueOnce({ enabled: true, session: null, user: { id: 'user-1' } });
    await refreshAccount();
    expect(appState.accountError).toBe('');
  });
});
