import { describe, expect, it } from 'vitest';
import { createDailyDraft, createTrade } from '../../src/domain/daily';
import { computeTodayStatus, formatFinalizedTime, type TodayInput } from '../../src/today/today-status';
import { formatDailyReport } from '../../src/daily/daily-formatter';
import { DEFAULT_HOME_VISIBILITY } from '../../src/today/home-visibility';

const date = '2026-12-18';
const base = (): TodayInput => ({ report: createDailyDraft(null, '工地', date), visibility: { ...DEFAULT_HOME_VISIBILITY }, waterLogs: [], finalized: [], syncOperations: [] });
const trade = (name: string, status: 'draft' | 'complete', extra: object = {}) => ({ ...createTrade(name, '', 0), status, workerCount: '3', ...extra });
const row = (input: TodayInput, key: string) => computeTodayStatus(input).rows.find((r) => r.key === key)!;

describe('今日待辦狀態', () => {
  it('固定順序：衝突、日報、職安卡、水位、定稿', () => {
    const input = base(); input.syncOperations = [{ status: 'conflict' }];
    expect(computeTodayStatus(input).rows.map((r) => r.key)).toEqual(['conflict', 'daily', 'safety', 'water', 'finalize']);
  });
  it('日報：未完成卡、無卡、全完成', () => {
    const input = base();
    expect(row(input, 'daily')).toMatchObject({ status: '尚無施工紀錄', done: false });
    input.report.tradeSections = [trade('水電', 'draft'), trade('雜工', 'complete')];
    expect(row(input, 'daily')).toMatchObject({ status: '1 張卡未完成', done: false, href: '#daily' });
    input.report.tradeSections = [trade('水電', 'complete'), trade('雜工', 'complete')];
    expect(row(input, 'daily')).toMatchObject({ status: '已完成 2 張卡', done: true });
  });
  it('職安卡：無需填寫、未調查列工班、已填', () => {
    const input = base();
    expect(row(input, 'safety')).toMatchObject({ status: '今日無需填寫', done: true, href: '#daily/safety-card' });
    input.report.tradeSections = [trade('水電', 'complete', { noWorkerCount: true })];
    expect(row(input, 'safety').status).toBe('今日無需填寫');
    input.report.tradeSections = [trade('模板', 'draft')];
    expect(row(input, 'safety')).toMatchObject({ status: '模板未調查', done: false });
    input.report.safetyCards = [{ tradeTypeId: null, tradeNameSnapshot: '模板', safetyRoles: [{ title: '', workerCount: '', obtained: '', registrations: [], sortOrder: 0 }] } as never];
    expect(row(input, 'safety').status).toBe('模板未調查');
    input.report.safetyCards = [];
    input.report.tradeSections = [trade('水電', 'complete'), trade('雜工', 'complete')];
    expect(row(input, 'safety')).toMatchObject({ done: false });
    expect(row(input, 'safety').status).toMatch(/未調查$/);
    input.report.safetyCards = [{ tradeTypeId: null, tradeNameSnapshot: '水電', safetyRoles: [{ title: '板模工', workerCount: '3', obtained: '3', registrations: [], sortOrder: 0 }] } as never];
    input.report.tradeSections = [trade('水電', 'complete')];
    expect(row(input, 'safety')).toMatchObject({ status: '已填', done: true });
  });
  it('水位：只算今天有值的點', () => {
    const input = base();
    input.waterLogs = [{ measuredAt: '2026-12-17T09:00', readings: [{ value: '1' }] }, { measuredAt: `${date}T09:00`, readings: [{ value: '' }] }];
    expect(row(input, 'water')).toMatchObject({ status: '今日未量測', done: false });
    input.waterLogs.push({ measuredAt: `${date}T10:00`, readings: [{ value: '1.2' }, { value: '' }, { value: '0' }] });
    expect(row(input, 'water')).toMatchObject({ status: '已量測 2 點', done: true, href: '#water-level' });
  });
  it('定稿：鎖定文字隨職安卡顯示設定改變', () => {
    const input = base();
    expect(row(input, 'finalize')).toMatchObject({ status: '🔒 先完成日報與職安卡', locked: true, href: null, done: false });
    input.visibility.safetyCard = false;
    expect(row(input, 'finalize').status).toBe('🔒 先完成日報');
  });
  it('定稿：尚未定稿、已定稿、已改過', () => {
    const input = base();
    input.report.tradeSections = [trade('水電', 'complete')];
    input.visibility.safetyCard = false;
    expect(row(input, 'finalize')).toMatchObject({ status: '尚未定稿', locked: false, done: false, href: '#daily', action: 'open-preview' });
    const finalizedAt = new Date(2026, 11, 18, 17, 20).toISOString();
    input.finalized = [{ date, outputText: formatDailyReport(input.report), finalizedAt }];
    expect(row(input, 'finalize')).toMatchObject({ status: '已定稿 下午 5:20', done: true });
    input.finalized = [{ date, outputText: 'old', finalizedAt }];
    expect(row(input, 'finalize')).toMatchObject({ status: '已改過，需重新定稿', done: false });
    input.finalized = [{ date: '2026-12-17', outputText: formatDailyReport(input.report), finalizedAt }];
    expect(row(input, 'finalize').status).toBe('尚未定稿');
  });
  it('顯示設定隱藏的列不出現也不計進度', () => {
    const input = base(); input.visibility = { daily: false, safetyCard: false, water: true, finalize: false };
    const s = computeTodayStatus(input);
    expect(s.rows.map((r) => r.key)).toEqual(['water']);
    expect(s.total).toBe(1);
  });
  it('進度不含衝突；有衝突不算全部完成；未同步筆數不含衝突與已完成', () => {
    const input = base(); input.visibility = { daily: false, safetyCard: false, water: true, finalize: false };
    input.waterLogs = [{ measuredAt: `${date}T10:00`, readings: [{ value: '1' }] }];
    expect(computeTodayStatus(input)).toMatchObject({ done: 1, total: 1, allDone: true });
    input.syncOperations = [{ status: 'conflict' }, { status: 'pending' }, { status: 'failed' }, { status: 'blocked' }, { status: 'sending' }, { status: 'done' }];
    const s = computeTodayStatus(input);
    expect(s).toMatchObject({ done: 1, total: 1, allDone: false, unsynced: 4 });
  });
  it('全部完成時提供今天最新定稿文字供複製', () => {
    const input = base(); input.report.tradeSections = [trade('水電', 'complete')];
    input.visibility.safetyCard = false;
    input.waterLogs = [{ measuredAt: `${date}T10:00`, readings: [{ value: '1' }] }];
    input.finalized = [{ date, outputText: formatDailyReport(input.report), finalizedAt: new Date(2026, 11, 18, 9, 5).toISOString() }];
    const s = computeTodayStatus(input);
    expect(s.allDone).toBe(true);
    expect(s.copyText).toBe(input.finalized[0].outputText);
  });
  it('時間格式：上午、中午、午夜', () => {
    expect(formatFinalizedTime(new Date(2026, 11, 18, 9, 5).toISOString())).toBe('上午 9:05');
    expect(formatFinalizedTime(new Date(2026, 11, 18, 12, 0).toISOString())).toBe('下午 12:00');
    expect(formatFinalizedTime(new Date(2026, 11, 18, 0, 7).toISOString())).toBe('上午 12:07');
  });
});
