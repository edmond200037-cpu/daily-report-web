# ADR-023：工班職安卡、不計人數與今日進料（第一期）

日期：2026-12-18。合約細節見 [phase1-safety-card-contract](../plans/phase1-safety-card-contract.md)。

## 背景

現場範例（鑫天地六期 12/18）顯示：機具不寫人數；工項備註以括號附註（如移工支援）；獨立進料有「今日進料：」標題；職安卡以工班為單位，同工班可分多個職稱，狀態有已取得、已報名（可多個課程日期）、未取得。舊模型只有每家廠商一個「取得人數」，無法表達。

## 決策

- 施工卡新增 `noWorkerCount`：開啟時不驗證人數，日報輸出 `廠商-工項。`，該卡不列入職安卡。工種主檔 `noWorkerCountDefault` 記住上次選擇，切換即生效，不走記憶計次。
- 工項備註輸出由 `；備註` 改為 `（備註）`；進料備註與聯絡事項不變。
- 獨立進料前加 `今日進料：` 標題。
- 職安卡改存在草稿頂層 `safetyCards`（每工班一筆，有 tradeTypeId 時 id＝tradeTypeId），子集合 `safetyRoles` 以穩定 id 共編；未取得人數由職稱人數減已取得與已報名計算，不另存。職稱合計須等於工班人數，否則不可複製職安卡。
- 職安卡輸入從施工卡移到工班列的職安卡面板；檢查與預覽的「填寫」直接開該面板，關閉後回到預覽。
- 職稱加入記憶白名單：新 store `trade_job_titles`（`DB_VERSION` 19），候選→第 4 次有效套用自動確認，納入 `memories@2` 備份並以 memory kind `job-title` 同步。課程日期只記在本機 `app_settings`，過期不再建議。
- 隔天帶入保留職稱，清空人數與報名。
- 舊 `safetyCardHolders`、`WorkItem.safetyCard` 保留不刪，只在面板顯示「原填：N 人取得」提示。

## 後果

- 共用工地需正式套用 `20261218120000_phase1_safety_card_groups.sql`；未套用前，含 `safetyCards`／`noWorkerCount` 的變更會被舊 RPC 拒絕並標為 blocked。正式套用須經 GitHub Actions `production-database` 人工核准。
- 舊定稿 `outputText` 不重算；新產生的文字使用新格式。
- 介面整體架構（「今日待辦」首頁）留待第二期。
