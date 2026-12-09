# ADR-021：離開共用工地與本機快取邊界

日期：2026-12-09。

## 決策

- 成員從工地詳細資料 BottomSheet 離開，先確認影響，再呼叫既有 `remove_site_member(siteId, 自己的 userId)`，不新增離開 RPC。
- 該帳號、該工地的 outbox 任何狀態仍有資料時禁止離開，包括待送、送出中、失敗、blocked 及衝突。讀取筆數失敗或尚未完成時也不開放離開，避免誤把未知當成零。
- 最後一位管理員必須先把另一位成員設為管理員，才可離開或降級自己。UI 預先提示，操作時重新讀取成員，後端仍負責最後一道權限與管理員數量檢查。
- 確認後再次檢查 outbox；離開目前工地時沿用 `switchActiveDataPartition`，暫停輸入、保存未落盤輸入並作廢舊背景同步，再檢查保存是否新增待送資料。若新增操作，保留成員資格並要求先同步。
- 成功移除成員資格後切到列表中的下一個工地，沒有其他工地則選擇 `null`。切換完成再清除舊分區，避免切換前保存把已刪除的快取重新建立。最後重新載入工地清單。

## 本機刪除與保留

所有連線只經 `src/data/db.js` 的 `openDatabase()`。不改 schema，以單一 transaction 清理四個 store 中 `userId` 和 `siteId` 同時符合的資料：

| Store | 現有 key 格式 |
|---|---|
| `draft_partitions` | `userId:siteId:reportDate` |
| `memory_partitions` | `userId:siteId` |
| `water_partitions` | `userId:siteId` |
| `sync_cursors` | `userId:siteId` |

以資料列的 scope 欄位精確比對，不用字串前綴刪除，保留其他工地、其他帳號及本機模式分區。

保留 `daily_reports`、`sync_outbox`、`sync_conflicts`、`sync_recovery_backups`、`memory_application_events`，以及上述四個 store 之外的所有資料。定稿是不可回寫的本機歷史，操作、衝突、修復備份及套用事件是診斷與復原證據，不因成員離開而消失。雲端工地內容也不刪除，日後須以加入碼重新申請。

成員移除與 IndexedDB 清理無法跨系統原子提交；移除成功後若裝置儲存失敗，畫面回報錯誤，可能仍留有快取，不能宣稱清理成功。

## 介面與相容性

工地頁先顯示目前工地與工地列；加入、建立及管理細節收進 BottomSheet。開關、頁籤與審核更多操作只保存在 React state，不寫入資料。

管理員每個工地呼叫一次 `list_site_people`，email 只用於顯示；RPC 尚未部署或讀取失敗時記錄載入診斷，退回 userId，不阻擋頁面。編輯者及檢視者不呼叫此 RPC，也不顯示管理區。
