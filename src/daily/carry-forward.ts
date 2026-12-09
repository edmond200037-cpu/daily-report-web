import { createDailyDraft, createTrade, createWorkItem, type DailyReportV3, type TradeSection } from '../domain/daily';
import { normalizeBuilding } from './floor';
import { normalizeName } from '../format/normalization';

export function carryForwardTrades(source: DailyReportV3): TradeSection[] {
  return source.tradeSections.map((old, index) => ({
    ...createTrade(old.tradeNameSnapshot, old.vendorNameSnapshot, index, old.tradeTypeId, old.vendorId),
    safetyCardHolders: '',
    workItems: old.workItems.map((work, order) => ({
      ...createWorkItem(order),
      buildingRaw: normalizeBuilding(work.buildingRaw ?? ''),
      taskId: work.taskId, taskTextSnapshot: work.taskTextSnapshot,
      locationId: work.locationId, locationTextSnapshot: work.locationTextSnapshot,
      startFloorRaw: work.startFloorRaw, startFloorNormalized: work.startFloorNormalized,
      endFloorRaw: work.endFloorRaw, endFloorNormalized: work.endFloorNormalized, note: work.note,
    })),
  }));
}

/** Re-read after pulling: an existing local or downloaded draft always wins. Offline pull failures keep local use available. */
export async function prepareTodayDraft(date: string, dependencies: {
  loadToday: () => Promise<DailyReportV3 | undefined>;
  loadPrevious: () => Promise<DailyReportV3 | undefined>;
  pull?: () => Promise<unknown>;
}): Promise<{ report: DailyReportV3; carried: TradeSection[] }> {
  const existing = await dependencies.loadToday();
  if (dependencies.pull) { try { await dependencies.pull(); } catch { /* Offline: retain local draft and allow carry-forward. */ } }
  const current = await dependencies.loadToday() ?? existing;
  if (current) return { report: current, carried: [] };
  const source = await dependencies.loadPrevious();
  return { report: createDailyDraft(source?.siteId ?? null, source?.siteNameSnapshot ?? '', date), carried: source ? carryForwardTrades(source) : [] };
}

/** UI-only; use names so independently created IDs from two devices can still be flagged. */
export function possibleDuplicateTradeIds(report: DailyReportV3): Set<string> {
  const groups = new Map<string, string[]>();
  for (const trade of report.tradeSections) {
    const name = normalizeName(trade.tradeNameSnapshot); const vendor = normalizeName(trade.vendorNameSnapshot);
    if (!name || !vendor) continue;
    const key = JSON.stringify([name, vendor]);
    groups.set(key, [...(groups.get(key) ?? []), trade.id]);
  }
  return new Set([...groups.values()].filter((ids) => ids.length > 1).flat());
}
