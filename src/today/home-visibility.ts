// 第二期合約介面（子代理 C 實作；子代理 B 只呼叫）。見 docs/plans/phase2-today-contract.md。
import { request, withTransaction } from '../data/db.js';
import { persistActiveMemoryPartition } from '../data/memory-partition';

export interface HomeVisibility { daily: boolean; safetyCard: boolean; water: boolean; finalize: boolean }
export const DEFAULT_HOME_VISIBILITY: HomeVisibility = { daily: true, safetyCard: true, water: true, finalize: true };
const ID = 'home-visibility';
const KEYS = ['daily', 'safetyCard', 'water', 'finalize'] as const;
/** 套用連動：關掉日報時職安卡與定稿一併隱藏。 */
export function effectiveHomeVisibility(value: HomeVisibility): HomeVisibility {
  return value.daily ? value : { ...value, safetyCard: false, finalize: false };
}
/** 讀取目前工地分區的首頁顯示設定（缺少或型別錯誤的欄位用預設補，不改動原列）。 */
export async function loadHomeVisibility(): Promise<HomeVisibility> {
  const row = await withTransaction(['app_settings'], (tx) => request(tx.objectStore('app_settings').get(ID))) as Record<string, unknown> | undefined;
  const result = { ...DEFAULT_HOME_VISIBILITY };
  for (const key of KEYS) if (typeof row?.[key] === 'boolean') result[key] = row[key] as boolean;
  return result;
}
export async function saveHomeVisibility(value: HomeVisibility): Promise<void> {
  await withTransaction(['app_settings'], async (tx) => {
    tx.objectStore('app_settings').put({ id: ID, daily: value.daily, safetyCard: value.safetyCard, water: value.water, finalize: value.finalize });
  });
  await persistActiveMemoryPartition();
}
