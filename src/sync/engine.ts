import { assertRenderablePayload } from './payload-safety';
import { withWorkspaceLock } from './workspace-lock';
import { loadActiveSharedScope } from './context';
import type { DailyReportV3 } from '../domain/daily';
import type { SharedScope } from '../domain/shared';
import { getSupabaseClient } from '../data/remote/supabase-client';
import { request, openDatabase, transactionDone, withTransaction } from '../data/db.js';
import { SHARED_MEMORY_STORES, emptyMemoryPayload, memoryPayloadHash, type MemoryPartition, type MemorySnapshotPayload } from '../data/memory-partition';
import { waterPayloadHash, type WaterPartition, type WaterSnapshotPayload } from '../data/water-partition';
import { dailyOperationDate, listAllOperations, listReadyOperations, markOperationFailed, markOperationSending } from './outbox';
import type { SyncConflict, SyncCursor, SyncOperation } from './types';
import { applyFieldMutations, buildFieldMutations, mergeLegacyDailyWorkItems, type FieldMutation } from './field-mutations';
import { memoryEntryStore, type MemoryEntryPayload, type RemoteMemoryEntry } from './memory-entries';
import { adoptCloudMemoryEntry, putMemoryEntry, readRemoteMemory, recoverDuplicateMemoryOperation } from './recovery';
import { operationRpc } from './contract';

interface MutationResult { status: 'applied' | 'duplicate' | 'conflict'; duplicate_of_status?: 'applied' | 'conflict'; replayed?: boolean; entity_id: string; revision: number; sequence?: number; remote_payload?: unknown; }
interface ChangeRow { sequence: number; entity: string; entity_id: string; operation: 'upsert' | 'delete'; revision: number; changed_at: string; }
interface RemoteDraftRow { id: string; report_date: string; payload: DailyReportV3; revision: number; }
interface RemoteWaterRow { site_id: string; payload: WaterSnapshotPayload; revision: number; }
export interface SyncRunResult {
  applied: number; pulled: number; dailyApplied: number; dailyPulled: number;
  memoryApplied: number; memoryPulled: number; waterApplied: number; waterPulled: number;
  conflicts: number; failed: number; pullError?: string;
}

async function loadDailyTombstones(scope: SharedScope): Promise<ReadonlySet<string> | null> {
  const { data, error } = await getSupabaseClient().from('collaboration_tombstones')
    .select('collection,entity_id,parent_id').eq('site_id', scope.siteId).eq('document_kind', 'daily');
  if (error) return null;
  return new Set((data ?? []).map((row) => `${row.collection}:${row.parent_id}:${row.entity_id}`));
}

async function pushOperation(operation: SyncOperation): Promise<MutationResult> {
  const request = operation.entity === 'daily-draft'
    ? getSupabaseClient().rpc('apply_daily_draft_mutation', {
        p_site_id: operation.siteId, p_mutation_id: operation.mutationId, p_entity_id: operation.entityId,
        p_base_revision: operation.baseRevision, p_payload: operation.payload,
      })
    : operation.entity === 'daily-patch'
      ? getSupabaseClient().rpc('apply_daily_field_mutation', {
          p_site_id: operation.siteId, p_mutation_id: operation.mutationId, p_entity_id: operation.entityId,
          p_report_date: (operation.payload as { reportDate: string }).reportDate, p_changes: (operation.payload as { changes: FieldMutation[] }).changes,
        })
    : operation.entity === 'memory'
      ? getSupabaseClient().rpc('apply_memory_snapshot_mutation', {
          p_site_id: operation.siteId, p_mutation_id: operation.mutationId,
          p_base_revision: operation.baseRevision, p_payload: operation.payload,
        })
      : operation.entity === 'memory-entry'
        ? getSupabaseClient().rpc(operationRpc(operation)!, {
            p_site_id: operation.siteId, p_mutation_id: operation.mutationId,
            p_base_revision: operation.baseRevision, p_entry: operation.payload,
          })
      : operation.entity === 'water-patch'
        ? getSupabaseClient().rpc('apply_water_field_mutation', {
            p_site_id: operation.siteId, p_mutation_id: operation.mutationId,
            p_changes: (operation.payload as { changes: FieldMutation[] }).changes,
          })
      : operation.entity === 'water-snapshot'
        ? getSupabaseClient().rpc('apply_water_snapshot_mutation', {
            p_site_id: operation.siteId, p_mutation_id: operation.mutationId,
            p_base_revision: operation.baseRevision, p_payload: operation.payload,
          })
        : null;
  if (!request) throw new Error(`尚未支援同步實體：${operation.entity}`);
  const { data, error } = await request;
  if (error) throw error;
  return data as MutationResult;
}

// The legacy current slot is shared by every local and shared workspace.
function isSharedDraftFor(report: DailyReportV3 | undefined, scope: SharedScope, date: string): report is DailyReportV3 {
  return report?.date === date && report.shared?.reportDate === date
    && report.shared.userId === scope.userId && report.shared.siteId === scope.siteId;
}

