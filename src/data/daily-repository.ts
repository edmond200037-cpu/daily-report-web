import { normalizeName, cleanText as cleanName } from '../format/normalization';
import { normalizeFloor, comparableFloor, normalizeBuilding } from '../daily/floor';
import { assertSafePayload } from '../sync/payload-safety';
import type { SharedScope } from '../domain/shared';
import { DailyEditConflict, dailyDraftContent, mergeEditorIntent, refreshCompleteness } from '../daily/input-workflow';
import { DAILY_TEMPLATE_VERSION, timestamp, type DailyReportV3, type FinalizedDailyReport, type TradeSection, type WorkItem, type MaterialEntry, type ContactItem } from '../domain/daily';
import { request, withTransaction, openDatabase, STORES, transactionDone as txDone } from './db.js';
import { loadActiveSharedScope } from '../sync/context';
import { loadSharedContext } from './local/shared-context';
import { canEditSite } from '../domain/shared';
import { buildSyncOperation } from '../sync/outbox';
import type { SyncOperation } from '../sync/types';
import { buildFieldMutations } from '../sync/field-mutations';
import { APP_VERSION } from '../version';

export type MemoryStatus = 'candidate' | 'confirmed';
export interface NamedMemory { id: string; name: string; normalizedName: string; usageCount: number; finalizedUsageCount: number; lastUsedAt: string | null; createdAt: string; updatedAt: string; status: MemoryStatus; manuallyCreated?: boolean; manuallyConfirmed?: boolean; firstUsedAt?: string | null; tradeTypeId?: string; buildingRaw?: string; startFloorRaw?: string; endFloorRaw?: string; }
export type DailySettingsSection = 'sites' | 'trade-tasks' | 'trades' | 'tasks' | 'vendors' | 'locations' | 'materials' | 'templates' | 'backup';
export interface SpecialTemplate { id: string; text: string; normalizedName: string; createdAt: string; updatedAt: string; }
const TEMPLATE_KEY = 'daily_special_templates_v1';
export { normalizeName, cleanName };
const now = () => new Date().toISOString();

export interface MaterialType { id: string; name: string; normalizedName: string; sortOrder: number; usageCount: number; finalizedUsageCount: number; lastUsedAt: string | null; recentUnit: string; recentSupplierName: string; createdAt: string; updatedAt: string; status: MemoryStatus; }
export type MaterialMemoryField = 'itemName' | 'specification' | 'unit' | 'supplier';
export interface MaterialMemoryItem { id: string; materialTypeId: string; fieldType: MaterialMemoryField; value: string; normalizedValue: string; usageCount: number; finalizedUsageCount: number; lastUsedAt: string; createdAt: string; updatedAt: string; status: MemoryStatus; }
export interface DailyMemoryCommit { id: string; fingerprint: string; snapshotId: string; outputText: string; committedAt: string; }
export interface FinalizeResult { snapshot: FinalizedDailyReport; outputText: string; created: boolean; }
export type MemoryKind = 'sites' | 'trades' | 'vendors' | 'tasks' | 'job-titles' | 'locations' | 'material-types' | 'material-items';
export type MemoryCandidateKey = `${MemoryKind}:${string}`;
export const memoryCandidateKey = (kind: MemoryKind, id: string): MemoryCandidateKey => `${kind}:${id}`;
export interface MemoryCandidate { key: MemoryCandidateKey; kind: MemoryKind; id: string; name: string; parentName?: string; parentKey?: MemoryCandidateKey; fieldType?: MaterialMemoryField; usageCount: number; finalizedUsageCount: number; lastUsedAt: string | null; }
interface DraftPartition { id: string; userId: string | null; siteId: string | null; reportDate: string; report: DailyReportV3; updatedAt: string; }
async function db(): Promise<IDBDatabase> { return openDatabase() as Promise<IDBDatabase>; }
/** Fills defaults only; malformed rows are kept (never dropped) and a non-array original is parked in `invalidSafetyCards`. */
function normalizeSafetyCards(value: DailyReportV3): void {
  const raw = value.safetyCards as unknown;
  if (raw !== undefined && !Array.isArray(raw)) { (value as unknown as Record<string, unknown>).invalidSafetyCards = raw; value.safetyCards = []; return; }
  value.safetyCards ??= [];
  const text = (v: unknown) => typeof v === 'string' ? v : '';
  value.safetyCards.forEach((group, groupIndex) => {
    if (!isRecord(group)) return;
    group.tradeTypeId ??= null; group.tradeNameSnapshot = text(group.tradeNameSnapshot); group.sortOrder ??= groupIndex;
    if (!Array.isArray(group.safetyRoles)) { if (group.safetyRoles !== undefined) (group as unknown as Record<string, unknown>).invalidSafetyRoles = group.safetyRoles; group.safetyRoles = []; }
    group.safetyRoles.forEach((role, roleIndex) => {
      if (!isRecord(role)) return;
      role.jobTitleId ??= null; role.title = text(role.title); role.workerCount = text(role.workerCount); role.obtained = text(role.obtained); role.sortOrder ??= roleIndex;
      if (!Array.isArray(role.registrations)) { if (role.registrations !== undefined) (role as unknown as Record<string, unknown>).invalidRegistrations = role.registrations; role.registrations = []; }
    });
  });
}
function normalizeDraft(value: DailyReportV3 | undefined): DailyReportV3 | undefined {
  if (!value) return value;
  value.siteId ??= null;
  value.tradeSections ??= [];
  normalizeSafetyCards(value);
  const legacySections = value.tradeSections as Array<TradeSection & { vendors?: Array<{ id: string; vendorId?: string | null; vendorNameSnapshot?: string; workerCount?: string; sortOrder?: number; workItems?: WorkItem[]; createdAt?: string; updatedAt?: string }> }>;
  value.tradeSections = legacySections.flatMap((trade, tradeIndex) => {
    if (!trade.vendors) return [trade];
    return trade.vendors.map((vendor, vendorIndex) => ({ id: vendor.id || crypto.randomUUID(), tradeTypeId: trade.tradeTypeId ?? null, tradeNameSnapshot: trade.tradeNameSnapshot ?? '', vendorId: vendor.vendorId ?? null, vendorNameSnapshot: vendor.vendorNameSnapshot ?? '', workerCount: vendor.workerCount ?? '', workItems: vendor.workItems ?? [], materialEntries: [], status: trade.status ?? 'draft', sortOrder: tradeIndex + vendorIndex / 1000, createdAt: vendor.createdAt ?? trade.createdAt ?? timestamp(), updatedAt: vendor.updatedAt ?? trade.updatedAt ?? timestamp() }));
  });
  value.tradeSections.sort((a, b) => a.sortOrder - b.sortOrder).forEach((trade, index) => { trade.sortOrder = index; trade.tradeTypeId ??= null; trade.vendorId ??= null; trade.vendorNameSnapshot ??= ''; trade.workerCount ??= ''; trade.workItems ??= []; trade.workItems.forEach((work: WorkItem & { locationText?: string }, workIndex) => { work.sortOrder ??= workIndex; work.buildingRaw = normalizeBuilding(work.buildingRaw ?? ''); work.startFloorRaw ??= ''; work.startFloorNormalized ??= null; work.endFloorRaw ??= ''; work.endFloorNormalized ??= null; work.locationId ??= null; work.locationTextSnapshot ??= work.locationText ?? ''; work.taskId ??= null; delete work.locationText; delete (work as unknown as { locationMode?: unknown }).locationMode; }); });
  value.tradeSections.forEach((trade) => { trade.materialEntries ??= []; });
  value.standaloneMaterialEntries ??= (value.supplies ?? []).map((supply, index): MaterialEntry => ({ id: supply.id || crypto.randomUUID(), entryType: 'normal', connectedTradeSectionId: null, materialTypeId: null, materialTypeSnapshot: supply.type === 'concrete' ? '混凝土' : supply.type === 'clsm' ? 'CLSM' : supply.type === 'rebar' ? '鋼筋' : supply.name, itemName: supply.name || (supply.type === 'concrete' ? '混凝土' : ''), supplierId: null, supplierNameSnapshot: '', quantity: supply.quantity ?? '', unit: supply.unit || (supply.type === 'concrete' ? 'm3' : supply.type === 'clsm' ? '立方' : supply.type === 'rebar' ? '噸' : ''), specification: supply.strength ?? '', note: '', sortOrder: index, createdAt: supply.createdAt ?? timestamp(), updatedAt: supply.updatedAt ?? timestamp() }));
  value.standaloneMaterialEntries.forEach((entry) => { entry.entryType ??= 'normal'; entry.connectedTradeSectionId ??= null; });
  const existingMaterialIds = new Set(value.standaloneMaterialEntries.map((entry) => entry.id));
  value.tradeSections.forEach((trade) => { const legacyEntries = trade.materialEntries ?? []; legacyEntries.forEach((entry) => { if (!existingMaterialIds.has(entry.id)) { value.standaloneMaterialEntries.push({ ...entry, entryType: 'independent', connectedTradeSectionId: trade.id, sortOrder: value.standaloneMaterialEntries.length }); existingMaterialIds.add(entry.id); } }); trade.materialEntries = []; });
  value.standaloneMaterialEntries.forEach((entry, index) => entry.sortOrder = index);
  const legacyContacts = value.contacts as Array<ContactItem & { plannedDate?: string; content?: string }> | undefined;
  value.contacts = (legacyContacts ?? []).map((contact, contactIndex) => {
    const stamp = contact.updatedAt ?? contact.createdAt ?? timestamp();
    const items = contact.items?.length ? contact.items : (contact.content?.trim() ? [{ id: crypto.randomUUID(), content: contact.content.trim(), sortOrder: 0, createdAt: stamp, updatedAt: stamp }] : []);
    return { ...contact, tradeTypeId: contact.tradeTypeId ?? null, vendorId: contact.vendorId ?? null, items: items.map((item, index) => ({ ...item, id: item.id || crypto.randomUUID(), content: item.content?.trim() ?? '', sortOrder: index, createdAt: item.createdAt ?? stamp, updatedAt: item.updatedAt ?? stamp })), sortOrder: contact.sortOrder ?? contactIndex, createdAt: contact.createdAt ?? stamp, updatedAt: stamp };
  });
  return value;
}
const partitionId = (userId: string | null, siteId: string | null, date: string): string => userId && siteId ? `${userId}:${siteId}:${date}` : `local:${date}`;
function latestLocalDraftPartition(partitions: DraftPartition[], reportDate?: string): DraftPartition | undefined {
  return partitions.filter((row) => (row.id === 'local' || row.id.startsWith('local:')) && (reportDate === undefined || row.reportDate === reportDate))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}
