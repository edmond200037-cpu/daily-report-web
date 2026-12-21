
import { appSource } from './helpers/app-source';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { accountMarkup as renderAccountPage, accountDetailsMarkup, appState } from './helpers/react-settings';
import { oauthRedirectUrl } from '../../src/auth/auth-service';
import type { SyncOperation } from '../../src/sync/types';
import type { AccountPageState } from '../../src/account/account-view';

const main = appSource();
const detailsState = (): AccountPageState => ({
  auth: { enabled: true, session: null, user: { id: 'owner-1' } as never },
  sites: [{ id: 'site-1', name: '甲工地', joinCode: 'code', role: 'owner', createdAt: '' }], activeSiteId: 'site-1', pendingCount: 0,
  requests: [{ id: 'request', siteId: 'site-1', siteName: '甲工地', userId: 'requester', requestedAt: '' }],
  members: [{ siteId: 'site-1', userId: 'owner-1', role: 'owner', createdAt: '' }],
  sitePendingCounts: { 'site-1': 0 }, feedback: '', error: '',
});

describe('共用工地帳號頁', () => {
  it('管理員看到成員及申請人 email；RPC 未提供資料時退回 userId', () => {
    const state = detailsState();
    const fallback = accountDetailsMarkup(state);
    expect(fallback).toContain('requester'); expect(fallback).toContain('owner-1');
    state.people = { 'site-1': [{ userId: 'requester', email: 'request@example.com' }, { userId: 'owner-1', email: 'owner@example.com' }] };
    const html = accountDetailsMarkup(state);
    expect(html).toContain('request@example.com'); expect(html).toContain('owner@example.com');
  });

  it('待同步資料與最後一位管理員都會停用離開按鈕', () => {
    const state = detailsState();
    let html = accountDetailsMarkup(state);
    expect(html).toContain('請先把另一位成員設為管理員');
    expect(html).toMatch(/<button(?=[^>]*data-account-action="leave-site")(?=[^>]*aria-disabled="true")[^>]*>/);
    state.sites[0].role = 'editor'; state.sitePendingCounts = { 'site-1': 3 };
    html = accountDetailsMarkup(state);
    expect(html).toContain('請先同步，還有 3 筆待同步');
    expect(html).toMatch(/<button(?=[^>]*data-account-action="leave-site")(?=[^>]*aria-disabled="true")[^>]*>/);
    state.sitePendingCounts = { 'site-1': 0 };
    expect(accountDetailsMarkup(state)).not.toMatch(/<button(?=[^>]*data-account-action="leave-site")(?=[^>]*aria-disabled="true")[^>]*>/);
  });

  it.each(['editor', 'viewer'] as const)('%s 看不到管理區，仍可複製加入碼與離開', (role) => {
    const state = detailsState(); state.sites[0].role = role;
    const html = accountDetailsMarkup(state);
    expect(html).not.toContain('待審核申請'); expect(html).not.toContain('現有成員'); expect(html).not.toContain('成員角色');
    expect(html).toContain('data-account-action="leave-site"'); expect(html).toContain('data-account-action="copy-join-code"');
  });

  it('只有目前一個工地時隱藏切換，加入建立集中單一入口', () => {
    const html = renderAccountPage(detailsState());
    expect(html).not.toContain('data-account-action="select-site"');
    expect(html).toContain('+ 加入或建立工地'); expect(html).not.toContain('data-account-form=');
    expect(html.indexOf('目前工地')).toBeLessThan(html.indexOf('我的工地'));
    expect(html.indexOf('我的工地')).toBeLessThan(html.indexOf('登入帳號'));
  });
  it('帳號動作期間停用重複操作，結束後恢復控制', () => {
    const state = { auth: { enabled: true, session: null, user: null }, sites: [], activeSiteId: null, pendingCount: 0, requests: [], members: [], feedback: '', error: '' };
    try {
      appState.accountActionBusy = true;
      expect(renderAccountPage(state)).toMatch(/<button\b[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>)[\s\S])*使用 Google 登入/);
      appState.accountActionBusy = false;
      expect(renderAccountPage(state)).not.toContain('aria-disabled="true"');
    } finally { appState.accountActionBusy = false; }
  });
  it('OAuth callback 使用 query string，避免與 hash 路由衝突', () => {
    expect(oauthRedirectUrl('http://localhost:5173/#account')).toBe('http://localhost:5173/?auth_callback=1');
    expect(oauthRedirectUrl('https://example.github.io/daily-report-web/#account')).toBe('https://example.github.io/daily-report-web/?auth_callback=1');
  });
  it('未設定後端時清楚維持本機模式', () => {
    const html = renderAccountPage({ view: 'account', auth: { enabled: false, session: null, user: null }, sites: [], activeSiteId: null, pendingCount: 0, requests: [], members: [], feedback: '', error: '' });
    expect(html).toContain('目前使用本機模式');
    expect(html).not.toContain('data-account-action="sign-in"');
    expect(html).not.toContain('使用 Google 登入');
    expect(html).not.toContain('<main');
    expect(html).not.toContain('返回日報');
  });

  it('未登入時保留登入操作，但頁面骨架交給路由層', () => {
    const html = renderAccountPage({ view: 'account', auth: { enabled: true, session: null, user: null }, sites: [], activeSiteId: null, pendingCount: 0, requests: [], members: [], feedback: '', error: '' });
    expect(html).toMatch(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*使用 Google 登入/);
    expect(html).not.toContain('<header');
  });

  it('登入後沒有工地時保留建立與加入入口', () => {
    const html = renderAccountPage({ view: 'account', auth: { enabled: true, session: null, user: { id: 'user-1', email: 'member@example.com' } as never }, sites: [], activeSiteId: null, pendingCount: 0, requests: [], members: [], feedback: '', error: '' });
    expect(html).toContain('目前還沒有可使用的工地。');
    expect(html).toContain('data-account-form="create-site"');
    expect(html).toContain('data-account-form="request-join"');
  });

  it('共用工地保留切換與加入流程，同步操作集中到偵錯頁', () => {
    const html = renderAccountPage({ view: 'account',
      auth: { enabled: true, session: null, user: { id: 'user-1', email: 'member@example.com' } as never },
      sites: [{ id: 'site-1', name: '測試工地', joinCode: 'a1b2c3d4e5f6', role: 'editor', createdAt: '2026-09-21T00:00:00Z' }],
      activeSiteId: 'site-1', pendingCount: 2, requests: [], members: [], feedback: '', error: '',
    });
    expect(html).toContain('href="#settings/debug"');
    expect(html).not.toContain('data-account-action="sync-now"');
    expect(html).toContain('+ 加入或建立工地');
    expect(html).toContain('目前使用');
    expect(html).not.toContain('data-account-action="copy-join-code"');
    expect(html).not.toContain('data-join-code=');
  });

  it('同步佇列仍在載入或讀取失敗時，不把未知筆數顯示為零', () => {
    const state = {
      auth: { enabled: true, session: null, user: { id: 'user-1', email: 'member@example.com' } as never },
      sites: [{ id: 'site-1', name: '測試工地', joinCode: 'a1b2c3d4e5f6', role: 'editor' as const, createdAt: '' }],
      activeSiteId: 'site-1', pendingCount: 0, requests: [], members: [], feedback: '', error: '',
    };
    const loading = renderAccountPage({ view: 'debug', ...state, operationsStatus: 'loading' });
    expect(loading).toContain('檢查中');
    expect(loading).not.toContain('都上傳好了');
    const failed = renderAccountPage({ view: 'debug', ...state, operationsStatus: 'error' });
    expect(failed).toContain('讀不到待上傳清單');
    expect(failed).toContain('資料沒有被刪除');
    expect(failed).not.toContain('都上傳好了');
  });

  it.each(['owner', 'editor', 'viewer'] as const)('%s 都能查看與複製自己已加入工地的加入碼', (role) => {
    const html = accountDetailsMarkup({ view: 'account',
      auth: { enabled: true, session: null, user: { id: 'user-1', email: 'member@example.com' } as never },
      sites: [{ id: 'site-1', name: '測試工地', joinCode: 'a1b2c3d4e5f6', role, createdAt: '2026-09-21T00:00:00Z' }],
      activeSiteId: null, pendingCount: 0, requests: [], members: [], feedback: '', error: '',
    });
    expect(html).toContain('a1b2c3d4e5f6');
    expect(html).toContain('data-account-action="copy-join-code" data-site-id="site-1"');
  });

  it.each(['owner', 'editor', 'viewer'] as const)('只有管理員看見共用工地改名入口：%s', (role) => {
    const html = accountDetailsMarkup({ view: 'account', auth: { enabled: true, session: null, user: { id: 'user-1' } as never }, sites: [{ id: 'site-1', name: '測試工地', joinCode: 'code', role, createdAt: '' }], activeSiteId: 'site-1', pendingCount: 0, requests: [], members: [], feedback: '', error: '' });
    expect(html.includes('aria-label="改名 測試工地"')).toBe(role === 'owner');
  });

  it('管理員保留申請審核並用 Selector 變更成員角色', () => {
    const html = accountDetailsMarkup({ view: 'account',
      auth: { enabled: true, session: null, user: { id: 'owner-1', email: 'owner@example.com' } as never },
      sites: [{ id: 'site-1', name: '測試工地', joinCode: 'a1b2c3d4e5f6', role: 'owner', createdAt: '2026-09-21T00:00:00Z' }], activeSiteId: 'site-1', pendingCount: 0,
      requests: [{ id: 'request-1', siteId: 'site-1', siteName: '測試工地', userId: 'member-1', requestedAt: '2026-09-21T00:00:00Z' }],
      members: [{ siteId: 'site-1', userId: 'member-1', role: 'editor', createdAt: '2026-09-21T00:00:00Z' }], feedback: '', error: '',
    });
    expect(html).toContain('data-account-action="approve-editor"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-account-action="remove-member"');
    expect(html).toContain('編輯者');
    expect(html).toContain('成員角色');
    expect(html).toContain('其他審核操作');
  });

  it('共用工地使用設定子頁頁首，並由設定首頁進入', () => {
    expect(main).toContain('mountSettingsPage()');
    expect(main).toContain('<AccountRoute');
    expect(main).toContain("normalized === '#settings/account'");
    expect(main).toContain("if (location.hash === '#account') { history.replaceState(null, '', '#settings/account'); return renderApp(); }");
  });

  it('共用工地使用 Astryx 元件並保留清楚標籤', () => {
    const html = renderAccountPage({ view: 'account', auth: { enabled: true, session: null, user: null }, sites: [], activeSiteId: null, pendingCount: 0, requests: [], members: [], feedback: '', error: '' });
    expect(html).toContain('astryx-button'); expect(html).toContain('data-size="lg"'); expect(html).toContain('使用 Google 登入');
  });

  it('首屏不等待帳號網路讀取，只在背景載入一次', () => {
    const application = readFileSync('src/app/application.ts', 'utf8');
    expect(application).not.toContain('await refreshAccount()');
    expect(main).toContain('accountLoad ??= refreshAccount().then(');
    expect(main).toContain('if (!appState.accountLoadCoreReady) { accountLoad = undefined; return; }');
    expect(application).toMatch(/const \{ auth, scope, role \} = await loadActiveWorkspace\(\);\s+appState\.accountAuth = auth;/);
  });

  it('點共用工地先渲染載入骨架，背景讀取完成才替換資料', () => {
    const application = readFileSync('src/app/application.ts', 'utf8');
    const accountRoute = application.slice(application.indexOf("if (route.module === 'account')"), application.indexOf('accountLoad ??='));
    expect(accountRoute).toMatch(/await Promise\.all\(\[\s*loadSettingsRoute\(\)[\s\S]*?if \(!isCurrent\(\)\) return;[\s\S]*?settings\.mountSettingsPage\(\);\s*void refreshAccount/);
    expect(accountRoute).toContain('if (isCurrent()) notifyReact()');
    expect(application).toContain('token === appState.renderToken && hash === location.hash');
    expect(main).toContain("button.dataset.accountAction === 'retry-load-account'");
    expect(main).toContain('15_000 - (started - appState.accountLoadStartedAt)');
    expect(main).toContain('appState.accountLoadCoreReady = true;');
  });

  it('頁首與明細使用同一批全部狀態的八筆待同步操作', () => {
    const rows = Array.from({ length: 8 }, (_, index): SyncOperation => ({
      id: `op-${index}`, mutationId: `mutation-${index}`, userId: 'user-1', siteId: 'site-1', entity: index < 3 ? 'daily-patch' : index < 6 ? 'water-patch' : 'memory', entityId: 'entity-1', baseRevision: 0,
      payload: index < 3 ? { reportDate: '2026-09-23', changes: [{ collection: 'tradeSections', field: 'workerCount' }] } : index < 6 ? { changes: [{ collection: 'points', field: 'name' }] } : { stores: {} }, status: index === 6 ? 'failed' : index === 7 ? 'conflict' : 'pending', attempts: 0, nextAttemptAt: '', createdAt: '2026-09-23T00:00:00.000Z', updatedAt: '',
    }));
    const html = renderAccountPage({ view: 'debug', auth: { enabled: true, session: null, user: { id: 'user-1' } as never }, sites: [{ id: 'site-1', name: '測試工地', joinCode: 'code', role: 'editor', createdAt: '' }], activeSiteId: 'site-1', pendingCount: rows.length, requests: [], members: [], feedback: '', error: '', operations: rows, diagnostics: rows });
    expect(html).toContain('有 1 個地方要你選');
    expect(html).toContain('待同步項目（8）');
    expect((html.match(/<li\b/g) ?? []).length).toBeGreaterThanOrEqual(8);
    expect(html).toContain('日報日期 2026-09-23');
    expect(html).toContain('tradeSections.workerCount');
  });

  it('衝突明細未載入時仍提供本機備份與單獨讀取入口', () => {
    const row: SyncOperation = {
      id: 'op-1', mutationId: 'mutation-1', userId: 'user-1', siteId: 'site-1', entity: 'memory-entry',
      entityId: 'task-1', baseRevision: 0, payload: { kind: 'task' }, status: 'conflict', attempts: 1,
      nextAttemptAt: '', createdAt: '2026-09-23T00:00:00.000Z', updatedAt: '',
    };
    const html = renderAccountPage({ view: 'debug',
      auth: { enabled: true, session: null, user: { id: 'user-1' } as never },
      sites: [{ id: 'site-1', name: '測試工地', joinCode: 'code', role: 'editor', createdAt: '' }],
      activeSiteId: 'site-1', pendingCount: 1, requests: [], members: [], feedback: '', error: '',
      operations: [row], diagnostics: [row], conflicts: [],
    });
    expect(html).toContain('看哪裡不一樣');
    expect(html).toContain('data-account-action="export-conflict-backups"');
    expect(html).toContain('data-account-action="load-conflict-reviews"');
    expect(main).toContain('queueTask.then(async (operations)');
    expect(main).toContain('listConflictReviews(scope, operations)');
  });

  it('複製操作只用工地 ID 從記憶體查找加入碼，並保留成功與失敗回饋', () => {
    expect(main).toContain("button.dataset.accountAction === 'copy-join-code'");
    expect(main).toContain('accountSites.find((row) => row.id === button.dataset.siteId)');
    expect(main).toContain('navigator.clipboard.writeText(site.joinCode)');
    expect(main).toContain('已複製「${site.name}」加入碼');
    expect(main).toContain('無法自動複製，請手動選取加入碼');
  });

  it('管理員依工地分組申請與成員，群組內不重複工地名稱', () => {
    const html = accountDetailsMarkup({ view: 'account',
      auth: { enabled: true, session: null, user: { id: 'owner-1', email: 'owner@example.com' } as never },
      sites: [
        { id: 'site-1', name: '甲工地', joinCode: 'a1b2c3d4e5f6', role: 'owner', createdAt: '' },
        { id: 'site-2', name: '乙工地', joinCode: 'f6e5d4c3b2a1', role: 'owner', createdAt: '' },
      ],
      activeSiteId: null, pendingCount: 0,
      requests: [{ id: 'request-1', siteId: 'site-1', siteName: '甲工地', userId: 'requester-1', requestedAt: '' }],
      members: [
        { siteId: 'site-1', userId: 'member-1', role: 'editor', createdAt: '' },
        { siteId: 'site-2', userId: 'member-2', role: 'viewer', createdAt: '' },
      ], feedback: '', error: '',
    });
    expect(html).toContain('甲工地');
    expect(html).toContain('乙工地');
    expect(html).toContain('requester-1');
    expect(html).toContain('member-1');
    expect(html).toContain('member-2');
    expect(html).not.toContain('甲工地 · 編輯者');
    expect(html).not.toContain('乙工地 · 檢視者');
    expect(html).toContain('data-site-id="site-1" data-user-id="member-1"');
    expect(html).toContain('data-site-id="site-2" data-user-id="member-2"');
  });

});
