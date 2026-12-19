import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createDailyDraft, createTrade, createWorkItem, type DailyReportV3, type SafetyCardGroup, type SafetyCardRole, type TradeSection } from '../../src/domain/daily';
import { findSafetyCardGroup, formatSafetyCardReport, safetyCardGroupIssues, safetyCardTradeTotal } from '../../src/daily/safety-card-formatter';
import { tradeGroupKey } from '../../src/daily/daily-output-model';
import { DailyController } from '../../src/daily/daily-controller';
import { refreshCompleteness } from '../../src/daily/input-workflow';
import { validateDailyForFinalization, validateTrade } from '../../src/daily/daily-validator';
import { formatDailyReport } from '../../src/daily/daily-formatter';
import { loadDailyDraft } from '../../src/data/daily-repository';
import { buildFieldMutations } from '../../src/sync/field-mutations';
import { assertRenderablePayload } from '../../src/sync/payload-safety';

vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => null }));

const trade = (name: string, workers: string | null, tradeTypeId: string | null = name, task = '施作'): TradeSection => ({
  ...createTrade(name, `${name}廠`, 0, tradeTypeId, null),
  workerCount: workers ?? '',
  ...(workers === null ? { noWorkerCount: true } : {}),
  workItems: [{ ...createWorkItem(0), taskTextSnapshot: task }],
  status: 'complete',
});
const role = (title: string, workerCount: string, obtained: string, registrations: Array<[string, string]> = [], sortOrder = 0): SafetyCardRole => ({
  id: crypto.randomUUID(), jobTitleId: null, title, workerCount, obtained,
  registrations: registrations.map(([date, count]) => ({ id: crypto.randomUUID(), date, count })), sortOrder, createdAt: '', updatedAt: '',
});
const card = (name: string, roles: SafetyCardRole[], tradeTypeId: string | null = name): SafetyCardGroup => ({ id: tradeTypeId ?? crypto.randomUUID(), tradeTypeId, tradeNameSnapshot: name, safetyRoles: roles, sortOrder: 0, createdAt: '', updatedAt: '' });
const report = (trades: TradeSection[], cards: SafetyCardGroup[] = []): DailyReportV3 => ({
  ...createDailyDraft(null, '測試工地', '2026-12-08'),
  tradeSections: trades.map((section, index) => ({ ...section, sortOrder: index })),
  safetyCards: cards,
});
const issueMessages = (draft: DailyReportV3) => safetyCardGroupIssues(draft).map((issue) => issue.message);

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', { clearTimeout: vi.fn(), setTimeout: vi.fn(() => 1), dispatchEvent: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

describe('職安卡工班輸出', () => {
  it('標題、工班名稱規則與全形冒號', () => {
    const draft = report([trade('鋼筋工程', '2'), trade('雜工工程', '1'), trade('水電工班', '3'), trade('泥作', '4')], [
      card('鋼筋工程', [role('鋼筋工', '2', '2')]), card('雜工工程', [role('粗工', '1', '0')]),
      card('水電工班', [role('水電工', '3', '3')]), card('泥作', [role('泥作工', '4', '1')]),
    ]);
    expect(formatSafetyCardReport(draft)).toBe('測試工地：12/08(二)\n職安卡：\n\n鋼筋工班：鋼筋工(2工-皆取得)。\n\n雜工：粗工(1工-未取得)。\n\n水電工班：水電工(3工-皆取得)。\n\n泥作工班：泥作工(4工-1工已取得、3工未取得)。');
    expect(formatSafetyCardReport({ ...draft, siteNameSnapshot: ' ' }).startsWith('職安卡：\n\n')).toBe(true);
  });

  it('同工種多張施工卡人數合計，職稱依 sortOrder 並以、相接', () => {
    const draft = report([trade('模板', '3'), trade('模板', '2')], [card('模板', [role('拆模', '2', '0', [], 1), role('組模', '3', '3', [], 0)])]);
    expect(safetyCardTradeTotal(draft, tradeGroupKey(draft.tradeSections[0]))).toBe(5);
    expect(formatSafetyCardReport(draft)).toContain('模板工班：組模(3工-皆取得)、拆模(2工-未取得)。');
  });

  it('不計人數的卡不算工班人數；整個工班都不計人數則不列入', () => {
    const draft = report([trade('模板', '3'), trade('模板', null), trade('機具', null)], [card('模板', [role('組模', '3', '3')])]);
    expect(safetyCardTradeTotal(draft, tradeGroupKey(draft.tradeSections[0]))).toBe(3);
    expect(safetyCardGroupIssues(draft)).toEqual([]);
    expect(formatSafetyCardReport(draft)).not.toContain('機具');
  });

  it('報名日期轉民國年且月日不補 0；全部同日為「皆已報名」', () => {
    const draft = report([trade('水電', '5')], [card('水電', [role('水電工', '5', '0', [['2027-01-05', '5']])])]);
    expect(formatSafetyCardReport(draft)).toContain('水電工(5工-皆已報名116.1.5課程)');
  });

  it('沒有 tradeTypeId 時以 normalizeName 比對工班', () => {
    const section = trade(' 雜工 ', '2', null);
    const draft = report([section], [card('雜工', [role('粗工', '2', '1')], null)]);
    expect(findSafetyCardGroup(draft, section)).toBe(draft.safetyCards![0]);
    expect(safetyCardGroupIssues(draft)).toEqual([]);
  });

  it('draft 工班不輸出，沒有資料回傳空字串', () => {
    const section = trade('模板', '2'); section.status = 'draft';
    expect(formatSafetyCardReport(report([section]))).toBe('');
    expect(formatSafetyCardReport(report([]))).toBe('');
  });

  it('輸出不修改資料', () => {
    const draft = report([trade('模板', '3')], [card('模板', [role('組模', '3', '1')])]); const before = structuredClone(draft);
    formatSafetyCardReport(draft); safetyCardGroupIssues(draft);
    expect(draft).toEqual(before);
  });
});