export async function loadDailyDraft(): Promise<DailyReportV3 | undefined> {
  const scope = await loadActiveSharedScope();
  const database = await db();
  try {
    const tx = database.transaction(['draft_partitions', 'live_report_draft']);
    const partitions = await request(tx.objectStore('draft_partitions').getAll()) as DraftPartition[];
    const matching = scope
      ? partitions.filter((row) => row.userId === scope.userId && row.siteId === scope.siteId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
      : latestLocalDraftPartition(partitions);
    if (matching) return normalizeDraft(structuredClone(matching.report));
    if (scope) return undefined;
    const legacy = await request(tx.objectStore('live_report_draft').get('current')) as DailyReportV3 | undefined;
    return legacy?.shared ? undefined : normalizeDraft(legacy);
  } finally { database.close(); }
}
export async function loadDailyDraftForDate(reportDate: string): Promise<DailyReportV3 | undefined> {
  const scope = await loadActiveSharedScope(); const database = await db();
  try {
    const partitions = await request(database.transaction('draft_partitions').objectStore('draft_partitions').getAll()) as DraftPartition[];
    const row = scope ? partitions.find((item) => item.userId === scope.userId && item.siteId === scope.siteId && item.reportDate === reportDate) : latestLocalDraftPartition(partitions, reportDate);
    return row ? normalizeDraft(structuredClone(row.report)) : undefined;
  } finally { database.close(); }
}
/** Calendar order, within the active user/site partition; editing an older day does not make it the source. */
export async function loadPreviousDailyDraft(reportDate: string): Promise<DailyReportV3 | undefined> {
  return (await loadEarlierDailyDrafts(reportDate))[0];
}
export async function loadEarlierDailyDrafts(reportDate: string): Promise<DailyReportV3[]> {
  const scope = await loadActiveSharedScope(); const database = await db();
  try {
    const tx = database.transaction(['draft_partitions', 'live_report_draft']);
    const partitions = await request(tx.objectStore('draft_partitions').getAll()) as DraftPartition[];
    const rows = partitions.filter((row) => row.reportDate < reportDate && (scope
      ? row.userId === scope.userId && row.siteId === scope.siteId
      : (row.id === 'local' || row.id.startsWith('local:')) && !row.report.shared));
    // A legacy local key and a dated partition can describe the same day.
    // Follow the editor's latest-write rule so a superseded contact cannot reappear.
    const reports = rows.sort((a, b) => b.reportDate.localeCompare(a.reportDate) || b.updatedAt.localeCompare(a.updatedAt))
      .filter((row, index) => !index || row.reportDate !== rows[index - 1].reportDate)
      .map((row) => normalizeDraft(row.report)!);
    if (scope || reports.length) return reports;
    const legacy = await request(tx.objectStore('live_report_draft').get('current')) as DailyReportV3 | undefined;
    if (legacy && !legacy.shared && legacy.date < reportDate) reports.push(normalizeDraft(structuredClone(legacy))!);
    return reports;
  } finally { database.close(); }
}
export async function saveDailyDraft(report: DailyReportV3, baseline?: DailyReportV3): Promise<DailyReportV3> {
  const scope = await loadActiveSharedScope();
  if (report.shared && (!scope || report.shared.userId !== scope.userId || report.shared.siteId !== scope.siteId)) throw new Error('工地已切換，已停止舊工地寫入。');
  if (scope && (!report.shared || report.shared.userId !== scope.userId || report.shared.siteId !== scope.siteId || report.shared.reportDate !== report.date)) {
    report.shared = { userId: scope.userId, siteId: scope.siteId, cloudId: crypto.randomUUID(), reportDate: report.date, revision: 0 };
  }
  if (!scope) delete report.shared;
  const stores = ['live_report_draft', 'draft_partitions', 'sync_recovery_backups'];
  if (scope) stores.push('sync_outbox');
  const result = await withTransaction(stores, async (tx) => {
    const partitionIdValue = partitionId(scope?.userId ?? null, scope?.siteId ?? null, report.date);
    const partitionBefore = scope
      ? await request(tx.objectStore('draft_partitions').get(partitionIdValue)) as DraftPartition | undefined
      : latestLocalDraftPartition(await request(tx.objectStore('draft_partitions').getAll()) as DraftPartition[], report.date);
    const shared = report.shared;
    if (baseline && partitionBefore?.reportDate === report.date && baseline.date === report.date) {
      try { report = mergeEditorIntent(partitionBefore.report, baseline, report); }
      catch (error) {
        if (!(error instanceof DailyEditConflict)) throw error;
        // Commit only the existing recovery record envelope, never a partial draft/outbox.
        tx.objectStore('sync_recovery_backups').put({
          id: `daily-edit-conflict:${crypto.randomUUID()}`, userId: scope?.userId ?? null, siteId: scope?.siteId ?? null,
          operation: { payload: structuredClone(baseline) },
          conflict: { localPayload: structuredClone(report), changes: error.changes },
          remotePayload: structuredClone(partitionBefore.report), createdAt: now(),
        });
        return error;
      }
    }
    if (scope) report.shared ??= shared;
    report.tradeSections.forEach((trade) => trade.workItems.forEach((work) => { work.buildingRaw = normalizeBuilding(work.buildingRaw ?? ''); }));
    refreshCompleteness(report);
    if (partitionBefore?.reportDate === report.date && dailyDraftContent(partitionBefore.report) === dailyDraftContent(report)) {
      return { ...structuredClone(partitionBefore.report), activeTab: report.activeTab };
    }
    tx.objectStore('live_report_draft').put(report);
    const partition: DraftPartition = { id: partitionIdValue, userId: scope?.userId ?? null, siteId: scope?.siteId ?? null, reportDate: report.date, report: structuredClone(report), updatedAt: now() };
    tx.objectStore('draft_partitions').put(partition);
    if (scope && report.shared) {
      const queue = tx.objectStore('sync_outbox');
      const existing = await request(queue.getAll()) as SyncOperation[];
      existing.filter((row) => row.userId === scope.userId && row.siteId === scope.siteId && row.entity === 'daily-draft' && row.entityId === report.shared?.cloudId && row.status === 'pending' && row.attempts === 0).forEach((row) => queue.delete(row.id));
      const payload = structuredClone(report) as DailyReportV3;
      payload.activeTab = 'engineering'; delete payload.shared;
      const changes = buildFieldMutations('daily', partitionBefore?.report as unknown as Record<string, unknown> | undefined, payload as unknown as Record<string, unknown>);
      if (changes.length) queue.put(buildSyncOperation({ ...scope, entity: 'daily-patch', entityId: report.shared.cloudId, baseRevision: report.shared.revision, payload: { reportDate: report.date, changes } }));
    }
    return report;
  });
  if (result instanceof DailyEditConflict) throw result;
  return result;
}

export async function listMaterialTypes(status: MemoryStatus | 'all' = 'confirmed'): Promise<MaterialType[]> { const database = await db(); try { return (await request(database.transaction('material_types').objectStore('material_types').getAll()) as MaterialType[]).filter((row) => status === 'all' || (row.status ?? 'confirmed') === status).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)); } finally { database.close(); } }
// Resolve a whole legacy draft under one write lock. Another tab may be starting too.
function storeMaterialTypes(values: string[], duplicates: 'reuse' | 'reject') {
  return withTransaction(['material_types'], async (tx) => {
    const store = tx.objectStore('material_types');
    const types = await request(store.getAll()) as MaterialType[];
    const ids = new Map(types.map((type) => [type.normalizedName, type.id]));
    const stamp = now();
    for (const value of values) {
      const name = cleanName(value);
      const normalizedName = normalizeName(name);
      if (duplicates === 'reuse' && ids.has(normalizedName)) continue;
      const error = materialTypeError(name, types);
      if (error) throw new Error(error);
      const id = crypto.randomUUID();
      store.put({
        id, name, normalizedName, sortOrder: ids.size, usageCount: 0, finalizedUsageCount: 0,
        lastUsedAt: null, recentUnit: '', recentSupplierName: '', createdAt: stamp, updatedAt: stamp, status: 'confirmed',
      } satisfies MaterialType);
      ids.set(normalizedName, id);
    }
    return ids;
  });
}

