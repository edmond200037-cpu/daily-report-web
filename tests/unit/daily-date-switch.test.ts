import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { DailyController } from '../../src/daily/daily-controller';
import { createDailyDraft, createTrade } from '../../src/domain/daily';
import { loadDailyDraftForDate } from '../../src/data/daily-repository';

vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: { mode: 'local' } }));
vi.mock('../../src/main', () => ({ renderApp: vi.fn() }));
vi.mock('../../src/app/state', () => ({ app: { inert: false }, appState: { daily: null, activeSyncEpoch: 0 } }));
vi.mock('../../src/app/sync-runtime', () => ({ isReadOnlySite: () => false, scheduleBackgroundSync: vi.fn(), refreshDailySyncStatus: vi.fn() }));
vi.mock('../../src/daily/views/daily-entry', () => ({ persistEntryDraft: vi.fn(), capturePendingWork: vi.fn(), showEntrySaveError: vi.fn() }));
vi.mock('../../src/app/react-store', () => ({ notifyReact: vi.fn() }));
import { appState } from '../../src/app/state';
import { automaticDateNotice, switchDailyDate } from '../../src/app/workspace-events';
import { showEntrySaveError } from '../../src/daily/views/daily-entry';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', { setTimeout: vi.fn(() => 0), clearTimeout: vi.fn(), dispatchEvent: vi.fn() });
  appState.dateSwitching = false; appState.workspaceSwitching = false;
  const old = createDailyDraft(null, '工地', '2026-12-06'); old.tradeSections.push(createTrade('泥作', '甲公司', 0));
  appState.daily = new DailyController(old); vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

it('自動切日先 flush 舊草稿，再正常保存新 ID 的帶入資料與提示', async () => {
  const oldId = appState.daily.report.tradeSections[0].id;
  await switchDailyDate('2026-12-09');
  expect(showEntrySaveError).not.toHaveBeenCalled();
  expect((await loadDailyDraftForDate('2026-12-06'))?.tradeSections[0].id).toBe(oldId);
  const today = await loadDailyDraftForDate('2026-12-09');
  expect(today?.tradeSections[0].tradeNameSnapshot).toBe('泥作'); expect(today?.tradeSections[0].id).not.toBe(oldId);
  expect(automaticDateNotice.carried).toBe(true);
});
it('手動選沒有草稿的日期，比照自動換日帶入工地與工種', async () => {
  await switchDailyDate('2026-12-09');
  expect(appState.daily.report.date).toBe('2026-12-09'); expect(appState.daily.report.siteNameSnapshot).toBe('工地');
  expect(appState.daily.report.tradeSections[0].tradeNameSnapshot).toBe('泥作');
});
it('手動選已有草稿的日期，直接載入該草稿不帶入', async () => {
  await switchDailyDate('2026-12-09');
  appState.daily.update(() => { appState.daily.report.tradeSections = []; }); await appState.daily.flush();
  await switchDailyDate('2026-12-06');
  await switchDailyDate('2026-12-09');
  expect(appState.daily.report.tradeSections).toEqual([]);
});
