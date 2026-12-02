import { readFileSync } from 'node:fs';
import { transpileModule, ScriptTarget } from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/app/application.ts', import.meta.url), 'utf8');

// 執行正式 renderApp 的路由分派，避開模組載入時的 bootstrap 與全域事件。
function harness(hash = '#settings/daily/trade-tasks') {
  const unmountContent = vi.fn();
  const mountSettingsPage = vi.fn();
  const mountDailyInputs = vi.fn();
  const location = { hash };
  const appState = { renderToken: 0, renderedRoute: undefined, accountAuth: {}, daily: { report: {} } };
  const dependencies = {
    location, appState, settingsState: { activeSection: 'trade-tasks' },
    unmountDailyInputs: () => unmountContent(), mountSettingsPage, mountDailyInputs,
    refreshAccount: () => new Promise(() => {}), refreshSettings: vi.fn(),
    refreshActiveMemoryCache: vi.fn(), settingsSectionFromHash: () => 'trade-tasks',
    restoreEntryScope: vi.fn(), persistEntryDraft: vi.fn(), notifyReact: vi.fn(),
    withActiveSharedSite: (report: unknown) => report, listMemoryCandidates: async () => [],
  };
  const functions = source.slice(source.indexOf('export function parseRoute'), source.indexOf('\nbindSettingsShortcutEvents();')).replaceAll('export ', '');
  const js = transpileModule(`let accountLoad;\n${functions}`, { compilerOptions: { target: ScriptTarget.ES2022 } }).outputText;
  const renderApp = new Function(...Object.keys(dependencies), `${js}\nreturn renderApp;`)(...Object.values(dependencies)) as () => Promise<void>;
  return { renderApp, location, unmountContent, mountSettingsPage, mountDailyInputs };
}

describe('renderApp 掛載生命週期', () => {
  it('設定路由內連續重繪保留 root，包含日報主檔與設定首頁', async () => {
    const h = harness();
    await h.renderApp();
    await h.renderApp();
    h.location.hash = '#settings';
    await h.renderApp();
    await h.renderApp();
    expect(h.mountSettingsPage).toHaveBeenCalledTimes(4);
    expect(h.unmountContent).not.toHaveBeenCalled();
  });

  it('日報主頁重繪不拆除，離開才拆一次，回來仍掛載輸入器', async () => {
    const h = harness('#daily');
    await h.renderApp();
    await h.renderApp();
    expect(h.unmountContent).not.toHaveBeenCalled();
    h.location.hash = '#settings/daily/trade-tasks';
    await h.renderApp();
    await h.renderApp();
    expect(h.unmountContent).toHaveBeenCalledTimes(1);
    h.location.hash = '#daily';
    await h.renderApp();
    expect(h.mountDailyInputs).toHaveBeenCalledTimes(3);
  });
});
