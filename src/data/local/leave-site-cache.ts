import { openDatabase } from '../db.js';
import type { SharedScope } from '../../domain/shared';

/** Delete only scoped caches. History, operations and recovery evidence stay intact. */
export async function clearLeftSiteCache(scope: SharedScope): Promise<void> {
  const database = await openDatabase();
  try {
    const stores = ['draft_partitions', 'memory_partitions', 'water_partitions', 'sync_cursors'];
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(stores, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('清除工地快取失敗。'));
      tx.onerror = () => reject(tx.error ?? new Error('清除工地快取失敗。'));
      for (const store of stores) {
        const request = tx.objectStore(store).openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const row = cursor.value as { userId?: string; siteId?: string };
          if (row.userId === scope.userId && row.siteId === scope.siteId) cursor.delete();
          cursor.continue();
        };
      }
    });
  } finally { database.close(); }
}