export async function createMaterialType(value: string): Promise<void> {
  await storeMaterialTypes([value], 'reject');
}

export async function linkLegacyMaterialTypes(entries: MaterialEntry[]): Promise<boolean> {
  const missing = entries.filter((entry) => !entry.materialTypeId && entry.materialTypeSnapshot.trim());
  if (!missing.length) return false;
  const ids = await storeMaterialTypes(missing.map((entry) => entry.materialTypeSnapshot), 'reuse');
  for (const entry of missing) entry.materialTypeId = ids.get(normalizeName(entry.materialTypeSnapshot))!;
  return true;
}

/** Settings additions are manual master data, not effective-use learning events. */
export async function createMaterialMemoryItem(materialTypeId: string, fieldType: MaterialMemoryField, value: string): Promise<void> {
  const scope = await loadActiveSharedScope();
  if (scope && !canEditSite((await loadSharedContext(scope.userId)).activeSiteRole)) throw new Error('檢視者無法修改工地記憶。');
  const cleaned = cleanName(value);
  if (!cleaned) throw new Error('請輸入名稱。');
  if (cleaned.length > 50) throw new Error('名稱不可超過 50 字。');
  if (!['itemName', 'specification', 'supplier', 'unit'].includes(fieldType)) throw new Error('材料記憶欄位不正確。');
  const database = await db();
  try {
    const tx = database.transaction(['material_types', 'material_memory_items'], 'readwrite');
    const typeStore = tx.objectStore('material_types');
    const type = await request(typeStore.get(materialTypeId)) as MaterialType | undefined;
    if (!type) throw new Error('找不到材料類型。');
    const store = tx.objectStore('material_memory_items');
    const memories = await request(store.getAll()) as MaterialMemoryItem[];
    const normalizedValue = normalizeName(cleaned);
    const existing = memories.find((row) => row.materialTypeId === materialTypeId && row.fieldType === fieldType && row.normalizedValue === normalizedValue);
    const stamp = now();
    // Like review confirmationSelection, a confirmed child requires its parent.
    if (type.status === 'candidate') typeStore.put({ ...type, status: 'confirmed', manuallyConfirmed: true, updatedAt: stamp });
    if (existing) {
      // Match the review confirmation effect, preserving identity and usage history.
      if (existing.status === 'candidate') store.put({ ...existing, status: 'confirmed', manuallyConfirmed: true, updatedAt: stamp });
    } else {
      store.put({ id: crypto.randomUUID(), materialTypeId, fieldType, value: cleaned, normalizedValue, usageCount: 0, finalizedUsageCount: 0, lastUsedAt: stamp, createdAt: stamp, updatedAt: stamp, status: 'confirmed' } satisfies MaterialMemoryItem);
    }
    await txDone(tx);
  } finally { database.close(); }
}

