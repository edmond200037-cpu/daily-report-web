// 第二期合約介面（子代理 C 實作；子代理 B 只呼叫）。見 docs/plans/phase2-today-contract.md。
export interface HomeVisibility { daily: boolean; safetyCard: boolean; water: boolean; finalize: boolean }
export const DEFAULT_HOME_VISIBILITY: HomeVisibility = { daily: true, safetyCard: true, water: true, finalize: true };
/** 套用連動：關掉日報時職安卡與定稿一併隱藏。 */
export function effectiveHomeVisibility(value: HomeVisibility): HomeVisibility { return value; }
/** 讀取目前工地分區的首頁顯示設定（缺少時回傳預設全開）。 */
export async function loadHomeVisibility(): Promise<HomeVisibility> { return { ...DEFAULT_HOME_VISIBILITY }; }
export async function saveHomeVisibility(_value: HomeVisibility): Promise<void> {}