async function acceptMutation(operation: SyncOperation, result: MutationResult): Promise<void> {
  const database = await openDatabase() as IDBDatabase;
  try {
    const storeNames = operation.entity === 'memory-entry' ? ['memory_entry_versions', 'sync_outbox', 'sync_conflicts']
      : operation.entity === 'memory' || operation.entity === 'water-snapshot' || operation.entity === 'water-patch'
      ? [operation.entity === 'memory' ? 'memory_partitions' : 'water_partitions', 'sync_outbox', 'sync_conflicts']
      : ['live_report_draft', 'draft_partitions', 'sync_outbox', 'sync_conflicts'];
    const tx = database.transaction([...storeNames, 'sync_recovery_backups'], 'readwrite');
    const queue = tx.objectStore('sync_outbox');
    if (operation.entity === 'memory-entry') {
      tx.objectStore('memory_entry_versions').put({ id: `${operation.siteId}:${result.entity_id}`, revision: result.revision });
    } else if (operation.entity === 'memory') {
      const id = `${operation.userId}:${operation.siteId}`;
      const store = tx.objectStore('memory_partitions');
      const partition = await request(store.get(id)) as MemoryPartition | undefined;
      if (partition) store.put({ ...partition, revision: Math.max(partition.revision, result.revision), updatedAt: new Date().toISOString() });
    } else if (operation.entity === 'water-snapshot' || operation.entity === 'water-patch') {
      const id = `${operation.userId}:${operation.siteId}`;
      const store = tx.objectStore('water_partitions');
      const partition = await request(store.get(id)) as WaterPartition | undefined;
      if (partition) store.put({ ...partition, revision: Math.max(partition.revision, result.revision), updatedAt: new Date().toISOString() });
    } else {
      const reportDate = dailyOperationDate(operation);
      if (reportDate) {
        const draftStore = tx.objectStore('live_report_draft');
        const draft = await request(draftStore.get('current')) as DailyReportV3 | undefined;
        const current = isSharedDraftFor(draft, operation, reportDate) ? draft : undefined;
        const partitions = tx.objectStore('draft_partitions');
        const partitionId = `${operation.userId}:${operation.siteId}:${reportDate}`;
        const partition = await request(partitions.get(partitionId)) as { report: DailyReportV3 } | undefined;
        const local = partition?.report ?? current;
        if (local) {
          const previousRevision = local.shared?.revision ?? 0;
          local.shared = { userId: operation.userId, siteId: operation.siteId, cloudId: result.entity_id, reportDate, revision: Math.max(previousRevision, result.revision) };
          partitions.put({ id: partitionId, userId: operation.userId, siteId: operation.siteId, reportDate, report: structuredClone(local), updatedAt: new Date().toISOString() });
          if (current) {
            current.shared = structuredClone(local.shared);
            draftStore.put(current);
          }
        }
      }
    }
    const queued = await request(queue.getAll()) as SyncOperation[];
    queued.filter((row) => row.id !== operation.id && row.entityId === operation.entityId && row.siteId === operation.siteId && row.userId === operation.userId && row.baseRevision === operation.baseRevision && row.attempts === 0 && row.status === 'pending')
      .forEach((row) => queue.put({ ...row, baseRevision: result.revision, updatedAt: new Date().toISOString() }));
    if (operation.resolvesConflictIds?.length) {
      const conflicts = tx.objectStore('sync_conflicts');
      for (const id of operation.resolvesConflictIds) {
        const source = await request(queue.get(id)) as SyncOperation | undefined;
        const conflict = await request(conflicts.get(id)) as SyncConflict | undefined;
        if (source || conflict) {
          if ((source && (source.userId !== operation.userId || source.siteId !== operation.siteId)) || (conflict && (conflict.userId !== operation.userId || conflict.siteId !== operation.siteId))) throw new Error('衝突來源不屬於目前工地。');
          tx.objectStore('sync_recovery_backups').put({ id: `accepted-resolution:${operation.id}:${id}`, userId: operation.userId, siteId: operation.siteId, sourceOperation: source ?? null, conflict: conflict ?? null, resolution: operation, result, createdAt: new Date().toISOString() });
        }
        queue.delete(id); conflicts.delete(id);
      }
    }
    queue.delete(operation.id);
    await transactionDone(tx);
  } finally { database.close(); }
}

async function preserveConflict(operation: SyncOperation, result: MutationResult): Promise<void> {
  const tombstones = operation.entity === 'daily-draft' ? await loadDailyTombstones(operation) : null;
  const database = await openDatabase() as IDBDatabase;
  try {
    const tx = database.transaction(['sync_outbox', 'sync_conflicts'], 'readwrite');
    const now = new Date().toISOString();
    // Field mutations are rebaseable: retain their identity and retry against
    // the returned cloud revision. Full snapshots remain manual conflicts.
    const rebaseable = operation.entity === 'daily-patch';
    tx.objectStore('sync_outbox').put({ ...operation, status: rebaseable ? 'pending' : 'conflict', baseRevision: rebaseable ? result.revision : operation.baseRevision, nextAttemptAt: rebaseable ? now : operation.nextAttemptAt, updatedAt: now });
    const conflict: SyncConflict = { id: operation.id, operationId: operation.id, userId: operation.userId, siteId: operation.siteId, localPayload: operation.payload, remotePayload: result.remote_payload, remoteRevision: result.revision, createdAt: now };
    tx.objectStore('sync_conflicts').put(conflict);
    if (operation.entity === 'daily-draft' && tombstones && result.remote_payload && typeof result.remote_payload === 'object') {
      const remote = result.remote_payload as Record<string, unknown>;
      const reportDate = typeof remote.date === 'string' ? remote.date : '';
      const recovered = mergeLegacyDailyWorkItems(remote, operation.payload as Record<string, unknown>, tombstones);
      const changes = reportDate ? buildFieldMutations('daily', remote, recovered) : [];
      if (changes.length) tx.objectStore('sync_outbox').put({
        id: crypto.randomUUID(), mutationId: crypto.randomUUID(), userId: operation.userId, siteId: operation.siteId,
        entity: 'daily-patch', entityId: result.entity_id, baseRevision: result.revision,
        payload: { reportDate, changes }, protocolVersion: 2, status: 'pending', attempts: 0,
        nextAttemptAt: now, createdAt: now, updatedAt: now,
      } satisfies SyncOperation);
    }
    await transactionDone(tx);
  } finally { database.close(); }
}

