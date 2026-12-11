import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createDailyDraft, createTrade, createWorkItem, type TradeSection } from '../../src/domain/daily';
import { formatSafetyCardReport, safetyCardIssues } from '../../src/daily/safety-card-formatter';
import { DailyController } from '../../src/daily/daily-controller';
import { refreshCompleteness } from '../../src/daily/input-workflow';
import { validateDailyForFinalization } from '../../src/daily/daily-validator';
import { formatDailyReport } from '../../src/daily/daily-formatter';
import { loadDailyDraft } from '../../src/data/daily-repository';
import { buildFieldMutations } from '../../src/sync/field-mutations';
import { assertRenderablePayload } from '../../src/sync/payload-safety';

vi.mock('../../src/sync/context', () => ({ loadActiveSharedScope: async () => null }));

const trade = (name: string, tasks: string[], workers: string, holders?: string): TradeSection => ({
  ...createTrade(name, crypto.randomUUID(), 0),
  workerCount: workers,
  ...(holders === undefined ? {} : { safetyCardHolders: holders }),
  workItems: tasks.map((text, index) => ({ ...createWorkItem(index), taskTextSnapshot: text })),
  status: 'complete',
});
const report = (...trades: TradeSection[]) => ({
  ...createDailyDraft(null, '測試工地', '2026-12-08'),
  tradeSections: trades.map((section, index) => ({ ...section, sortOrder: index })),
});

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', { clearTimeout: vi.fn(), setTimeout: vi.fn(() => 1), dispatchEvent: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

describe('職安卡輸出', () => {
  it('逐字輸出七工班使用者範例，同一條目的組模與拆模合成一個編號', () => {
    const draft = report(
      trade('泥作', ['地磚貼飾'], '7', '3'), trade('泥作', ['室內打底粉光'], '5', '5'),
      trade('石材', ['石材安裝'], '10', '8'), trade('石材', ['石材打矽利康'], '2', '2'),
      trade('油漆', ['批土油漆'], '6', '6'), trade('欄杆鐵件', ['欄杆安裝'], '3', '3'),
      trade('防水', ['防水施作'], '2', '2'), trade('樓梯扶手', ['扶手安裝'], '4', '0'),
      trade('模板', ['組模', '拆模'], '3', '3'),
    );
    expect(formatSafetyCardReport(draft)).toBe(`職安卡:
泥作工班:
1.地磚貼飾(7工-3工取得、4工未取得)。
2.室內打底粉光(5工-皆取得)。

石材工班:
1.石材安裝(10工-8工取得、2工未取得)。
2.石材打矽利康(2工-皆取得)。

油漆工班:
1.批土油漆(6工-皆取得)。

欄杆鐵件工班:
1.欄杆安裝(3工-皆取得)。

防水工班:
1.防水施作(2工-皆取得)。

樓梯扶手工班:
1.扶手安裝(4工-皆未取得)。

模板工班:
1.組模、拆模(3工-皆取得)。`);
    expect(safetyCardIssues(draft)).toEqual([]);
  });

  it('逐字輸出第二份範例，雜工標題不加工班', () => {
    expect(formatSafetyCardReport(report(
      trade('鋼筋', ['鋼筋綁紮'], '70', '20'), trade('弱電', ['人臉辨識'], '2', '0'),
      trade('水電', ['水電'], '5', '0'), trade('雜工', ['打石'], '2', '0'), trade('雜工', ['粗工'], '3', '1'),
    ))).toBe(`職安卡:
鋼筋工班:
1.鋼筋綁紮(70工-20工取得、50工未取得)。

弱電工班:
1.人臉辨識(2工-皆未取得)。

水電工班:
1.水電(5工-皆未取得)。

雜工:
1.打石(2工-皆未取得)。
2.粗工(3工-1工取得、2工未取得)。`);
  });

  it('工種 trim，既有工班不重複加字，工項 trim 去空去重且不帶樓層位置備註', () => {
    const section = trade(' 鋼筋工班 ', [' 綁紮 ', '', '綁紮', ' 安裝 '], '3', '1');
    section.workItems[0] = { ...section.workItems[0], startFloorRaw: '3F', startFloorNormalized: '3F', locationTextSnapshot: 'A區', note: '上午' };
    section.workItems[2] = { ...section.workItems[2], startFloorRaw: '4F', startFloorNormalized: '4F' };
    const draft = report(section); const before = structuredClone(draft);
    expect(formatSafetyCardReport(draft)).toBe('職安卡:\n鋼筋工班:\n1.綁紮、安裝(3工-1工取得、2工未取得)。');
    expect(draft).toEqual(before);
  });

  it('依分組模型排序、省略無效項與空工班並重新編號', () => {
    const draft = report(
      trade('泥作', ['未調查'], '2'), trade('石材', ['非法'], '2', '3'),
      trade('泥作', ['後項'], '2', '2'), trade('泥作', ['前項'], '2', '0'),
      trade('泥作', ['  '], '2', '1'),
    );
    draft.tradeSections[3].sortOrder = -1;
    expect(formatSafetyCardReport(draft)).toBe('職安卡:\n泥作工班:\n1.前項(2工-皆未取得)。\n2.後項(2工-皆取得)。');
  });

  it('draft 不輸出且不列問題，全空回傳空字串', () => {
    const section = trade('泥作', ['貼磚'], '2', '3'); section.status = 'draft';
    expect(formatSafetyCardReport(report(section))).toBe('');
    expect(safetyCardIssues(report(section))).toEqual([]);
    expect(formatSafetyCardReport(report())).toBe('');
    expect(formatSafetyCardReport(report(trade('泥作', [], '2', '1')))).toBe('');
  });
});

