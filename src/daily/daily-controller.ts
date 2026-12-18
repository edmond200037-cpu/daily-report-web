import { createDailyDraft, type SafetyCardGroup, type SafetyCardRole, type SafetyCourseRegistration, createContact, createSpecial, createSupply, createTrade, createWorkItem, createMaterialEntry, timestamp, type ContactItem, type DailyReportV3, type MaterialEntry, type SpecialItem, type SupplyType, type TradeSection } from '../domain/daily';
import { saveDailyDraft } from '../data/daily-repository';
import { DailyEditConflict, dailyDraftContent, mergeEditorIntent, refreshCompleteness } from './input-workflow';
import { validateTrade } from './daily-validator';
import { duplicateVendorTradeIds } from './daily-output-model';
import { normalizeName } from '../format/normalization';
import { findSafetyCardGroup } from './safety-card-formatter';
import { tradeGroupKey } from './daily-output-model';

export type DailySaveState = 'saving' | 'saved' | 'error' | 'conflict';
export interface TradeDeleteUndo { trade: TradeSection; originalIndex: number; connectedMaterialIds: string[]; }
export type DailyDeleteUndo = TradeDeleteUndo | { kind: 'material'; entry: MaterialEntry; originalIndex: number } | { kind: 'contact'; item: ContactItem; originalIndex: number } | { kind: 'special'; item: SpecialItem; originalIndex: number };
export interface MaterialConnectionUndo { materialId: string; tradeId: string; }

