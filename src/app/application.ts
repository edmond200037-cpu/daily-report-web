import { mountError, mountRouteLoading, unmountContent } from './react-content';
import { mountReactShell } from './react-shell';
import { notifyReact } from './react-store';
import { mountDailyInputs, unmountDailyInputs } from './react-daily-inputs';
import { registerSW } from 'virtual:pwa-register';
import { trackRequestedPwaUpdate } from '../pwa/update-registration';
import { transitionPwaUpdateState, PWA_UPDATE_SUCCESS_MARKER } from '../pwa/update-state';
import { DailyController } from '../daily/daily-controller';
import { databaseSummary, listRecentFinalizedReports, linkLegacyMaterialTypes, loadDailyDraft, pruneExpiredReports } from '../data/daily-repository';
import { withActiveSharedSite } from '../daily/report-site';
import { completeOAuthRedirect } from '../auth/auth-service';
import { loadLastPulledAt } from '../sync/engine';
import { loadActiveWorkspace } from '../sync/context';
import { persistActiveMemoryPartition, restoreActiveMemoryPartition } from '../data/memory-partition';
import { persistActiveWaterPartition, restoreActiveWaterPartition } from '../data/water-partition';
import { app, appState, type AppRoute, settingsState } from './state';
import { clearPwaUpdateTimeout } from './shell';
import { bindBackgroundSync, refreshDailySyncStatus, refreshActiveMemoryCache, scheduleBackgroundSync } from './sync-runtime';
import { bindWorkspaceEvents, startAutomaticDailyDate } from './workspace-events';
import { refreshAccount, bindAccountEvents } from '../account/account-controller';
import { updateDailySaveStatus } from '../daily/views/daily-view';
import { discardMaterialEditor, materialDirty } from '../daily/views/material-view';
import { contactDirty } from '../daily/views/contact-view';
import { restoreEntryScope, persistEntryDraft } from '../daily/views/daily-entry';

mountReactShell();

let settingsRoute: typeof import('./settings-route-runtime') | undefined;
let waterRoute: typeof import('../water-level/water-shell') | undefined;

async function loadSettingsRoute() {
  if (settingsRoute) return settingsRoute;
  mountRouteLoading();
  settingsRoute = await import('./settings-route-runtime');
  return settingsRoute;
}

async function loadWaterRoute() {
  if (waterRoute) return waterRoute;
  mountRouteLoading();
  waterRoute = await import('../water-level/water-shell');
  return waterRoute;
}

let accountLoad: Promise<void> | undefined;
export function parseRoute(hash: string): AppRoute {
  const normalized = hash || '#today';
  if (normalized === '#settings') return { module: 'settings', page: 'home' };
  if (normalized.startsWith('#settings/daily/')) return { module: 'daily', page: 'settings' };
  if (normalized === '#settings/water') return { module: 'water-level', page: 'settings' };
  if (normalized === '#settings/home') return { module: 'settings', page: 'home-visibility' };
  if (normalized === '#settings/memory') return { module: 'settings', page: 'memory' };
  if (normalized === '#settings/data') return { module: 'settings', page: 'data' };
  if (normalized === '#settings/debug') return { module: 'account', page: 'debug' };
  if (normalized === '#today/sync-conflicts') return { module: 'account', page: 'debug', from: 'today' };
  if (normalized === '#daily/sync') return { module: 'account', page: 'debug', from: 'daily' };
  if (normalized === '#settings/account') return { module: 'account', page: 'main' };
  if (normalized === '#account') return { module: 'account', page: 'main' };
  if (normalized === '#daily') return { module: 'daily', page: 'main' };
  if (normalized === '#daily/settings') return { module: 'daily', page: 'settings' };
  if (normalized === '#daily/history') return { module: 'daily', page: 'history' };
  if (normalized === '#daily/safety-card') return { module: 'daily', page: 'safety-card' };
  if (normalized === '#today') return { module: 'today', page: 'main' };
  if (normalized === '#today/finalize') return { module: 'today', page: 'finalize' };
  if (normalized === '#water-level') return { module: 'water-level', page: 'main' };
  if (normalized === '#water-level/settings') return { module: 'water-level', page: 'settings' };
  return { module: 'today', page: 'main' };
}

