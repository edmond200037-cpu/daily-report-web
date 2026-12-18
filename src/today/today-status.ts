import type { DailyReportV3 } from '../domain/daily';
import { formatDailyReport } from '../daily/daily-formatter';
import { findSafetyCardGroup, safetyCardGroupIssues } from '../daily/safety-card-formatter';
import type { HomeVisibility } from './home-visibility';

export type TodayRowKey = 'conflict' | 'daily' | 'safety' | 'water' | 'finalize';
export interface TodayRow {
  key: TodayRowKey;
  title: string;
  status: string;
  done: boolean;
  locked: boolean;
  href: string | null;
  /** 點擊後要多做的事：定稿列需打開「檢查與預覽」。 */
  action?: 'open-preview';
}
export interface WaterLogLike { measuredAt: string; readings: Array<{ value: string }> }
export interface FinalizedLike { date: string; outputText: string; finalizedAt: string }
export interface SyncOpLike { status: string }
export interface TodayInput {
  report: DailyReportV3;
  /** 已套用 effectiveHomeVisibility 的設定。 */
  visibility: HomeVisibility;
  waterLogs: WaterLogLike[];
  finalized: FinalizedLike[];
  syncOperations: SyncOpLike[];
}
export interface TodayStatus { rows: TodayRow[]; done: number; total: number; unsynced: number; allDone: boolean; copyText: string | null }

/** 上午／下午 H:MM（本機時區）。 */
export function formatFinalizedTime(iso: string): string {
  const date = new Date(iso);
  const hour = date.getHours();
  return `${hour < 12 ? '上午' : '下午'} ${hour % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function computeTodayStatus({ report, visibility, waterLogs, finalized, syncOperations }: TodayInput): TodayStatus {
  const rows: TodayRow[] = [];
  const drafts = report.tradeSections.filter((trade) => trade.status === 'draft').length;
  const trades = report.tradeSections.length;
  const dailyDone = trades > 0 && drafts === 0;
  // 與工班列「職安卡」標記一致：未完成的施工卡沒有職稱也算未調查。
  const unsurveyed = report.tradeSections.filter((trade) => trade.status === 'draft' && !trade.noWorkerCount && !findSafetyCardGroup(report, trade)?.safetyRoles.some((role) => role.title.trim()));
  const issues = [...safetyCardGroupIssues(report), ...unsurveyed.map((trade) => ({ kind: 'missing' as const, tradeName: trade.tradeNameSnapshot, message: '未調查' }))]
    .filter((issue, index, all) => all.findIndex((other) => other.tradeName === issue.tradeName) === index);
  const needsSafety = report.tradeSections.some((trade) => !trade.noWorkerCount);
  const safetyDone = issues.length === 0;

  if (syncOperations.some((op) => op.status === 'conflict')) {
    const count = syncOperations.filter((op) => op.status === 'conflict').length;
    rows.push({ key: 'conflict', title: '同步衝突', status: `${count} 筆衝突待處理`, done: false, locked: false, href: '#settings/debug' });
  }
  if (visibility.daily) rows.push({
    key: 'daily', title: '施工日報', done: dailyDone, locked: false, href: '#daily',
    status: drafts ? `${drafts} 張卡未完成` : trades ? `已完成 ${trades} 張卡` : '尚無施工紀錄',
  });
  if (visibility.safetyCard) rows.push({
    key: 'safety', title: '職安卡', done: safetyDone, locked: false, href: '#daily/safety-card',
    status: !safetyDone
      ? (issues.every((issue) => issue.kind === 'missing') ? `${issues.map((issue) => issue.tradeName).join('、')}未調查` : `${issues[0].tradeName}：${issues[0].message}`)
      : needsSafety ? '已填' : '今日無需填寫',
  });
  if (visibility.water) {
    const points = waterLogs.filter((log) => log.measuredAt.slice(0, 10) === report.date)
      .reduce((sum, log) => sum + log.readings.filter((reading) => reading.value !== '').length, 0);
    rows.push({ key: 'water', title: '水位', done: points > 0, locked: false, href: '#water-level', status: points ? `已量測 ${points} 點` : '今日未量測' });
  }
  let snapshot: FinalizedLike | undefined;
  if (visibility.finalize) {
    snapshot = finalized.filter((item) => item.date === report.date).sort((a, b) => b.finalizedAt.localeCompare(a.finalizedAt))[0];
    const locked = !dailyDone || (visibility.safetyCard && !safetyDone);
    const current = Boolean(snapshot) && formatDailyReport(report) === snapshot!.outputText;
    rows.push({
      key: 'finalize', title: '定稿複製', locked, done: !locked && current, href: locked ? null : '#daily', action: locked ? undefined : 'open-preview',
      status: locked ? `🔒 先完成日報${visibility.safetyCard ? '與職安卡' : ''}`
        : !snapshot ? '尚未定稿' : current ? `已定稿 ${formatFinalizedTime(snapshot.finalizedAt)}` : '已改過，需重新定稿',
    });
  }
  const counted = rows.filter((row) => row.key !== 'conflict');
  const done = counted.filter((row) => row.done).length;
  const allDone = counted.length > 0 && done === counted.length && rows.length === counted.length;
  return {
    rows, done, total: counted.length, allDone,
    unsynced: syncOperations.filter((op) => ['pending', 'sending', 'failed', 'blocked'].includes(op.status)).length,
    copyText: allDone && snapshot ? snapshot.outputText : null,
  };
}