export async function listMaterialMemory(status: MemoryStatus | 'all' = 'confirmed'): Promise<MaterialMemoryItem[]> { const database = await db(); try { return (await request(database.transaction('material_memory_items').objectStore('material_memory_items').getAll()) as MaterialMemoryItem[]).filter((row) => status === 'all' || (row.status ?? 'confirmed') === status); } finally { database.close(); } }
export async function listMemoryCandidates(): Promise<MemoryCandidate[]> { const [sites, allTrades, vendors, tasks, titles, locations, allTypes, items] = await Promise.all([listMemories('sites', undefined, 'candidate'), listMemories('trades', undefined, 'all'), listMemories('vendors', undefined, 'candidate'), listMemories('tasks', undefined, 'candidate'), listMemories('job-titles', undefined, 'candidate'), listMemories('locations', undefined, 'candidate'), listMaterialTypes('all'), listMaterialMemory('candidate')]); const trades = allTrades.filter((row) => row.status === 'candidate'); const types = allTypes.filter((row) => row.status === 'candidate'); const tradeById = new Map(allTrades.map((row) => [row.id, row])); const typeById = new Map(allTypes.map((row) => [row.id, row])); const named = (kind: Extract<MemoryKind, 'sites' | 'trades' | 'vendors' | 'tasks' | 'job-titles' | 'locations'>, values: NamedMemory[]) => values.map((row) => { const parent = row.tradeTypeId ? tradeById.get(row.tradeTypeId) : undefined; return { key: memoryCandidateKey(kind, row.id), kind, id: row.id, name: row.name, parentName: parent?.name, parentKey: parent?.status === 'candidate' ? memoryCandidateKey('trades', parent.id) : undefined, usageCount: row.usageCount, finalizedUsageCount: row.finalizedUsageCount ?? 0, lastUsedAt: row.lastUsedAt }; }); return [...named('sites', sites), ...named('trades', trades), ...named('vendors', vendors), ...named('tasks', tasks), ...named('job-titles', titles), ...named('locations', locations), ...types.map((row) => ({ key: memoryCandidateKey('material-types', row.id), kind: 'material-types' as const, id: row.id, name: row.name, usageCount: row.usageCount, finalizedUsageCount: row.finalizedUsageCount ?? 0, lastUsedAt: row.lastUsedAt })), ...items.map((row) => { const parent = typeById.get(row.materialTypeId); return { key: memoryCandidateKey('material-items', row.id), kind: 'material-items' as const, id: row.id, name: row.value, parentName: parent?.name, parentKey: parent?.status === 'candidate' ? memoryCandidateKey('material-types', parent.id) : undefined, fieldType: row.fieldType, usageCount: row.usageCount, finalizedUsageCount: row.finalizedUsageCount ?? 0, lastUsedAt: row.lastUsedAt }; })]; }
export async function confirmMemoryCandidates(keys: MemoryCandidateKey[]): Promise<void> { const database = await db(); try { const stores = ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'trade_job_titles', 'location_memories', 'material_types', 'material_memory_items']; const tx = database.transaction(stores, 'readwrite'); const lookup: Record<MemoryKind, string> = { sites: 'sites', trades: 'trade_types', vendors: 'trade_vendors', tasks: 'trade_tasks', 'job-titles': 'trade_job_titles', locations: 'location_memories', 'material-types': 'material_types', 'material-items': 'material_memory_items' }; for (const key of keys) { const separator = key.indexOf(':'); const kind = key.slice(0, separator) as MemoryKind; const id = key.slice(separator + 1); const store = lookup[kind]; if (!store || !id) continue; const row = await request(tx.objectStore(store).get(id)) as Record<string, unknown> | undefined; if (row) tx.objectStore(store).put({ ...row, status: 'confirmed', manuallyConfirmed: true, updatedAt: now() }); } await txDone(tx); } finally { database.close(); } }
const materialTypeError = (name: string, rows: MaterialType[], exceptId?: string): string | null => { if (!name) return '請填寫材料類型。'; return rows.some((row) => row.id !== exceptId && row.normalizedName === normalizeName(name)) ? '此材料類型已存在，請使用其他名稱。' : null; };
const materialFieldLabel = { itemName: '品名', specification: '規格', unit: '單位', supplier: '供應商' };
const materialField = { itemName: 'itemName', specification: 'specification', unit: 'unit', supplier: 'supplierNameSnapshot' } as const;

async function editMaterialMaster(report: DailyReportV3, edit: (tx: IDBTransaction) => Promise<(draft: DailyReportV3) => void>) {
  const scope = await loadActiveSharedScope();
  if (report.shared && (scope?.userId !== report.shared.userId || scope.siteId !== report.shared.siteId)) throw new Error('工地已切換，已停止舊工地寫入。');
  const stores = ['material_types', 'material_memory_items', 'live_report_draft', 'draft_partitions', 'sync_outbox'];
  return withTransaction(stores, async (tx) => {
    const mutate = await edit(tx);
    return (await mutateActiveDraft(tx, scope, mutate, report)) ?? report;
  });
}

export function renameMaterialType(report: DailyReportV3, id: string, value: string) {
  return editMaterialMaster(report, async (tx) => {
    const store = tx.objectStore('material_types');
    const types = await request(store.getAll()) as MaterialType[];
    const current = types.find((row) => row.id === id);
    if (!current) throw new Error('找不到材料類型。');
    const name = cleanName(value);
    const error = materialTypeError(name, types, id);
    if (error) throw new Error(error);
    const updatedAt = now();
    store.put({ ...current, name, normalizedName: normalizeName(name), updatedAt });
    return (draft) => {
      for (const entry of draft.standaloneMaterialEntries) {
        if (entry.materialTypeId === id) Object.assign(entry, { materialTypeSnapshot: name, updatedAt });
      }
    };
  });
}

export function deleteMaterialType(report: DailyReportV3, id: string) {
  return editMaterialMaster(report, async (tx) => {
    const types = tx.objectStore('material_types');
    const type = await request(types.get(id)) as MaterialType | undefined;
    types.delete(id);
    const items = tx.objectStore('material_memory_items');
    for (const row of await request(items.getAll()) as MaterialMemoryItem[]) {
      if (row.materialTypeId === id) items.delete(row.id);
    }
    return (draft) => {
      draft.standaloneMaterialEntries = draft.standaloneMaterialEntries.filter((entry) =>
        entry.materialTypeId !== id && (entry.materialTypeId || !type || normalizeName(entry.materialTypeSnapshot) !== type.normalizedName));
      draft.standaloneMaterialEntries.forEach((entry, index) => entry.sortOrder = index);
    };
  });
}

export function rejectMaterialMemoryItem(report: DailyReportV3, id: string) {
  return updateMaterialMemoryItem(report, id, null);
}

