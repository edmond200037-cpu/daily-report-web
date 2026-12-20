// 第一期合約介面（子代理 B 實作；子代理 D 只呼叫）。見 docs/plans/phase1-safety-card-contract.md §6。
// 資料都在目前帳號／工地的記憶分區內（store 隨 restoreActiveMemoryPartition 切換）。
import { request, withTransaction } from './db.js';
import { persistActiveMemoryPartition } from './memory-partition';

const COURSE_DATES_ID = 'safety-course-dates';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const read = async <T>(store: string, run: (tx: IDBTransaction) => Promise<T>): Promise<T> => {
  // withTransaction opens readwrite; reads here are tiny and keep one code path.
  return withTransaction([store], run) as Promise<T>;
};

/** 該工種已確認的職稱（候選不列入建議）。 */
export async function loadJobTitleSuggestions(tradeTypeId: string | null): Promise<string[]> {
  if (!tradeTypeId) return [];
  const rows = await read('trade_job_titles', (tx) => request(tx.objectStore('trade_job_titles').getAll()) as Promise<Array<{ name: string; tradeTypeId?: string; status?: string; usageCount?: number }>>);
  return rows.filter((row) => row.tradeTypeId === tradeTypeId && (row.status ?? 'confirmed') === 'confirmed')
    .sort((a, b) => (b.usageCount ?? 0) - (a.usageCount ?? 0) || a.name.localeCompare(b.name)).map((row) => row.name);
}

/** 該工種記住的課程日期（YYYY-MM-DD），只回傳 >= today 者，由早到晚。舊版全工地共用的 `dates` 保留但不再讀取。 */
export async function loadSafetyCourseDates(today: string, trade: string): Promise<string[]> {
  const row = await read('app_settings', (tx) => request(tx.objectStore('app_settings').get(COURSE_DATES_ID)) as Promise<{ byTrade?: Record<string, string[]> } | undefined>);
  return (row?.byTrade?.[trade.trim()] ?? []).filter((date) => DATE.test(date) && date >= today).sort();
}

export async function rememberSafetyCourseDate(date: string, trade: string): Promise<void> {
  const key = trade.trim();
  if (!DATE.test(date) || !key) return;
  const changed = await withTransaction(['app_settings'], async (tx) => {
    const store = tx.objectStore('app_settings');
    const row = await request(store.get(COURSE_DATES_ID)) as { byTrade?: Record<string, string[]> } | undefined;
    const dates = row?.byTrade?.[key] ?? [];
    if (dates.includes(date)) return false;
    store.put({ ...row, id: COURSE_DATES_ID, byTrade: { ...row?.byTrade, [key]: [...dates, date].sort() } });
    return true;
  });
  if (changed) await persistActiveMemoryPartition();
}

/** 工種主檔的「預設不計人數」。 */
export async function loadNoWorkerCountDefault(tradeTypeId: string | null): Promise<boolean> {
  if (!tradeTypeId) return false;
  const row = await read('trade_types', (tx) => request(tx.objectStore('trade_types').get(tradeTypeId)) as Promise<{ noWorkerCountDefault?: boolean } | undefined>);
  return row?.noWorkerCountDefault === true;
}

/** 寫入工種列；共用工地時 persistActiveMemoryPartition 會產生 memory-entry outbox。 */
export async function saveNoWorkerCountDefault(tradeTypeId: string | null, value: boolean): Promise<void> {
  if (!tradeTypeId) return;
  const changed = await withTransaction(['trade_types'], async (tx) => {
    const store = tx.objectStore('trade_types');
    const row = await request(store.get(tradeTypeId)) as Record<string, unknown> | undefined;
    if (!row || (row.noWorkerCountDefault === true) === value) return false;
    store.put({ ...row, noWorkerCountDefault: value, updatedAt: new Date().toISOString() });
    return true;
  });
  if (changed) await persistActiveMemoryPartition();
}