describe('職安卡調查問題', () => {
  it.each([undefined, '', '  '])('缺欄位或空白 %s 是未調查且省略', (value) => {
    const section = trade('泥作', ['貼磚'], '2', value); const draft = report(section);
    expect(safetyCardIssues(draft)).toEqual([{ tradeId: section.id, kind: 'missing', message: '未調查' }]);
    expect(formatSafetyCardReport(draft)).toBe('');
  });

  it.each(['-1', '1.5', '01', '+1', '1e0', 'abc', '１', ' 1 ', 'Infinity'])('非 0 或正整數 %s 是 invalid 且省略', (value) => {
    const section = trade('泥作', ['貼磚'], '2', value); const draft = report(section);
    expect(safetyCardIssues(draft)).toEqual([{ tradeId: section.id, kind: 'invalid', message: '職安卡取得人數只能輸入 0 或正整數。' }]);
    expect(formatSafetyCardReport(draft)).toBe('');
  });

  it.each(['3', '9007199254740993'])('超過人數 %s 是 invalid 且省略', (value) => {
    const section = trade('泥作', ['貼磚'], '2', value); const draft = report(section);
    expect(safetyCardIssues(draft)).toEqual([{ tradeId: section.id, kind: 'invalid', message: '職安卡取得人數不可超過施工人數。' }]);
    expect(formatSafetyCardReport(draft)).toBe('');
  });
});

describe('職安卡更新、保存與同步契約', () => {
  it.each(['1', '', '不合法', '3'])('修改為 %s 不影響完整性、日報文字或定稿檢查', async (value) => {
    const controller = new DailyController(report(trade('泥作', ['貼磚'], '2')));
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
    const controller = new DailyController(report(trade('泥作', ['貼磚'], '2')));
    controller.updateSafetyCardHolders(controller.report.tradeSections[0].id, '1');
    await controller.flush();
    const loaded = await loadDailyDraft();
    expect(loaded?.tradeSections[0]).toMatchObject({ safetyCardHolders: '1', status: 'complete' });
  });

  it('新增或修改欄位產生 tradeSections 的 set mutation', () => {
    const before = report(trade('泥作', ['貼磚'], '2'));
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
