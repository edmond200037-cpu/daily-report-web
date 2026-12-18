# 第二期合約：今日待辦首頁、導覽、首頁顯示設定、職安卡整頁（2026-12-18）

各子代理只能照本檔實作，不得改本檔、`src/app/state.ts` 的 `AppRoute`、`src/today/home-visibility.ts` 的簽名。合約有問題時停下回報。資料格式、formatter 輸出、驗證規則、SQL、`DB_VERSION` **一律不動**。

## 1. 路由（已加，不得改名）
| hash | AppRoute | 誰渲染 |
|---|---|---|
| `#today` | `{ module: 'today', page: 'main' }` | Shell → `TodayPage`（`src/app/react-today.tsx`，B） |
| `#daily` | daily/main | 現有日報頁 |
| `#daily/safety-card` | `{ module: 'daily', page: 'safety-card' }` | Shell → `SafetyCardPage`（`src/app/react-safety-card-page.tsx`，D） |
| `#water-level` | 現有水位頁 | |
| `#settings` | 現有設定 | |

- 預設路由、`bootstrap` 的初始 hash、hashchange 回退目標改為 `#today`：**A** 負責。
- 原型分支 `proto/today-hub` 的 `react-today-prototype.tsx` 可參考外觀，但不得合併該分支。

## 2. 導覽（A）
- 拿掉頂部三頁籤（`WorkspaceFrame` 的 `TabList`）。
- `#today`：頂部是日期＋工地，右上角齒輪（連到 `#settings`，≥44px，`aria-label="設定"`）。
- 其他所有頁：頂部左上角「← 今日」（連到 `#today`）。設定子頁原有的「返回設定」保留。
- 主題：水位頁仍用 `waterTheme`，其他用預設主題。
- 新增 ADR 由主代理寫，A 不寫文件。

## 3. 首頁（B）
- 固定順序：同步衝突（`kind='conflict'`，只在有衝突時出現，不可隱藏）→ 施工日報 → 職安卡 → 水位 → 定稿複製。
- 日期下方顯示「今日進度 完成數/顯示數」（同步衝突列不計入）。
- 未完成列：右側「待處理」（水位用量測綠，其他用施工橘），左側細線。完成列：狀態前加「✓」、低調樣式，**留在原位不收合**。
- 不做「下一步」強調、不做底部大按鈕。
- 定稿列鎖定：依顯示設定，需要的前置項（日報；職安卡顯示時也包含職安卡）未完成時，顯示「🔒 先完成日報與職安卡」（職安卡隱藏時「🔒 先完成日報」），正常亮度灰字，不可點。
- 定稿狀態：今天無快照「尚未定稿」；有快照且 `formatDailyReport(目前草稿)` 等於快照 `outputText`「已定稿 下午 5:20」（完成）；不相等「已改過，需重新定稿」（未完成）。
- 全部完成：頂部「今天都完成了」，下方「再次複製日報」按鈕（複製今天最新定稿快照的 `outputText`）。
- 一般未同步：清單底部一行小字「N 筆未同步」，不算待辦。
- 狀態文字：
  - 日報：有未完成卡「N 張卡未完成」，沒有施工卡「尚無施工紀錄」（未完成）；否則「已完成 N 張卡」。
  - 職安卡：有問題時列出工班名，例「水電、雜工未調查」，或第一個問題的訊息；全部沒問題「已填」；沒有需要職安卡的工班「今日無需填寫」（完成）。
  - 水位：今天（`measuredAt` 日期 = 今天）沒有任何有值的量測「今日未量測」；否則「已量測 N 點」。
- 狀態計算寫成純函式（`src/today/` 內，B 自訂），加單元測試；畫面讀 `loadHomeVisibility()` + `effectiveHomeVisibility()`。
- 點列：日報 `#daily`、職安卡 `#daily/safety-card`、水位 `#water-level`、定稿 → `#daily` 並打開「檢查與預覽」、同步衝突 → 現有衝突審核頁。

## 4. 首頁顯示設定（C）
- 實作 `src/today/home-visibility.ts`（簽名不得改）。
- 存在 `app_settings` 列 `{ id: 'home-visibility', daily, safetyCard, water, finalize }`，隨工地記憶分區（同 `safety-course-dates`），不上雲，隨記憶備份往返。
- `effectiveHomeVisibility`：`daily=false` 時 `safetyCard`、`finalize` 視為 false。
- 設定首頁新增區塊「首頁顯示」：四個開關，順序同首頁；日報關閉時職安卡、定稿開關停用並顯示「需先開啟施工日報」。同步衝突不出現在設定。

## 5. 職安卡整頁（D）
- `SafetyCardPage`：所有需要職安卡的工班依日報順序攤開，每個工班直接顯示職稱列編輯（沿用 `react-safety-card-sheet.tsx` 的編輯元件與 controller 方法），工班標題旁顯示該工班問題或「已填」。
- 頁面頂部顯示職安卡預覽與「複製職安卡」（有問題時停用）。
- 工班列的「職安卡」標記、預覽裡的「填寫」：改為導向 `#daily/safety-card` 並捲動、聚焦到該工班。移除工班職安卡 BottomSheet。
- 目標：四個工班從約 35 步降到約 15 步。

## 6. 手動換日（主代理）
- `switchDailyDate` 手動換到沒有草稿的日期時，走與自動換日相同的 `prepareTodayDraft`。
