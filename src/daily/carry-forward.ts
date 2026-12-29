import { createContact, createDailyDraft, createTrade, createWorkItem, timestamp, type ContactItem, type ContactTask, type DailyReportV3, type SafetyCardGroup, type TradeSection } from '../domain/daily';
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

export interface ScheduledItem { sourceDate: string; siteName: string; contact: ContactItem; task: ContactTask; date: string; text: string; note: string; }
export interface DueItem extends ScheduledItem { older: boolean; /** Dates the same task had in its source, so coexisting dates are not read as a reschedule. */ otherDates: string[]; }
type Party = Pick<ContactItem, 'tradeTypeId' | 'tradeNameSnapshot' | 'vendorId' | 'vendorNameSnapshot'>;

/** Contact tasks with a real planned date and some task text. */
function scheduledItems(source: DailyReportV3): ScheduledItem[] {
  return source.contacts.flatMap((contact) => contact.items.flatMap((task) => {
    const parts = contactTaskParts(task.content, source.date);
    const time = Date.parse(`${parts.date}T00:00:00Z`);
    if (Number.isNaN(time) || !new Date(time).toISOString().startsWith(parts.date)) return [];
    const details = /（數量／規格：([^]*)）$/.exec(parts.text);
    const text = (details ? parts.text.slice(0, details.index) : parts.text).trim();
    return text ? [{ sourceDate: source.date, siteName: source.siteNameSnapshot, contact, task, date: parts.date, text, note: details?.[1] ?? '' }] : [];
  }));
}

const sameParty = (a: Party, b: Party): boolean =>
  Boolean((a.tradeTypeId && a.tradeTypeId === b.tradeTypeId) || normalizeName(a.tradeNameSnapshot) === normalizeName(b.tradeNameSnapshot)) &&
  Boolean((a.vendorId && a.vendorId === b.vendorId) || normalizeName(a.vendorNameSnapshot) === normalizeName(b.vendorNameSnapshot));
export const sameScheduled = (a: ScheduledItem, b: ScheduledItem): boolean => sameParty(a.contact, b.contact) && normalizeName(a.text) === normalizeName(b.text);
const hasWork = (trades: TradeSection[], item: ScheduledItem): boolean => trades.some((trade) =>
  sameParty(trade, item.contact) && trade.workItems.some((work) => normalizeName(work.taskTextSnapshot) === normalizeName(item.text)));

export function applyScheduledItems(trades: TradeSection[], items: ScheduledItem[]): { trades: TradeSection[]; contactsApplied: number } {
  const result = structuredClone(trades);
  let contactsApplied = 0;
  for (const item of items) {
    if (hasWork(result, item)) continue;
    const { contact } = item;
    let trade = result.find((row) => sameParty(row, contact));
    if (!trade) {
      trade = createTrade(contact.tradeNameSnapshot, contact.vendorNameSnapshot, result.length, contact.tradeTypeId, contact.vendorId);
      result.push(trade);
    }
    trade.workItems.push({ ...createWorkItem(trade.workItems.length), taskTextSnapshot: item.text, note: item.note });
    contactsApplied += 1;
  }
  return { trades: result, contactsApplied };
}

/** Build new work from scheduled contacts without changing either input. */
export function applyDueContacts(trades: TradeSection[], sources: DailyReportV3[], date: string): { trades: TradeSection[]; contactsApplied: number } {
  return applyScheduledItems(trades, sources.filter((source) => source.date < date).flatMap(scheduledItems).filter((item) => item.date === date));
}

/** Contacts still ahead of `date`, rebuilt with new IDs; the raw content keeps its date prefix. */
export function carryForwardContacts(source: DailyReportV3, date: string): ContactItem[] {
  if (source.date >= date) return [];
  const upcoming = scheduledItems(source).filter((item) => item.date > date);
  return source.contacts.flatMap((contact) => {
    const kept = upcoming.filter((item) => item.contact === contact);
    if (!kept.length) return [];
    const stamp = timestamp();
    return [{ ...createContact(0), tradeTypeId: contact.tradeTypeId, tradeNameSnapshot: contact.tradeNameSnapshot, vendorId: contact.vendorId, vendorNameSnapshot: contact.vendorNameSnapshot,
      items: kept.map((item, order) => ({ id: crypto.randomUUID(), content: item.task.content, sortOrder: order, createdAt: stamp, updatedAt: stamp })) }];
  }).map((contact, index) => ({ ...contact, sortOrder: index }));
}

// Local drafts share one partition per date, so two named sites can be told apart only by their names.
const sameSite = (source: DailyReportV3, target: DailyReportV3): boolean => {
  if (source.shared) return true;
  if (source.siteId && target.siteId) return source.siteId === target.siteId;
  const a = normalizeName(source.siteNameSnapshot); const b = normalizeName(target.siteNameSnapshot);
  return !a || !b || a === b;
};

/** Items planned for the target date in earlier drafts (newest first); a newer mention of the same task hides older ones. */
export function dueCandidates(earlier: DailyReportV3[], target: DailyReportV3): DueItem[] {
  const found: DueItem[] = [];
  const seen: ScheduledItem[] = [];
  earlier.filter((source) => source.date < target.date && sameSite(source, target)).forEach((source, index) => {
    const items = scheduledItems(source);
    for (const item of items) {
      if (item.date !== target.date || [...seen, ...found].some((other) => sameScheduled(other, item))) continue;
      found.push({ ...item, older: index > 0, otherDates: items.filter((other) => sameScheduled(other, item)).map((other) => other.date) });
    }
    seen.push(...items);
  });
  return found;
}

/** Drops candidates already in the construction record or rescheduled by the open draft's own contacts. */
export function pendingDue(report: DailyReportV3, candidates: DueItem[]): DueItem[] {
  const current = scheduledItems(report);
  return candidates.filter((item) => !hasWork(report.tradeSections, item) &&
    !current.some((other) => sameScheduled(other, item) && !item.otherDates.includes(other.date)));
}

/** Re-read after pulling: an existing local or downloaded draft always wins. Offline pull failures keep local use available. */
export async function prepareTodayDraft(date: string, dependencies: {
  loadToday: () => Promise<DailyReportV3 | undefined>;
  /** Newest date first, scoped to the current user and site. */
  loadEarlier: () => Promise<DailyReportV3[]>;
  pull?: () => Promise<unknown>;
}): Promise<{ report: DailyReportV3; carried: TradeSection[]; contactsApplied: number; carriedContacts: ContactItem[]; previousTrades: number }> {
  const existing = await dependencies.loadToday();
  if (dependencies.pull) { try { await dependencies.pull(); } catch { /* Offline: retain local draft and allow carry-forward. */ } }
  const current = dependencies.pull ? await dependencies.loadToday() ?? existing : existing;
  if (current) return { report: current, carried: [], contactsApplied: 0, carriedContacts: [], previousTrades: 0 };
  const earlier = await dependencies.loadEarlier();
  const source = earlier[0];
  const applied = applyDueContacts(source ? carryForwardTrades(source) : [], source ? [source] : [], date);
  const report = createDailyDraft(source?.siteId ?? null, source?.siteNameSnapshot ?? '', date);
  if (source?.safetyCards?.length) report.safetyCards = carryForwardSafetyCards(source);
  return { report, carried: applied.trades, contactsApplied: applied.contactsApplied, carriedContacts: source ? carryForwardContacts(source, date) : [], previousTrades: source?.tradeSections.length ?? 0 };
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