const cursorId = (scope: SharedScope): string => `${scope.userId}:${scope.siteId}`;

export async function loadLastPulledAt(scope: SharedScope): Promise<string | null> {
  const database = await openDatabase() as IDBDatabase;
  try {
    const row = await request(database.transaction('sync_cursors').objectStore('sync_cursors').get(cursorId(scope))) as SyncCursor | undefined;
    return row?.lastPulledAt ?? (row?.cursor ? row.updatedAt : null);
  } finally { database.close(); }
}

async function loadCursor(scope: SharedScope): Promise<number> {
  const database = await openDatabase() as IDBDatabase;
  try { return ((await request(database.transaction('sync_cursors').objectStore('sync_cursors').get(cursorId(scope))) as SyncCursor | undefined)?.cursor) ?? 0; }
  finally { database.close(); }
}

const hasDraftContent = (draft: DailyReportV3): boolean => Boolean(draft.siteNameSnapshot.trim() || draft.tradeSections.length || draft.standaloneMaterialEntries.length || draft.contacts.length || draft.specialItems.length);

const matchingDailyOperations = (queue: SyncOperation[], scope: SharedScope, reportDate: string): SyncOperation[] => queue
  .filter((row) => row.userId === scope.userId && row.siteId === scope.siteId && (row.entity === 'daily-draft' || row.entity === 'daily-patch') && row.status !== 'blocked' && !(row.entity === 'daily-draft' && row.status === 'conflict') && dailyOperationDate(row) === reportDate)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

async function applyRemoteDraft(scope: SharedScope, change: ChangeRow, remote: RemoteDraftRow): Promise<'pulled' | 'conflict' | 'skipped'> {
  const probe = await openDatabase() as IDBDatabase;
  let hasLegacy = false;
  try {
    const rows = await request(probe.transaction('sync_outbox').objectStore('sync_outbox').getAll()) as SyncOperation[];
    hasLegacy = rows.some((row) => row.userId === scope.userId && row.siteId === scope.siteId && row.entity === 'daily-draft' && row.status !== 'conflict' && row.status !== 'blocked' && dailyOperationDate(row) === remote.report_date);
  } finally { probe.close(); }
  const tombstones = hasLegacy ? await loadDailyTombstones(scope) : null;
  const database = await openDatabase() as IDBDatabase;
  try {
    const tx = database.transaction(['live_report_draft', 'draft_partitions', 'sync_outbox', 'sync_conflicts', 'sync_cursors'], 'readwrite');
    const draftStore = tx.objectStore('live_report_draft');
    const current = await request(draftStore.get('current')) as DailyReportV3 | undefined;
    const canMirrorCurrent = !current || isSharedDraftFor(current, scope, remote.report_date);
    const queue = await request(tx.objectStore('sync_outbox').getAll()) as SyncOperation[];
    const pending = matchingDailyOperations(queue, scope, remote.report_date);
    const pendingPatches = pending.filter((row) => row.entity === 'daily-patch');
    const pendingLegacy = pending.filter((row) => row.entity === 'daily-draft');
    let outcome: 'pulled' | 'conflict' | 'skipped' = 'skipped';
    if (pendingPatches.length) {
      let next = structuredClone(remote.payload) as unknown as Record<string, unknown>;
      for (const operation of pendingPatches) next = applyFieldMutations(next, (operation.payload as { changes: FieldMutation[] }).changes);
      if (pendingLegacy.length && tombstones) for (const operation of pendingLegacy) next = mergeLegacyDailyWorkItems(next, operation.payload as Record<string, unknown>, tombstones);
      const report = next as unknown as DailyReportV3;
      report.id = 'current'; report.shared = { userId: scope.userId, siteId: scope.siteId, cloudId: remote.id, reportDate: remote.report_date, revision: remote.revision };
      // Keep queued request identity unchanged. The RPC resolves a daily row by
      // site/date, and changing entityId after an uncertain response would
      // break its mutation-id idempotency hash.
      if (canMirrorCurrent) draftStore.put(report);
      tx.objectStore('draft_partitions').put({ id: `${scope.userId}:${scope.siteId}:${remote.report_date}`, userId: scope.userId, siteId: scope.siteId, reportDate: remote.report_date, report: structuredClone(report), updatedAt: new Date().toISOString() });
      outcome = 'pulled';
    } else if (pendingLegacy.length) {
      const now = new Date().toISOString();
      const legacy = pendingLegacy[0];
      const conflict: SyncConflict = { id: legacy.id, operationId: legacy.id, ...scope, localPayload: legacy.payload, remotePayload: remote.payload, remoteRevision: remote.revision, createdAt: now };
      tx.objectStore('sync_conflicts').put(conflict);
      for (const operation of pendingLegacy) tx.objectStore('sync_outbox').put({ ...operation, status: 'conflict', updatedAt: now });
      let recovered = structuredClone(remote.payload) as unknown as Record<string, unknown>;
      if (tombstones) for (const operation of pendingLegacy) recovered = mergeLegacyDailyWorkItems(recovered, operation.payload as Record<string, unknown>, tombstones);
      const changes = buildFieldMutations('daily', remote.payload as unknown as Record<string, unknown>, recovered);
      if (changes.length) {
        const recoveryOperation: SyncOperation = {
          id: crypto.randomUUID(), mutationId: crypto.randomUUID(), ...scope, entity: 'daily-patch', entityId: remote.id,
          baseRevision: remote.revision, payload: { reportDate: remote.report_date, changes }, protocolVersion: 2,
          status: 'pending', attempts: 0, nextAttemptAt: now, createdAt: now, updatedAt: now,
        };
        tx.objectStore('sync_outbox').put(recoveryOperation);
        const report = recovered as unknown as DailyReportV3;
        report.id = 'current'; report.shared = { userId: scope.userId, siteId: scope.siteId, cloudId: remote.id, reportDate: remote.report_date, revision: remote.revision };
        tx.objectStore('draft_partitions').put({ id: `${scope.userId}:${scope.siteId}:${remote.report_date}`, userId: scope.userId, siteId: scope.siteId, reportDate: remote.report_date, report: structuredClone(report), updatedAt: now });
        if (canMirrorCurrent) draftStore.put(report);
      }
      outcome = 'conflict';
    } else if (current && current.date === remote.report_date && !current.shared && hasDraftContent(current)) {
      const now = new Date().toISOString();
      const conflictId = `pull:${scope.siteId}:${remote.id}`;
      const conflict: SyncConflict = { id: conflictId, operationId: '', ...scope, localPayload: current, remotePayload: remote.payload, remoteRevision: remote.revision, createdAt: now };
      tx.objectStore('sync_conflicts').put(conflict);
      outcome = 'conflict';
    } else {
      const next = structuredClone(remote.payload);
      next.id = 'current'; next.shared = { userId: scope.userId, siteId: scope.siteId, cloudId: remote.id, reportDate: remote.report_date, revision: remote.revision };
      tx.objectStore('draft_partitions').put({ id: `${scope.userId}:${scope.siteId}:${remote.report_date}`, userId: scope.userId, siteId: scope.siteId, reportDate: remote.report_date, report: structuredClone(next), updatedAt: new Date().toISOString() });
      if (canMirrorCurrent) draftStore.put(next);
      outcome = 'pulled';
    }
    const cursor: SyncCursor = { id: cursorId(scope), ...scope, cursor: change.sequence, updatedAt: new Date().toISOString() };
    tx.objectStore('sync_cursors').put(cursor);
    await transactionDone(tx);
    return outcome;
  } finally { database.close(); }
}

