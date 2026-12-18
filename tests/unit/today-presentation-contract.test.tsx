import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../src/app/state', () => ({ appState: { daily: { report: { date: '2026-12-18', siteId: null, siteNameSnapshot: '鑫天地', tradeSections: [] } }, workspaceSwitching: false, dateSwitching: false, accountSyncOperations: [], safetyCardReopenPreview: false } }));
const { TodayPage, TodayRows } = await import('../../src/app/react-today');
const { InternationalizationProvider } = await import('@astryxdesign/core/i18n');
const { default: zhTW } = await import('@astryxdesign/core/locales/zh-TW.json');
const wrap = (node: React.ReactElement) => renderToStaticMarkup(<InternationalizationProvider locale="zh-TW" messages={{ 'zh-TW': zhTW }}>{node}</InternationalizationProvider>);

describe('今日首頁版面契約', () => {
  it('資料載入前顯示日期與「讀取中」，不閃出列', () => {
    const html = wrap(<TodayPage />);
    expect(html).toContain('讀取中');
    expect(html).not.toContain('data-today-row');
  });
  const rows = [
    { key: 'daily', title: '施工日報', status: '2 張卡未完成', done: false, locked: false, href: '#daily' },
    { key: 'water', title: '水位', status: '今日未量測', done: false, locked: false, href: '#water-level' },
    { key: 'safety', title: '職安卡', status: '已填', done: true, locked: false, href: '#daily/safety-card' },
    { key: 'finalize', title: '定稿複製', status: '🔒 先完成日報與職安卡', done: false, locked: true, href: null },
  ] as const;
  const html = wrap(<TodayRows rows={[...rows]} />);
  it('未完成列右側「待處理」：水位用量測綠、日報用施工橘', () => {
    expect(html.match(/待處理/g)).toHaveLength(2);
    expect(html).toContain('var(--color-text-green)');
    expect(html).toContain('var(--color-text-accent)');
    expect(html).toContain('var(--color-border-green)');
    expect(html).toContain('var(--color-border-orange)');
  });
  it('完成列加 ✓ 且留在原位；鎖定列加 🔒、不可點、用次要文字色', () => {
    expect(html).toContain('✓ 已填');
    expect(html.indexOf('data-today-row="safety"')).toBeGreaterThan(html.indexOf('data-today-row="water"'));
    expect(html).toContain('🔒 先完成日報與職安卡');
    expect(html).toContain('var(--color-text-secondary)');
    expect(html).toContain('href="#daily/safety-card"');
  });
  it('列最小高度 4rem（≥44px）、不寫死 hex、沒有「下一步」', () => {
    expect(html).toContain('min-block-size:4rem');
    expect(html).not.toMatch(/#[0-9a-f]{6}/i);
    expect(html).not.toContain('下一步');
  });
});
