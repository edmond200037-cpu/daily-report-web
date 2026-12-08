import type { DailyReportV3, TradeSection } from '../domain/daily';
import { groupOutputTrades } from './daily-output-model';

type SafetyCardIssue = { tradeId: string; kind: 'missing' | 'invalid'; message: string };

function safetyCardIssue(trade: TradeSection): SafetyCardIssue | undefined {
  const value = trade.safetyCardHolders ?? '';
  if (!value.trim()) return { tradeId: trade.id, kind: 'missing', message: '未調查' };
  if (!/^(0|[1-9]\d*)$/.test(value)) return { tradeId: trade.id, kind: 'invalid', message: '職安卡取得人數只能輸入 0 或正整數。' };
  if (BigInt(value) > BigInt(trade.workerCount)) return { tradeId: trade.id, kind: 'invalid', message: '職安卡取得人數不可超過施工人數。' };
  return undefined;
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
      const tasks = [...new Set(trade.workItems.map((item) => item.taskTextSnapshot.trim()).filter(Boolean))].join('、');
      if (!tasks) return [];
      const holders = BigInt(trade.safetyCardHolders!);
      const workers = BigInt(trade.workerCount);
      const result = holders === workers ? '皆取得' : holders === 0n ? '皆未取得' : `${holders}工取得、${workers - holders}工未取得`;
      return [`${tasks}(${trade.workerCount}工-${result})。`];
    });
    if (!items.length) return [];
    const title = /(?:工|工班)$/.test(group.title) ? group.title : `${group.title}工班`;
    return [`${title}:\n${items.map((item, index) => `${index + 1}.${item}`).join('\n')}`];
  });
  return groups.length ? `職安卡:\n${groups.join('\n\n')}` : '';
}
