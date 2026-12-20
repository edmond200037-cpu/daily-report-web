import { list, put, remove, request, withTransaction } from '../data/db.js';
import { sharedScopeKey, type SharedScope } from '../domain/shared';
import { canRetryAt, retryDelayMs, type SyncEntity, type SyncOperation } from './types';
import { classifySyncError } from './error-diagnostics';
import { missingRpcOperation, operationRpc } from './contract';
import { checkSyncCapabilities } from './health';
import { refreshFieldMutations, type FieldMutation } from './field-mutations';
import type { DailyReportV3 } from '../domain/daily';

interface EnqueueInput extends SharedScope { entity: SyncEntity; entityId: string; baseRevision: number; payload: unknown; }

export function buildSyncOperation(input: EnqueueInput): SyncOperation {
  const now = new Date().toISOString();
  return { ...input, id: crypto.randomUUID(), mutationId: crypto.randomUUID(), protocolVersion: input.entity.endsWith('-patch') ? 2 : 1, status: 'pending', attempts: 0, nextAttemptAt: now, createdAt: now, updatedAt: now };
}

export async function enqueueSyncOperation(input: EnqueueInput): Promise<SyncOperation> {
  const operation = buildSyncOperation(input);
  await put('sync_outbox', operation);
  return operation;
}

function ready(row: SyncOperation, now: Date, manual: boolean): boolean {
  return canRetryAt(row, now) || (manual && (row.status === 'failed' || row.status === 'pending'));
}

