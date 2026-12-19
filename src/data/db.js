import { repairLegacyData } from './legacy-repair.js';
const DB_NAME = 'construction-daily-report';
// 日報草稿與水位模組必須使用同一個資料庫版本；若以較低版本開啟，
// 已升級的瀏覽器會直接回傳 VersionError，造成水位頁初始化失敗。
export const DB_VERSION = 19;
export const STORES = ['sites', 'trade_types', 'trade_vendors', 'trade_tasks', 'trade_job_titles', 'location_memories', 'material_types', 'material_memory_items', 'material_memories', 'supplier_memories', 'floor_options', 'daily_reports', 'daily_memory_commits', 'app_settings', 'live_report_draft', 'water_level_points', 'water_level_logs', 'water_level_readings', 'debug_logs', 'reports', 'drafts', 'vendor_tasks', 'materials', 'material_specifications', 'special_categories', 'special_templates', 'special_template_variables', 'migration_metadata', 'shared_context', 'sync_outbox', 'sync_cursors', 'sync_conflicts', 'sync_recovery_backups', 'draft_partitions', 'memory_partitions', 'memory_entry_versions', 'water_partitions', 'memory_application_events'];

export function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      for (const name of STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      const tx = request.transaction;
      if (event.oldVersion < 18) repairLegacyData(tx);
      tx.objectStore('migration_metadata').put({ id: `schema-${event.oldVersion}-to-${DB_VERSION}`, fromVersion: event.oldVersion, toVersion: DB_VERSION, completedAt: new Date().toISOString() });
    };
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
    request.onerror = () => reject(new Error('無法開啟本機資料庫，請確認瀏覽器允許此網站儲存資料。'));
  });
}
/** All IndexedDB callers must enter through this module so upgrades run once. */
export async function runMigration() { const db = await openDatabase(); db.close(); }
export const request = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
export async function get(store, id) { const db = await openDatabase(); try { return await request(db.transaction(store).objectStore(store).get(id)); } finally { db.close(); } }
export async function list(store) { const db = await openDatabase(); try { return await request(db.transaction(store).objectStore(store).getAll()); } finally { db.close(); } }
export async function put(store, value) {
  await withTransaction([store], (tx) => tx.objectStore(store).put(value));
}
export async function remove(store, id) {
  await withTransaction([store], (tx) => tx.objectStore(store).delete(id));
}
export const transactionDone = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('資料寫入失敗。')); tx.onabort = () => reject(tx.error || new Error('資料寫入失敗。')); });

// Only await IDB requests inside operation. A request succeeding does not guarantee a commit.
export async function withTransaction(storeNames, operation) {
  const db = await openDatabase();
  try {
    const tx = db.transaction(storeNames, 'readwrite');
    const done = transactionDone(tx);
    try {
      const result = await operation(tx);
      await done;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* already aborted */ }
      await done.catch(() => undefined);
      throw error;
    }
  } finally { db.close(); }
}