async function applyRemoteMemoryEntry(scope: SharedScope, change: ChangeRow, remote: RemoteMemoryEntry): Promise<'pulled' | 'conflict' | 'skipped'> {
  const database = await openDatabase() as IDBDatabase;
  try {
    const storeName = memoryEntryStore(remote.kind);
    const tx = database.transaction(['memory_partitions', 'memory_entry_versions', 'sync_outbox', 'sync_conflicts', 'sync_cursors', storeName], 'readwrite');
    const queue = await request(tx.objectStore('sync_outbox').getAll()) as SyncOperation[];
    const pending = queue.find((row) => row.userId === scope.userId && row.siteId === scope.siteId && row.entity === 'memory-entry' && row.entityId === remote.id);
    const legacy = queue.find((row) => row.userId === scope.userId && row.siteId === scope.siteId && row.entity === 'memory');
    const now = new Date().toISOString();
    let outcome: 'pulled' | 'conflict' | 'skipped' = 'pulled';
    if (legacy) {
      tx.objectStore('sync_outbox').put({ ...legacy, status: 'blocked', lastError: '舊版整份記憶快照需要預覽並轉成逐筆資料。', updatedAt: now });
      outcome = 'conflict';
    } else if (pending) {
      // Let the RPC decide CAS and learning-event deduplication. It returns both
      // copies on conflict without disturbing an offline edit in the cache.
      outcome = 'skipped';
    } else {
      const store = tx.objectStore(storeName);
      const partitionStore = tx.objectStore('memory_partitions');
      const partition = await request(partitionStore.get(`${scope.userId}:${scope.siteId}`)) as MemoryPartition | undefined;
      const payload = structuredClone(partition?.payload ?? { schemaVersion: 1, stores: Object.fromEntries(SHARED_MEMORY_STORES.map((name) => [name, []])) }) as MemorySnapshotPayload;
      if (remote.kind === 'template') {
        const setting = (await request(store.get('daily_special_templates_v1')) as { id: string; templates?: Record<string, unknown>[] } | undefined) ?? { id: 'daily_special_templates_v1', templates: [] };
        setting.templates = (setting.templates ?? []).filter((row) => row.id !== remote.id);
        if (!remote.deleted_at) setting.templates.push(remote.payload);
        store.put(setting);
        payload.stores.app_settings = payload.stores.app_settings.filter((row) => (row as { id: string }).id !== setting.id);
        payload.stores.app_settings.push(setting);
      } else {
        if (remote.deleted_at) store.delete(remote.id); else store.put(remote.payload);
        payload.stores[storeName] = (payload.stores[storeName] ?? []).filter((row) => (row as { id: string }).id !== remote.id);
        if (!remote.deleted_at) payload.stores[storeName].push(remote.payload);
      }
      partitionStore.put({ id: `${scope.userId}:${scope.siteId}`, ...scope, revision: partition?.revision ?? 0, payload, payloadHash: memoryPayloadHash(payload), updatedAt: now } satisfies MemoryPartition);
      tx.objectStore('memory_entry_versions').put({ id: `${scope.siteId}:${remote.id}`, revision: remote.revision });
    }
    tx.objectStore('sync_cursors').put({ id: cursorId(scope), ...scope, cursor: change.sequence, updatedAt: now } satisfies SyncCursor);
    await transactionDone(tx);
    return outcome;
  } finally { database.close(); }
}

