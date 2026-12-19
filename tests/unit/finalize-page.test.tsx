import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { dailyMarkup } from './helpers/react-daily';
import { FinalizePage } from '../../src/app/react-finalize-page';
import { createTrade, createWorkItem } from '../../src/domain/daily';

vi.mock('../../src/water-level/repository.js', () => ({ loadLogs: vi.fn(async () => []) }));
vi.mock('../../src/today/home-visibility', async (original) => ({ ...await original<typeof import('../../src/today/home-visibility')>(), loadHomeVisibility: vi.fn(async () => ({ daily: true, safetyCard: true, water: true, finalize: true })) }));
afterEach(() => vi.restoreAllMocks());

describe('定稿複製頁', () => {
  it('只顯示文字與複製按鈕，附跳轉連結；沒有任何輸入欄', () => {
    dailyMarkup((daily) => {
      const trade = createTrade('模板工程', '甲廠商', 0, 'trade-1');
      Object.assign(trade, { workerCount: '3', status: 'complete' });
      trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '組模' }];
      daily.report.tradeSections = [trade];
    });
    const html = renderToStaticMarkup(<FinalizePage />);
    for (const text of ['複製日報文字', '定稿並複製', '模板工程']) expect(html).toContain(text);
    expect(html).toContain('href="#daily"'); expect(html).not.toContain('前往');
    expect(html).not.toContain('<input'); expect(html).not.toContain('<textarea');
  });
});
