# 職安卡輸出格式 + 聯絡事項到期自動套用（2026-12-11）

使用者已確認（2026-12-11）：
- 職安卡標點「都一樣半形」：冒號、括號一律半形。
- 聯絡事項到預定日時「變成施工項目」。

## 任務 A：職安卡輸出格式（`src/daily/safety-card-formatter.ts`）

目標輸出（逐字，半形標點）：

```
鑫天地六期:12/09(三)
職安卡:

模板工班:
模板組立(54工-36工已取得、18工未取得)。

水電工班:
水電(9工-4工已取得、5工未取得)。

雜工:
粗工(2工-2工未取得)。
```

規則：
1. 第一行 `${siteNameSnapshot.trim()}:${formatDate(report.date)}`（`src/format/date-format.ts` 的 `formatDate`，產出 `12/09(三)`）；工地名空白時省略此行（比照 `daily-formatter.ts` 最後一行的處理）。
2. `職安卡:` 後空一行，各工班之間空一行。
3. 移除 `1.` `2.` 編號；同工班多個工種條目各佔一行。
4. 結果字樣：部分取得 `N工已取得、M工未取得`；全部取得 `W工-W工已取得`；全部未取得 `W工-W工未取得`（不再使用「皆取得／皆未取得」）。
5. 工班標題、未調查／不合法跳過、條目內工項去重合併（`組模、拆模`）等既有規則不變。
6. 無可輸出條目時回傳空字串（不變）。

驗收：
- 更新 `tests/unit/safety-card-formatter.test.ts` 既有逐字期望，並新增上面三工班範例的逐字測試（工地「鑫天地六期」、日期 2026-12-09）。
- 檢查 `tests/unit/safety-card-ui.test.tsx` 與其他引用處是否有逐字期望，需一起更新。
- `npx tsc -p tsconfig.json --noEmit`、`npm test`、Node 22 建置通過。

## 任務 B：聯絡事項到預定日自動變成施工項目

現況：聯絡事項的日期存在任務文字前綴（`預定12/12(五)…`，`contactTaskParts()` 解析）。換日時 `prepareTodayDraft()`（`src/daily/carry-forward.ts`）只帶入前一天的工種，聯絡事項不帶。

行為：
1. 只在 `prepareTodayDraft()` **建立新草稿**時套用（當天草稿已存在，包括從雲端拉下來的，一律不動）。
2. 來源：同一分區（同帳號＋工地，或本機）內 `reportDate < D` 的**所有**草稿的 `contacts`。用該來源草稿的 `date` 作 `contactTaskParts(content, source.date)` 的參考日期，挑出 `date === D` 的任務。
3. 每個到期任務：
   - 依工種＋廠商（`normalizeName` 比對名稱；有 ID 時 ID 相同也算）找到帶入的工種，沒有就 `createTrade(tradeName, vendorName, nextIndex, tradeTypeId, vendorId)` 新增，排在最後。
   - 新增一筆 `createWorkItem`，`taskTextSnapshot` 為去掉日期前綴的文字；結尾的 `（數量／規格：X）` 拆出放到 `note`，任務文字不保留這段。
   - 同工種內已有相同任務文字（normalize 後）就不重複新增。多個來源草稿出現同一條，也只加一次。
4. 新增的工種條目維持 `status: 'draft'`、人數空白，由使用者補人數。
5. 到期的聯絡事項**不**複製到當天的聯絡事項。來源草稿不得修改（定稿快照當然也不動）。
6. 換日提示：目前「已帶入前一天工種」的提示（`automaticDateNotice.carried`）在有套用聯絡事項時也要顯示；有套用聯絡事項時文字加上「，並加入今日預定的聯絡事項」或同等繁中說法。
7. 不改 `DB_VERSION`、schema、formatter、記憶規則。

建議實作位置：
- `src/data/daily-repository.ts` 新增 `loadEarlierDailyDrafts(reportDate)`（篩選條件同 `loadPreviousDailyDraft`，回傳全部，不只最新一筆）。
- `src/daily/carry-forward.ts` 新增純函式 `applyDueContacts(trades, sources, date)`；`prepareTodayDraft` 多一個可選依賴 `loadEarlier`，回傳值加 `contactsApplied: number`。
- `src/app/workspace-events.ts` 傳入依賴，`carried` 為空但有套用聯絡事項時也要寫入（目前 `if (prepared.carried.length …)` 的條件要改）。

驗收：
- `tests/unit/daily-auto-date.test.ts` 新增：12/05 草稿含「預定12/12」聯絡事項 → 準備 12/12 時新增工種及工項；已有同工種＋廠商時合併到該工種；重複不重複新增；12/12 草稿已存在時不套用；其他日期的聯絡事項不套用；跨年（12/30 草稿、`預定01/02`）正確；`（數量／規格：…）` 拆到 note；來源草稿未被修改。
- `npx tsc -p tsconfig.json --noEmit`、`npm test`、Node 22 建置通過。
- 手機寬度（390px）用 agent-browser 實際換日檢查（見 worker 規格）。

## 任務 C：職安卡工項選擇（2026-12-12 追加）

使用者已確認：要新增 migration；都沒勾時列出該工種全部工項；換日帶入勾選狀態。

