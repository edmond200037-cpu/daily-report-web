import { describe, expect, it } from 'vitest';
import { createDailyDraft, createMaterialEntry, createTrade, createWorkItem, type DailyReportV3, type SafetyCardGroup, type SafetyCardRole, type TradeSection } from '../../src/domain/daily';
import { formatDailyReport } from '../../src/daily/daily-formatter';
import { formatSafetyCardReport } from '../../src/daily/safety-card-formatter';

// 使用者提供的兩份正確範例（2026-12-18），逐字比對；見 docs/plans/phase1-safety-card-contract.md。
const trade = (tradeTypeId: string, name: string, vendor: string, workers: string | null, tasks: string[], sortOrder: number): TradeSection => ({
  ...createTrade(name, vendor, sortOrder, tradeTypeId, `${tradeTypeId}-vendor`),
  workerCount: workers ?? '',
  ...(workers === null ? { noWorkerCount: true } : {}),
  workItems: tasks.map((text, index) => ({ ...createWorkItem(index), taskTextSnapshot: text })),
  status: 'complete',
});
const role = (title: string, workerCount: string, obtained: string, registrations: Array<[string, string]> = [], sortOrder = 0): SafetyCardRole => ({
  id: crypto.randomUUID(), jobTitleId: null, title, workerCount, obtained,
  registrations: registrations.map(([date, count]) => ({ id: crypto.randomUUID(), date, count })),
  sortOrder, createdAt: '', updatedAt: '',
});
const group = (tradeTypeId: string, name: string, roles: SafetyCardRole[], sortOrder: number): SafetyCardGroup => ({
  id: tradeTypeId, tradeTypeId, tradeNameSnapshot: name, safetyRoles: roles, sortOrder, createdAt: '', updatedAt: '',
});

function example(): DailyReportV3 {
  const misc = trade('t-misc', '雜工工程', '藝境', '2', ['人員及車輛管制', '環境整理', '交通管制', '工區內及周邊環境清掃', '構台清理', '地下室垃圾撿拾', '地下室積水抽除', '回填級配'], 4);
  misc.workItems[7].note = '移工支援：大裕6工';
  return {
    ...createDailyDraft(null, '鑫天地六期', '2026-12-18'),
    tradeSections: [
      trade('t-form', '模板工程', '正益', '26', ['水箱蓋板組立'], 0),
      trade('t-elec', '水電工程', '益瑀', '5', ['筏基連通管施作'], 1),
      trade('t-fire', '消防工程', '禾康', '1', ['消防聯通管施作'], 2),
      trade('t-mach', '機具工程', '呈均', null, ['回填級配吊料'], 3),
      misc,
    ],
    standaloneMaterialEntries: [{ ...createMaterialEntry(0), materialTypeSnapshot: '回填級配', supplierNameSnapshot: '永福鑫業', itemName: '六分石', quantity: '59', unit: '包' }],
    safetyCards: [
      group('t-form', '模板工程', [role('模板工', '26', '19')], 0),
      group('t-elec', '水電工程', [role('水電工', '5', '0', [['2027-01-15', '5']])], 1),
      group('t-fire', '消防工程', [role('消防工', '1', '1')], 2),
      group('t-misc', '雜工工程', [role('粗工', '2', '0', [['2027-02-21', '2']])], 4),
    ],
  };
}

describe('第一期黃金範例', () => {
  it('施工日報逐字符合範例 1', () => {
    expect(formatDailyReport(example())).toBe(`鑫天地六期：12/18（五）

模板工程：正益26工-水箱蓋板組立。

水電工程：益瑀5工-筏基連通管施作。

消防工程：禾康1工-消防聯通管施作。

機具工程：呈均-回填級配吊料。

雜工工程：藝境2工-人員及車輛管制、環境整理、交通管制、工區內及周邊環境清掃、構台清理、地下室垃圾撿拾、地下室積水抽除、回填級配（移工支援：大裕6工）。

今日進料：
回填級配-永福鑫業：六分石59包。`);
  });

  it('職安卡逐字符合範例 2（機具不計人數故不列入）', () => {
    expect(formatSafetyCardReport(example())).toBe(`鑫天地六期：12/18(五)
職安卡：

模板工班：模板工(26工-19工已取得、7工未取得)。

水電工班：水電工(5工-皆已報名116.1.15課程)。

消防工班：消防工(1工-皆取得)。

雜工：粗工(2工-皆已報名116.2.21課程)。`);
  });

  it('同工班多職稱同一行，多個報名日期依日期排序', () => {
    const report = example();
    report.safetyCards![0].safetyRoles = [role('組模', '4', '4', [], 0), role('拆模', '2', '0', [], 1), role('放樣', '20', '1', [['2027-02-21', '3'], ['2027-01-15', '2']], 2)];
    expect(formatSafetyCardReport(report).split('\n')[3]).toBe('模板工班：組模(4工-皆取得)、拆模(2工-未取得)、放樣(20工-1工已取得、2工已報名116.1.15課程、3工已報名116.2.21課程、14工未取得)。');
  });

  it('職稱合計與工班人數不符時，該工班不輸出', () => {
    const report = example();
    report.safetyCards![0].safetyRoles = [role('組模', '4', '4')];
    expect(formatSafetyCardReport(report)).not.toContain('模板工班');
  });
});

describe('第一期實測修正', () => {
  it('已取得留空視為 0', () => {
    const report = example();
    report.safetyCards![3].safetyRoles[0].obtained = '';
    expect(formatSafetyCardReport(report)).toContain('雜工：粗工(2工-皆已報名116.2.21課程)。');
  });
});
