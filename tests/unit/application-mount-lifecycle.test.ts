import { readFileSync } from 'node:fs';
import { createSourceFile, isFunctionDeclaration, transpileModule, ScriptTarget } from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/app/application.ts', import.meta.url), 'utf8');

// 執行正式 renderApp 的路由分派，避開模組載入時的 bootstrap 與全域事件。
function harness(hash = '#settings/daily/trade-tasks', overrides: Record<string, unknown> = {}) {
  const unmountContent = vi.fn();
  const mountSettingsPage = vi.fn();
  const mountDailyInputs = vi.fn();
  const mountError = vi.fn();
  const location = { hash };
  const appState = { renderToken: 0, renderedRoute: undefined, accountAuth: {}, daily: { report: {} } };
  const dependencies = {
    location, appState, settingsState: { activeSection: 'trade-tasks' },
    unmountDailyInputs: () => unmountContent(), unmountContent, mountDailyInputs, mountError, waterRoute: undefined,
    loadSettingsRoute: async () => ({
      mountSettingsPage, prepareDailySettings: async () => {},
      renderSettingsRoute: async (_route: unknown, isCurrent: () => boolean) => { if (isCurrent()) mountSettingsPage(); },
    }),
    refreshAccount: () => new Promise(() => {}), refreshActiveMemoryCache: vi.fn(),
    restoreEntryScope: vi.fn(), persistEntryDraft: vi.fn(), notifyReact: vi.fn(),
    withActiveSharedSite: (report: unknown) => report, ...overrides,
  };
  const document = createSourceFile('application.ts', source, ScriptTarget.ES2022);
  const functions = ['parseRoute', 'renderApp'].map(name => {
    const fn = document.statements.find(node => isFunctionDeclaration(node) && node.name?.text === name);
    if (!fn) throw new Error(`Function not found: ${name}`);
    return fn.getText(document).replace(/^export /, '');
  }).join('\n');
  const js = transpileModule(`let accountLoad;\n${functions}`, { compilerOptions: { target: ScriptTarget.ES2022 } }).outputText;
  const renderApp = new Function(...Object.keys(dependencies), `${js}\nreturn renderApp;`)(...Object.values(dependencies)) as () => Promise<void>;
  return { renderApp, location, unmountContent, mountSettingsPage, mountDailyInputs, mountError };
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

  it.each([false, true])('等水位模組期間切到設定，晚到%s不覆蓋目前頁面', async (rejectLoad) => {
    let resolve!: (value: { mountWater: ReturnType<typeof vi.fn> }) => void;
    let reject!: (error: Error) => void;
    const mountWater = vi.fn();
    const h = harness('#water-level', { loadWaterRoute: () => new Promise((pass, fail) => { resolve = pass; reject = fail; }) });
    const water = h.renderApp();
    h.location.hash = '#settings';
    await h.renderApp();
    expect(h.mountSettingsPage).toHaveBeenCalledOnce();
    if (rejectLoad) reject(new Error('測試中的舊版 chunk 無法載入'));
    else resolve({ mountWater });
    await water;
    expect(mountWater).not.toHaveBeenCalled();
    expect(h.mountError).not.toHaveBeenCalled();
  });

  it('目前水位模組載入失敗時保留可重新載入的錯誤顯示', async () => {
    const h = harness('#water-level', { loadWaterRoute: async () => { throw new Error('測試中的 chunk 無法載入'); } });
    await h.renderApp();
    expect(h.mountError).toHaveBeenCalledWith('無法讀取工作內容。請重新載入後再試。');
  });
});
