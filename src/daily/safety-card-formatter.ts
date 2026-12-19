import type { DailyReportV3, SafetyCardGroup, SafetyCardRole, TradeSection } from '../domain/daily';
import { formatDate } from '../format/date-format';
import { normalizeName } from '../format/normalization';
import { groupOutputTrades, tradeGroupKey, type OutputTradeGroup } from './daily-output-model';

export type SafetyCardGroupIssue = { groupKey: string; tradeName: string; kind: 'missing' | 'invalid'; message: string };

const positiveInt = (value: string): boolean => /^[1-9]\d*$/.test(value);
const countValue = (value: string): boolean => /^(0|[1-9]\d*)$/.test(value);
const rocDate = (value: string): string => { const [year, month, day] = value.split('-').map(Number); return `${year - 1911}.${month}.${day}`; };

/** 找出某施工卡所屬工班的職安卡資料。 */
export function findSafetyCardGroup(report: DailyReportV3, trade: TradeSection): SafetyCardGroup | undefined {
  const key = tradeGroupKey(trade);
  return (report.safetyCards ?? []).find((group) => (group.tradeTypeId ? `id:${group.tradeTypeId}` : `legacy-name:${normalizeName(group.tradeNameSnapshot)}`) === key);
}

const countedSections = (group: OutputTradeGroup): TradeSection[] => group.sections.filter((trade) => !trade.noWorkerCount);

/** 工班人數合計（排除不計人數的卡；只算人數為正整數者）。 */
export function safetyCardTradeTotal(report: DailyReportV3, groupKey: string): number {
  const group = groupOutputTrades(report, false).find((item) => item.key === groupKey);
  return group ? countedSections(group).reduce((sum, trade) => sum + (positiveInt(trade.workerCount) ? Number(trade.workerCount) : 0), 0) : 0;
}

function groupIssue(report: DailyReportV3, group: OutputTradeGroup): { kind: 'missing' | 'invalid'; message: string } | undefined {
  const card = findSafetyCardGroup(report, group.sections[0]);
  if (!card || !card.safetyRoles.length) return { kind: 'missing', message: '未調查' };
  let sum = 0;
  for (const role of card.safetyRoles) {
    const registered = role.registrations.reduce((total, item) => total + (countValue(item.count) ? Number(item.count) : 0), 0);
    if (!role.title.trim() || !positiveInt(role.workerCount) || (role.obtained.trim() !== '' && !countValue(role.obtained)) || role.registrations.some((item) => !countValue(item.count) || !item.date.trim())) return { kind: 'invalid', message: '職安卡資料不完整' };
    if (Number(role.obtained) + registered > Number(role.workerCount)) return { kind: 'invalid', message: '職安卡人數超過職稱人數' };
    sum += Number(role.workerCount);
  }
  const total = safetyCardTradeTotal(report, group.key);
  return sum === total ? undefined : { kind: 'invalid', message: `人數不符：職稱合計 ${sum} 工，工班 ${total} 工` };
}

/**
 * 依日報工班順序列出各工班職安卡問題（不計人數的工班不列入）。groupKey = tradeGroupKey。
 * 含未完成施工卡（例如換日帶入後人數還沒填）的工班一律算有問題，不得顯示已填；輸出文字仍只含完成的卡。
 */
export function safetyCardGroupIssues(report: DailyReportV3): SafetyCardGroupIssue[] {
  return groupOutputTrades(report, false).filter((group) => countedSections(group).length).flatMap((group) => {
    const hasDraft = countedSections(group).some((trade) => trade.status === 'draft');
    const titled = findSafetyCardGroup(report, group.sections[0])?.safetyRoles.some((role) => role.title.trim());
    const issue = hasDraft ? (titled ? { kind: 'invalid' as const, message: '施工卡未完成' } : { kind: 'missing' as const, message: '未調查' }) : groupIssue(report, group);
    return issue ? [{ groupKey: group.key, tradeName: group.title, ...issue }] : [];
  });
}

function roleStatus(role: SafetyCardRole): string {
  const total = Number(role.workerCount);
  const obtained = Number(role.obtained);
  const byDate = new Map<string, number>();
  for (const item of role.registrations) byDate.set(item.date, (byDate.get(item.date) ?? 0) + Number(item.count));
  const dates = [...byDate].filter(([, count]) => count > 0).sort(([a], [b]) => a.localeCompare(b));
  const registered = dates.reduce((sum, [, count]) => sum + count, 0);
  const pending = total - obtained - registered;
  if (obtained === total) return '皆取得';
  if (pending === total) return '未取得';
  if (dates.length === 1 && registered === total) return `皆已報名${rocDate(dates[0][0])}課程`;
  return [obtained ? `${obtained}工已取得` : '', ...dates.map(([date, count]) => `${count}工已報名${rocDate(date)}課程`), pending ? `${pending}工未取得` : ''].filter(Boolean).join('、');
}

export function formatSafetyCardReport(report: DailyReportV3): string {
  const lines = groupOutputTrades(report).filter((group) => countedSections(group).length && !groupIssue(report, group)).map((group) => {
    const card = findSafetyCardGroup(report, group.sections[0])!;
    const name = group.title.replace(/工程$/, '');
    const title = /(?:工|工班)$/.test(name) ? name : `${name}工班`;
    const roles = card.safetyRoles.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((role) => `${role.title.trim()}(${role.workerCount}工-${roleStatus(role)})`);
    return `${title}：${roles.join('、')}。`;
  });
  if (!lines.length) return '';
  const date = formatDate(report.date).replace(/^(\d+)\/(\d+)（(.)）$/, (_, month: string, day: string, weekday: string) => `${month.padStart(2, '0')}/${day.padStart(2, '0')}(${weekday})`);
  const site = report.siteNameSnapshot.trim();
  return `${site ? `${site}：${date}\n` : ''}職安卡：\n\n${lines.join('\n\n')}`;
}