export async function refreshCloudMemoryLibrary(scope: SharedScope): Promise<void> {
  const cursor = await loadCursor(scope);
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await getSupabaseClient().from('memory_entries')
      .select('id,kind,parent_id,normalized_name,payload,status,usage_count,finalized_usage_count,revision,deleted_at')
      .eq('site_id', scope.siteId).order('id').range(offset, offset + 499);
    if (error) throw error;
    for (const row of data ?? []) {
      const change: ChangeRow = { sequence: cursor, entity: 'memory-entry', entity_id: row.id, operation: row.deleted_at ? 'delete' : 'upsert', revision: row.revision, changed_at: new Date().toISOString() };
      await checkRemotePayload(scope, change, row);
      await applyRemoteMemoryEntry(scope, change, row as RemoteMemoryEntry);
    }
    if (!data || data.length < 500) break;
  }
}

async function applyRemoteWater(scope: SharedScope, change: ChangeRow, remote: RemoteWaterRow): Promise<'pulled' | 'conflict'> {
  const database = await openDatabase() as IDBDatabase;
  try {
    const tx = database.transaction(['water_partitions', 'water_level_points', 'water_level_logs', 'sync_outbox', 'sync_conflicts', 'sync_cursors'], 'readwrite');
    const queueStore = tx.objectStore('sync_outbox');
    const queue = await request(queueStore.getAll()) as SyncOperation[];
    const pendingRows = queue.filter((row) => row.userId === scope.userId && row.siteId === scope.siteId && (row.entity === 'water-snapshot' || row.entity === 'water-patch')).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const pending = pendingRows[0];
    let outcome: 'pulled' | 'conflict';
    if (pending?.entity === 'water-patch') {
      let payload = structuredClone(remote.payload);
      for (const row of pendingRows.filter((item) => item.entity === 'water-patch')) payload = applyFieldMutations(payload as unknown as Record<string, unknown>, (row.payload as { changes: FieldMutation[] }).changes) as unknown as WaterSnapshotPayload;
      const now = new Date().toISOString();
      tx.objectStore('water_partitions').put({ id: `${scope.userId}:${scope.siteId}`, ...scope, revision: remote.revision, payload, payloadHash: waterPayloadHash(payload), updatedAt: now } satisfies WaterPartition);
      const points = tx.objectStore('water_level_points'); const logs = tx.objectStore('water_level_logs'); points.clear(); logs.clear();
      for (const row of payload.points) points.put(row); for (const row of payload.logs) logs.put(row);
      outcome = 'pulled';
    } else if (pending) {
      const now = new Date().toISOString();
      tx.objectStore('sync_conflicts').put({ id: pending.id, operationId: pending.id, ...scope, localPayload: pending.payload, remotePayload: remote.payload, remoteRevision: remote.revision, createdAt: now } satisfies SyncConflict);
      queueStore.put({ ...pending, status: 'conflict', updatedAt: now }); outcome = 'conflict';
    } else {
      const now = new Date().toISOString();
      tx.objectStore('water_partitions').put({ id: `${scope.userId}:${scope.siteId}`, ...scope, revision: remote.revision, payload: remote.payload, payloadHash: waterPayloadHash(remote.payload), updatedAt: now } satisfies WaterPartition);
      const points = tx.objectStore('water_level_points'); const logs = tx.objectStore('water_level_logs');
      points.clear(); logs.clear();
      for (const row of remote.payload.points) points.put(row);
      for (const row of remote.payload.logs) logs.put(row);
      outcome = 'pulled';
    }
    tx.objectStore('sync_cursors').put({ id: cursorId(scope), ...scope, cursor: change.sequence, updatedAt: new Date().toISOString() } satisfies SyncCursor);
    await transactionDone(tx); return outcome;
  } finally { database.close(); }
}

async function checkRemotePayload(scope: SharedScope, change: ChangeRow, remote: unknown): Promise<void> {
  try { assertRenderablePayload(remote); }
  catch (error) {
    const database = await openDatabase() as IDBDatabase;
    try { const tx = database.transaction('sync_recovery_backups', 'readwrite'); tx.objectStore('sync_recovery_backups').put({ id: `quarantine:${scope.userId}:${scope.siteId}:${change.sequence}`, ...scope, change, original: remote, reason: String(error), createdAt: new Date().toISOString() }); await transactionDone(tx); }
    finally { database.close(); }
    throw error;
  }
}

