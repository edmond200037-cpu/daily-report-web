import { request, openDatabase, transactionDone, withTransaction } from './db.js';
import { loadActiveSharedScope } from '../sync/context';
import { buildSyncOperation } from '../sync/outbox';
import type { SharedScope } from '../domain/shared';
import type { SyncOperation } from '../sync/types';
import { changedMemoryEntries, memoryIdentity, type MemoryEntryPayload } from '../sync/memory-entries';

export const SHARED_MEMORY_STORES = ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'trade_job_titles', 'location_memories', 'material_types', 'material_memory_items', 'app_settings'] as const;
export interface MemorySnapshotPayload { schemaVersion: 1; stores: Record<string, unknown[]>; }
export interface MemoryPartition { id: string; userId: string | null; siteId: string | null; revision: number; payload: MemorySnapshotPayload; payloadHash: string; updatedAt: string; }

const partitionId = (scope: SharedScope | null): string => scope ? `${scope.userId}:${scope.siteId}` : 'local';
export const memoryPayloadHash = (payload: MemorySnapshotPayload): string => JSON.stringify(payload);
export const emptyMemoryPayload = (): MemorySnapshotPayload => ({ schemaVersion: 1, stores: Object.fromEntries(SHARED_MEMORY_STORES.map((name) => [name, []])) });

async function capture(tx: IDBTransaction): Promise<MemorySnapshotPayload> {
  const rows = await Promise.all(SHARED_MEMORY_STORES.map((name) => request(tx.objectStore(name).getAll()) as Promise<unknown[]>));
  const stores = Object.fromEntries(SHARED_MEMORY_STORES.map((name, index) => [name, rows[index]]));
  return { schemaVersion: 1, stores };
}

export async function persistActiveMemoryPartition(): Promise<boolean> {
  const scope = await loadActiveSharedScope();
  const stores = [...SHARED_MEMORY_STORES, 'memory_partitions'];
  if (scope) stores.push('sync_outbox', 'memory_entry_versions');
  const changed = await withTransaction(stores, async (tx: IDBTransaction) => {
    const payload = await capture(tx); const hash = memoryPayloadHash(payload); const id = partitionId(scope);
    const existing = await request(tx.objectStore('memory_partitions').get(id)) as MemoryPartition | undefined;
    if (existing?.payloadHash === hash) return false;
    const now = new Date().toISOString();
    const partition: MemoryPartition = { id, userId: scope?.userId ?? null, siteId: scope?.siteId ?? null, revision: existing?.revision ?? 0, payload, payloadHash: hash, updatedAt: now };
    tx.objectStore('memory_partitions').put(partition);
    if (scope) {
      const queue = tx.objectStore('sync_outbox'); const queued = await request(queue.getAll()) as SyncOperation[];
      const versions = tx.objectStore('memory_entry_versions');
      // A newly selected site starts empty. Existing cached partitions are the
      // baseline; local-only memories must go through explicit import.
      for (const entry of changedMemoryEntries(existing?.payload ?? emptyMemoryPayload(), payload)) {
        const old = queued.find((row) => row.userId === scope.userId && row.siteId === scope.siteId && row.entity === 'memory-entry' && row.entityId === entry.id && row.status === 'pending' && row.attempts === 0 && !(row.payload as MemoryEntryPayload).learning_key);
        if (old) queue.delete(old.id);
        const version = await request(versions.get(`${scope.siteId}:${entry.id}`)) as { revision: number } | undefined;
        const operation = buildSyncOperation({ ...scope, entity: 'memory-entry', entityId: entry.id, baseRevision: version?.revision ?? 0,
          payload: entry });
        if (entry.parent_id) operation.dependsOnEntityIds = [entry.parent_id];
        queue.put(operation);
      }
    }
    return true;
  });
  if (scope && changed) window.dispatchEvent(new Event('memory-outbox-changed'));
  return changed;
}

export async function readLocalMemoryImportSource(): Promise<MemorySnapshotPayload | null> {
  const database = await openDatabase() as IDBDatabase;
  try {
    const row = await request(database.transaction('memory_partitions').objectStore('memory_partitions').get('local')) as MemoryPartition | undefined;
    return row?.payload ?? null;
  } finally { database.close(); }
}

