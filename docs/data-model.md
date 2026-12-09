# 資料模型與 Migration

資料庫名稱為 `construction-daily-report`，目前 `DB_VERSION = 13`。所有 IndexedDB 連線必須經過 `src/data/db.js` 的 `openDatabase()`；日報、記憶、水位與同步引擎不得自行以不同版本開啟資料庫。

## Bounded contexts

- **Daily Reporting**：`live_report_draft` 是唯一可編輯草稿；`daily_reports` 是定稿快照，包含結構、官方模板輸出文字、模板版本與 `finalizedAt`。
- **Reusable Memories**：工地、工種、工項、廠商、位置、材料類型、材料候選及特殊模板。每筆有 `candidate` 或 `confirmed` 狀態，並以 `finalizedUsageCount` 記錄不同定稿的出現次數；名稱以標準化欄位去重。
- **Water Level**：井位、量測、讀值；不會寫入日報或記憶備份。
- **App Platform**：PWA、路由、診斷與 migration metadata。
- **Shared Sync（第一版施工中）**：`shared_context` 保存目前帳號／工地選擇；`draft_partitions`、`memory_partitions`、`water_partitions` 隔離各帳號／工地的本機快取；`sync_outbox` 保存固定 mutation ID 的待送操作；`sync_cursors` 保存每帳號／工地的增量游標；`sync_conflicts` 保留本機與雲端版本。日報草稿、記憶快照與水位快照均已接入。

## 保存與遷移規則

- 定稿快照不可被主檔重命名、刪除或草稿編輯回寫；在第 7 個日曆日自動清除。
- 記憶備份的 schema 為 `memories@2`，並相容讀取 `memories@1`；匯入採合併去重，絕不覆蓋草稿、定稿或水位資料。
- schema 變更必須提高 `DB_VERSION`，並由 `runMigration()` 開啟資料庫以執行唯一的 `onupgradeneeded` 路徑。無法安全轉換的資料不得靜默刪除。
- `daily_memory_commits/current` 保存最近一次成功定稿的 SHA-256 指紋與快照 ID；即使七日快照清理後也不得刪除，以避免保留草稿再次複製時重複計次。

## 位置記憶的選填樓層（ADR-016）

`location_memories` 列可帶選填 `startFloorRaw`／`endFloorRaw`（正規化樓層字串，缺省或空字串＝未設定）。只由設定頁手動寫入，自動學習不寫入也不覆蓋；日報選定位置時，僅在工項樓層皆空白時帶入。不改 DB_VERSION，備份格式不變。

## 工項與位置記憶的棟號（ADR-022）

`WorkItem.buildingRaw` 為字串，缺省讀為 `''`；`normalizeBuilding` 去除頭尾空白與末尾「棟」，只存代碼。新增工項、昨日帶入、清空復原、欄位同步與官方輸出均包含它，無樓層亦可填棟號。IndexedDB 只增加物件屬性，不變更 `DB_VERSION`。

位置記憶可帶選填 `buildingRaw?: string`，僅設定頁手動維護，自動學習不讀寫；選定位置時僅填入空白棟號，獨立於樓層套用條件。`memories@2` 備份保留此選填屬性，舊備份仍可讀取。
