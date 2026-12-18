import { createDailyDraft, createTrade, createWorkItem, timestamp, type DailyReportV3, type SafetyCardGroup, type TradeSection } from '../domain/daily';
import { normalizeBuilding } from './floor';
import { normalizeName } from '../format/normalization';
import { contactTaskParts } from './entry-workflow';

export function carryForwardTrades(source: DailyReportV3): TradeSection[] {
  return source.tradeSections.map((old, index) => ({
    ...createTrade(old.tradeNameSnapshot, old.vendorNameSnapshot, index, old.tradeTypeId, old.vendorId),
    safetyCardHolders: '',
    ...(old.noWorkerCount ? { noWorkerCount: true } : {}),
    workItems: old.workItems.map((work, order) => ({
      ...createWorkItem(order),
      ...(work.safetyCard === undefined ? {} : { safetyCard: work.safetyCard }),
      buildingRaw: normalizeBuilding(work.buildingRaw ?? ''),
      taskId: work.taskId, taskTextSnapshot: work.taskTextSnapshot,
      locationId: work.locationId, locationTextSnapshot: work.locationTextSnapshot,
      startFloorRaw: work.startFloorRaw, startFloorNormalized: work.startFloorNormalized,
      endFloorRaw: work.endFloorRaw, endFloorNormalized: work.endFloorNormalized, note: work.note,
    })),
  }));
}

/** 職稱列帶入；人數、已取得、報名清空。group 有 tradeTypeId 時 id 等於 tradeTypeId（合約 §1）。 */
export function carryForwardSafetyCards(source: DailyReportV3): SafetyCardGroup[] {
  const stamp = timestamp();
  return (source.safetyCards ?? []).map((group, index) => ({
    id: group.tradeTypeId ?? crypto.randomUUID(), tradeTypeId: group.tradeTypeId, tradeNameSnapshot: group.tradeNameSnapshot, sortOrder: index, createdAt: stamp, updatedAt: stamp,
    safetyRoles: group.safetyRoles.map((role, order) => ({ id: crypto.randomUUID(), jobTitleId: role.jobTitleId, title: role.title, workerCount: '', obtained: '', registrations: [], sortOrder: order, createdAt: stamp, updatedAt: stamp })),
  }));
}

/** Build new work from scheduled contacts without changing either input. */
export function applyDueContacts(trades: TradeSection[], sources: DailyReportV3[], date: string): { trades: TradeSection[]; contactsApplied: number } {
  const result = structuredClone(trades);
  let contactsApplied = 0;
  for (const source of sources) {
    if (source.date >= date) continue;
    for (const contact of source.contacts) {
      for (const item of contact.items) {
        const parts = contactTaskParts(item.content, source.date);
        if (parts.date !== date) continue;
        const details = /（數量／規格：([^]*)）$/.exec(parts.text);
        const text = (details ? parts.text.slice(0, details.index) : parts.text).trim();
        if (!text) continue;
        let trade = result.find((row) =>
          ((row.tradeTypeId && row.tradeTypeId === contact.tradeTypeId) || normalizeName(row.tradeNameSnapshot) === normalizeName(contact.tradeNameSnapshot)) &&
          ((row.vendorId && row.vendorId === contact.vendorId) || normalizeName(row.vendorNameSnapshot) === normalizeName(contact.vendorNameSnapshot)));
        if (!trade) {
          trade = createTrade(contact.tradeNameSnapshot, contact.vendorNameSnapshot, result.length, contact.tradeTypeId, contact.vendorId);
          result.push(trade);
        }
        if (trade.workItems.some((work) => normalizeName(work.taskTextSnapshot) === normalizeName(text))) continue;
        trade.workItems.push({ ...createWorkItem(trade.workItems.length), taskTextSnapshot: text, note: details?.[1] ?? '' });
        contactsApplied += 1;
      }
    }
  }
  return { trades: result, contactsApplied };
}

/** Re-read after pulling: an existing local or downloaded draft always wins. Offline pull failures keep local use available. */
export async function prepareTodayDraft(date: string, dependencies: {
  loadToday: () => Promise<DailyReportV3 | undefined>;
  /** Newest date first, scoped to the current user and site. */
  loadEarlier: () => Promise<DailyReportV3[]>;
  pull?: () => Promise<unknown>;
}): Promise<{ report: DailyReportV3; carried: TradeSection[]; contactsApplied: number }> {
  const existing = await dependencies.loadToday();
  if (dependencies.pull) { try { await dependencies.pull(); } catch { /* Offline: retain local draft and allow carry-forward. */ } }
  const current = dependencies.pull ? await dependencies.loadToday() ?? existing : existing;
  if (current) return { report: current, carried: [], contactsApplied: 0 };
  const earlier = await dependencies.loadEarlier();
  const source = earlier[0];
  const applied = applyDueContacts(source ? carryForwardTrades(source) : [], earlier, date);
  const report = createDailyDraft(source?.siteId ?? null, source?.siteNameSnapshot ?? '', date);
  if (source?.safetyCards?.length) report.safetyCards = carryForwardSafetyCards(source);
  return { report, carried: applied.trades, contactsApplied: applied.contactsApplied };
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