export async function renderApp(): Promise<void> {
  let isCurrent = () => true;
  try {
    if (appState.workspaceLoadError) {
      appState.renderToken++;
      appState.renderedRoute = null;
      mountError(appState.workspaceLoadError);
      return;
    }
    if (location.hash === '#settings/daily' || location.hash === '#daily/settings') { history.replaceState(null, '', '#settings'); return renderApp(); }
    if (location.hash === '#water-level/settings') { history.replaceState(null, '', '#settings/water'); return renderApp(); }
    if (location.hash === '#settings/daily/vendors') { history.replaceState(null, '', '#settings/daily/trade-tasks'); return renderApp(); }
    if (location.hash === '#account') { history.replaceState(null, '', '#settings/account'); return renderApp(); }
    const token = ++appState.renderToken;
    const hash = location.hash;
    isCurrent = () => token === appState.renderToken && hash === location.hash;
    const route = parseRoute(hash);
    const previousRoute = appState.renderedRoute;
    // 只在離開日報輸入器時拆除 root；同頁重繪須保留 Sheet 與搜尋狀態。
    if (previousRoute?.module === 'daily' && previousRoute.page === 'main' && !(route.module === 'daily' && route.page === 'main')) unmountDailyInputs();
    appState.renderedRoute = route; appState.water = undefined;
    if (route.module !== 'daily' || route.page !== 'main') appState.justAddedEntry = null;
    if (route.module === 'account') {
      const [settings, debug] = await Promise.all([
        loadSettingsRoute(),
        route.page === 'debug' ? databaseSummary() : undefined,
      ]);
      if (!isCurrent()) return;
      if (debug) appState.settingsDebug = debug;
      settings.mountSettingsPage();
      void refreshAccount(() => { if (isCurrent()) notifyReact(); });
      return;
    }
    // 帳號載入不阻塞首屏；載入後重繪一次以套用共用工地對齊。失敗（逾時或錯誤，coreReady 為 false）不重繪以免迴圈，下次導覽再試
    accountLoad ??= refreshAccount().then(() => { if (appState.workspaceLoadError) return; if (!appState.accountLoadCoreReady) { accountLoad = undefined; return; } if (parseRoute(location.hash).module !== 'account') void renderApp(); });
    if (!isCurrent()) return;
    if (route.module === 'settings' || route.page === 'settings') {
      const settings = await loadSettingsRoute();
      if (!isCurrent()) return;
      if (route.module === 'settings') {
        await settings.renderSettingsRoute(route, isCurrent);
        return;
      }
      if (route.module === 'daily') {
        await settings.prepareDailySettings(hash);
        if (!isCurrent()) return;
        restoreEntryScope(); persistEntryDraft();
      }
      settings.mountSettingsPage();
      return;
    }
    if (route.module === 'today') { restoreEntryScope(); persistEntryDraft(); unmountContent(); return; }
    if (route.module === 'daily') {
      if (route.page === 'main') {
        // 設定頁改過主檔後回到日報，建議清單要讀到最新記憶
        if (previousRoute && !(previousRoute.module === 'daily' && previousRoute.page === 'main')) { await refreshActiveMemoryCache(); if (!isCurrent()) return; }
        const site = appState.accountAuth.user ? appState.accountSites.find((item) => item.id === appState.accountActiveSiteId) : undefined;
        const aligned = withActiveSharedSite(appState.daily.report, site);
        if (aligned !== appState.daily.report) {
          if (site?.role === 'viewer') appState.daily.report = aligned;
          else appState.daily.update(() => { appState.daily.report = aligned; });
        }
      }
      if (route.page === 'history') {
        const reports = await listRecentFinalizedReports();
        if (!isCurrent()) return;
        appState.finalizedReports = reports;
      }
      if (!isCurrent()) return;
      restoreEntryScope(); persistEntryDraft();
      if (route.page === 'main') { mountDailyInputs(); return; }
      // History belongs to the shell; remove any actual React root, including a pending-route placeholder.
      unmountContent();
      return;
    }
    const { mountWater } = await loadWaterRoute();
    if (isCurrent()) await mountWater(isCurrent);
  } catch (error) {
    if (!isCurrent()) return;
    // Also handles a missing old hashed chunk after an update; the error UI can reload.
    mountError(appState.renderedRoute?.module === 'water-level' && waterRoute && error instanceof Error
      ? error.message
      : '無法讀取工作內容。請重新載入後再試。');
  } finally { notifyReact(); }
}

bindWorkspaceEvents();
bindAccountEvents();

app.addEventListener('click', async (event) => {
  if (appState.workspaceLoadError) return;
  const target = event.target as HTMLElement;
  const appAction = target.closest<HTMLElement>('[data-app-action]')?.dataset.appAction;
  if (appAction === 'dismiss-pwa-update') { clearPwaUpdateTimeout(); appState.pwaUpdateState = transitionPwaUpdateState(appState.pwaUpdateState, 'dismiss'); await renderApp(); return; }
  if (appAction === 'apply-pwa-update' && appState.applyPwaUpdate && appState.pwaUpdateState !== 'applying') {
    appState.pwaUpdateState = transitionPwaUpdateState(appState.pwaUpdateState, 'apply');
    if (appState.pwaUpdateState !== 'applying') return;
    await renderApp();
    if (appState.workspaceLoadError) return;
    try {
      await Promise.all([appState.daily.flush(), persistActiveMemoryPartition(), persistActiveWaterPartition()]);
      if (appState.workspaceLoadError) return;
      appState.pwaUpdateTimeout = window.setTimeout(() => { if (appState.pwaUpdateState === 'applying') { appState.pwaUpdateState = transitionPwaUpdateState(appState.pwaUpdateState, 'waiting'); void renderApp(); } }, 15_000);
      await appState.applyPwaUpdate();
    } catch {
      if (appState.workspaceLoadError) return;
      clearPwaUpdateTimeout();
      appState.pwaUpdateState = transitionPwaUpdateState(appState.pwaUpdateState, 'failed');
      await renderApp();
    }
    return;
  }
});