export function updateMaterialMemoryItem(report: DailyReportV3, id: string, value: string | null) {
  return editMaterialMaster(report, async (tx) => {
    const store = tx.objectStore('material_memory_items');
    const memories = await request(store.getAll()) as MaterialMemoryItem[];
    const memory = memories.find((row) => row.id === id);
    if (!memory) {
      if (value === null) return () => {};
      throw new Error('找不到記住的值。');
    }
    const types = tx.objectStore('material_types');
    const type = await request(types.get(memory.materialTypeId)) as MaterialType | undefined;
    const updatedAt = now();
    const cleaned = cleanName(value ?? '');
    if (value === null) store.delete(id);
    else {
      if (!cleaned) throw new Error('請輸入名稱。');
      if (cleaned.length > 50) throw new Error('名稱不可超過 50 字。');
      const normalizedValue = normalizeName(cleaned);
      const label = materialFieldLabel[memory.fieldType];
      if (memories.some((row) => row.id !== id && row.materialTypeId === memory.materialTypeId
        && row.fieldType === memory.fieldType && row.normalizedValue === normalizedValue)) throw new Error(`此材料類型已有相同的${label}。`);
      store.put({ ...memory, value: cleaned, normalizedValue, updatedAt });
    }
    const recent = memory.fieldType === 'unit' ? 'recentUnit' : memory.fieldType === 'supplier' ? 'recentSupplierName' : null;
    if (type && recent && normalizeName(type[recent] ?? '') === memory.normalizedValue) {
      types.put({ ...type, [recent]: cleaned, updatedAt });
    }
    const key = materialField[memory.fieldType];
    return (draft) => {
      for (const entry of draft.standaloneMaterialEntries) {
        const sameType = entry.materialTypeId ? entry.materialTypeId === memory.materialTypeId
          : type && normalizeName(entry.materialTypeSnapshot) === type.normalizedName;
        if (sameType && normalizeName(entry[key] ?? '') === memory.normalizedValue) {
          entry[key] = cleaned;
          entry.updatedAt = updatedAt;
        }
      }
    };
  });
}
export async function reorderMaterialTypes(ids: string[]): Promise<void> { const database = await db(); try { const tx = database.transaction('material_types', 'readwrite'); const store = tx.objectStore('material_types'); const rows = await request(store.getAll()) as MaterialType[]; ids.forEach((id, index) => { const row = rows.find((item) => item.id === id); if (row) store.put({ ...row, sortOrder: index, updatedAt: now() }); }); await txDone(tx); } finally { database.close(); } }
export async function listMemories(kind: 'sites' | 'trades' | 'vendors' | 'tasks' | 'job-titles' | 'locations', tradeTypeId?: string, status: MemoryStatus | 'all' = 'confirmed'): Promise<NamedMemory[]> { const store = ({ sites: 'sites', trades: 'trade_types', vendors: 'trade_vendors', tasks: 'trade_tasks', 'job-titles': 'trade_job_titles', locations: 'location_memories' } as const)[kind]; const database = await db(); try { const rows = await request(database.transaction(store).objectStore(store).getAll()) as NamedMemory[]; return rows.filter((row) => (!tradeTypeId || row.tradeTypeId === tradeTypeId) && (status === 'all' || (row.status ?? 'confirmed') === status)).sort((a, b) => a.normalizedName.localeCompare(b.normalizedName)); } finally { database.close(); } }
export async function listTemplates(): Promise<SpecialTemplate[]> { const database = await db(); try { const value = await request(database.transaction('app_settings').objectStore('app_settings').get(TEMPLATE_KEY)) as { id: string; templates?: SpecialTemplate[] } | undefined; return (value?.templates ?? []).sort((a, b) => a.normalizedName.localeCompare(b.normalizedName)); } finally { database.close(); } }
export function validateText(value: string, max: number, template = false): string | null { const cleaned = cleanName(value); if (!cleaned) return template ? '請輸入特殊事項模板。' : '請輸入名稱。'; if (cleaned.length > max) return template ? '特殊事項模板最多只能輸入 500 個字。' : '名稱最多只能輸入 50 個字。'; return null; }
async function mutateActiveDraft(tx: IDBTransaction, scope: SharedScope | null, mutate: (draft: DailyReportV3) => void, active?: DailyReportV3): Promise<DailyReportV3 | undefined> {
  const partitions = await request(tx.objectStore('draft_partitions').getAll()) as DraftPartition[];
  const liveDraft = !scope ? await request(tx.objectStore('live_report_draft').get('current')) as DailyReportV3 | undefined : undefined;
  const localDraft = liveDraft?.shared ? undefined : liveDraft;
  const partition = scope
    ? partitions.filter(row => row.userId === scope.userId && row.siteId === scope.siteId && (!active || row.reportDate === active.date))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    : latestLocalDraftPartition(partitions, active?.date ?? localDraft?.date);
  const draft = normalizeDraft(structuredClone(partition?.report ?? active ?? localDraft));
  if (!draft) return;
  const before = structuredClone(draft);
  mutate(draft);
  refreshCompleteness(draft);
  if (active && dailyDraftContent(before) === dailyDraftContent(draft)) return draft;
  if (active && scope && !draft.shared) throw new Error('請先儲存目前共用草稿。');
  draft.updatedAt = now();
  tx.objectStore('live_report_draft').put(draft);
  // Legacy 'local' rows stay untouched; edits are stored in the dated partition.
  const id = partition && partition.id !== 'local' ? partition.id : partitionId(scope?.userId ?? null, scope?.siteId ?? null, draft.date);
  tx.objectStore('draft_partitions').put({ id, userId: scope?.userId ?? null, siteId: scope?.siteId ?? null, reportDate: draft.date, report: draft, updatedAt: now() });
  if (scope && draft.shared) {
    const changes = buildFieldMutations('daily', before as unknown as Record<string, unknown>, draft as unknown as Record<string, unknown>);
    if (changes.length) tx.objectStore('sync_outbox').put(buildSyncOperation({ ...scope, entity: 'daily-patch', entityId: draft.shared.cloudId, baseRevision: draft.shared.revision, payload: { reportDate: draft.date, changes } }));
  }
  return draft;
}
export async function saveMemory(kind: 'sites' | 'trades' | 'vendors' | 'tasks' | 'job-titles' | 'locations', value: string, tradeTypeId?: string, editingId?: string, floors?: Pick<NamedMemory, 'buildingRaw' | 'startFloorRaw' | 'endFloorRaw'>): Promise<void> {
  if (floors?.buildingRaw !== undefined) floors = { ...floors, buildingRaw: normalizeBuilding(floors.buildingRaw) };
  const error = validateText(value, 50); if (error) throw new Error(error); const store = ({ sites: 'sites', trades: 'trade_types', vendors: 'trade_vendors', tasks: 'trade_tasks', 'job-titles': 'trade_job_titles', locations: 'location_memories' } as const)[kind]; const normalizedName = normalizeName(value); const scope = await loadActiveSharedScope(); const database = await db();
  try { const tx = database.transaction([store, 'live_report_draft', 'draft_partitions', 'sync_outbox'], 'readwrite'); const records = await request(tx.objectStore(store).getAll()) as NamedMemory[]; if (records.some((row) => row.id !== editingId && row.normalizedName === normalizedName && (!tradeTypeId || row.tradeTypeId === tradeTypeId))) throw new Error('此名稱已存在。'); const current = editingId ? records.find((row) => row.id === editingId) : undefined; const stamp = now(); const row: NamedMemory = current ? { ...current, status: 'confirmed', name: cleanName(value), normalizedName, manuallyConfirmed: true, updatedAt: stamp, ...floors } : { id: crypto.randomUUID(), name: cleanName(value), normalizedName, usageCount: 0, finalizedUsageCount: 0, lastUsedAt: null, createdAt: stamp, updatedAt: stamp, status: 'confirmed', manuallyCreated: true, manuallyConfirmed: true, firstUsedAt: null, ...(tradeTypeId ? { tradeTypeId } : {}), ...floors }; tx.objectStore(store).put(row);
    if (current) await mutateActiveDraft(tx, scope, draft => syncRename(draft, kind, current.id, row.name));
    await txDone(tx);
  } finally { database.close(); }
}
/** 位置記憶可手動附帶起訖樓層（正規化字串，空字串＝未設定）；自動學習路徑不會寫入樓層。 */
export async function saveLocationMemory(name: string, startFloorRaw: string, endFloorRaw: string, editingId?: string, buildingRaw = ''): Promise<void> {
  let start = normalizeFloor(startFloorRaw); let end = normalizeFloor(endFloorRaw);
  if (start === null || end === null) throw new Error('樓層格式不正確，請輸入數字、B格式，或 RF／PH／MF／R1～R9。');
  const a = comparableFloor(start || null); const b = comparableFloor(end || null); if (a !== null && b !== null && a > b) [start, end] = [end, start];
  await saveMemory('locations', name, undefined, editingId, { buildingRaw: normalizeBuilding(buildingRaw), startFloorRaw: start, endFloorRaw: end });
}
function syncRename(draft: DailyReportV3, kind: string, id: string, name: string): void { if (kind === 'sites' && draft.siteId === id) draft.siteNameSnapshot = name; draft.tradeSections.forEach((trade) => { if (kind === 'trades' && trade.tradeTypeId === id) trade.tradeNameSnapshot = name; if (kind === 'vendors' && trade.vendorId === id) trade.vendorNameSnapshot = name; trade.workItems.forEach((work) => { if (kind === 'tasks' && work.taskId === id) work.taskTextSnapshot = name; if (kind === 'locations' && work.locationId === id) work.locationTextSnapshot = name; }); }); }
export async function confirmMemory(kind: 'sites' | 'trades' | 'vendors' | 'tasks' | 'job-titles' | 'locations', id: string): Promise<void> { const store = ({ sites: 'sites', trades: 'trade_types', vendors: 'trade_vendors', tasks: 'trade_tasks', 'job-titles': 'trade_job_titles', locations: 'location_memories' } as const)[kind]; const database = await db(); try { const tx = database.transaction(store, 'readwrite'); const row = await request(tx.objectStore(store).get(id)) as NamedMemory | undefined; if (!row) return; tx.objectStore(store).put({ ...row, status: 'confirmed', manuallyConfirmed: true, updatedAt: now() }); await txDone(tx); } finally { database.close(); } }
export async function deleteMemory(kind: 'sites' | 'trades' | 'vendors' | 'tasks' | 'job-titles' | 'locations', id: string): Promise<DailyReportV3 | undefined> { const store = ({ sites: 'sites', trades: 'trade_types', vendors: 'trade_vendors', tasks: 'trade_tasks', 'job-titles': 'trade_job_titles', locations: 'location_memories' } as const)[kind]; const scope = await loadActiveSharedScope(); const stores = [...new Set([store, 'live_report_draft', 'draft_partitions', 'sync_outbox', ...(kind === 'trades' ? ['trade_vendors', 'trade_tasks', 'trade_job_titles'] : [])])]; const database = await db(); try { const tx = database.transaction(stores, 'readwrite'); const removed = await request(tx.objectStore(store).get(id)) as NamedMemory | undefined; tx.objectStore(store).delete(id); if (kind === 'trades') { const vendors = await request(tx.objectStore('trade_vendors').getAll()) as NamedMemory[]; vendors.filter((item) => item.tradeTypeId === id).forEach((item) => tx.objectStore('trade_vendors').delete(item.id)); const tasks = await request(tx.objectStore('trade_tasks').getAll()) as NamedMemory[]; tasks.filter((item) => item.tradeTypeId === id).forEach((item) => tx.objectStore('trade_tasks').delete(item.id)); const titles = await request(tx.objectStore('trade_job_titles').getAll()) as NamedMemory[]; titles.filter((item) => item.tradeTypeId === id).forEach((item) => tx.objectStore('trade_job_titles').delete(item.id)); }
    const draft = await mutateActiveDraft(tx, scope, draft => applyDelete(draft, kind, id, removed?.name, removed?.tradeTypeId)); await txDone(tx); return draft;
  } finally { database.close(); } }
