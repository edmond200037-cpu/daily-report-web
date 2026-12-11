# 隱藏 Bug 修復整合報告（2026-12-11）

計畫：`docs/testing/bug-fix-plan-2026-12-11.md`。來源：`docs/testing/bug-hunt-report-2026-12-10.md` 的 9 個確認 bug。
F6（定稿去重）和 F7（觸控範圍的做法）都已經使用者同意。

## 1. 來回對齊結果

每組都是第 1 輪就對齊，不需要退回重修。

| 組 | Bug | 修復 commit（test_fix）| 修復者自驗 | 原發現者重測 |
|---|---|---|---|---|
| F1 | W5-I1 輸入後立即重整遺失；W2-S5 純 UI 導覽觸發保存 | b19d6a70 | 兩支腳本各 3/3 未重現 | W5 ✅、W2 ✅（含回歸 13 條）|
| F2 | W7-S4 刪除廠商誤刪其他工種同名草稿 | 8e8bf8fc | 3/3 未重現 | W7 ✅ |
| F3 | W7-I1、W7-S5 候選記憶出現在一般建議 | 7977b803 | 各 3/3 未重現 | W7 ✅（第 4 次套用後出現、人工確認後立即出現）|
| F4 | W5-S2 兩分頁靜默覆蓋 | 9d12ac79 | 3/3 未重現 | W5 ✅（衝突可見、雙方輸入永久備份）|
| F5 | W3-I2 錯誤提示外露欄位代碼 | d4f8306c | 3/3 未重現 | W3 ✅ |
| F6 | W6-I1 定稿 A→B→A 產生 3 份快照 | d8520ae4 | 3/3 未重現 | W6 ✅（A→B→C→A 為 3 份；連點 20 次只有 1 份）|
| F7 | W10-I5 水位日期、時間按鈕 16px | 023cfaaf | 3 種尺寸各 3/3 未重現 | W10 ✅（44×44、點按鈕邊緣也有效、360 寬不水平捲動）|

說明：原本的 W5、W7 等 worker 對話已關閉，Orca 無法叫回，所以「原發現者重測」是在原發現者的 worktree（`hunt-w#`）開新的 codex 接手：讀原報告、用原重現腳本重測。各修復報告在 `fix-f#/artifacts/fix/F#/report.md`，重測報告在 `hunt-w#/artifacts/hunt/W#/retest-F#.md`。

## 2. 整合（Opus）

- 依 F1→F2→F3→F4→F5→F7→F6 的順序 cherry-pick 進 `test_fix`。
- 有兩處衝突，手動合併：
  - **F1 × F4**：`daily-controller.ts`、`daily-repository.ts` 和測試檔。兩邊都保留：F1 的「內容已保存就不重複寫入、失敗狀態可重試」，加上 F4 的「`DailyEditConflict` 顯示 conflict 狀態」。
  - **F5 × F4**：`react-daily-inputs.test.tsx`，兩邊的測試都保留。
- Node 22.13.1：
  - `tsc --noEmit` 通過。
  - `npm test`：86 個測試檔，633 通過、1 expected fail（`account-auth-lifecycle.test.ts:127` 原本就有的 `it.fails`，與這次修改無關）。
  - `npm run build`（`./`）和 `BASE_PATH=/daily-report-web/` 都 exit 0。
- 合併後在 `test_fix` 重跑 9 支重現腳本，全部未重現：

| 腳本 | 有效次數 | 判定依據 |
|---|---|---|
| W2-S5 | 3/3 | 斷言：純 UI 操作後資料庫沒有變化 |
| W3-I2 | 3/3 | 等不到「quantity:」文字（逾時）|
| W5-I1 | 3/3 | 「未重現：輸入已保存」。另外 4 次卡在 agent-browser 的 batch daemon（工具問題）|
| W5-S2 | 3/3 | 分頁乙改為衝突狀態，不再顯示「保存」（和 F4 預期一致）|
| W6-I1 | 3/3 | `snapshots: 2`（原本是 3）|
| W7-I1 | 3/3 | 候選 usageCount 1，沒有出現在建議中 |
| W7-S4 | 3/3 | 刪除水電後，泥作草稿保留，快照不變 |
| W7-S5 | 3/3 | 前置條件成立（1000 筆，其中 500 筆候選），三種裝置都沒有出現候選 |
| W10-I5 | 3/3 | 按鈕 ≥ 44×44 |

## 3. 待觀察與未驗證

- **F1 效能**：保存改成立即寫入後，W5 量到輸入 P95 從 51ms 變成 54ms，整體約慢 10%（單機、單輪）。不算 bug，要在實機上多量幾輪確認。
- **F7** 修在共用主題 `site-paper`，其他用到原生 DateTimeInput 的地方也會一起變大。W10 已檢查日報、設定、水位三個頁面的窄版版面，手機原生 picker 還沒在實機看過。
- **疑似 10 個**（見獵捕報告第 3 節）：本輪沒修。
- **未驗證**：真實中文輸入法、觸控滑動、Safari／WebKit、Android 和 iPhone 實機、同步和共用工地、正式 Supabase。

## 4. 驗證分層

- 本機自動檢查（tsc、Vitest、兩種 build）：通過。
- 本機 agent-browser（Chromium 手機模擬）：9 支腳本，合併後全部未重現。
- 隔離 DB：未跑（這次沒動 SQL）。
- 線上、實機：未驗證。沒有 push。