async function pullRemoteChanges(scope: SharedScope): Promise<{ pulled: number; dailyPulled: number; memoryPulled: number; waterPulled: number; conflicts: number }> {
  let cursor = await loadCursor(scope); let pulled = 0; let dailyPulled = 0; let memoryPulled = 0; let waterPulled = 0; let conflicts = 0;
  for (;;) {
    const { data, error } = await getSupabaseClient().rpc('pull_site_changes', { p_site_id: scope.siteId, p_cursor: cursor, p_limit: 100 });
    if (error) throw error;
    const changes = (data ?? []) as ChangeRow[];
    // Apply only the last event per document, in sequence order. A failed apply
    // cannot advance beyond an unprocessed document. Page size bounds memory.
    const latest = new Map<string, ChangeRow>();
    for (const change of changes) latest.set(`${change.entity}:${change.entity_id}`, change);
    for (const change of [...latest.values()].sort((a, b) => a.sequence - b.sequence)) {
      if (change.entity === 'daily-draft' && change.operation === 'upsert') {
        const { data: remote, error: remoteError } = await getSupabaseClient().from('daily_drafts').select('id,report_date,payload,revision').eq('id', change.entity_id).single();
        if (remoteError) throw remoteError;
        await checkRemotePayload(scope, change, remote);
        const outcome = await applyRemoteDraft(scope, change, remote as unknown as RemoteDraftRow);
        if (outcome === 'pulled') { pulled += 1; dailyPulled += 1; } else if (outcome === 'conflict') conflicts += 1;
      } else if (change.entity === 'memory-entry') {
        const { data: remote, error: remoteError } = await getSupabaseClient().from('memory_entries').select('id,kind,parent_id,normalized_name,payload,status,usage_count,finalized_usage_count,revision,deleted_at').eq('site_id', scope.siteId).eq('id', change.entity_id).single();
        if (remoteError) throw remoteError;
        await checkRemotePayload(scope, change, remote);
        const outcome = await applyRemoteMemoryEntry(scope, change, remote as unknown as RemoteMemoryEntry);
        if (outcome === 'pulled') { pulled += 1; memoryPulled += 1; } else if (outcome === 'conflict') conflicts += 1;
      } else if (change.entity === 'water-snapshot' && change.operation === 'upsert') {
        const { data: remote, error: remoteError } = await getSupabaseClient().from('water_snapshots').select('site_id,payload,revision').eq('site_id', scope.siteId).single();
        if (remoteError) throw remoteError;
        await checkRemotePayload(scope, change, remote);
        const outcome = await applyRemoteWater(scope, change, remote as unknown as RemoteWaterRow);
        if (outcome === 'pulled') { pulled += 1; waterPulled += 1; } else conflicts += 1;
      } else {
        const database = await openDatabase() as IDBDatabase;
        try { const tx = database.transaction('sync_cursors', 'readwrite'); tx.objectStore('sync_cursors').put({ id: cursorId(scope), ...scope, cursor: change.sequence, updatedAt: new Date().toISOString() } satisfies SyncCursor); await transactionDone(tx); }
        finally { database.close(); }
      }
      cursor = change.sequence;
    }
    if (changes.length < 100) break;
  }
  const database = await openDatabase() as IDBDatabase;
  try {
    const tx = database.transaction('sync_cursors', 'readwrite');
    const store = tx.objectStore('sync_cursors');
    const previous = await request(store.get(cursorId(scope))) as SyncCursor | undefined;
    const stamp = new Date().toISOString();
    store.put({ ...previous, id: cursorId(scope), ...scope, cursor, updatedAt: stamp, lastPulledAt: stamp } satisfies SyncCursor);
    await transactionDone(tx);
  } finally { database.close(); }
  return { pulled, dailyPulled, memoryPulled, waterPulled, conflicts };
}

function recordApplied(summary: SyncRunResult, operation: SyncOperation): void {
  summary.applied += 1;
  if (operation.entity === 'daily-draft' || operation.entity === 'daily-patch') summary.dailyApplied += 1;
  else if (operation.entity === 'memory' || operation.entity === 'memory-entry') summary.memoryApplied += 1;
  else if (operation.entity === 'water-snapshot' || operation.entity === 'water-patch') summary.waterApplied += 1;
}

