import { request, withTransaction } from './db.js';
import { loadActiveSharedScope } from '../sync/context';
import { buildSyncOperation } from '../sync/outbox';
import type { SharedScope } from '../domain/shared';
import { buildFieldMutations } from '../sync/field-mutations';

export interface WaterSnapshotPayload { schemaVersion: 1; points: unknown[]; logs: unknown[]; }
export interface WaterPartition extends SharedScope { id: string; revision: number; payload: WaterSnapshotPayload; payloadHash: string; updatedAt: string; }

const partitionId = (scope: SharedScope | null): string => scope ? `${scope.userId}:${scope.siteId}` : 'local';
export const waterPayloadHash = (payload: WaterSnapshotPayload): string => JSON.stringify(payload);

const waterStores = ['water_level_points', 'water_level_logs', 'water_partitions'];

async function capture(tx: IDBTransaction): Promise<WaterSnapshotPayload> {
  const [points, logs] = await Promise.all([
    request(tx.objectStore('water_level_points').getAll()),
    request(tx.objectStore('water_level_logs').getAll()),
  ]);
  return { schemaVersion: 1, points, logs };
}

function replaceWater(tx: IDBTransaction, payload?: WaterSnapshotPayload): void {
  for (const [name, rows] of [['water_level_points', payload?.points], ['water_level_logs', payload?.logs]] as const) {
    const store = tx.objectStore(name);
    store.clear();
    for (const row of rows ?? []) store.put(row);
  }
}

// Read the live rows and their baseline under the same lock. A concurrent edit cannot
// land between capture and comparison and turn an older snapshot into a deletion.
async function saveWater<T>(mutate?: (payload: WaterSnapshotPayload) => T) {
  const scope = await loadActiveSharedScope();
  const id = partitionId(scope);
  return withTransaction(scope ? [...waterStores, 'sync_outbox'] : waterStores, async (tx: IDBTransaction) => {
    const partitions = tx.objectStore('water_partitions');
    const [payload, existing] = await Promise.all([
      capture(tx), request(partitions.get(id)) as Promise<WaterPartition | undefined>,
    ]);
    const result = mutate?.(payload);
    const payloadHash = waterPayloadHash(payload);
    if (existing?.payloadHash === payloadHash && !mutate) return { result, changed: false };
    if (mutate) replaceWater(tx, payload);
    const revision = existing?.revision ?? 0;
    partitions.put({ id, userId: scope?.userId ?? '', siteId: scope?.siteId ?? '', revision,
      payload, payloadHash, updatedAt: new Date().toISOString() } satisfies WaterPartition);
    if (scope && (existing || payload.points.length || payload.logs.length)) {
      const changes = buildFieldMutations('water', existing?.payload as unknown as Record<string, unknown> | undefined, payload as unknown as Record<string, unknown>);
      if (changes.length) tx.objectStore('sync_outbox').put(buildSyncOperation({
        ...scope, entity: 'water-patch', entityId: scope.siteId, baseRevision: revision, payload: { changes },
      }));
    }
    return { result, changed: true };
  });
}

export async function commitActiveWaterPartition<T>(mutate: (payload: WaterSnapshotPayload) => T): Promise<T> {
  return (await saveWater(mutate)).result as T;
}

export async function persistActiveWaterPartition(): Promise<boolean> {
  return (await saveWater()).changed;
}

export async function restoreActiveWaterPartition(): Promise<void> {
  const scope = await loadActiveSharedScope();
  await withTransaction(waterStores, async (tx: IDBTransaction) => {
    const id = partitionId(scope);
    const partitions = tx.objectStore('water_partitions');
    const partition = await request(partitions.get(id)) as WaterPartition | undefined;
    if (!partition && !scope) {
      const payload = await capture(tx);
      partitions.put({ id, userId: '', siteId: '', revision: 0, payload, payloadHash: waterPayloadHash(payload), updatedAt: new Date().toISOString() } satisfies WaterPartition);
      return;
    }
    replaceWater(tx, partition?.payload);
  });
}
