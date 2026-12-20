import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { get, list, put } from '../../src/data/db.js';
import { buildSyncOperation, discardBlockedOperations, retryBlockedOperations } from '../../src/sync/outbox';

const scope = { userId: 'u1', siteId: 's1' };
const registrations = (date: string) => [{ id: 'g1', safetyRoles: [{ id: 'r1', registrations: [{ id: 'x', date, count: '2' }] }] }];
const blocked = (changes: unknown[]) => ({ ...buildSyncOperation({ ...scope, entity: 'daily-patch', entityId: 'd1', baseRevision: 0, payload: { reportDate: '2026-12-20', changes } }), status: 'blocked' as const, lastErrorCode: '22023' });

describe('使用者自行處理已停止的同步操作', () => {
  it('重送時用本機目前的值，不讓舊值蓋掉之後的修改，並備份原操作', async () => {
    const stale = blocked([{ op: 'set', collection: 'safetyRoles', parentId: 'g1', id: 'r1', field: 'registrations', value: registrations('')[0].safetyRoles[0].registrations }]);
    const other = { ...blocked([]), id: 'other-site', siteId: 's2' };
    await put('sync_outbox', stale); await put('sync_outbox', other);
    await put('draft_partitions', { id: 'u1:s1:2026-12-20', ...scope, reportDate: '2026-12-20', report: { date: '2026-12-20', safetyCards: registrations('2027-01-15') } });
    expect(await retryBlockedOperations(scope)).toBe(1);
    const row = await get('sync_outbox', stale.id) as typeof stale;
    expect(row.status).toBe('pending');
    expect(row.mutationId).not.toBe(stale.mutationId);
    expect((row.payload as any).changes[0].value[0].date).toBe('2027-01-15');
    expect(((await get('sync_outbox', 'other-site')) as typeof other).status).toBe('blocked');
    expect(await list('sync_recovery_backups')).toHaveLength(1);
  });

  it('捨棄只移除本工地停住的操作，原內容保留於備份', async () => {
    const row = blocked([]);
    await put('sync_outbox', row);
    expect(await discardBlockedOperations(scope)).toBe(1);
    expect(await get('sync_outbox', row.id)).toBeUndefined();
    expect(await get('sync_recovery_backups', `blocked-discard:${row.id}`)).toMatchObject({ operation: { id: row.id } });
    expect(await get('sync_outbox', 'other-site')).toBeDefined();
  });
});