async function runSyncOnceUnlocked(scope: SharedScope, manual: boolean): Promise<SyncRunResult> {
  const summary: SyncRunResult = { applied: 0, pulled: 0, dailyApplied: 0, dailyPulled: 0, memoryApplied: 0, memoryPulled: 0, waterApplied: 0, waterPulled: 0, conflicts: 0, failed: 0 };
  try { const pulled = await pullRemoteChanges(scope); summary.pulled += pulled.pulled; summary.dailyPulled += pulled.dailyPulled; summary.memoryPulled += pulled.memoryPulled; summary.waterPulled += pulled.waterPulled; summary.conflicts += pulled.conflicts; }
  catch (error) { summary.failed += 1; summary.pullError = error instanceof Error ? error.message : String(error); return summary; }
  // Adopt server rows for older clients that already recorded a natural-key
  // 23505. Every removal is backed up in the same IndexedDB transaction.
  const beforeRecovery = await listAllOperations(scope);
  for (const operation of beforeRecovery.filter((row) => row.entity === 'memory-entry' && row.status === 'blocked' && row.lastErrorCode === '23505')) {
    try {
      if (await recoverDuplicateMemoryOperation(scope, operation)) recordApplied(summary, operation);
    } catch { summary.failed += 1; }
  }
  // Reconcile the cloud document before sending local field changes.
  const unresolvedMemory = new Set((await listAllOperations(scope)).filter((row) => row.entity === 'memory-entry').map((row) => row.entityId));
  for (const captured of await listReadyOperations(scope, new Date(), manual)) {
    const operation = await markOperationSending(captured, unresolvedMemory, manual);
    if (!operation) continue;
    try {
      const result = await pushOperation(operation);
      if (!result || typeof result.entity_id !== 'string' || !Number.isSafeInteger(result.revision) || result.revision < 0) throw new Error('同步回應格式異常；保留本機操作。');
      if (result.status === 'conflict' || result.duplicate_of_status === 'conflict' || (result.status === 'duplicate' && Object.prototype.hasOwnProperty.call(result, 'remote_payload') && !(operation.entity === 'memory-entry' && result.entity_id !== operation.entityId))) { await preserveConflict(operation, result); summary.conflicts += 1; }
      else {
        if (result.status !== 'applied' && result.status !== 'duplicate') throw new Error('未知同步結果；保留本機操作。');
        const identityChanged = operation.entity === 'memory-entry' && result.entity_id !== operation.entityId;
        // Keep the old parent ID unresolved for this pass when the server
        // adopts a different ID. adoptCloudMemoryEntry rewrites children in
        // IndexedDB; the already captured ready list must wait for next pass.
        if (operation.entity === 'memory-entry' && (result.status === 'duplicate' || result.entity_id !== operation.entityId)) {
          const { data: remote, error } = await getSupabaseClient().from('memory_entries')
            .select('id,kind,parent_id,normalized_name,payload,status,usage_count,finalized_usage_count,revision,deleted_at')
            .eq('site_id', scope.siteId).eq('id', result.entity_id).single();
          if (error) throw error;
          await checkRemotePayload(scope, { sequence: result.sequence ?? 0, entity: 'memory-entry', entity_id: result.entity_id, operation: 'upsert', revision: result.revision, changed_at: new Date().toISOString() }, remote);
          await adoptCloudMemoryEntry(scope, operation.entityId, remote as RemoteMemoryEntry, operation, result.revision);
        } else await acceptMutation(operation, result);
        // Do not acknowledge until the server identity has been fetched and
        // adopted. A failed read preserves the original idempotent request.
        recordApplied(summary, operation);
        if (operation.entity === 'memory-entry' && !identityChanged) unresolvedMemory.delete(operation.entityId);
      }
    } catch (error) {
      const duplicate = operation.entity === 'memory-entry' && (error as { code?: unknown })?.code === '23505';
      try {
        if (duplicate && await recoverDuplicateMemoryOperation(scope, { ...operation, lastErrorCode: '23505' })) {
          recordApplied(summary, operation);
          unresolvedMemory.delete(operation.entityId);
          continue;
        }
      } catch { /* Keep the original operation below when reconciliation fails. */ }
      await markOperationFailed(operation, error); summary.failed += 1;
    }
  }
  if (summary.applied) {
    try { const pulled = await pullRemoteChanges(scope); summary.pulled += pulled.pulled; summary.dailyPulled += pulled.dailyPulled; summary.memoryPulled += pulled.memoryPulled; summary.waterPulled += pulled.waterPulled; summary.conflicts += pulled.conflicts; }
    catch (error) { summary.failed += 1; summary.pullError = error instanceof Error ? error.message : String(error); }
  }
  return summary;
}

export async function runSyncOnce(scope: SharedScope, manual = true, persistPartition?: () => Promise<void>): Promise<SyncRunResult> {
  return withWorkspaceLock(async () => {
    const active = await loadActiveSharedScope();
    if (!active || active.userId !== scope.userId || active.siteId !== scope.siteId) throw new Error('工地已切換，取消舊工地同步。');
    await persistPartition?.();
    return runSyncOnceUnlocked(scope, manual);
  });
}

/** 讀齊此工地的雲端現況。任何一步失敗都直接丟出，呼叫端此時尚未更動本機。 */
async function readCloudSite(scope: SharedScope) {
  const client = getSupabaseClient();
  // 非成員查詢多半只回空陣列；先確認看得到工地，避免把本機換成空的。
  const site = await client.from('sites').select('id').eq('id', scope.siteId).single();
  if (site.error) throw site.error;
  // 游標要在讀文件前取得：期間的新變更下次同步會再拉一次。
  const latest = await client.from('site_changes').select('sequence').eq('site_id', scope.siteId).order('sequence', { ascending: false }).limit(1);
  if (latest.error) throw latest.error;
  const cursor = Number(latest.data?.[0]?.sequence ?? 0);
  const drafts: RemoteDraftRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from('daily_drafts').select('id,report_date,payload,revision').eq('site_id', scope.siteId).order('id').range(offset, offset + 499);
    if (error) throw error;
    drafts.push(...(data ?? []) as unknown as RemoteDraftRow[]);
    if (!data || data.length < 500) break;
  }
  const water = await client.from('water_snapshots').select('site_id,payload,revision').eq('site_id', scope.siteId).maybeSingle();
  if (water.error) throw water.error;
  const memory = await readRemoteMemory(scope.siteId);
  for (const row of [...drafts, ...memory, ...(water.data ? [water.data] : [])]) {
    await checkRemotePayload(scope, { sequence: cursor, entity: 'cloud-reset', entity_id: scope.siteId, operation: 'upsert', revision: 0, changed_at: new Date().toISOString() }, row);
  }
  return { cursor, drafts, water: water.data as unknown as RemoteWaterRow | null, memory };
}

