# 第一期合約：不計人數、備註括號、今日進料、工班職安卡（2026-12-18）

本檔是第一期並行實作的**共用合約**。各子代理只能照本檔實作，不得自行更改本檔、`src/domain/daily.ts` 的型別或下列名稱；發現合約有問題時停下並回報。

## 1. 資料型別（`src/domain/daily.ts`，已定）

- `TradeSection.noWorkerCount?: boolean`：`true` 時人數不需填（`workerCount` 保留原值但不驗證、不輸出），日報印 `廠商-工項。`，該卡不列入職安卡人數。
- `DailyReportV3.safetyCards?: SafetyCardGroup[]`：每個工班一筆。讀取一律 `report.safetyCards ?? []`。
  - `SafetyCardGroup.id`：有 `tradeTypeId` 時**等於 `tradeTypeId`**（多裝置同時建立同工班不會重複）；沒有時用 `crypto.randomUUID()`。
  - 對應工班：`tradeTypeId` 相同；`tradeTypeId` 為 null 時以 `normalizeName(tradeNameSnapshot)` 比對（同 `tradeGroupKey`）。
  - `safetyRoles: SafetyCardRole[]`：職稱列。`workerCount`、`obtained`、`registrations[].count` 都是字串整數；`registrations[].date` 是 `YYYY-MM-DD`。
  - 未取得人數不存，計算：`workerCount − obtained − Σ registrations.count`。
- `TradeSection.safetyCardHolders`、`WorkItem.safetyCard`：**保留不刪、不再輸出**；`safetyCardHolders` 非空時面板顯示提示「原填：N 人取得」。

## 2. 名稱（不得更改）

| 用途 | 名稱 |
|---|---|
| 草稿頂層集合（field mutation collection） | `safetyCards` |
| 巢狀子集合（欄位名＝collection 名，parent 為 group id） | `safetyRoles` |
| 職稱記憶 IndexedDB store（DB_VERSION 19 新增） | `trade_job_titles`（列形狀同 `trade_tasks`：`NamedMemory` + `tradeTypeId`） |
| 職稱雲端 memory kind | `job-title`（parent = trade，同 `task`） |
| 工種預設不計人數 | `trade_types` 列欄位 `noWorkerCountDefault?: boolean`（切換卡片開關即寫入，不走記憶計次） |
| 課程日期記憶 | `app_settings` 列 `{ id: 'safety-course-dates', dates: string[] }`（`YYYY-MM-DD`，只本機分區，不上雲） |

SQL 白名單（新 migration，重新 create `audit_assert_changes`）：
- daily collection 清單加 `safetyCards`、`safetyRoles`；`safetyRoles` 必須有 `parentId`（同 `workItems`）。
- `tradeSections` allowed 加 `noWorkerCount`（jsonb boolean）。
- `safetyCards` allowed：`tradeTypeId, tradeNameSnapshot, safetyRoles, sortOrder`；`safetyRoles` 為陣列（upsert 巢狀驗證同 `workItems`），`set` 不得直接設 `safetyRoles`。
- `safetyRoles` allowed：`jobTitleId, title, workerCount, obtained, registrations, sortOrder`；`registrations` 為陣列，每列必須有字串 `id`、`date`（`^\d{4}-\d{2}-\d{2}$`）、`count`（字串）。
- `memory_entries.kind` check 約束與 `apply_memory_entry_mutation` 的 kind 清單加 `job-title`，parent 規則同 `task`。

## 3. 輸出格式

### 日報
- 人數：`noWorkerCount` 時 `${廠商}-${工項}。`，否則 `${廠商}${人數}工-${工項}。`。
- 工項備註：`${工項}（${備註}）`（全形括號），取代 `；備註`。進料備註、聯絡事項的 `；` **不變**。
- 獨立進料（未連接工種的 `normal` 進料）：有任何一行時，最前面加一行 `今日進料：`，各行以單一換行相接（標題與各行同一段）。連接到工種的進料格式不變。

### 職安卡
```
${工地}：${MM/DD(週)}
職安卡：

${工班}：${職稱}(${人數}工-${狀態})、${職稱}(...)。

${工班}：...
```
- 工班名：工種名去掉結尾「工程」；結尾已是「工」或「工班」者照用，否則加「工班」（現行規則）。
- 同工班多職稱同一行，`、` 相接，結尾 `。`。冒號全形，括號半形。
- 狀態：
  - 全部已取得：`皆取得`
  - 全部未取得：`未取得`
  - 全部報名同一日期：`皆已報名116.1.15課程`
  - 其他（混合，或多個報名日期）：依序 已取得 → 已報名（日期由早到晚）→ 未取得，`、` 相接，例 `19工已取得、7工未取得`、`2工已報名116.1.15課程、3工已報名116.2.21課程`。
- 課程日期：民國年 `年-1911`，月日不補 0：`2027-01-15` → `116.1.15`。
- 工班順序同日報工班順序；工班內所有卡都是 `noWorkerCount` 時整個工班不列入。
- 驗證（任一不過則該工班列為問題、不輸出、不可複製職安卡）：
  - 尚無 group 或沒有職稱列：`未調查`
  - 職稱名空白、人數非正整數、已取得（留空視為 0）／報名人數非 0 或正整數、報名日期空白：`職安卡資料不完整`
  - 已取得 + 已報名 > 職稱人數：`職安卡人數超過職稱人數`
  - Σ 職稱人數 ≠ 工班人數（不計人數的卡不算）：`人數不符：職稱合計 X 工，工班 Y 工`

## 4. 隔天帶入（carry-forward）
- `safetyCards`：每個 group 保留 `safetyRoles` 的 `title`、`jobTitleId`、`sortOrder`，產生新 id；`workerCount`、`obtained` 清空，`registrations` 清空。
- `noWorkerCount` 隨卡帶入。

## 5. 黃金測試
`tests/unit/phase1-golden.test.ts` 是使用者提供的兩份範例逐字輸出，所有分支合併後必須通過。

## 6. 跨子代理介面（stub 已在 main 分支，簽名不得改）
- `src/data/safety-card-memory.ts`（B 實作）：`loadJobTitleSuggestions(tradeTypeId)`、`loadSafetyCourseDates(today)`、`rememberSafetyCourseDate(date)`、`loadNoWorkerCountDefault(tradeTypeId)`、`saveNoWorkerCountDefault(tradeTypeId, value)`。共用工地時走現有 memory partition，與其他主檔同一隔離規則。
- `src/daily/safety-card-formatter.ts`（A 實作）：`safetyCardGroupIssues(report)`、`findSafetyCardGroup(report, trade)`、`safetyCardTradeTotal(report, groupKey)`；舊的 `safetyCardIssue`／`safetyCardIssues`／`effectiveSafetyCardWorkIds` 由 A 移除或改為以工班為準，並同步修正 D 以外的呼叫端（`daily-events.ts` 屬 D）。
