import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import './helpers/react-settings';
import { DailyContext } from '../../src/app/react-daily';
import { appState } from '../../src/app/state';
import { DailyController } from '../../src/daily/daily-controller';
import { dailySyncLabel } from '../../src/daily/views/daily-view';

describe('日報頂部的同步狀態', () => {
  it('一次只講最要緊的一件事，沒有待處理項目才打勾', () => {
    Object.assign(appState, { daily: new DailyController(), dailySaveState: 'saved', dailySyncConflictCount: 1, dailySyncBlockedCount: 2, dailySyncPendingCount: 3, dailySyncStatusUnknown: false, dailyLastSavedAt: '' });
    expect(dailySyncLabel()).toBe('有 1 個地方要你選');
    appState.dailySyncConflictCount = 0;
    expect(dailySyncLabel()).toBe('有 2 筆傳不上去');
    appState.dailySyncBlockedCount = 0;
    expect(dailySyncLabel()).toBe('有 3 筆還沒上傳');
    appState.dailySyncPendingCount = 0;
    expect(dailySyncLabel()).toBe('會自動存在手機');
    appState.dailySaveState = 'error';
    expect(dailySyncLabel()).toContain('先不要關掉');
  });

  it('要人處理時整列可點進同步頁，只是等待上傳或存檔失敗時不帶走使用者', () => {
    const render = (state: Partial<typeof appState>) => {
      Object.assign(appState, { daily: new DailyController(), dailySaveState: 'saved', dailySyncConflictCount: 0, dailySyncBlockedCount: 0, dailySyncPendingCount: 0, ...state });
      return renderToStaticMarkup(createElement(DailyContext));
    };
    expect(render({ dailySyncConflictCount: 1 })).toContain('href="#daily/sync"');
    expect(render({ dailySyncBlockedCount: 1 })).toContain('href="#daily/sync"');
    expect(render({ dailySyncPendingCount: 1 })).not.toContain('href="#daily/sync"');
    expect(render({ dailySyncConflictCount: 1, dailySaveState: 'error' })).not.toContain('href="#daily/sync"');
  });
});