window.addEventListener('beforeunload', (event) => { if (appState.daily?.hasPendingSave || settingsState.dirty || materialDirty() || contactDirty()) { event.preventDefault(); event.returnValue = ''; } });
let navigationAttempt = 0;
window.addEventListener('hashchange', async () => {
  if (!appState.daily || appState.workspaceSwitching) return;
  const attempt = ++navigationAttempt;
  const hash = location.hash;
  const current = () => attempt === navigationAttempt && location.hash === hash && !appState.workspaceSwitching;
  const route = parseRoute(hash);
  if (appState.materialEditor) {
    const discarded = await discardMaterialEditor();
    if (!current()) return;
    if (!discarded) { history.replaceState(null, '', '#today'); return; }
  }
  appState.activeContactSearch = null; appState.activeWorkAuxEditor = null; appState.workAuxMenuId = null;
  if (route.module === 'water-level') await appState.daily.flush().catch(() => undefined);
  if (!current()) return;
  if (route.module === 'daily' && route.page === 'main') { appState.daily.expandedId = null; appState.dailyBasicsExpanded = false; }
  void renderApp();
});
async function bootstrap(): Promise<void> {
  try { await completeOAuthRedirect(); } catch (error) { appState.accountError = error instanceof Error ? `登入回傳處理失敗：${error.message}` : '登入回傳處理失敗。'; history.replaceState(null, '', `${location.pathname}#settings/account`); }
  const { auth, scope, role } = await loadActiveWorkspace();
  appState.accountAuth = auth;
  appState.accountActiveSiteId = scope?.siteId ?? null;
  appState.accountActiveSiteRole = role;
  await Promise.all([restoreActiveMemoryPartition(), restoreActiveWaterPartition()]);
  const draft = await loadDailyDraft();
  appState.daily = new DailyController(draft, (state) => { appState.dailySaveState = state; if (state === 'saved') { appState.dailyLastSavedAt = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }); void refreshDailySyncStatus(); } updateDailySaveStatus(); }, Boolean(draft));
  if (await linkLegacyMaterialTypes(appState.daily.report.standaloneMaterialEntries)) {
    await appState.daily.flush();
  }
  await refreshActiveMemoryCache();
  await Promise.all([persistActiveMemoryPartition(), persistActiveWaterPartition()]);
  await refreshDailySyncStatus(scope);
  appState.lastPulledAt = scope ? await loadLastPulledAt(scope) : null;
  bindBackgroundSync();
  await startAutomaticDailyDate();
  if (appState.workspaceLoadError) return;
  if (!location.hash) history.replaceState(null, '', '#today');
  await renderApp();
  if (appState.workspaceLoadError) return;
  if (appState.pwaUpdateState === 'success') {
    window.setTimeout(() => {
      if (appState.pwaUpdateState !== 'success') return;
      appState.pwaUpdateState = transitionPwaUpdateState(appState.pwaUpdateState, 'dismiss');
      void renderApp();
    }, 5_000);
  }
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    appState.applyPwaUpdate = trackRequestedPwaUpdate(navigator.serviceWorker, () => {
      if (appState.workspaceLoadError || (appState.pwaUpdateState !== 'applying' && appState.pwaUpdateState !== 'waiting')) return;
      clearPwaUpdateTimeout();
      try { sessionStorage.setItem(PWA_UPDATE_SUCCESS_MARKER, '1'); window.location.reload(); }
      catch { appState.pwaUpdateState = transitionPwaUpdateState('applying', 'failed'); void renderApp(); }
    });
    registerSW({
      onNeedRefresh: () => {
        if (appState.workspaceLoadError) return;
        appState.pwaUpdateState = transitionPwaUpdateState(appState.pwaUpdateState, 'available');
        void renderApp();
      },
      // Suppress Workbox's default reload. The native listener above handles
      // both first-install tabs and previously controlled tabs exactly once.
      onNeedReload: () => {},
      onRegisterError: () => {
        if (appState.workspaceLoadError) return;
        clearPwaUpdateTimeout();
        appState.pwaUpdateState = transitionPwaUpdateState('applying', 'failed');
        void renderApp();
      },
    });
  }
}
void pruneExpiredReports().catch((error) => console.warn('清理過期日報失敗。', error));
bootstrap().then(scheduleBackgroundSync).catch(() => { mountError(appState.workspaceLoadError || '請確認瀏覽器允許本機資料儲存。'); });