function applyDelete(draft: DailyReportV3, kind: string, id: string, name?: string, tradeTypeId?: string): void { const same = (linkedId: string | null | undefined, snapshot: string | undefined) => linkedId === id || Boolean(name && normalizeName(snapshot ?? '') === normalizeName(name)); const sameChild = (linkedId: string | null | undefined, snapshot: string | undefined, parentId: string | null) => linkedId ? linkedId === id : Boolean(tradeTypeId && parentId === tradeTypeId && same(linkedId, snapshot)); if (kind === 'sites' && same(draft.siteId, draft.siteNameSnapshot)) { draft.siteId = null; draft.siteNameSnapshot = ''; } if (kind === 'trades') { draft.tradeSections = draft.tradeSections.filter((trade) => !same(trade.tradeTypeId, trade.tradeNameSnapshot)); draft.contacts = draft.contacts.filter((contact) => !same(contact.tradeTypeId, contact.tradeNameSnapshot)); } if (kind === 'vendors') { draft.tradeSections = draft.tradeSections.filter((trade) => !sameChild(trade.vendorId, trade.vendorNameSnapshot, trade.tradeTypeId)); draft.contacts = draft.contacts.filter((contact) => !sameChild(contact.vendorId, contact.vendorNameSnapshot, contact.tradeTypeId)); } draft.tradeSections.forEach((trade) => { if (kind === 'tasks') { trade.workItems = trade.workItems.filter((work) => !sameChild(work.taskId, work.taskTextSnapshot, trade.tradeTypeId)); trade.workItems.forEach((work, index) => work.sortOrder = index); } if (kind === 'locations') trade.workItems.forEach((work) => { if (same(work.locationId, work.locationTextSnapshot)) { work.locationId = null; work.locationTextSnapshot = ''; trade.status = 'draft'; } }); }); if (kind === 'tasks' && name) { draft.contacts.forEach((contact) => { contact.items = contact.items.filter((item) => !sameChild(null, item.content, contact.tradeTypeId)); contact.items.forEach((item, index) => item.sortOrder = index); }); draft.contacts = draft.contacts.filter((contact) => contact.items.length); } draft.tradeSections.forEach((trade, index) => trade.sortOrder = index); draft.contacts.forEach((contact, index) => contact.sortOrder = index); }
export async function saveTemplate(value: string, editingId?: string): Promise<void> { const error = validateText(value, 500, true); if (error) throw new Error(error); const database = await db(); try { const tx = database.transaction('app_settings', 'readwrite'); const current = await request(tx.objectStore('app_settings').get(TEMPLATE_KEY)) as { id: string; templates?: SpecialTemplate[] } | undefined; const templates = current?.templates ?? []; const normalizedName = normalizeName(value); if (templates.some((item) => item.id !== editingId && item.normalizedName === normalizedName)) throw new Error('此名稱已存在。'); const stamp = now(); const next = editingId ? templates.map((item) => item.id === editingId ? { ...item, text: cleanName(value), normalizedName, updatedAt: stamp } : item) : [...templates, { id: crypto.randomUUID(), text: cleanName(value), normalizedName, createdAt: stamp, updatedAt: stamp }]; tx.objectStore('app_settings').put({ id: TEMPLATE_KEY, templates: next }); await txDone(tx); } finally { database.close(); } }
export async function deleteTemplate(id: string): Promise<void> { const database = await db(); try { const tx = database.transaction('app_settings', 'readwrite'); const current = await request(tx.objectStore('app_settings').get(TEMPLATE_KEY)) as { id: string; templates?: SpecialTemplate[] } | undefined; tx.objectStore('app_settings').put({ id: TEMPLATE_KEY, templates: (current?.templates ?? []).filter((item) => item.id !== id) }); await txDone(tx); } finally { database.close(); } }
export async function databaseSummary(): Promise<Record<string, number>> { const database = await db(); try { const output: Record<string, number> = {}; for (const store of STORES as string[]) output[store] = await request(database.transaction(store).objectStore(store).count()); return output; } finally { database.close(); } }
export async function clearDebugLogs(): Promise<void> { const database = await db(); try { const tx = database.transaction('debug_logs', 'readwrite'); tx.objectStore('debug_logs').clear(); await txDone(tx); } finally { database.close(); } }

export interface MemoryBackupPayload { schemaVersion: 1 | 2; exportType: 'memories'; exportedAt: string; appVersion: string; data: Record<string, unknown[]>; }
export interface MemoryMergeSummary { added: number; skipped: number; invalid: number; }
const MEMORY_STORES = ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'trade_job_titles', 'location_memories', 'material_types', 'material_memory_items', 'app_settings'] as const;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** Validates the portable, memory-only backup boundary before any write begins. */
export function validateMemoryBackup(value: unknown): MemoryBackupPayload {
  if (!isRecord(value) || (value.schemaVersion !== 1 && value.schemaVersion !== 2) || value.exportType !== 'memories' || !isRecord(value.data)) throw new Error('此檔案不是支援的記憶備份。');
  for (const [store, records] of Object.entries(value.data)) {
    if (!(MEMORY_STORES as readonly string[]).includes(store) || !Array.isArray(records)) throw new Error(`記憶備份資料表「${store}」格式不正確。`);
  }
  return value as unknown as MemoryBackupPayload;
}

export async function exportMemories(): Promise<MemoryBackupPayload> {
  const database = await db();
  try {
    const data: Record<string, unknown[]> = {};
    for (const store of MEMORY_STORES) data[store] = await request(database.transaction(store).objectStore(store).getAll()) as unknown[];
    return { schemaVersion: 2, exportType: 'memories', exportedAt: now(), appVersion: APP_VERSION, data };
  } finally { database.close(); }
}

