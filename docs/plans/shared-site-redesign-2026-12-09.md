# 共用工地頁重新設計＋檢視者唯讀（2026-12-09）

使用者已確認的目標（grilling Q1–Q13）。

## 目標與驗收
1. 管理員核准前看得出申請人是誰（顯示 email）。
2. 進共用工地頁第一眼看到目前工地；切換 ≤ 2 次點擊；建立／加入集中在單一入口。
3. 檢視者在日報、水位、記憶設定頁不會再碰到 alert：編輯類控制項隱藏，頁首顯示唯讀橫條。

## A. 共用工地頁（`src/app/react-account.tsx`）
- 由上而下：目前工地（只有一個工地時不顯示切換）→ 我的工地列表 → 「+ 加入或建立工地」→ 帳號＋登出 → 同步診斷連結 → 重新讀取。
- 工地列：名稱、角色、使用中標記、「切換」；管理員列附待審核筆數。點列開啟 BottomSheet：
  - 所有角色：加入碼＋複製；最底部紅色「離開工地」。
  - 管理員另有：改名（沿用 `RenameSiteSheet`）、待審核（主按鈕「核准為編輯者」，「⋯」內為「核准為檢視者」「拒絕」）、成員（email、角色 Selector、移除需確認；最後一位管理員不可降級或移除自己）。
- 「+ 加入或建立工地」BottomSheet：頁籤「加入／建立」，預設「加入」。建立後切換到新工地並顯示加入碼。沒有任何工地時，兩張表單直接攤在頁面上。

## B. 檢視者唯讀
- 日報、水位、記憶設定三頁：新增、編輯、刪除、排序、左滑、定稿全部隱藏；展開、預覽、複製保留。
- 頁首顯示「唯讀：你是此工地的檢視者，無法修改」。`workspace-events.ts` 裡的 alert 攔截保留，當作最後防線。

## C. 後端
- 新增 migration：`list_site_people(p_site_id uuid) returns table(user_id uuid, email text)`，回傳成員與待審核申請者。只有管理員能呼叫；以 security definer 讀取 `auth.users`；revoke public/anon，grant authenticated。
- 離開工地**沿用既有的** `remove_site_member(site, auth.uid())`：此函式已允許成員移除自己，並以 23514 擋下最後一位管理員。不新增 RPC。

## D. 離開工地流程
- 該工地本機仍有待同步資料時，不准離開，提示「請先同步，還有 N 筆待同步」。
- 離開成功後，刪除此裝置上該帳號＋該工地的草稿、記憶、水位分區快取與同步游標；保留 `daily_reports`、`sync_conflicts`、`sync_recovery_backups`。
- 離開的若是目前使用中的工地，就切到下一個工地，沒有其他工地時回到未選擇狀態。沿用既有的切換流程：先暫停表單、作廢舊的背景同步結果。
- 之後可用加入碼重新申請（`request_join` 已支援）。
- 文件：新增 ADR，更新 README「已知限制」。

## 不做
非管理員看的成員清單、通知、設定首頁的待審核數量。

## 分工（Orca codex workers，各自在 child worktree）
| Worker | 範圍 | 只可改 |
|---|---|---|
| w-backend | C | `supabase/`、`scripts/db-behavior-tests.mjs`（及其 shim）、API 契約檢查腳本 |
| w-account | A、D、repository、文件 | `src/app/react-account.tsx`、`src/account/`、`src/data/remote/site-repository.ts`、`src/data/local/`、`src/app/state.ts`、離開流程需要的 `src/sync/` 讀取點、`tests/unit/account-*`、`docs/adr/`、`README.md`、`docs/glossary.md` |
| w-viewer | B | 日報／水位／記憶設定的 React 檔、`src/daily/views/`、`src/app/workspace-events.ts`、對應的版面契約測試 |

## 驗證（由 Opus 執行）
合併三個分支 → `tsc --noEmit` → `npm test` → 在 Node 22 下 build → `node scripts/db-behavior-tests.mjs` → 在 360／430px 寬用 agent-browser 實際操作。回報時把「本機通過」「隔離 DB」「線上與實機未驗證」分開寫。
