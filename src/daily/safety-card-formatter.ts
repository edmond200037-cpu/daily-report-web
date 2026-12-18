import type { DailyReportV3, SafetyCardGroup, TradeSection } from '../domain/daily';
import { formatDate } from '../format/date-format';
import { groupOutputTrades } from './daily-output-model';

type SafetyCardIssue = { tradeId: string; kind: 'missing' | 'invalid'; message: string };

export function safetyCardIssue(trade: TradeSection): SafetyCardIssue | undefined {
  const value = trade.safetyCardHolders ?? '';
  if (!value.trim()) return { tradeId: trade.id, kind: 'missing', message: '未調查' };
  if (!/^(0|[1-9]\d*)$/.test(value)) return { tradeId: trade.id, kind: 'invalid', message: '職安卡取得人數只能輸入 0 或正整數。' };
  if (/^\d+$/.test(trade.workerCount) && BigInt(value) > BigInt(trade.workerCount)) return { tradeId: trade.id, kind: 'invalid', message: '職安卡取得人數不可超過施工人數。' };
  return undefined;
}

export function effectiveSafetyCardWorkIds(trade: TradeSection): string[] {
  const works = [...trade.workItems].sort((a, b) => a.sortOrder - b.sortOrder);
  const selected = works.filter((work) => work.safetyCard === true);
  return (selected.length ? selected : works.filter((work) => work.taskTextSnapshot.trim()).slice(0, 1)).map((work) => work.id);
}

export function safetyCardIssues(report: DailyReportV3): Array<{ tradeId: string; kind: 'missing' | 'invalid'; message: string }> {
  return groupOutputTrades(report).flatMap((group) => group.sections.flatMap((trade) => {
    const issue = safetyCardIssue(trade);
    return issue ? [issue] : [];
  }));
}

export function formatSafetyCardReport(report: DailyReportV3): string {
  const groups = groupOutputTrades(report).flatMap((group) => {
    const items = group.sections.flatMap((trade) => {
      if (safetyCardIssue(trade)) return [];
      const tasks = [...new Set(effectiveSafetyCardWorkIds(trade).map((id) => trade.workItems.find((work) => work.id === id)!.taskTextSnapshot.trim()).filter(Boolean))].join('、');
      if (!tasks) return [];
      const holders = BigInt(trade.safetyCardHolders!);
      const workers = BigInt(trade.workerCount);
      const result = holders === workers ? `${workers}工已取得` : holders === 0n ? `${workers}工未取得` : `${holders}工已取得、${workers - holders}工未取得`;
      return [`${tasks}(${trade.workerCount}工-${result})。`];
    });
    if (!items.length) return [];
    const name = group.title.replace(/工程$/, '');
    const title = /(?:工|工班)$/.test(name) ? name : `${name}工班`;
    return [`${title}:\n${items.join('\n')}`];
  });
  if (!groups.length) return '';
  const date = formatDate(report.date).replace(/^(\d+)\/(\d+)（(.)）$/, (_, month: string, day: string, weekday: string) => `${month.padStart(2, '0')}/${day.padStart(2, '0')}(${weekday})`);
  const site = report.siteNameSnapshot.trim();
  return `${site ? `${site}:${date}\n` : ''}職安卡:\n\n${groups.join('\n\n')}`;
}

// 第一期合約介面（子代理 A 實作；子代理 D 只呼叫）。見 docs/plans/phase1-safety-card-contract.md §6。
export type SafetyCardGroupIssue = { groupKey: string; tradeName: string; kind: 'missing' | 'invalid'; message: string };
/** 依日報工班順序列出各工班職安卡問題（不計人數的工班不列入）。groupKey = tradeGroupKey。 */
export function safetyCardGroupIssues(_report: DailyReportV3): SafetyCardGroupIssue[] { return []; }
/** 找出某施工卡所屬工班的職安卡資料。 */
export function findSafetyCardGroup(report: DailyReportV3, trade: TradeSection): SafetyCardGroup | undefined {
  return (report.safetyCards ?? []).find((group) => trade.tradeTypeId ? group.tradeTypeId === trade.tradeTypeId : !group.tradeTypeId && group.tradeNameSnapshot.trim() === trade.tradeNameSnapshot.trim());
}
/** 工班人數合計（排除不計人數的卡；只算人數為正整數者）。 */
export function safetyCardTradeTotal(_report: DailyReportV3, _groupKey: string): number { return 0; }
