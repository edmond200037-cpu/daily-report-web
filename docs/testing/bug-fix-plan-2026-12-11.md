# 隱藏 Bug 修復計畫（2026-12-11）

來源：`docs/testing/bug-hunt-report-2026-12-10.md` 的 9 個確認 bug。各 bug 的根因和最小修法，以發現它的 worker 的報告（`hunt-w#/artifacts/hunt/W#/report.md`）為準。

## 1. 來回對齊流程

```
修復 worker F# 修好 → Opus 派原發現者 W# 用原重現腳本＋原計畫列重測
  ├ 通過 → Opus 在 test_fix 整合並跑 check:release
  └ 未通過 → 原發現者的證據交回 F# 再修（最多 3 輪；第 3 輪仍失敗就停下來問使用者）
```

## 2. 分組

| 組 | Bug | 修復範圍（最小）| 重測者 | 狀態 |
|---|---|---|---|---|
| F1 | W5-I1＋W2-S5 | 日報保存：資料變更立即排入序列化 flush（不靠 600ms debounce 保證耐久）；內容已保存且沒有待寫入時，flush 跳過寫入；日報 pending 納入離頁防護 | W5、W2 | 派工 |
| F2 | W7-S4 | `deleteMemory`／`applyDelete` 以穩定 vendorId 為主，名稱備援必須比對父工種；父工種不明就不跨工種刪除 | W7 | 派工 |
| F3 | W7-I1＋W7-S5 | 一般建議入口（工種、聯絡廠商、共用 source）只顯示 confirmed；全部記憶的快取保留給審核和舊引用；處理沒有 status 欄位的舊主檔 | W7 | 派工 |
| F4 | W5-S2 | 用 baseline／latest／edited 三方比對：同欄位兩邊都改且值不同時不靜默寫入，保留編輯並顯示衝突；不同欄位照常合併 | W5 | 派工（若需改 schema 要先問）|
| F5 | W3-I2 | 進料錯誤顯示時拆掉 `field:` 前綴 | W3 | 派工 |
| F6 | W6-I1 | 定稿去重改成比對同範圍、同日期的所有快照指紋，不只比對最近一次 | W6 | **待使用者同意**（CLAUDE.md §8）|
| F7 | W10-I5 | 水位 DateTimeInput 的觸控目標 ≥ 44px | W10 | **待使用者決定做法** |

## 3. 修復 worker 的共同規則

- 先補回歸測試（Vitest；舊資料要用 `fake-indexeddb`），確認測試會失敗，修好後再確認通過。版面改動要同步更新版面契約測試（CLAUDE.md §6）。
- 只做最小修改。不改 `DB_VERSION`、schema、formatter 輸出、定稿／記憶規則、備份格式。需要改這些時，用 `orca orchestration ask` 停下來問，不准自行決定。
- 用 Node 22 跑 `npx tsc -p tsconfig.json --noEmit`、`npm test`、`npm run build`，三個都要通過。
- 用原重現腳本驗證：先複製一份，把埠號和 session 換成自己的（F#=54##、`--session F#`），在自己的 worktree 啟動 vite 後跑 3 次。腳本 exit 0 代表「還會重現」，修好後應該是「未重現」。測完關閉瀏覽器和 dev server。
- 不准 push。每組只 commit 在自己的分支，一個 commit 只做一件事，commit 訊息用中文。

## 4. 重測規則（原發現者）

- 在修復 worker 的 worktree 啟動 vite（用自己原本的埠號 53##），從自己的 worktree 跑原重現腳本 3 次，結果必須 3/3「未重現」。
- 重跑自己原計畫表中**同一主題的其他測試列**，檢查有沒有造成回歸（至少把原本通過、而且跟這次修改的檔案相關的那幾條重跑一次）。
- 不准修改任何程式碼。回報「通過」或「未通過」，附上證據；未通過的要寫出實際 vs 預期，以及推測的根因。

## 5. 整合

全部對齊後，Opus 依 F1→F5 的順序把修復 commit 合進 `test_fix`，解掉衝突，跑 `npm run check:release`，再重跑 9 支重現腳本，最後寫整合報告。不 push。
