# 施工日報生成器 PWA

離線、手機優先的施工日報與水位變化工具。本機模式使用 IndexedDB；登入並選擇共用工地後，可透過 Supabase 與其他成員同步。

正式入口為 Vite + TypeScript 的 `src/main.ts`；部署 artifact 由 GitHub Pages 載入。

## 架構

- `src/data/db.js`：唯一 IndexedDB 開啟、schema migration 與跨模組資料邊界。
- `src/data/daily-repository.ts`：日報草稿、定稿、記憶與設定的 repository。
- `src/daily`：日報領域、驗證、官方文字 formatter 與控制器。
- `src/format`：日期與名稱格式規則。
- `src/main.ts` 載入應用程式，`src/app/application.ts` 負責啟動和路由事件，`src/app/` 組合 React 與 Astryx 畫面。
- `src/sync/` 管理共用工地的待送操作、重試、衝突與補拉，`src/app/sync-runtime.ts` 串接工作區和畫面。
- `src/water-level` 管理井位、量測、變化量、解析與匯入。最近三天只限制顯示，較早量測保留供計算使用。

現行規則見 [ADR-014](docs/adr/014-current-memory-and-sharing-contract.md)。[架構審查與重構驗證](docs/architecture/refactoring-2026-12-13.md) 記錄資料流、相容性、風險及回退方式。

## 開發

共用工地的設計背景見[工地共用後端與跨裝置同步](docs/plans/shared-site-backend.md)。

共用工地會透過背景排程與 Realtime 提示觸發同步，也可按「立即同步」。施工日報與水位首頁顯示上次成功取得雲端資料的時間；待同步與衝突操作保存在本機，重新整理後仍會保留。衝突可至「共用工地」查看與處理。

執行 `npm run dev`，並透過 Vite 顯示的網址開啟 `/#daily`；不要直接雙擊 `index.html` 或使用舊的靜態伺服器。

## GitHub Pages

預設使用相對路徑，也支援 `BASE_PATH=/daily-report-web/`；workflow 會將 `dist` 發布為 GitHub Pages artifact。路由使用 Hash Routing，重新整理不會要求伺服器重寫路由。發布前須通過前端與隔離 PostgreSQL 行為檢查。

## 本機資料與備份

瀏覽器開發者工具可在 IndexedDB 的 `construction-daily-report` 查看資料。設定頁的「記憶備份」只包含工種、工項、材料等可重用主檔，採合併匯入；草稿、已定稿日報與水位資料不在備份範圍。Service Worker 只快取應用程式資源，從不快取日報資料。

## 日報定稿

所有工種完成後可選擇「定稿並複製」。系統保存不可回寫的歷史快照，並保留 7 個日曆日；可從「近 7 天」再次複製。當日草稿保留，後續編輯不會改寫歷史快照。記憶學習由有效輸入的套用事件累積。

職安卡以工班為單位，進入職安卡頁（`#daily/safety-card`）：每個工程一列，點進去在編輯視窗依職稱填人數、已取得與已報名課程（可多個日期）；職稱合計須等於工班人數才能複製。施工卡可開「不計人數」。規則見 [ADR-023](docs/adr/023-safety-card-groups.md)。

換日建立新草稿時，系統會沿用最近一份較早草稿的工種與工項；該草稿中尚未到期的預定聯絡事項一併帶入，今天到期的轉為施工紀錄。若已有今天的本機或同步草稿，則直接使用該草稿；只在更早草稿找到、或尚未加入的到期項目只顯示提示，按「加入施工紀錄」才寫入。規則見 [ADR-026](docs/adr/026-scheduled-contacts.md)。

## PWA 更新

Workbox 依建置清單預先快取應用程式與本機字型。導覽優先使用網路，連線失敗時讀取快取的 `index.html`。新版下載完成後由使用者選擇套用。啟用時更新過期資源、清理已知舊快取，保留 IndexedDB。

## 已知限制

預定聯絡事項的刪除與舊版漏帶無法區分，刪除過的項目可能在預定日提示一次；跨分頁或離線裝置同時建立同日草稿可能重複。詳見 [ADR-026](docs/adr/026-scheduled-contacts.md)。

「同步診斷」的「備份並重抓雲端資料」（[ADR-025](docs/adr/025-member-self-recovery.md)）備份沒有一鍵還原介面；正式 Supabase 與手機實機尚未驗收。

第二期改為「今日待辦」首頁與單一入口導覽（[ADR-024](docs/adr/024-today-hub.md)），首頁顯示項目可在設定中關閉；手機實機操作尚未驗收。

工班職安卡與不計人數的共用同步，需正式環境套用 `20261218120000_phase1_safety_card_groups.sql`（經 Actions 人工核准）；本機 IndexedDB 升至第 19 版新增職稱記憶。正式同步與手機實機尚未驗收。

共用工地發布前須先確認 Supabase 已套用 [職安卡工項欄位 migration](supabase/migrations/20261212120000_work_item_safety_card_field.sql)，否則舊版 RPC 會拒絕含 `safetyCard` 的變更。本機舊草稿不需轉換。

工項棟號的共用同步需正式環境套用 `20261209130000_work_item_building_field.sql`。正式 Supabase 的套用狀態需由發布紀錄確認。棟號與位置記憶規則見 [ADR-022](docs/adr/022-work-item-building.md)。

共用工地管理員查看成員與申請人 email，需要正式環境套用 `list_site_people` migration；RPC 尚未部署或讀取失敗時仍顯示 userId，不影響其他工地操作。離開工地前必須同步完所有操作，最後一位管理員須先指定另一位管理員；本機快取清理及保留範圍見 [ADR-021](docs/adr/021-leave-shared-site.md)。正式 OAuth、RPC 與手機實機操作仍需另行驗收。

React + Astryx 遷移進度與各路由狀態見 [ADR-019 頁面遷移狀態](docs/adr/019-astryx-react-ia.md#頁面遷移狀態)。

日報依 [ADR-017](docs/adr/017-daily-single-page.md) 改為四區段一頁到底，日期與工地預設收進頁首按鈕。舊 `activeTab` 欄位保留相容性，UI 已不再使用；正式部署、手機 IME 與共用 Realtime 仍須另行驗收。

搜尋、候選確認與記憶重新命名已有實作。舊資料升級採保留原始備份的自動修復；完整 migration 管理 UI 尚未提供。本機測試不代表實機手勢、正式 Supabase OAuth／Realtime 或部署快取已驗收。此次稽核修復與驗證邊界見 `docs/full-repository-audit-fixes-2026-10-05.md`。

## 本機手動 E2E 驗收

安裝依賴後執行 `npx playwright install chromium`、`npm run test:e2e`。腳本由空白本機資料逐字填報，讀取「定稿並複製」的真實剪貼簿，與改版前輸出逐字比對。人工答案的差異另存為 `official-answer.diff`，供核對格式。報告及首次量測基準存入 `artifacts/daily-e2e/`。此指令不接 CI、pre-push 或 `check:release`。安裝、答案維護、已知格式差異與日期邊界用法見[日報 E2E 驗收說明](docs/daily-e2e.md)。