資料：`WorkItem.safetyCard?: boolean`（缺少＝false）。不改 IndexedDB `DB_VERSION`（JSON 欄位可選，舊資料讀進來即為未勾選）。

行為：
1. 工種編輯器中，每筆已加入的工項列有「職安卡」切換（觸控 ≥ 44px、可用鍵盤操作、有清楚的可及名稱如「職安卡：<工項名稱>」）。切換會寫入草稿並走既有欄位 mutation（`workItems` + `parentId` + `field: 'safetyCard'`）。
2. `formatSafetyCardReport`：工種內有任一工項 `safetyCard === true` → 只列出勾選工項文字（同樣去重、`、` 合併）；都沒勾 → 列出全部（現行行為）。人數與取得人數仍以工種為單位。
3. `carryForwardTrades` 帶入 `safetyCard`。
4. 日報輸出（`daily-formatter.ts`）不變；記憶不收此欄。
5. 後端：新 migration `supabase/migrations/20261212120000_work_item_safety_card_field.sql`，以 `20261209130000_work_item_building_field.sql` 中最新的 `audit_assert_changes`（及其他列出 workItems 欄位的函式）為基礎，`workItems` 白名單加入 `safetyCard`，值必須是 JSON boolean（upsert 與 set 都檢查）；權限與 grant 維持原樣（`anon` 不可執行）。`src/sync/payload-safety.ts` 加入 `safetyCard` 必須是 boolean 的檢查。
6. 正式環境 migration 由 GitHub Actions `production-database` 人工核准套用，AI 不得自行套用。

驗收：
- 單元測試：formatter（有勾／沒勾／勾多個／勾的工項文字重複）、carry-forward 帶入、payload-safety 拒絕非 boolean、field mutation 產生 `safetyCard` set、UI 切換不影響工項文字且寫入草稿。
- `supabase/tests/001_rls_contract.sql` 新增 upsert/set 允許 boolean、拒絕非 boolean；`scripts/db-behavior-tests.mjs` 新增 set/清除往返。
- tsc、`npm test`、Node 22 兩種 BASE_PATH 建置；`node scripts/db-behavior-tests.mjs`（環境可行時）。
- 390px agent-browser：切換位置、尺寸 ≥ 44px、無水平捲動、勾選後職安卡預覽只列勾選工項。

### 任務 C 修訂（2026-12-12）：改用方式一

使用者不喜歡每筆工項下方的 Switch，選定「方式一」：
- 移除 `WorkEditor` 內每筆工項的「職安卡」Switch。
- 在工種編輯器「職安卡取得人數」輸入下方，加一排 `ToggleButtonGroup`（多選）＋ `ToggleButton size="lg"`，每個按鈕是該工種一筆工項（標籤為工項文字，空白工項不顯示），按下＝列入職安卡（`WorkItem.safetyCard = true`）。前置短標籤「列入：」或同等精簡文字。
- 工種只有 0～1 筆有文字的工項時，整排隱藏。
- 資料、formatter、換日帶入、migration、payload-safety 都不變；同一工項文字重複時各自一個按鈕（以工項 id 為 value）。
- 只讀工地／檢視者時停用；觸控 ≥ 44px；按鈕可換行，不得造成水平捲動。

### 任務 C 修訂二（2026-12-12）：收合＋預設第一項＋按鈕外觀

使用者確認：
1. **預設第一項**（取代「沒勾＝全部」）：工種內沒有任何 `safetyCard === true` 的工項時，職安卡只列**第一個有文字的工項**（依 `sortOrder`）。資料不寫入；這是推導規則。formatter 與 UI 共用同一個 helper（例如 `effectiveSafetyCardWorkIds(trade)`，放在 `safety-card-formatter.ts`）。
2. **UI 顯示有效選擇**：「列入」按鈕的按下狀態＝有效選擇（沒選時第一項顯示為按下）。按其他工項＝加入（寫入兩者皆 true）；全部取消＝回到預設第一項。
3. **整個職安卡區可收合，預設收合**：取得人數＋列入工項收進一個收合區（Astryx `Collapsible` 或同等元件），收合時一行摘要，例如「職安卡 6/10・組模」，未填時「職安卡 未調查」。展開／收合是純 UI 暫態：不得造成 dirty、不得保存、不得進入 mutation。從「檢查與預覽」點職安卡「填寫」（`fix-entry` + `safetyCardHolders`）時必須自動展開並聚焦輸入框。觸控 ≥ 44px。
4. **按鈕外觀**：未按下的 ToggleButton 有細外框（看得出可點），按下為施工橘；透過主題（site-paper）調整 ToggleButton，不在頁面用 props/hex 覆寫。目前全站僅此處使用 ToggleButton。

### 任務 C 修訂三（2026-12-13）：未調查高亮

職安卡取得人數空白（未調查）時，收合摘要「職安卡 未調查」要醒目：Astryx `Text color="accent" weight="bold"`，前面加一個 Astryx 警示類 Icon（裝飾性，`aria-hidden`；文字本身已表達狀態）。已填寫時維持一般樣式。不用 Badge、不加底色卡片、不用 hex。