function validNamedMemory(row: unknown): row is NamedMemory { return isRecord(row) && typeof row.name === 'string' && Boolean(cleanName(row.name)); }
function validMaterialType(row: unknown): row is MaterialType { return isRecord(row) && typeof row.name === 'string' && Boolean(cleanName(row.name)); }
function normalized(row: object, field = 'name'): string { const value = (row as Record<string, unknown>)[field]; return typeof value === 'string' ? normalizeName(value) : ''; }
function importedStatus(row: object, schemaVersion: 1 | 2): MemoryStatus { return schemaVersion === 1 ? 'confirmed' : (row as { status?: unknown }).status === 'candidate' ? 'candidate' : 'confirmed'; }
function copyNamedMemory(row: NamedMemory, id: string, stamp: string, schemaVersion: 1 | 2, tradeTypeId?: string): NamedMemory { return { ...row, ...(row.buildingRaw !== undefined ? { buildingRaw: normalizeBuilding(row.buildingRaw) } : {}), id, name: cleanName(row.name), normalizedName: normalizeName(row.name), tradeTypeId, status: importedStatus(row, schemaVersion), usageCount: Number(row.usageCount) || 0, finalizedUsageCount: Number(row.finalizedUsageCount) || 0, lastUsedAt: row.lastUsedAt ?? null, createdAt: row.createdAt || stamp, updatedAt: stamp }; }

/** Merges memory master data only; daily drafts, final reports, and water rows are never opened. */
export async function mergeMemoryBackup(raw: unknown): Promise<MemoryMergeSummary> {
  assertSafePayload(raw);
  const payload = validateMemoryBackup(raw); const summary: MemoryMergeSummary = { added: 0, skipped: 0, invalid: 0 }; const database = await db();
  try {
    const tx = database.transaction(MEMORY_STORES as unknown as string[], 'readwrite'); const stamp = now();
    const storeRows = await Promise.all(MEMORY_STORES.map(async (store) => [store, await request(tx.objectStore(store).getAll()) as Record<string, unknown>[]] as const));
    const existing = Object.fromEntries(storeRows) as Record<string, Record<string, unknown>[]>;
    const tradeIdMap = new Map<string, string>(); const materialTypeIdMap = new Map<string, string>();
    const mergeNamed = (store: 'sites' | 'trade_types' | 'location_memories', incoming: unknown[]) => incoming.forEach((candidate) => {
      if (!validNamedMemory(candidate)) { summary.invalid += 1; return; }
      const key = normalizeName(candidate.name); const match = existing[store].find((row) => normalized(row) === key);
      if (match) { summary.skipped += 1; if (store === 'trade_types') { tradeIdMap.set(candidate.id, String(match.id)); const flag = (candidate as unknown as Record<string, unknown>).noWorkerCountDefault; if (typeof flag === 'boolean' && match.noWorkerCountDefault === undefined) { match.noWorkerCountDefault = flag; tx.objectStore(store).put(match); } } return; }
      const id = crypto.randomUUID(); const saved = copyNamedMemory(candidate, id, stamp, payload.schemaVersion); tx.objectStore(store).put(saved); existing[store].push(saved as unknown as Record<string, unknown>); summary.added += 1; if (store === 'trade_types') tradeIdMap.set(candidate.id, id);
    });
    mergeNamed('sites', rows(payload.data.sites)); mergeNamed('trade_types', rows(payload.data.trade_types)); mergeNamed('location_memories', rows(payload.data.location_memories));
    (['trade_vendors', 'trade_tasks', 'trade_job_titles'] as const).forEach((store) => rows(payload.data[store]).forEach((candidate) => {
      if (!validNamedMemory(candidate) || !candidate.tradeTypeId) { summary.invalid += 1; return; }
      const tradeTypeId = tradeIdMap.get(candidate.tradeTypeId) ?? candidate.tradeTypeId; if (!existing.trade_types.some((row) => row.id === tradeTypeId)) { summary.invalid += 1; return; }
      const match = existing[store].find((row) => normalized(row) === normalizeName(candidate.name) && row.tradeTypeId === tradeTypeId);
      if (match) { summary.skipped += 1; return; }
      const saved = copyNamedMemory(candidate, crypto.randomUUID(), stamp, payload.schemaVersion, tradeTypeId); tx.objectStore(store).put(saved); existing[store].push(saved as unknown as Record<string, unknown>); summary.added += 1;
    }));
    rows(payload.data.material_types).forEach((candidate) => {
      if (!validMaterialType(candidate)) { summary.invalid += 1; return; }
      const key = normalizeName(candidate.name); const match = existing.material_types.find((row) => normalized(row) === key);
      if (match) { summary.skipped += 1; materialTypeIdMap.set(String(candidate.id), String(match.id)); return; }
      const id = crypto.randomUUID(); const saved: MaterialType = { id, name: cleanName(candidate.name), normalizedName: key, sortOrder: existing.material_types.length, usageCount: Number(candidate.usageCount) || 0, finalizedUsageCount: Number(candidate.finalizedUsageCount) || 0, lastUsedAt: typeof candidate.lastUsedAt === 'string' ? candidate.lastUsedAt : null, recentUnit: typeof candidate.recentUnit === 'string' ? candidate.recentUnit : '', recentSupplierName: typeof candidate.recentSupplierName === 'string' ? candidate.recentSupplierName : '', createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : stamp, updatedAt: stamp, status: importedStatus(candidate, payload.schemaVersion) }; tx.objectStore('material_types').put(saved); existing.material_types.push(saved as unknown as Record<string, unknown>); materialTypeIdMap.set(String(candidate.id), id); summary.added += 1;
    });
    rows(payload.data.material_memory_items).forEach((candidate) => {
      if (!isRecord(candidate) || typeof candidate.materialTypeId !== 'string' || typeof candidate.fieldType !== 'string' || typeof candidate.value !== 'string' || !cleanName(candidate.value)) { summary.invalid += 1; return; }
      const materialTypeId = materialTypeIdMap.get(candidate.materialTypeId) ?? candidate.materialTypeId; if (!existing.material_types.some((row) => row.id === materialTypeId)) { summary.invalid += 1; return; }
      const value = cleanName(candidate.value); const fieldType = candidate.fieldType as MaterialMemoryField; const match = existing.material_memory_items.find((row) => row.materialTypeId === materialTypeId && row.fieldType === fieldType && normalized(row, 'value') === normalizeName(value));
      if (match) { summary.skipped += 1; return; }
      const saved: MaterialMemoryItem = { id: crypto.randomUUID(), materialTypeId, fieldType, value, normalizedValue: normalizeName(value), usageCount: Number(candidate.usageCount) || 0, finalizedUsageCount: Number(candidate.finalizedUsageCount) || 0, lastUsedAt: typeof candidate.lastUsedAt === 'string' ? candidate.lastUsedAt : stamp, createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : stamp, updatedAt: stamp, status: importedStatus(candidate, payload.schemaVersion) }; tx.objectStore('material_memory_items').put(saved); existing.material_memory_items.push(saved as unknown as Record<string, unknown>); summary.added += 1;
    });
    const importedTemplates = rows(payload.data.app_settings).find((row) => isRecord(row) && row.id === TEMPLATE_KEY) as { templates?: unknown[] } | undefined;
    if (importedTemplates?.templates) { const current = existing.app_settings.find((row) => row.id === TEMPLATE_KEY) as { id: string; templates?: SpecialTemplate[] } | undefined; const templates = current?.templates ?? []; const additions = importedTemplates.templates.filter((template): template is SpecialTemplate => isRecord(template) && typeof template.text === 'string' && Boolean(cleanName(template.text))).filter((template) => !templates.some((currentTemplate) => currentTemplate.normalizedName === normalizeName(template.text))).map((template) => ({ ...template, id: crypto.randomUUID(), text: cleanName(template.text), normalizedName: normalizeName(template.text), createdAt: template.createdAt || stamp, updatedAt: stamp }));
      additions.forEach((template) => { templates.push(template); summary.added += 1; }); if (additions.length) tx.objectStore('app_settings').put({ id: TEMPLATE_KEY, templates });
    }
    // 本機偏好：首頁顯示只在本機沒有時採用匯入值（不覆蓋）；課程日期取聯集。
    const importedSetting = (id: string) => rows(payload.data.app_settings).find((row) => isRecord(row) && row.id === id) as Record<string, unknown> | undefined;
    const visibility = importedSetting('home-visibility');
    if (visibility && !existing.app_settings.some((row) => row.id === 'home-visibility')) tx.objectStore('app_settings').put(Object.fromEntries(Object.entries({ id: 'home-visibility', daily: visibility.daily, safetyCard: visibility.safetyCard, water: visibility.water, finalize: visibility.finalize }).filter(([, value]) => value === 'home-visibility' || typeof value === 'boolean')));
    const importedDates = importedSetting('safety-course-dates')?.byTrade;
    if (isRecord(importedDates)) {
      const current = existing.app_settings.find((row) => row.id === 'safety-course-dates') as { byTrade?: Record<string, string[]> } | undefined;
      const byTrade = { ...current?.byTrade };
      for (const [trade, dates] of Object.entries(importedDates)) {
        if (!Array.isArray(dates)) continue;
        byTrade[trade] = [...new Set([...(byTrade[trade] ?? []), ...dates.filter((date): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))])].sort();
      }
      tx.objectStore('app_settings').put({ ...current, id: 'safety-course-dates', byTrade });
    }
    await txDone(tx); return summary;
  } finally { database.close(); }
}

const calendarStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).valueOf();
export function isFinalizedReportExpired(finalizedAt: string, reference = new Date()): boolean { const cutoff = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate() - 7).valueOf(); return calendarStart(new Date(finalizedAt)) <= cutoff; }
export async function pruneExpiredReports(reference = new Date()): Promise<number> { const database = await db(); try { const tx = database.transaction('daily_reports', 'readwrite'); const reports = await request(tx.objectStore('daily_reports').getAll()) as FinalizedDailyReport[]; const expired = reports.filter((report) => isFinalizedReportExpired(report.finalizedAt, reference)); expired.forEach((report) => tx.objectStore('daily_reports').delete(report.id)); await txDone(tx); return expired.length; } finally { database.close(); } }
export async function listRecentFinalizedReports(): Promise<FinalizedDailyReport[]> { const scope = await loadActiveSharedScope(); await pruneExpiredReports(); const database = await db(); try { return (await request(database.transaction('daily_reports').objectStore('daily_reports').getAll()) as FinalizedDailyReport[]).filter((report) => !isFinalizedReportExpired(report.finalizedAt) && (scope ? report.shared?.userId === scope.userId && report.shared?.siteId === scope.siteId : !report.shared)).sort((a, b) => b.finalizedAt.localeCompare(a.finalizedAt)); } finally { database.close(); } }

export async function outputFingerprint(outputText: string): Promise<string> {
  const bytes = new TextEncoder().encode(outputText);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

export function recentConfirmedVendor(rows: NamedMemory[], tradeTypeId: string): NamedMemory | undefined {
  return rows.filter((row) => row.tradeTypeId === tradeTypeId && (row.status ?? 'confirmed') === 'confirmed').slice().sort((a, b) =>
    (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? '') || b.usageCount - a.usageCount || a.normalizedName.localeCompare(b.normalizedName),
  )[0];
}

// Site suggestions and the most recent material defaults are finalization preferences.
// Trade, vendor, task and material learning belongs exclusively to recordMemoryApplications.
async function rememberFinalizedDefaults(tx: IDBTransaction, report: DailyReportV3, stamp: string): Promise<void> {
  const sites = tx.objectStore('sites');
  const name = cleanName(report.siteNameSnapshot);
  if (name) {
    const normalizedName = normalizeName(name);
    const current = (await request(sites.getAll()) as NamedMemory[]).find((row) => row.normalizedName === normalizedName);
    sites.put(current ? { ...current, lastUsedAt: stamp, updatedAt: stamp } : {
      id: crypto.randomUUID(), name, normalizedName, usageCount: 0, finalizedUsageCount: 0,
      lastUsedAt: stamp, createdAt: stamp, updatedAt: stamp, status: 'candidate',
      manuallyCreated: false, manuallyConfirmed: false, firstUsedAt: stamp,
    } satisfies NamedMemory);
  }
  if (!report.standaloneMaterialEntries.length) return;
  const store = tx.objectStore('material_types');
  const types = await request(store.getAll()) as MaterialType[];
  const seen = new Set<string>();
  for (const entry of report.standaloneMaterialEntries) {
    const name = cleanName(entry.materialTypeSnapshot);
    const normalizedName = normalizeName(name);
    if (!name || seen.has(normalizedName)) continue;
    const type = types.find((row) => row.normalizedName === normalizedName);
    store.put({
      ...(type ?? { id: crypto.randomUUID(), name, normalizedName, sortOrder: types.length + seen.size,
        usageCount: 0, finalizedUsageCount: 0, createdAt: stamp, status: 'candidate' }),
      recentUnit: entry.unit || type?.recentUnit || '', recentSupplierName: entry.supplierNameSnapshot || type?.recentSupplierName || '',
      updatedAt: stamp, lastUsedAt: stamp,
    } satisfies MaterialType);
    seen.add(normalizedName);
  }
}

export async function finalizeDailyReport(report: DailyReportV3, outputText: string): Promise<FinalizeResult> {
  // Capture the same version that produced outputText, before hashing yields to another edit.
  report = structuredClone(report);
  const commitId = report.shared ? `${report.shared.userId}:${report.shared.siteId}:${report.date}` : `local:${report.date}`;
  const fingerprint = await outputFingerprint(outputText);
  const stores = ['daily_reports', 'daily_memory_commits', 'sites', 'material_types'];
  return withTransaction(stores, async (tx) => {
    const stamp = now();
    const [current, snapshots] = await Promise.all([
      request(tx.objectStore('daily_memory_commits').get(commitId)) as Promise<DailyMemoryCommit | undefined>,
      request(tx.objectStore('daily_reports').getAll()) as Promise<FinalizedDailyReport[]>,
    ]);
    if (current?.fingerprint === fingerprint) {
      const snapshot = snapshots.find((snapshot) => snapshot.id === current.snapshotId);
      return { snapshot: snapshot ?? { ...structuredClone(report), id: current.snapshotId, outputText: current.outputText, templateVersion: DAILY_TEMPLATE_VERSION, finalizedAt: current.committedAt, updatedAt: current.committedAt }, outputText: current.outputText, created: false };
    }
    // Identical outputText has the same fingerprint; compare directly to keep the IDB transaction active.
    const existing = snapshots.find((snapshot) => snapshot.date === report.date && !isFinalizedReportExpired(snapshot.finalizedAt)
      && (report.shared ? snapshot.shared?.userId === report.shared.userId && snapshot.shared?.siteId === report.shared.siteId : !snapshot.shared)
      && snapshot.outputText === outputText);
    if (existing) {
      tx.objectStore('daily_memory_commits').put({ id: commitId, fingerprint, snapshotId: existing.id, outputText, committedAt: existing.finalizedAt } satisfies DailyMemoryCommit);
      return { snapshot: existing, outputText, created: false };
    }
    await rememberFinalizedDefaults(tx, report, stamp);
    const snapshot: FinalizedDailyReport = {
      ...report, id: crypto.randomUUID(), outputText, templateVersion: DAILY_TEMPLATE_VERSION, finalizedAt: stamp, updatedAt: stamp,
    };
    tx.objectStore('daily_reports').put(snapshot);
    tx.objectStore('daily_memory_commits').put({ id: commitId, fingerprint, snapshotId: snapshot.id, outputText, committedAt: stamp } satisfies DailyMemoryCommit);
    for (const old of snapshots) {
      if (isFinalizedReportExpired(old.finalizedAt)) tx.objectStore('daily_reports').delete(old.id);
    }
    return { snapshot, outputText, created: true };
  });
}