export class DailyController {
  private restored = new WeakSet<object>();
  private restoreCopy<T extends { id: string }>(value: T): T {
    const copy = structuredClone(value);
    if (this.report.shared) {
      const renew = (row: Record<string, unknown>) => { row.id = crypto.randomUUID(); for (const key of ['workItems', 'materialEntries', 'items']) if (Array.isArray(row[key])) for (const child of row[key] as Record<string, unknown>[]) renew(child); };
      renew(copy as unknown as Record<string, unknown>);
    }
    return copy;
  }
  report: DailyReportV3; private baseline!: DailyReportV3; private saves: Promise<void> = Promise.resolve(); expandedId: string | null = null;
  private savedContent?: string;
  private queued?: Promise<void>;
  private pendingSaves = 0;
  private saveFailed = false;
  constructor(report?: DailyReportV3, private readonly onSaveState?: (state: DailySaveState) => void, persisted = false) {
    this.report = { ...createDailyDraft(), ...report };
    this.report.siteId ??= null; this.report.supplies ??= []; this.report.standaloneMaterialEntries ??= []; this.report.tradeSections.forEach((trade) => trade.materialEntries ??= []); this.report.contacts ??= []; this.report.specialItems ??= []; this.normalizeMaterialConnections(); refreshCompleteness(this.report); this.baseline = structuredClone(this.report); if (persisted && report) this.savedContent = dailyDraftContent(this.report); }
  get hasPendingSave(): boolean { return this.pendingSaves > 0 || this.saveFailed || dailyDraftContent(this.report) !== (this.savedContent ?? dailyDraftContent(this.baseline)); }
  update(mutator: () => void): void { mutator(); refreshCompleteness(this.report); if (dailyDraftContent(this.report) === (this.savedContent ?? dailyDraftContent(this.baseline)) && !this.pendingSaves && !this.saveFailed) return; this.report.updatedAt = timestamp(); this.onSaveState?.('saving'); void this.flush().catch(() => undefined); }
  replaceReport(report: DailyReportV3): void { this.report = report; refreshCompleteness(this.report); this.baseline = structuredClone(report); this.savedContent = undefined; this.saveFailed = false; }
  mergeRemote(report: DailyReportV3): void { this.report = mergeEditorIntent(report, this.baseline, this.report); this.baseline = structuredClone(report); this.savedContent = dailyDraftContent(report); }
  // Editor changes are staged on the submitted copy. A rejected save must not leave
  // a discarded entry in the live draft for an unrelated autosave to pick up.
  async flush(edit?: (draft: DailyReportV3) => void): Promise<void> {
    if (!edit && this.queued) return this.queued;
    if (!edit && !this.pendingSaves && !this.saveFailed && this.savedContent === dailyDraftContent(this.report)) return;
    this.pendingSaves += 1;
    const run = async () => {
      if (this.queued === next) this.queued = undefined;
      try {
        if (!edit && !this.saveFailed && this.savedContent === dailyDraftContent(this.report)) return;
        this.onSaveState?.('saving');
        const submitted = structuredClone(this.report);
        const candidate = edit ? structuredClone(submitted) : submitted;
        edit?.(candidate);
        const saved = await saveDailyDraft(candidate, this.baseline);
        this.report = mergeEditorIntent(saved, submitted, this.report);
        this.baseline = structuredClone(saved);
        this.savedContent = dailyDraftContent(saved); this.saveFailed = false;
        if (this.savedContent === dailyDraftContent(this.report)) this.onSaveState?.('saved');
        window.dispatchEvent(new Event('local-data-saved'));
      } catch (error) { this.saveFailed = true; this.onSaveState?.(error instanceof DailyEditConflict ? 'conflict' : 'error'); throw error; }
      finally { this.pendingSaves -= 1; }
    };
    const next = this.saves.then(run, run); this.queued = next; this.saves = next.catch(() => undefined); return next;
  }
  switchTab(tab: DailyReportV3['activeTab']): void { if (this.report.activeTab === tab) return; if (this.report.activeTab === 'engineering') this.expandedId = null; this.report.activeTab = tab; }
  trade(id: string): TradeSection | undefined { return this.report.tradeSections.find((item) => item.id === id); }
  addBlankTrade(): TradeSection { const section = createTrade('', '', this.report.tradeSections.length); this.update(() => this.report.tradeSections.push(section)); this.expandedId = section.id; return section; }
  /** A repeated trade opens another entry so its vendor can be entered independently. */
  addTradeEntry(name: string, tradeTypeId: string | null, vendor?: { id: string; name: string }): TradeSection {
    const repeatedTrade = this.report.tradeSections.some((row) =>
      (tradeTypeId && row.tradeTypeId === tradeTypeId) || normalizeName(row.tradeNameSnapshot) === normalizeName(name));
    const section = createTrade(name, repeatedTrade ? '' : vendor?.name ?? '', this.report.tradeSections.length, tradeTypeId, repeatedTrade ? null : vendor?.id ?? null);
    this.update(() => this.report.tradeSections.push(section));
    this.expandedId = section.id;
    return section;
  }
  findDuplicate(tradeTypeId: string | null, tradeName: string, vendorId: string | null, vendorName: string, exceptId?: string): TradeSection | undefined { const normalizedTrade = tradeName.trim().toLocaleLowerCase(); const normalizedVendor = vendorName.trim().toLocaleLowerCase(); return this.report.tradeSections.find((item) => { const sameTrade = tradeTypeId && item.tradeTypeId ? item.tradeTypeId === tradeTypeId : !tradeTypeId && !item.tradeTypeId ? item.tradeNameSnapshot.trim().toLocaleLowerCase() === normalizedTrade : false; const sameVendor = vendorId && item.vendorId ? item.vendorId === vendorId : !vendorId && !item.vendorId ? item.vendorNameSnapshot.trim().toLocaleLowerCase() === normalizedVendor : false; return item.id !== exceptId && sameTrade && sameVendor; }); }
  addTrade(name: string, vendorName = '', tradeTypeId: string | null = null, vendorId: string | null = null): TradeSection | undefined { if (!name.trim()) return undefined; const existing = this.findDuplicate(tradeTypeId, name, vendorId, vendorName); if (existing) { this.expandedId = existing.id; return existing; } const section = createTrade(name, vendorName, this.report.tradeSections.length, tradeTypeId, vendorId); this.update(() => this.report.tradeSections.push(section)); this.expandedId = section.id; return section; }
  changeVendor(id: string, vendorName: string, vendorId: string | null = null): TradeSection | undefined { const trade = this.trade(id); if (!trade || !vendorName.trim()) return undefined; const existing = this.findDuplicate(trade.tradeTypeId, trade.tradeNameSnapshot, vendorId, vendorName, id); if (existing) { this.expandedId = existing.id; return existing; } this.updateTradeOutputData(id, (current) => { current.vendorId = vendorId; current.vendorNameSnapshot = vendorName.trim(); }); return undefined; }
  addWorkItem(tradeId: string, taskText = '', taskId: string | null = null): TradeSection['workItems'][number] | undefined { const trade = this.trade(tradeId); let created: TradeSection['workItems'][number] | undefined; if (trade) this.updateTradeOutputData(tradeId, (current) => { created = createWorkItem(current.workItems.length); created.taskTextSnapshot = taskText.trim(); created.taskId = taskId; current.workItems.push(created); }); return created; }
  addStandaloneMaterial(entryType: 'normal' | 'independent' = 'normal'): void { this.update(() => this.report.standaloneMaterialEntries.push(createMaterialEntry(this.report.standaloneMaterialEntries.length, entryType))); }
  private normalizeMaterialConnections(): void { const trades = new Set(this.report.tradeSections.map((trade) => trade.id)); this.report.standaloneMaterialEntries.forEach((entry) => { entry.entryType ??= 'normal'; if (entry.entryType !== 'independent' || !entry.connectedTradeSectionId || !trades.has(entry.connectedTradeSectionId)) entry.connectedTradeSectionId = null; }); }
  private markDraft(tradeId: string | null | undefined): void { const trade = tradeId ? this.trade(tradeId) : undefined; if (trade) trade.status = 'draft'; }
  updateTradeOutputData(tradeId: string, mutator: (trade: TradeSection) => void): boolean { const trade = this.trade(tradeId); if (!trade) return false; const before = JSON.stringify(trade); mutator(trade); if (before === JSON.stringify(trade)) return false; this.update(() => this.markDraft(tradeId)); return true; }
  // 工班職安卡：group id 規則見 docs/plans/phase1-safety-card-contract.md §1。
  safetyCardGroupFor(groupKey: string): { trade: TradeSection; group?: SafetyCardGroup } | undefined { const trade = this.report.tradeSections.find((row) => tradeGroupKey(row) === groupKey); return trade ? { trade, group: findSafetyCardGroup(this.report, trade) } : undefined; }
  ensureSafetyCardGroup(groupKey: string): SafetyCardGroup | undefined {
    const found = this.safetyCardGroupFor(groupKey); if (!found) return undefined; if (found.group) return found.group;
    const now = timestamp(); const group: SafetyCardGroup = { id: found.trade.tradeTypeId ?? crypto.randomUUID(), tradeTypeId: found.trade.tradeTypeId, tradeNameSnapshot: found.trade.tradeNameSnapshot.trim(), safetyRoles: [], sortOrder: (this.report.safetyCards ?? []).length, createdAt: now, updatedAt: now };
    this.update(() => { (this.report.safetyCards ??= []).push(group); });
    return group;
  }
  private safetyRole(groupId: string, roleId: string): SafetyCardRole | undefined { return this.report.safetyCards?.find((group) => group.id === groupId)?.safetyRoles.find((role) => role.id === roleId); }
  addSafetyRole(groupId: string): SafetyCardRole | undefined {
    const group = this.report.safetyCards?.find((row) => row.id === groupId); if (!group) return undefined;
    const now = timestamp(); const role: SafetyCardRole = { id: crypto.randomUUID(), jobTitleId: null, title: '', workerCount: '', obtained: '', registrations: [], sortOrder: group.safetyRoles.length, createdAt: now, updatedAt: now };
    this.update(() => { group.safetyRoles.push(role); });
    return role;
  }
  updateSafetyRole(groupId: string, roleId: string, patch: Partial<Pick<SafetyCardRole, 'title' | 'jobTitleId' | 'workerCount' | 'obtained'>>): boolean {
    const role = this.safetyRole(groupId, roleId); if (!role || (Object.keys(patch) as Array<keyof typeof patch>).every((key) => role[key] === patch[key])) return false;
    this.update(() => { Object.assign(role, patch); }); return true;
  }
  addSafetyRegistration(groupId: string, roleId: string, date = ''): SafetyCourseRegistration | undefined {
    const role = this.safetyRole(groupId, roleId); if (!role) return undefined;
    const registration: SafetyCourseRegistration = { id: crypto.randomUUID(), date, count: '' };
    this.update(() => { role.registrations.push(registration); }); return registration;
  }
  updateSafetyRegistration(groupId: string, roleId: string, registrationId: string, patch: Partial<Pick<SafetyCourseRegistration, 'date' | 'count'>>): boolean {
    const registration = this.safetyRole(groupId, roleId)?.registrations.find((row) => row.id === registrationId);
    if (!registration || (Object.keys(patch) as Array<keyof typeof patch>).every((key) => registration[key] === patch[key])) return false;
    this.update(() => { Object.assign(registration, patch); }); return true;
  }
  removeSafetyRegistration(groupId: string, roleId: string, registrationId: string): boolean {
    const role = this.safetyRole(groupId, roleId); if (!role?.registrations.some((row) => row.id === registrationId)) return false;
    this.update(() => { role.registrations = role.registrations.filter((row) => row.id !== registrationId); }); return true;
  }
  /** 刪除職稱列並回傳復原函式（沿用工項的刪除＋復原模式）。 */
  removeSafetyRoleForUndo(groupId: string, roleId: string): (() => void) | undefined {
    const group = this.report.safetyCards?.find((row) => row.id === groupId); const index = group?.safetyRoles.findIndex((role) => role.id === roleId) ?? -1;
    if (!group || index < 0) return undefined;
    const role = structuredClone(group.safetyRoles[index]); let restored = false;
    this.update(() => { group.safetyRoles.splice(index, 1); group.safetyRoles.forEach((row, order) => row.sortOrder = order); });
    return () => {
      if (restored || !this.report.safetyCards?.includes(group) || group.safetyRoles.some((row) => row.id === roleId)) return; restored = true;
      this.update(() => { group.safetyRoles.splice(Math.min(index, group.safetyRoles.length), 0, this.restoreCopy(role)); group.safetyRoles.forEach((row, order) => row.sortOrder = order); });
    };
  }
  updateSafetyCardHolders(tradeId: string, value: string): boolean { const trade = this.trade(tradeId); if (!trade || trade.safetyCardHolders === value) return false; this.update(() => { trade.safetyCardHolders = value; }); return true; }
  updateWorkItemSafetyCard(tradeId: string, workId: string, value: boolean): boolean {
    const work = this.trade(tradeId)?.workItems.find((item) => item.id === workId);
    if (!work || (work.safetyCard === true) === value) return false;
    this.update(() => { work.safetyCard = value; });
    return true;
  }
  // A material connection changes material ownership, not the completed construction record.
  connectMaterial(tradeId: string, materialId: string): { previousTradeId: string | null; targetTradeId: string } | undefined { const entry = this.materialEntry(materialId); const target = this.trade(tradeId); if (!entry || !target) return undefined; const previousTradeId = entry.entryType === 'independent' ? entry.connectedTradeSectionId ?? null : null; if (previousTradeId === tradeId) return undefined; this.update(() => { entry.entryType = 'independent'; entry.connectedTradeSectionId = tradeId; }); return { previousTradeId, targetTradeId: tradeId }; }
  disconnectMaterial(materialId: string): MaterialConnectionUndo | undefined { const entry = this.materialEntry(materialId); const tradeId = entry?.entryType === 'independent' ? entry.connectedTradeSectionId : null; if (!entry || !tradeId) return undefined; this.update(() => { entry.entryType = 'normal'; entry.connectedTradeSectionId = null; }); return { materialId, tradeId }; }
  undoDisconnectMaterial(undo: MaterialConnectionUndo): boolean { const entry = this.materialEntry(undo.materialId); if (!entry || entry.connectedTradeSectionId || !this.trade(undo.tradeId)) return false; this.update(() => { entry.entryType = 'independent'; entry.connectedTradeSectionId = undo.tradeId; }); return true; }
  convertMaterialType(materialId: string): MaterialConnectionUndo | undefined { const entry = this.materialEntry(materialId); if (!entry) return undefined; const undo = entry.entryType === 'independent' && entry.connectedTradeSectionId ? { materialId, tradeId: entry.connectedTradeSectionId } : undefined; this.update(() => { entry.entryType = entry.entryType === 'normal' ? 'independent' : 'normal'; if (entry.entryType === 'normal') entry.connectedTradeSectionId = null; }); return undo; }
  connectStandaloneMaterial(tradeId: string, materialId: string): void { this.connectMaterial(tradeId, materialId); }
  disconnectStandaloneMaterial(materialId: string): void { this.disconnectMaterial(materialId); }
  materialEntry(materialId: string): MaterialEntry | undefined { return this.report.standaloneMaterialEntries.find((item) => item.id === materialId); }
  linkedMaterialEntries(tradeId: string): MaterialEntry[] { return this.report.standaloneMaterialEntries.filter((item) => item.entryType === 'independent' && item.connectedTradeSectionId === tradeId); }
  deleteMaterial(materialId: string): boolean { const entry = this.materialEntry(materialId); if (!entry) return false; const source = entry.entryType === 'independent' ? '獨立進料' : '普通進料'; if (!window.confirm(`確定刪除這筆進料？\n\n類型：${source}\n材料：${entry.itemName || entry.materialTypeSnapshot}\n供應商：${entry.supplierNameSnapshot}\n數量：${entry.quantity}${entry.unit}`)) return false; this.update(() => { this.report.standaloneMaterialEntries = this.report.standaloneMaterialEntries.filter((item) => item.id !== materialId); this.report.standaloneMaterialEntries.forEach((item, index) => item.sortOrder = index); }); return true; }
  deleteMaterialForUndo(id: string): DailyDeleteUndo | undefined { const entry = this.materialEntry(id); if (!entry) return undefined; const undo: DailyDeleteUndo = { kind: 'material', entry: structuredClone(entry), originalIndex: this.report.standaloneMaterialEntries.findIndex((item) => item.id === id) }; this.update(() => { this.report.standaloneMaterialEntries = this.report.standaloneMaterialEntries.filter((item) => item.id !== id); this.report.standaloneMaterialEntries.forEach((item, index) => item.sortOrder = index); }); return undo; }
  deleteContactForUndo(id: string): DailyDeleteUndo | undefined { const item = this.report.contacts.find((row) => row.id === id); if (!item) return undefined; const undo: DailyDeleteUndo = { kind: 'contact', item: structuredClone(item), originalIndex: this.report.contacts.findIndex((row) => row.id === id) }; this.update(() => { this.report.contacts = this.report.contacts.filter((row) => row.id !== id); this.report.contacts.forEach((row, index) => row.sortOrder = index); }); return undo; }
  deleteSpecialForUndo(id: string): DailyDeleteUndo | undefined { const item = this.report.specialItems.find((row) => row.id === id); if (!item) return undefined; const undo: DailyDeleteUndo = { kind: 'special', item: structuredClone(item), originalIndex: this.report.specialItems.findIndex((row) => row.id === id) }; this.update(() => { this.report.specialItems = this.report.specialItems.filter((row) => row.id !== id); this.report.specialItems.forEach((row, index) => row.sortOrder = index); }); return undo; }
  restoreDeletedItem(undo: DailyDeleteUndo): { skipped: number } { if ('trade' in undo) return this.restoreDeletedTrade(undo); if (this.restored.has(undo)) return { skipped: 0 }; this.restored.add(undo); this.update(() => { if (undo.kind === 'material') { if (this.materialEntry(undo.entry.id)) return; const entry = this.restoreCopy(undo.entry); if (entry.connectedTradeSectionId && !this.trade(entry.connectedTradeSectionId)) entry.connectedTradeSectionId = null; this.report.standaloneMaterialEntries.splice(Math.max(0, Math.min(undo.originalIndex, this.report.standaloneMaterialEntries.length)), 0, entry); this.report.standaloneMaterialEntries.forEach((row, index) => row.sortOrder = index); } else if (undo.kind === 'contact') { if (this.report.contacts.some((row) => row.id === undo.item.id)) return; this.report.contacts.splice(Math.max(0, Math.min(undo.originalIndex, this.report.contacts.length)), 0, this.restoreCopy(undo.item)); this.report.contacts.forEach((row, index) => row.sortOrder = index); } else { if (this.report.specialItems.some((row) => row.id === undo.item.id)) return; this.report.specialItems.splice(Math.max(0, Math.min(undo.originalIndex, this.report.specialItems.length)), 0, this.restoreCopy(undo.item)); this.report.specialItems.forEach((row, index) => row.sortOrder = index); } }); return { skipped: 0 }; }
  deleteWorkItem(tradeId: string, workItemId: string): boolean { const trade = this.trade(tradeId); const work = trade?.workItems.find((item) => item.id === workItemId); if (!trade || !work) return false; const hasContent = Boolean(work.locationTextSnapshot.trim() || work.taskTextSnapshot.trim() || work.note.trim() || work.startFloorRaw || work.endFloorRaw); if (hasContent && !window.confirm('確定刪除此工項？刪除後無法復原。')) return false; this.updateTradeOutputData(tradeId, (current) => { current.workItems = current.workItems.filter((item) => item.id !== workItemId); current.workItems.forEach((item, index) => item.sortOrder = index); }); return true; }
  removeWorkItemForUndo(tradeId: string, workId: string): (() => void) | undefined {
    const trade = this.trade(tradeId); const index = trade?.workItems.findIndex((work) => work.id === workId) ?? -1;
    if (!trade || index < 0) return;
    const item = structuredClone(trade.workItems[index]); const date = this.report.date; const siteId = this.report.siteId;
    this.updateTradeOutputData(tradeId, (current) => { current.workItems.splice(index, 1); current.workItems.forEach((work, order) => work.sortOrder = order); });
    let restored = false;
    return () => {
      if (restored) return;
      if (this.report.date !== date || this.report.siteId !== siteId || !this.trade(tradeId) || this.trade(tradeId)!.workItems.some((work) => work.id === workId)) return;
      this.updateTradeOutputData(tradeId, (current) => { restored = true; current.workItems.splice(Math.min(index, current.workItems.length), 0, this.restoreCopy(item)); current.workItems.forEach((work, order) => work.sortOrder = order); });
    };
  }
  reorderWorkItems(tradeId: string, from: number, to: number): boolean { const trade = this.trade(tradeId); if (!trade || from === to || from < 0 || to < 0 || from >= trade.workItems.length || to >= trade.workItems.length) return false; return this.updateTradeOutputData(tradeId, (current) => { const [work] = current.workItems.splice(from, 1); current.workItems.splice(to, 0, work); current.workItems.forEach((item, index) => item.sortOrder = index); }); }
  deleteTrade(id: string): boolean { const trade = this.trade(id); if (!trade) return false; const hasContent = Boolean(trade.workerCount || trade.workItems.length || this.linkedMaterialEntries(id).length); if (hasContent && !window.confirm(`確定刪除「${trade.tradeNameSnapshot}｜${trade.vendorNameSnapshot}」？\n\n施工資料會刪除；已連接的獨立進料會保留並自動解除連接。`)) return false; return Boolean(this.deleteTradeForUndo(id)); }
  deleteTradeForUndo(id: string): TradeDeleteUndo | undefined { const trade = this.trade(id); if (!trade) return undefined; const undo = { trade: structuredClone(trade), originalIndex: this.report.tradeSections.findIndex((item) => item.id === id), connectedMaterialIds: this.linkedMaterialEntries(id).map((entry) => entry.id) }; this.update(() => { this.report.standaloneMaterialEntries.forEach((entry) => { if (entry.connectedTradeSectionId === id) entry.connectedTradeSectionId = null; }); this.report.tradeSections = this.report.tradeSections.filter((item) => item.id !== id); this.report.tradeSections.forEach((item, index) => item.sortOrder = index); }); if (this.expandedId === id) this.expandedId = null; return undo; }
  restoreDeletedTrade(undo: TradeDeleteUndo): { reconnected: number; skipped: number } { let reconnected = 0; let skipped = 0; if (this.restored.has(undo)) return { reconnected, skipped }; this.restored.add(undo); const restoredTrade = this.restoreCopy(undo.trade); this.update(() => { if (this.trade(undo.trade.id)) return; const index = Math.max(0, Math.min(undo.originalIndex, this.report.tradeSections.length)); this.report.tradeSections.splice(index, 0, restoredTrade); this.report.tradeSections.forEach((item, order) => item.sortOrder = order); undo.connectedMaterialIds.forEach((materialId) => { const entry = this.materialEntry(materialId); if (!entry) { skipped += 1; return; } if (entry.connectedTradeSectionId === null || entry.connectedTradeSectionId === undefined) { entry.connectedTradeSectionId = restoredTrade.id; reconnected += 1; } else skipped += 1; }); }); return { reconnected, skipped }; }
  reorderTrades(from: number, to: number): void { if (from === to || from < 0 || to < 0 || from >= this.report.tradeSections.length || to >= this.report.tradeSections.length) return; this.update(() => { const [section] = this.report.tradeSections.splice(from, 1); this.report.tradeSections.splice(to, 0, section); this.report.tradeSections.forEach((item, index) => item.sortOrder = index); }); }
  addSupply(type: SupplyType): void { this.update(() => this.report.supplies.push(createSupply(this.report.supplies.length, type))); }
  addContact(): void { this.update(() => this.report.contacts.push(createContact(this.report.contacts.length))); }
  addSpecial(): void { this.update(() => this.report.specialItems.push(createSpecial(this.report.specialItems.length))); }
  complete(tradeId: string): string[] { const trade = this.trade(tradeId); if (!trade) return []; const issues = validateTrade(trade, this.linkedMaterialEntries(tradeId)); if (duplicateVendorTradeIds(this.report).has(tradeId)) issues.push({ field: 'vendor', message: '同一工種不可有重複廠商施工卡。' }); if (!issues.length) this.update(() => { trade.status = 'complete'; this.expandedId = null; }); return issues.map((item) => item.message); }
  toggle(tradeId: string): void { const trade = this.trade(tradeId); if (!trade) return; this.expandedId = this.expandedId === tradeId ? null : tradeId; }
}
