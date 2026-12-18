// 第一期合約介面（子代理 B 實作；子代理 D 只呼叫）。見 docs/plans/phase1-safety-card-contract.md §6。
/** 該工種已確認的職稱（候選不列入建議）。 */
export async function loadJobTitleSuggestions(_tradeTypeId: string | null): Promise<string[]> { return []; }
/** 記住的課程日期（YYYY-MM-DD），只回傳 >= today 者，由早到晚。 */
export async function loadSafetyCourseDates(_today: string): Promise<string[]> { return []; }
export async function rememberSafetyCourseDate(_date: string): Promise<void> {}
/** 工種主檔的「預設不計人數」。 */
export async function loadNoWorkerCountDefault(_tradeTypeId: string | null): Promise<boolean> { return false; }
export async function saveNoWorkerCountDefault(_tradeTypeId: string | null, _value: boolean): Promise<void> {}
