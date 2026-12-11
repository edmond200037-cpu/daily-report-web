import type { DailyReportV3 } from '../domain/daily';
import { validateTrade } from './daily-validator';
import { duplicateVendorTradeIds } from './daily-output-model';
import { applyFieldMutations, buildFieldMutations, conflictingFieldMutations, type FieldMutation } from '../sync/field-mutations';

/** UI navigation and save timestamps do not change draft content. */
export function dailyDraftContent(report: DailyReportV3): string { return JSON.stringify({ ...report, activeTab: 'engineering', updatedAt: '' }); }

/** Composition events must finish before calling this parser. */
export function splitWorkInput(value: string, commitTail = false): { committed: string[]; remainder: string } {
  const parts = value.split('、');
  const remainder = commitTail ? '' : parts.pop() ?? '';
  return { committed: parts.map((part) => part.trim()).filter(Boolean), remainder };
}

export function refreshCompleteness(report: DailyReportV3): void {
  const duplicates = duplicateVendorTradeIds(report);
  for (const trade of report.tradeSections) {
    const linked = report.standaloneMaterialEntries.filter((entry) => entry.entryType === 'independent' && entry.connectedTradeSectionId === trade.id);
    trade.status = !duplicates.has(trade.id) && !validateTrade(trade, linked).length ? 'complete' : 'draft';
  }
}

export class DailyEditConflict extends Error {
  constructor(readonly changes: FieldMutation[]) {
    super('編輯衝突：另一分頁已修改相同欄位。輸入已保留，請確認另一分頁內容後修改重試。');
    this.name = 'DailyEditConflict';
  }
}

/** Three-way merge: reject competing intent before applying any changes. */
export function mergeEditorIntent(latest: DailyReportV3, baseline: DailyReportV3, edited: DailyReportV3): DailyReportV3 {
  const changes = buildFieldMutations('daily', baseline as unknown as Record<string, unknown>, edited as unknown as Record<string, unknown>);
  const incoming = buildFieldMutations('daily', baseline as unknown as Record<string, unknown>, latest as unknown as Record<string, unknown>);
  const conflicts = conflictingFieldMutations(changes, incoming);
  if (conflicts.length) throw new DailyEditConflict(conflicts);
  const result = applyFieldMutations(latest as unknown as Record<string, unknown>, changes) as unknown as DailyReportV3;
  result.activeTab = edited.activeTab;
  result.updatedAt = edited.updatedAt;
  refreshCompleteness(result);
  return result;
}
