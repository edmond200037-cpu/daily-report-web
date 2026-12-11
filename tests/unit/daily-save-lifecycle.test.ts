import { readFileSync } from 'node:fs';
import { transpileModule, ScriptTarget } from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/app/application.ts', import.meta.url), 'utf8');
function listener(name: string, dependencies: Record<string, unknown>) {
  let handler!: (event: { preventDefault: () => void; returnValue: string }) => void | Promise<void>;
  const line = source.split('\n').find((value) => value.startsWith(`window.addEventListener('${name}'`))!;
  const js = transpileModule(line, { compilerOptions: { target: ScriptTarget.ES2022 } }).outputText;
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
});
