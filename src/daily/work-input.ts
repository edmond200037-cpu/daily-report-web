import type { TradeSection, WorkItem } from '../domain/daily';
import type { NamedMemory } from '../data/daily-repository';
import { normalizeName } from '../format/normalization';
import { splitWorkInput } from './input-workflow';
export function sameWorkNames(trade: TradeSection, value: string, exceptId?: string): string[] {
  const names = splitWorkInput(value, true).committed;
  const seen = new Set(trade.workItems.filter((work) => work.id !== exceptId).map((work) => normalizeName(work.taskTextSnapshot)));
  const duplicates = new Set<string>();
  for (const name of names) { const key = normalizeName(name); if (seen.has(key)) duplicates.add(name); seen.add(key); }
  return [...duplicates];
}
export function clearWorkItemDetails(work: WorkItem): void {
  work.buildingRaw = '';
  work.startFloorRaw = ''; work.endFloorRaw = '';
  work.startFloorNormalized = null; work.endFloorNormalized = null;
  work.locationId = null; work.locationTextSnapshot = ''; work.note = '';
}
const compareSuggestionUse = (a: NamedMemory, b: NamedMemory): number => b.usageCount - a.usageCount
  || (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? '') || a.id.localeCompare(b.id);
const compareConfirmation = (a: NamedMemory, b: NamedMemory): number =>
  Number(b.status === 'confirmed') - Number(a.status === 'confirmed');

export function workSuggestions(trade: TradeSection, tasks: NamedMemory[], value: string, editing = false): NamedMemory[] {
  const added = editing ? null : new Set(trade.workItems.map((work) => normalizeName(work.taskTextSnapshot)));
  const query = normalizeName(value);
  const choices = new Map<string, { row: NamedMemory; index: number }>();

  // Do not rank the full cross-trade memory list on every key stroke. Choose the
  // preferred row for each matching normalized name, then rank only those winners.
  for (const [index, row] of tasks.entries()) {
    if (row.tradeTypeId !== trade.tradeTypeId) continue;
    const name = normalizeName(row.name);
    if (!name || !name.includes(query) || added?.has(name)) continue;
    const previous = choices.get(name);
    if (!previous || (compareConfirmation(row, previous.row) || compareSuggestionUse(row, previous.row)) < 0) {
      choices.set(name, { row, index });
    }
  }
  // The old second sort was stable: confirmation and input order break exact usage ties.
  return [...choices.values()].sort((a, b) =>
    compareSuggestionUse(a.row, b.row) || compareConfirmation(a.row, b.row) || a.index - b.index,
  ).slice(0, 6).map(({ row }) => row);
}
export function locationChipText(start: string, end: string, location: string): string {
  const floors = start && end && end !== start ? `${start}–${end}` : start || end;
  return [floors, location].filter((part) => part.trim()).join('・') || '＋位置';
}
const drafts = new Map<string, string>();
const draftListeners = new Set<() => void>();
export function subscribeWorkDrafts(listener: () => void): () => void {
  draftListeners.add(listener);
  return () => { draftListeners.delete(listener); };
}
export function workDraft(id: string): string { return drafts.get(id) ?? ''; }
function notifyWorkDrafts(): void { for (const listener of draftListeners) listener(); }
export function setWorkDraft(id: string, text: string): void {
  if (text) drafts.set(id, text);
  else drafts.delete(id);
  notifyWorkDrafts();
}
export function snapshotWorkDrafts(): Array<[string, string]> { return [...drafts]; }
export function restoreWorkDrafts(values: Array<[string, string]>): void { drafts.clear(); for (const [id, text] of values) drafts.set(id, text); notifyWorkDrafts(); }
export function consumeWorkDrafts(): Array<[string, string]> { const result = [...drafts]; drafts.clear(); notifyWorkDrafts(); return result; }