describe('職安卡驗證訊息', () => {
  const one = (r: SafetyCardRole[], workers = '3') => report([trade('模板', workers)], [card('模板', r)]);
  it('尚無 group 或沒有職稱列是未調查', () => {
    expect(safetyCardGroupIssues(report([trade('模板', '3')]))).toEqual([{ groupKey: 'id:模板', tradeName: '模板', kind: 'missing', message: '未調查' }]);
    expect(issueMessages(one([]))).toEqual(['未調查']);
  });
  it.each([
    ['職稱空白', role(' ', '3', '0')],
    ['人數非正整數', role('組模', '0', '0')],
    ['已取得非整數', role('組模', '3', '1.5')],
    ['報名人數非整數', role('組模', '3', '0', [['2027-01-15', '-1']])],
    ['報名日期空白', role('組模', '3', '0', [[' ', '1']])],
  ])('%s 是資料不完整', (_name, value) => {
    const draft = one([value]);
    expect(safetyCardGroupIssues(draft)).toEqual([expect.objectContaining({ kind: 'invalid', message: '職安卡資料不完整' })]);
    expect(formatSafetyCardReport(draft)).toBe('');
  });
  it('已取得加已報名超過職稱人數', () => {
    expect(issueMessages(one([role('組模', '3', '2', [['2027-01-15', '2']])]))).toEqual(['職安卡人數超過職稱人數']);
  });
  it('職稱合計不等於工班人數', () => {
    expect(issueMessages(one([role('組模', '2', '0')]))).toEqual(['人數不符：職稱合計 2 工，工班 3 工']);
  });
  it('noWorkerCount 的卡不驗證人數', () => {
    const section = trade('機具', null);
    expect(validateTrade(section)).toEqual([]);
    expect(validateTrade({ ...section, noWorkerCount: false })).toEqual([{ field: 'workerCount', message: '請輸入施工人數。' }]);
  });
});

describe('職安卡更新、保存與同步契約', () => {
  it.each(['1', '', '不合法', '3'])('修改為 %s 不影響完整性、日報文字或定稿檢查', async (value) => {
    const controller = new DailyController(report([trade('泥作', '2')]));
    const section = controller.report.tradeSections[0];
    const before = formatDailyReport(controller.report);
    expect(controller.updateSafetyCardHolders(section.id, value)).toBe(true);
    refreshCompleteness(controller.report);
    expect(section).toMatchObject({ safetyCardHolders: value, status: 'complete' });
    expect(validateDailyForFinalization(controller.report)).toEqual([]);
    expect(formatDailyReport(controller.report)).toBe(before);
    expect(controller.updateSafetyCardHolders(section.id, value)).toBe(false);
    expect(controller.updateSafetyCardHolders('missing-id', value)).toBe(false);
    expect(window.setTimeout).not.toHaveBeenCalled();
    expect(controller.hasPendingSave).toBe(true);
    await controller.flush();
    expect(controller.hasPendingSave).toBe(false);
  });

  it('經 controller 保存後重新載入保留調查欄位與完成狀態', async () => {
    const controller = new DailyController(report([trade('泥作', '2')]));
    controller.updateSafetyCardHolders(controller.report.tradeSections[0].id, '1');
    await controller.flush();
    const loaded = await loadDailyDraft();
    expect(loaded?.tradeSections[0]).toMatchObject({ safetyCardHolders: '1', status: 'complete' });
  });

  it('新增或修改欄位產生 tradeSections 的 set mutation', () => {
    const before = report([trade('泥作', '2')]);
    const after = structuredClone(before); after.tradeSections[0].safetyCardHolders = '1';
    expect(buildFieldMutations('daily', { ...before }, { ...after })).toEqual([
      { op: 'set', collection: 'tradeSections', id: before.tradeSections[0].id, field: 'safetyCardHolders', value: '1' },
    ]);
    const edited = structuredClone(after); edited.tradeSections[0].safetyCardHolders = '0';
    expect(buildFieldMutations('daily', { ...after }, { ...edited })).toEqual([
      { op: 'set', collection: 'tradeSections', id: before.tradeSections[0].id, field: 'safetyCardHolders', value: '0' },
    ]);
  });

  it('payload 拒絕數字型，接受缺欄位與字串', () => {
    expect(() => assertRenderablePayload({ tradeSections: [{ safetyCardHolders: 1 }] })).toThrow('同步欄位 safetyCardHolders 必須是文字。');
    expect(() => assertRenderablePayload({ tradeSections: [{}, { safetyCardHolders: '' }, { safetyCardHolders: '0' }] })).not.toThrow();
  });
});
