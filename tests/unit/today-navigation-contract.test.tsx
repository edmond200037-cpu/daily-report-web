import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkspaceFrame } from '../../src/app/react-presentation';
import { readFileSync } from 'node:fs';
import { createSourceFile, isFunctionDeclaration, transpileModule, ScriptTarget } from 'typescript';

// application.ts 載入即啟動，只抽出純函式 parseRoute 執行。
const source = readFileSync(new URL('../../src/app/application.ts', import.meta.url), 'utf8');
const file = createSourceFile('application.ts', source, ScriptTarget.ES2022);
const fn = file.statements.find((n) => isFunctionDeclaration(n) && n.name?.text === 'parseRoute')!;
const parseRoute = new Function(`${transpileModule(fn.getText(file).replace(/^export /, ''), {}).outputText}; return parseRoute;`)() as (hash: string) => unknown;

describe('今日首頁導覽契約', () => {
  it('#today 有設定齒輪，沒有頁籤與「← 今日」', () => {
    const html = renderToStaticMarkup(<WorkspaceFrame selected="today"><p>首頁</p></WorkspaceFrame>);
    expect(html).toContain('href="#settings"');
    expect(html).toContain('aria-label="設定"');
    expect(html).not.toContain('← 今日');
    expect(html).not.toContain('role="tablist"');
  });
  for (const page of ['daily', 'water-level', 'settings']) {
    it(`${page} 頁有「← 今日」且沒有頁籤`, () => {
      const html = renderToStaticMarkup(<WorkspaceFrame selected={page}><p>內容</p></WorkspaceFrame>);
      expect(html).toContain('← 今日');
      expect(html).toContain('href="#today"');
      expect(html).not.toContain('role="tablist"');
    });
  }
  it('首頁同步衝突連到 #today/sync-conflicts，返回鈕回 #today', () => {
    expect(readFileSync(new URL('../../src/today/today-status.ts', import.meta.url), 'utf8')).toContain("href: '#today/sync-conflicts'");
    expect(parseRoute('#today/sync-conflicts')).toEqual({ module: 'account', page: 'debug', from: 'today' });
    // 日報頂部狀態點進同步頁時，返回鈕回日報。
    expect(parseRoute('#daily/sync')).toEqual({ module: 'account', page: 'debug', from: 'daily' });
    expect(parseRoute('#settings/debug')).toEqual({ module: 'account', page: 'debug' });
    // 返回鈕統一在殼頂部列：只有 #settings 子頁回設定，其餘（含 #today/sync-conflicts）回今日。
    const shell = readFileSync(new URL('../../src/app/react-shell.tsx', import.meta.url), 'utf8');
    expect(shell).toContain("selected === 'settings' && location.hash !== '#settings'");
    expect(shell).toContain("label: '← 設定'");
    expect(readFileSync(new URL('../../src/app/react-presentation.tsx', import.meta.url), 'utf8')).toContain("label: '← 今日'");
  });
  it('設定首頁與首頁顯示子頁分屬兩個路由，子頁返回設定', () => {
    expect(parseRoute('#settings')).toEqual({ module: 'settings', page: 'home' });
    expect(parseRoute('#settings/home')).toEqual({ module: 'settings', page: 'home-visibility' });
    const html = renderToStaticMarkup(<WorkspaceFrame selected="settings" back={{ href: '#settings', label: '← 設定' }}><p>內容</p></WorkspaceFrame>);
    expect(html).toContain('← 設定');
    expect(html).not.toContain('← 今日');
  });
  it('預設與未知 hash 回到 today，舊書籤 #daily 仍進日報', () => {
    expect(parseRoute('')).toEqual({ module: 'today', page: 'main' });
    expect(parseRoute('#nope')).toEqual({ module: 'today', page: 'main' });
    expect(parseRoute('#daily')).toEqual({ module: 'daily', page: 'main' });
    expect(parseRoute('#today/finalize')).toEqual({ module: 'today', page: 'finalize' });
  });
});