export async function listReadyOperations(scope: SharedScope, now = new Date(), manual = false): Promise<SyncOperation[]> {
  const key = sharedScopeKey(scope);
  const memoryRank = (row: SyncOperation): number => {
    if (row.entity !== 'memory-entry') return 0;
    const kind = (row.payload as { kind?: string })?.kind;
    return kind === 'vendor' || kind === 'task' || kind === 'job-title' || kind === 'material-item' ? 2 : 1;
  };
  return (await list('sync_outbox') as SyncOperation[])
    .filter((row) => sharedScopeKey(row) === key && ready(row, now, manual))
    .sort((a, b) => memoryRank(a) - memoryRank(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export async function countOperations(scope: SharedScope): Promise<number> {
  const key = sharedScopeKey(scope);
  return (await list('sync_outbox') as SyncOperation[]).filter((row) => sharedScopeKey(row) === key).length;
}

/** The account header and queue detail must read the exact same all-status set. */
export async function listAllOperations(scope: SharedScope): Promise<SyncOperation[]> {
  const key = sharedScopeKey(scope);
  return (await list('sync_outbox') as SyncOperation[])
    .filter((row) => sharedScopeKey(row) === key)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export const dailyOperationDate = (operation: SyncOperation): string | undefined => operation.entity === 'daily-patch'
  ? (operation.payload as { reportDate?: string } | undefined)?.reportDate
  : operation.entity === 'daily-draft'
    ? (operation.payload as { date?: string } | undefined)?.date
    : undefined;

export async function listSyncDiagnostics(scope: SharedScope): Promise<SyncOperation[]> {
  const key = sharedScopeKey(scope);
  return (await list('sync_outbox') as SyncOperation[])
    .filter((row) => sharedScopeKey(row) === key && (row.status === 'failed' || row.status === 'conflict' || row.status === 'blocked'))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Re-queues only operations blocked because PostgREST did not know a newly deployed RPC. */
export async function retryMissingRpcOperations(scope: SharedScope, options: { readOnly?: boolean } = {}): Promise<number> {
  // Viewers receive no write capabilities, so skip the capability RPC and explain instead of reporting a missing function.
  if (options.readOnly) throw new Error('檢視者無法重送同步操作；請由編輯者或管理員處理。');
  const key = sharedScopeKey(scope); const rows = await list('sync_outbox') as SyncOperation[]; const now = new Date().toISOString(); let retried = 0;
  const candidates = rows.filter((row) => sharedScopeKey(row) === key && missingRpcOperation(row));
  if (!candidates.length) return 0;
  const capabilities = await checkSyncCapabilities(scope);
  for (const row of rows) {
    if (sharedScopeKey(row) !== key || !missingRpcOperation(row) || !capabilities.has(operationRpc(row) ?? '')) continue;
    await put('sync_outbox', { ...row, status: 'pending', retryable: true, lastError: undefined, lastErrorCode: undefined, lastErrorHint: undefined, nextAttemptAt: now, updatedAt: now }); retried += 1;
  }
  if (!retried) throw new Error('雲端仍缺少這批操作需要的同步函式；原資料與錯誤紀錄已保留。');
  return retried;
}

// 舊版整份記憶快照另由管理員的匯入流程處理，不在此重送或捨棄。
const stuck = (row: SyncOperation, scope: SharedScope): boolean => sharedScopeKey(row) === sharedScopeKey(scope) && row.status === 'blocked' && row.entity !== 'memory';

/** 使用者手動重送已停止的操作；原操作先備份。呼叫端須先拉回雲端最新資料。 */
export async function retryBlockedOperations(scope: SharedScope): Promise<number> {
  return withTransaction(['sync_outbox', 'sync_recovery_backups', 'live_report_draft', 'draft_partitions', 'water_partitions'], async (tx) => {
    const queue = tx.objectStore('sync_outbox'); const now = new Date().toISOString();
    const rows = (await request(queue.getAll()) as SyncOperation[]).filter((row) => stuck(row, scope));
    for (const row of rows) {
      tx.objectStore('sync_recovery_backups').put({ id: `blocked-retry:${row.id}:${now}`, ...scope, operation: row, createdAt: now });
      let { payload, mutationId } = row;
      if (row.entity === 'daily-patch' || row.entity === 'water-patch') {
        const patch = payload as { reportDate?: string; changes: FieldMutation[] };
        let local: unknown;
        if (row.entity === 'daily-patch') {
          const current = await request(tx.objectStore('live_report_draft').get('current')) as DailyReportV3 | undefined;
          local = current?.shared?.userId === scope.userId && current.shared.siteId === scope.siteId && current.date === patch.reportDate ? current
            : (await request(tx.objectStore('draft_partitions').get(`${scope.userId}:${scope.siteId}:${patch.reportDate}`)) as { report: DailyReportV3 } | undefined)?.report;
        } else local = (await request(tx.objectStore('water_partitions').get(`${scope.userId}:${scope.siteId}`)) as { payload: unknown } | undefined)?.payload;
        if (local) {
          const changes = refreshFieldMutations(local as Record<string, unknown>, patch.changes);
          // 內容改變就換識別，避免與雲端已記錄的同一 mutation 雜湊不符。
          if (JSON.stringify(changes) !== JSON.stringify(patch.changes)) { payload = { ...patch, changes }; mutationId = crypto.randomUUID(); }
        }
      }
      queue.put({ ...row, payload, mutationId, status: 'pending', retryable: true, lastError: undefined, lastErrorCode: undefined, lastErrorHint: undefined, nextAttemptAt: now, updatedAt: now });
    }
    return rows.length;
  });
}

/** 放棄送出已停止的操作：原操作移入永久備份，不動本機與雲端資料。 */
export async function discardBlockedOperations(scope: SharedScope): Promise<number> {
  return withTransaction(['sync_outbox', 'sync_recovery_backups'], async (tx) => {
    const queue = tx.objectStore('sync_outbox'); const now = new Date().toISOString();
    const rows = (await request(queue.getAll()) as SyncOperation[]).filter((row) => stuck(row, scope));
    for (const row of rows) {
      tx.objectStore('sync_recovery_backups').put({ id: `blocked-discard:${row.id}`, ...scope, operation: row, createdAt: now });
      queue.delete(row.id);
    }
    return rows.length;
  });
}

// Re-read by key: an edit may have superseded the candidate after the ready list was built.
// Read and claim in one transaction so a deleted operation can never be reinserted here.
export async function markOperationSending(candidate: SyncOperation, unresolved: ReadonlySet<string>, manual: boolean): Promise<SyncOperation | undefined> {
  return withTransaction(['sync_outbox'], async (tx) => {
    const queue = tx.objectStore('sync_outbox');
    const row = await request(queue.get(candidate.id)) as SyncOperation | undefined;
    const now = new Date();
    if (!row || sharedScopeKey(row) !== sharedScopeKey(candidate) || row.mutationId !== candidate.mutationId
      || row.entity === 'memory' || !ready(row, now, manual)
      || row.dependsOnEntityIds?.some((id) => unresolved.has(id))) return;
    const next: SyncOperation = { ...row, status: 'sending', updatedAt: now.toISOString() };
    queue.put(next);
    return next;
  });
}

export async function markOperationFailed(operation: SyncOperation, error?: unknown): Promise<SyncOperation> {
  const diagnostic = classifySyncError(error); const attempts = operation.attempts + 1;
  const now = new Date();
  const next: SyncOperation = { ...operation, status: diagnostic.retryable ? 'failed' : 'blocked', attempts, lastError: diagnostic.message, lastErrorCode: diagnostic.code, lastErrorHint: diagnostic.hint ?? diagnostic.guidance, retryable: diagnostic.retryable, nextAttemptAt: diagnostic.retryable ? new Date(now.valueOf() + retryDelayMs(attempts)).toISOString() : now.toISOString(), updatedAt: now.toISOString() };
  await put('sync_outbox', next);
  return next;
}

export async function acknowledgeOperation(id: string): Promise<void> { await remove('sync_outbox', id); }