/**
 * 使用者自救：此工地的本機快取與待送操作全部備份後，改用雲端版本（ADR-025）。
 * 呼叫端須持有工作區鎖（switchActiveDataPartition）。定稿、本機模式與其他工地資料不動。
 */
export async function resetSiteFromCloud(scope: SharedScope): Promise<Record<string, unknown>> {
  const active = await loadActiveSharedScope();
  if (!active || active.userId !== scope.userId || active.siteId !== scope.siteId) throw new Error('工地已切換，已取消重抓。');
  let cloud: Awaited<ReturnType<typeof readCloudSite>>;
  try { cloud = await readCloudSite(scope); }
  catch (error) { throw new Error(`讀取雲端資料失敗，本機資料未變更：${(error as { message?: string })?.message ?? String(error)}`); }
  const id = cursorId(scope);
  const stores = ['sync_outbox', 'sync_conflicts', 'sync_recovery_backups', 'sync_cursors', 'live_report_draft', 'draft_partitions',
    'water_partitions', 'water_level_points', 'water_level_logs', 'memory_partitions', 'memory_entry_versions', ...SHARED_MEMORY_STORES];
  return withTransaction(stores, async (tx: IDBTransaction) => {
    const mine = async <T>(name: string): Promise<T[]> => (await request(tx.objectStore(name).getAll()) as Array<T & { userId?: string; siteId?: string }>)
      .filter((row) => row.userId === scope.userId && row.siteId === scope.siteId);
    const [operations, conflicts, drafts] = await Promise.all([mine<SyncOperation>('sync_outbox'), mine<SyncConflict>('sync_conflicts'), mine<{ id: string }>('draft_partitions')]);
    const current = await request(tx.objectStore('live_report_draft').get('current')) as DailyReportV3 | undefined;
    const ownsCurrent = current?.shared?.userId === scope.userId && current.shared.siteId === scope.siteId;
    const water = await request(tx.objectStore('water_partitions').get(id)) as WaterPartition | undefined;
    const memory = await request(tx.objectStore('memory_partitions').get(id)) as MemoryPartition | undefined;
    const now = new Date().toISOString();
    const backup = { id: `cloud-reset:${id}:${now}`, ...scope, createdAt: now, operations, conflicts, drafts,
      currentDraft: ownsCurrent ? current : null, water: water ?? null, memory: memory ?? null };
    tx.objectStore('sync_recovery_backups').put(backup);
    for (const row of operations) tx.objectStore('sync_outbox').delete(row.id);
    for (const row of conflicts) tx.objectStore('sync_conflicts').delete(row.id);

    for (const row of drafts) tx.objectStore('draft_partitions').delete(row.id);
    if (ownsCurrent) tx.objectStore('live_report_draft').delete('current');
    for (const row of cloud.drafts) {
      const report = structuredClone(row.payload);
      report.id = 'current'; report.shared = { ...scope, cloudId: row.id, reportDate: row.report_date, revision: row.revision };
      tx.objectStore('draft_partitions').put({ id: `${id}:${row.report_date}`, ...scope, reportDate: row.report_date, report, updatedAt: now });
      if (ownsCurrent && current.date === row.report_date) tx.objectStore('live_report_draft').put(report);
    }

    const waterPayload: WaterSnapshotPayload = cloud.water?.payload ?? { schemaVersion: 1, points: [], logs: [] };
    tx.objectStore('water_partitions').put({ id, ...scope, revision: cloud.water?.revision ?? 0, payload: waterPayload, payloadHash: waterPayloadHash(waterPayload), updatedAt: now } satisfies WaterPartition);
    const points = tx.objectStore('water_level_points'); const logs = tx.objectStore('water_level_logs'); points.clear(); logs.clear();
    for (const row of waterPayload.points) points.put(row); for (const row of waterPayload.logs) logs.put(row);

    const payload = emptyMemoryPayload();
    // app_settings 另含不上雲的設定，只清掉由雲端記憶組成的範本清單。
    payload.stores.app_settings = ((memory?.payload.stores.app_settings ?? []) as Array<{ id: string }>)
      .map((row) => row.id === 'daily_special_templates_v1' ? { ...row, templates: [] } : row);
    for (const row of cloud.memory) if (!row.deleted_at) putMemoryEntry(payload, row as unknown as MemoryEntryPayload);
    tx.objectStore('memory_partitions').put({ id, ...scope, revision: memory?.revision ?? 0, payload, payloadHash: memoryPayloadHash(payload), updatedAt: now } satisfies MemoryPartition);
    for (const name of SHARED_MEMORY_STORES) {
      const store = tx.objectStore(name); store.clear(); for (const row of payload.stores[name] ?? []) store.put(row);
    }
    const versions = tx.objectStore('memory_entry_versions');
    for (const row of await request(versions.getAll()) as Array<{ id: string }>) if (row.id.startsWith(`${scope.siteId}:`)) versions.delete(row.id);
    for (const row of cloud.memory) versions.put({ id: `${scope.siteId}:${row.id}`, revision: row.revision });

    tx.objectStore('sync_cursors').put({ id, ...scope, cursor: cloud.cursor, updatedAt: now, lastPulledAt: now } satisfies SyncCursor);
    return backup;
  });
}
