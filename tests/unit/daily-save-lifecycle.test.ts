import { readFileSync } from 'node:fs';
import { createSourceFile, isExpressionStatement, transpileModule, ScriptTarget } from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/app/application.ts', import.meta.url), 'utf8');
function listener(name: string, dependencies: Record<string, unknown>) {
  let handler!: (event: { preventDefault: () => void; returnValue: string }) => void | Promise<void>;
  const document = createSourceFile('application.ts', source, ScriptTarget.ES2022);
  const registration = document.statements.find(node => isExpressionStatement(node)
    && node.getText(document).startsWith(`window.addEventListener('${name}'`));
  if (!registration) throw new Error(`Listener not found: ${name}`);
  const js = transpileModule(`let navigationAttempt = 0;\n${registration.getText(document)}`, { compilerOptions: { target: ScriptTarget.ES2022 } }).outputText;
  const window = { addEventListener: (_: string, callback: typeof handler) => { handler = callback; } };
  new Function('window', ...Object.keys(dependencies), js)(window, ...Object.values(dependencies));
  return handler;
}

describe('日報離頁保存防護', () => {
  it.each([true, false])('日報待保存 %s 時才攔截重新整理，純 UI 不提示', (pending) => {
    const handle = listener('beforeunload', {
      appState: { daily: { hasPendingSave: pending } }, settingsState: { dirty: false },
      materialDirty: () => false, contactDirty: () => false,
    });
    const event = { preventDefault: vi.fn(), returnValue: 'unchanged' }; handle(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(pending ? 1 : 0);
    expect(event.returnValue).toBe(pending ? '' : 'unchanged');
  });

  it('水位導覽等待日報 flush，保存失敗由 controller 狀態承接', async () => {
    let reject!: (error: Error) => void;
    const flush = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    const renderApp = vi.fn();
    const handle = listener('hashchange', {
      appState: { daily: { flush } }, location: { hash: '#water-level' },
      parseRoute: () => ({ module: 'water-level' }), renderApp,
    });
    const pending = handle({ preventDefault: vi.fn(), returnValue: '' });
    expect(flush).toHaveBeenCalledTimes(1); expect(renderApp).not.toHaveBeenCalled();
    reject(new Error('保存失敗')); await pending;
    expect(renderApp).toHaveBeenCalledTimes(1);
  });

  it('水位 flush 尚未完成時切到設定，舊導覽不得再觸發 render', async () => {
    let finish!: () => void;
    const location = { hash: '#water-level' };
    const renderApp = vi.fn();
    const handle = listener('hashchange', {
      appState: { daily: { flush: () => new Promise<void>(resolve => { finish = resolve; }) } },
      location, parseRoute: () => ({ module: location.hash === '#water-level' ? 'water-level' : 'settings' }), renderApp,
    });
    const event = { preventDefault: vi.fn(), returnValue: '' };
    const pending = handle(event);
    location.hash = '#settings';
    await handle(event);
    expect(renderApp).toHaveBeenCalledOnce();
    finish();
    await pending;
    expect(renderApp).toHaveBeenCalledOnce();
  });
});
