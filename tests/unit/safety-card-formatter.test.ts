import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createDailyDraft, createTrade, createWorkItem, type TradeSection } from '../../src/domain/daily';
import { effectiveSafetyCardWorkIds, formatSafetyCardReport, safetyCardIssues } from '../../src/daily/safety-card-formatter';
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
  it('依 sortOrder 選第一個有文字工項，空工項略過且不改資料', () => {
    const section = trade('模板', ['後項', ' ', '首項'], '3', '1');
    section.workItems.forEach((work, index) => { work.sortOrder = 2 - index; });
    const before = structuredClone(section);
    expect(effectiveSafetyCardWorkIds(section)).toEqual([section.workItems[2].id]);
    expect(section).toEqual(before);
    section.workItems = [];
    expect(effectiveSafetyCardWorkIds(section)).toEqual([]);
  });
  it.each([
    [[], '組模'],
    [[0], '組模'],
    [[0, 1], '組模、拆模'],
    [[0, 2], '組模'],
  ])('依勾選 %j 篩選工項，未勾時預設第一項且文字去重', (checked, tasks) => {
    const section = trade('模板', [' 組模 ', '拆模', '組模'], '3', '1');
    section.workItems.forEach((work, index) => { if (checked.includes(index)) work.safetyCard = true; });
    const draft = report(section); const before = structuredClone(draft);
    expect(formatSafetyCardReport(draft)).toBe(`測試工地:12/08(二)\n職安卡:\n\n模板工班:\n${tasks}(3工-1工已取得、2工未取得)。`);
    expect(draft).toEqual(before);
    section.workItems.forEach((work) => { work.safetyCard = false; });
    expect(formatSafetyCardReport(draft)).toContain('組模(3工-1工已取得、2工未取得)。');
  });

  it('勾選空文字工項時不回退輸出未勾工項', () => {
    const section = trade('模板', [' ', '拆模'], '3', '1');
    section.workItems[0].safetyCard = true;
    expect(formatSafetyCardReport(report(section))).toBe('');
  });
  it('逐字輸出三工班範例，工地名稱去空白且日期與標點符合格式', () => {
    const draft = {
      ...report(
        trade('模板', ['模板組立'], '54', '36'),
        trade('水電', ['水電'], '9', '4'),
        trade('雜工', ['粗工'], '2', '0'),
      ),
      siteNameSnapshot: ' 鑫天地六期 ',
      date: '2026-12-09',
    };
    expect(formatSafetyCardReport(draft)).toBe(`鑫天地六期:12/09(三)
職安卡:

模板工班:
模板組立(54工-36工已取得、18工未取得)。

水電工班:
水電(9工-4工已取得、5工未取得)。

雜工:
粗工(2工-2工未取得)。`);
  });

  it('工地名稱空白時省略工地與日期行', () => {
    const draft = { ...report(trade('泥作', ['貼磚'], '2', '2')), siteNameSnapshot: '  ' };
    expect(formatSafetyCardReport(draft)).toBe('職安卡:\n\n泥作工班:\n貼磚(2工-2工已取得)。');
  });

  it('逐字輸出七工班使用者範例，同一條目的組模與拆模合成一行', () => {
    const draft = report(
      trade('泥作', ['地磚貼飾'], '7', '3'), trade('泥作', ['室內打底粉光'], '5', '5'),
      trade('石材', ['石材安裝'], '10', '8'), trade('石材', ['石材打矽利康'], '2', '2'),
      trade('油漆', ['批土油漆'], '6', '6'), trade('欄杆鐵件', ['欄杆安裝'], '3', '3'),
      trade('防水', ['防水施作'], '2', '2'), trade('樓梯扶手', ['扶手安裝'], '4', '0'),
      trade('模板', ['組模', '拆模'], '3', '3'),
    );
    draft.tradeSections.at(-1)!.workItems.forEach((work) => { work.safetyCard = true; });
    expect(formatSafetyCardReport(draft)).toBe(`測試工地:12/08(二)
職安卡:

泥作工班:
地磚貼飾(7工-3工已取得、4工未取得)。
室內打底粉光(5工-5工已取得)。

石材工班:
石材安裝(10工-8工已取得、2工未取得)。
石材打矽利康(2工-2工已取得)。

油漆工班:
批土油漆(6工-6工已取得)。

欄杆鐵件工班:
欄杆安裝(3工-3工已取得)。

防水工班:
防水施作(2工-2工已取得)。

樓梯扶手工班:
扶手安裝(4工-4工未取得)。

模板工班:
組模、拆模(3工-3工已取得)。`);
    expect(safetyCardIssues(draft)).toEqual([]);
  });

  it('逐字輸出第二份範例，雜工標題不加工班', () => {
    expect(formatSafetyCardReport(report(
      trade('鋼筋', ['鋼筋綁紮'], '70', '20'), trade('弱電', ['人臉辨識'], '2', '0'),
      trade('水電', ['水電'], '5', '0'), trade('雜工', ['打石'], '2', '0'), trade('雜工', ['粗工'], '3', '1'),
    ))).toBe(`測試工地:12/08(二)
職安卡:

鋼筋工班:
鋼筋綁紮(70工-20工已取得、50工未取得)。

弱電工班:
人臉辨識(2工-2工未取得)。

水電工班:
水電(5工-5工未取得)。

雜工:
打石(2工-2工未取得)。
粗工(3工-1工已取得、2工未取得)。`);
  });

  it('工種 trim，既有工班不重複加字，工項 trim 去空去重且不帶樓層位置備註', () => {
    const section = trade(' 鋼筋工班 ', [' 綁紮 ', '', '綁紮', ' 安裝 '], '3', '1');
    section.workItems[0] = { ...section.workItems[0], startFloorRaw: '3F', startFloorNormalized: '3F', locationTextSnapshot: 'A區', note: '上午' };
    section.workItems[2] = { ...section.workItems[2], startFloorRaw: '4F', startFloorNormalized: '4F' };
    const draft = report(section); const before = structuredClone(draft);
    expect(formatSafetyCardReport(draft)).toBe('測試工地:12/08(二)\n職安卡:\n\n鋼筋工班:\n綁紮(3工-1工已取得、2工未取得)。');
    expect(draft).toEqual(before);
  });

  it('工種名稱的「工程」換成「工班」，雜工工程只寫雜工', () => {
    expect(formatSafetyCardReport(report(trade('鋼筋工程', ['綁紮'], '2', '2')))).toBe('測試工地:12/08(二)\n職安卡:\n\n鋼筋工班:\n綁紮(2工-2工已取得)。');
    expect(formatSafetyCardReport(report(trade('雜工工程', ['清潔'], '2', '0')))).toBe('測試工地:12/08(二)\n職安卡:\n\n雜工:\n清潔(2工-2工未取得)。');
  });

  it('依分組模型排序、省略無效項與空工班且不編號', () => {
    const draft = report(
      trade('泥作', ['未調查'], '2'), trade('石材', ['非法'], '2', '3'),
      trade('泥作', ['後項'], '2', '2'), trade('泥作', ['前項'], '2', '0'),
      trade('泥作', ['  '], '2', '1'),
    );
    draft.tradeSections[3].sortOrder = -1;
    expect(formatSafetyCardReport(draft)).toBe('測試工地:12/08(二)\n職安卡:\n\n泥作工班:\n前項(2工-2工未取得)。\n後項(2工-2工已取得)。');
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
  it('工項切換保存並可取消，維持文字、完整性與日報輸出，欄位 mutation 指向父工種', async () => {
    const controller = new DailyController(report(trade('模板', ['組模', '拆模'], '3', '1')));
    const section = controller.report.tradeSections[0]; const work = section.workItems[0];
    const before = structuredClone(controller.report); const dailyText = formatDailyReport(controller.report);
    expect(controller.updateWorkItemSafetyCard(section.id, work.id, false)).toBe(false);
    expect(controller.updateWorkItemSafetyCard('missing', work.id, true)).toBe(false);
    expect(controller.updateWorkItemSafetyCard(section.id, 'missing', true)).toBe(false);
    expect(controller.updateWorkItemSafetyCard(section.id, work.id, true)).toBe(true);
    expect(controller.updateWorkItemSafetyCard(section.id, work.id, true)).toBe(false);
    expect(buildFieldMutations('daily', { ...before }, { ...controller.report })).toEqual([
      { op: 'set', collection: 'workItems', parentId: section.id, id: work.id, field: 'safetyCard', value: true },
    ]);
    expect(formatDailyReport(controller.report)).toBe(dailyText);
    expect(work.taskTextSnapshot).toBe('組模'); expect(section.status).toBe('complete');
    expect(validateDailyForFinalization(controller.report)).toEqual([]);
    await controller.flush();
    expect((await loadDailyDraft())?.tradeSections[0].workItems[0].safetyCard).toBe(true);
    expect(controller.updateWorkItemSafetyCard(section.id, work.id, false)).toBe(true);
    await controller.flush();
    expect((await loadDailyDraft())?.tradeSections[0].workItems[0].safetyCard).toBe(false);
    expect(formatSafetyCardReport(controller.report)).toContain('組模(3工-');
  });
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