export async function queueMemoryImport(scope: SharedScope, entries: MemoryEntryPayload[], retireLegacySnapshot = false): Promise<void> {
  const database = await openDatabase() as IDBDatabase;
  try {
    const tx = database.transaction(['sync_outbox', 'sync_recovery_backups', 'memory_partitions', ...SHARED_MEMORY_STORES], 'readwrite');
    const queue = tx.objectStore('sync_outbox');
    const existingOperations = await request(queue.getAll()) as SyncOperation[];
    if (retireLegacySnapshot) {
      const old = existingOperations.filter((row) => row.userId === scope.userId && row.siteId === scope.siteId && row.entity === 'memory');
      for (const operation of old) {
        tx.objectStore('sync_recovery_backups').put({ id: `memory-legacy:${operation.id}`, ...scope, operation, createdAt: new Date().toISOString() });
        queue.delete(operation.id);
      }
    }
    const partition = await request(tx.objectStore('memory_partitions').get(partitionId(scope))) as MemoryPartition | undefined;
    const payload = structuredClone(partition?.payload ?? emptyMemoryPayload());
    const pendingIdentities = new Set(existingOperations
      .filter((row) => row.userId === scope.userId && row.siteId === scope.siteId && row.entity === 'memory-entry')
      .map((row) => memoryIdentity(row.payload as MemoryEntryPayload)));
    const ordered = [...entries].sort((a, b) => Number(Boolean(a.parent_id)) - Number(Boolean(b.parent_id)));
    for (const entry of ordered) {
      const identity = memoryIdentity(entry);
      if (pendingIdentities.has(identity)) continue;
      pendingIdentities.add(identity);
      if (entry.kind === 'template') {
        const setting = payload.stores.app_settings.find((row) => (row as { id: string }).id === 'daily_special_templates_v1') as { id: string; templates: unknown[] } | undefined;
        if (setting) { setting.templates = setting.templates.filter((row) => (row as { id: string }).id !== entry.id); setting.templates.push(entry.payload); }
        else payload.stores.app_settings.push({ id: 'daily_special_templates_v1', templates: [entry.payload] });
      } else {
        const store = ({ site: 'sites', trade: 'trade_types', vendor: 'trade_vendors', task: 'trade_tasks', 'job-title': 'trade_job_titles', location: 'location_memories', 'material-type': 'material_types', 'material-item': 'material_memory_items' } as const)[entry.kind];
        payload.stores[store] ??= []; payload.stores[store] = payload.stores[store].filter((row) => (row as { id: string }).id !== entry.id);
        payload.stores[store].push(entry.payload);
      }
      const { base_revision, ...payloadEntry } = entry;
      const operation = buildSyncOperation({ ...scope, entity: 'memory-entry', entityId: entry.id, baseRevision: base_revision ?? 0, payload: payloadEntry });
      if (entry.parent_id) operation.dependsOnEntityIds = [entry.parent_id];
      queue.put(operation);
    }
    tx.objectStore('memory_partitions').put({ id: partitionId(scope), ...scope, revision: partition?.revision ?? 0, payload, payloadHash: memoryPayloadHash(payload), updatedAt: new Date().toISOString() } satisfies MemoryPartition);
    for (const name of SHARED_MEMORY_STORES) {
      const store = tx.objectStore(name); store.clear();
      for (const row of payload.stores[name] ?? []) store.put(row);
    }
    await transactionDone(tx);
    window.dispatchEvent(new Event('memory-outbox-changed'));
  } finally { database.close(); }
}

export async function restoreActiveMemoryPartition(): Promise<void> {
  const scope = await loadActiveSharedScope();
  await withTransaction([...SHARED_MEMORY_STORES, 'memory_partitions'], async (tx: IDBTransaction) => {
    const partition = await request(tx.objectStore('memory_partitions').get(partitionId(scope))) as MemoryPartition | undefined;
    if (!partition && !scope) {
      const payload = await capture(tx);
      tx.objectStore('memory_partitions').put({ id: 'local', userId: null, siteId: null, revision: 0, payload, payloadHash: memoryPayloadHash(payload), updatedAt: new Date().toISOString() } satisfies MemoryPartition);
      return;
    }
    for (const name of SHARED_MEMORY_STORES) {
      const store = tx.objectStore(name); store.clear();
      for (const row of partition?.payload.stores[name] ?? []) store.put(row);
    }
  });
}
