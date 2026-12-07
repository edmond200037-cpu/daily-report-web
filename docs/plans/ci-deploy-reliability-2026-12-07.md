# CI 部署可靠性修復（2026-12-07）

核准前只驗證程式；唯一人工核准後，從觸發執行的同一 commit 重新建置官方產物，成功上傳後才允許資料庫變更。這樣不會拿等核准前建立、可能已過期的產物發布。

## 根本原因：已確認與推測

以下事故事實由協調者調查確認，本工作未核准、重跑或修改這些執行：

- [42377601480](https://github.com/edmond200037-cpu/daily-report-web/actions/runs/42377601480)：2026-11-07 建置，2026-12-07 才核准。`upload-pages-artifact@v3` 預設保留 1 天，`production-database` 可等核准 30 天；`deploy-pages@v4` 回報 `Found 0 artifact(s)`／`No artifacts named "github-pages" were found`。該次 DB migration 成功、Pages 失敗，造成前後端版本落差。
- [38115368558](https://github.com/edmond200037-cpu/daily-report-web/actions/runs/38115368558)：一直未核准，`database-deploy` 等待 720 小時後逾時。
- `concurrency.group: pages`、`cancel-in-progress: false` 讓等待核准的執行持續佔用群組；新推送排隊，又被下一次推送取代。10/11 至 12/07 約 20 次取消，2026-10-10 至 2026-12-07 沒有 Pages 部署。
- Node 20 警告來自 checkout v4、setup-node v4、upload-pages-artifact v3 內部的 upload-artifact v4、deploy-pages v4；警告不是這次部署失敗的原因。
- 基底 `860c70a8` 熱修把保留期改為 31 天，足夠涵蓋核准等待，但仍發布核准前最多 30 天的舊建置，也未修正建置與 DB 的順序。

推測／限制：未證實還有其他事故原因。本修復從流程順序推導可避免「官方建置失敗後才發現 DB 已變更」，尚未以正式 main 執行證明；GitHub Pages／DB 仍非原子交易。

本分支直接建立於 `860c70a8`，未以 `60d9f6a1` 為開工基底。工作期間查得 main 已指向 `60d9f6a1`（僅 Actions 版本變更）；PR 初次因此衝突，GitHub 未啟動 PR workflow。最後以 merge commit `87555610` 整合 main 並保留本次完整流程，整合前後檔案樹相同；因此對 main 的 diff 不再重列相同版本升級，對 `860c70a8` 的 diff 則包含兩份 workflow 的版本變更。

## 修改前後架構

修改前：

```text
push main / workflow_dispatch
  → database-tests
  → build：測試、雙 BASE_PATH 建置、上傳產物（原 1 天／熱修 31 天）
  → migration-review
  → database-deploy：等人工核准（最長 30 天）、history／dry-run／push、API 檢查
  → deploy：尋找之前上傳的產物、發布 Pages
```

修改後：

```text
push main / workflow_dispatch
  → database-tests
  → build：npm ci、測試、雙 BASE_PATH 檢查、always 摘要；無部署產物
  → migration-review：維持既有 migration 清單
  → release：唯一 production-database 核准關卡，僅 main，執行上限 20 分鐘
      → checkout 並斷言 HEAD == GITHUB_SHA
      → Node 22、npm ci、官方 BASE_PATH 建置、確認 dist/index.html
      → 上傳 github-pages（7 天），輸出 artifact_id
      → DB 測試依賴、固定 Supabase CLI 2.119.0
      → history 預檢 → 已遮蔽 dry-run 摘要 → push → migration 已完成
      → check-sync-api
  → deploy：同 run 的名稱／未過期／artifact_id 三重檢查 → Pages → URL 摘要
  → report：always 彙整所有 needs 結果與失敗／取消的復原指引
```

`release` 的 needs 為 `[build, migration-review]`，`deploy` 只依賴 `release`；`report` 即使前面失敗也會執行。非 main 的手動執行略過 release／deploy。保留 workflow 權限、觸發條件及 pages concurrency；deploy 單獨具備 pages write、id-token write、actions read，report 為空權限且無 secrets。`SUPABASE_DB_URL` 僅存在於 deploy-database 步驟環境。

## 修改檔案清單

| 檔案 | 責任 |
| --- | --- |
| `.github/workflows/deploy.yml` | 核准後建置、產物檢查、結果摘要、Actions 升級 |
| `.github/workflows/database-tests.yml` | 僅 checkout／setup-node 版本升級 |
| `scripts/deploy-database.mjs` | 將既有已遮蔽 dry-run 以縮排程式區塊寫入 Summary；push 成功後加完成行 |
| `tests/unit/deploy-workflow-contract.test.ts` | 4 個純文字契約測試；無 YAML 套件 |
| `docs/plans/ci-deploy-reliability-2026-12-07.md` | 本文件 |
| `supabase/README.md` | 更新發布順序及復原操作 |
| `CLAUDE.md` | 僅更新 §7 的 pipeline 句子 |

未變更 src、migration 檔案、migration history、preflight、遮蔽規則或 dry-run → push 順序。

## Actions 版本差異

以 `gh api repos/<repo>/releases?per_page=100` 逐份讀取所有跨越 major 的 release notes（exit 0），再讀取 v7 checkout、v3 setup-cli、v5 upload-pages-artifact 的 action.yml 核對使用中的介面。Action runtime Node 24 與應用程式 Node 22 是兩件事，所有 setup-node 的 `node-version: 22` 都保留。

| Action | 跨越 major／破壞性差異 | 對本專案影響 |
| --- | --- | --- |
| checkout v4 → v7 | [v5](https://github.com/actions/checkout/releases/tag/v5.0.0)：Node 24，runner ≥2.327.1；[v6](https://github.com/actions/checkout/releases/tag/v6.0.0)：認證移到獨立檔案；[v7](https://github.com/actions/checkout/releases/tag/v7.0.0)：ESM、阻擋 pull_request_target／workflow_run 的 fork checkout，新增 allow-unsafe-pr-checkout | 使用 GitHub ubuntu-latest，無容器內 Git；事件為 push、workflow_dispatch、pull_request、workflow_call，無上述 fork 特權事件。既有 fetch-depth 等輸入仍適用；不開啟 unsafe 選項。 |
| setup-node v4 → v7 | [v5](https://github.com/actions/setup-node/releases/tag/v5.0.0)：Node 24，自動依 packageManager 開 cache；[v6](https://github.com/actions/setup-node/releases/tag/v6.0.0)：自動 cache 限 npm；[v7](https://github.com/actions/setup-node/releases/tag/v7.0.0)：ESM、移除 dummy NODE_AUTH_TOKEN、增加 cache outputs | 保留 Node 22，build／release 明確 `cache: npm`；database-tests 原有設定不變。未發布 npm，不依賴 dummy token。 |
| upload-pages-artifact v3 → v5 | [v4](https://github.com/actions/upload-pages-artifact/releases/tag/v4.0.0)：不包含 dotfiles；[v5](https://github.com/actions/upload-pages-artifact/releases/tag/v5.0.0)：內部升 upload-artifact v7（Node 24），新增 include-hidden-files | 本機正式 BASE_PATH 建置後 `find dist -name '.*'` 無輸出；無隱藏檔依賴，不啟用該選項。保留預設名稱 github-pages，artifact_id output 維持支援。 |
| deploy-pages v4 → v5 | [v5](https://github.com/actions/deploy-pages/releases/tag/v5.0.0)：Node 24 | GitHub.com Pages；保留 deployment id、page_url output。實際發布待線上驗證。 |
| supabase/setup-cli v1 → v3 | [v2](https://github.com/supabase/setup-cli/releases/tag/v2.0.0)：composite，省略版本時偵測 lockfile／latest；[v3](https://github.com/supabase/setup-cli/releases/tag/v3.0.0)：以 npm 安裝、移除 github-token，支援固定版本 | 未使用 github-token；精確 `version: 2.119.0` 不變，避免 CLI 本身升級。已由 action.yml 確認 fixed version 受支援；實際 runner 安裝待線上驗證。 |

## 測試與驗證報告

本機使用 Node v22.23.5；未載入正式 DB secrets、未操作正式資料庫。前置沙箱的 npm 快取／Docker 存取失敗，改在授權範圍重跑後取得以下結果。

| 命令 | Exit code | 關鍵輸出 |
| --- | --- | --- |
| `npx -y @action-validator/cli .github/workflows/deploy.yml` | 0 | 無驗證錯誤 |
| `npx -y @action-validator/cli .github/workflows/database-tests.yml` | 0 | 無驗證錯誤 |
| `docker run --rm -v "${PWD}:/repo" -w /repo rhysd/actionlint:latest` | 1 | 僅既有 migration-review 的 SC2016（sed 單引號刻意保留 `$`）；保留該 job 原文 |
| `docker run --rm -v "${baseDir}:/repo" -w /repo rhysd/actionlint:latest deploy.yml`（暫存的 860c70a8 原版） | 1 | 相同 SC2016，證實不是本次引入 |
| `docker run --rm -v "${PWD}:/repo" -w /repo rhysd/actionlint:latest -shellcheck=` | 0 | workflow 語法／表達式檢查通過，未宣稱完整 ShellCheck 通過 |
| Git Bash 執行暫存 `simulate.sh` | 0 | 執行從 YAML 擷取的原始 bash／jq；4/4 assertions passed |
| `npx -y -p node@22 npm test` | 0 | 72 files passed；458 passed、1 expected fail（共 459）；包含 4 個新契約測試 |
| `npx -y -p node@22 npx tsc -p tsconfig.json --noEmit` | 0 | 無型別錯誤 |
| `BASE_PATH=/daily-report-web/ npx -y -p node@22 node node_modules/vite/bin/vite.js build`（PowerShell 以 env 設定） | 0 | 3425 modules、dist/index.html、service-worker.js；有既有 use client／大 chunk／混合動態匯入警告 |
| `find dist -name '.*'`（Git Bash） | 0 | 無輸出，未發現隱藏檔 |
| `git diff --check` | 0 | 無空白錯誤 |
| `npx -y -p node@22 node --check scripts/deploy-database.mjs` | 0 | 腳本語法通過，未連線 DB |
| `gh pr checks 5 --watch --interval 10` | 初次 1；解決衝突後 0 | 初次無 checks；整合 main 後 database pass，25 秒、50 passed |
| `gh api repos/edmond200037-cpu/daily-report-web/check-runs/146685766914/annotations` | 0 | 0 annotations |
| `gh run view 47835657710 --log`（只顯示摘要） | 0 | Node.js 20／Node 20／node20 搜尋結果 0；Database behavior checks: 50 passed |

產物模擬只替換 `gh api` 的資料來源，執行 YAML 原始 bash/jq 邏輯，不連 GitHub 或 DB。暫存 JSON／腳本不提交；present（名稱 github-pages、id 123、expired false）exit 0，expired／missing／id mismatch 各 exit 1，且都在 Summary 出現 Re-run all jobs 指引。這證明分支邏輯，不代表實際 Actions 產物服務已驗證。

| 情境 | 預期行為 | 驗證方法與目前狀態 | 驗證階段 | 合併後仍需驗證 |
| --- | --- | --- | --- | --- |
| 1 正常完整部署 | 檢查 → 核准 → 官方建置 → 上傳 → DB → Pages → 摘要 | 本機已驗證：測試、型別、建置、契約；完整流程待線上驗證 | PR 可驗證本機部分；完整鏈須合併 main 並人工核准 | 正式 release、CLI 安裝、API、實際 Pages URL／產物 |
| 2 人工核准延遲 | 核准後才建產物，checkout 仍為該次 SHA | 本機已驗證：順序／SHA 契約；長時間等待待線上驗證 | PR 契約可驗證；實際等待須 main 核准 | 核准後產物建立時間、同一 SHA |
| 3 產物遺失或過期 | pre-check 停止，顯示重建指引 | 模擬驗證：存在 0；過期、遺失、ID 不符各 1 | PR 可模擬；實際過期須 main 執行 | 真實 artifact API／保留期與復原 |
| 4 網站建置失敗 | build 失敗或 release 官方建置失敗，均未動 DB | 本機已驗證：建置／上傳先於 DB 的契約；失敗分支依順序推導 | PR 契約可驗證；runner 故障待線上驗證 | 官方建置失敗時無 DB 步驟執行 |
| 5 資料庫部署失敗 | 不發布前端，保留已遮蔽 dry-run 摘要，禁止自動回滾 | 本機已驗證：依賴契約與程式檢視；未製造 DB 故障 | PR 靜態可驗證；實際 DB 行為待線上驗證 | 預檢／dry-run／push 錯誤與遮蔽摘要 |
| 6 DB 成功但 Pages 失敗 | 保留同次產物，修復後只重跑 deploy | 模擬驗證：產物識別；DB／Pages 非原子仍有風險 | PR fixture 可驗證；真實故障須 main | 同 commit／產物復原、版本落差窗口 |
| 7 重跑失敗 job | 7 天內重跑 deploy；過期全重跑、重新核准，同 SHA 重建 | 模擬驗證：復原訊息；migration history 冪等沿用原邏輯 | PR 可驗證提示；實際重跑待線上驗證 | needs output 跨重跑、重新核准、略過已套用 migration、409／Multiple artifacts 及 workflow_dispatch 新執行備援，待線上驗證 |
| 8 多次推送 main 併發 | 保留 pages 序列；舊核准阻塞時 Reject 不再需要的執行 | 本機已驗證：group／cancel-in-progress 契約；佇列規則推導 | PR 契約可驗證；併發須 main | 真實排隊／取代行為與人工 Reject 操作 |
| 9 Node 20 警告是否消除 | 所用 Actions 與內部依賴不再使用 Node 20 | 本機已驗證：版本契約、官方 release notes；PR database-tests 通過且無 Node 20 annotations／log 警告 | PR 可看 checkout/setup-node v7；release／deploy 必須 main 核准 | release／deploy 與全部傳遞依賴的實際 annotations，待線上驗證 |

PR：[CI：核准後建置與部署可靠性修復 #5](https://github.com/edmond200037-cpu/daily-report-web/pull/5)，分支 `ci/deploy-reliability`。`gh pr checks 5 --watch --interval 10` 已等待 [47835657710](https://github.com/edmond200037-cpu/daily-report-web/actions/runs/47835657710) 完成，實作整合 commit `87555610` 的 database job 通過（25 秒、50 passed）；check-run 146685766914 的 annotations 為 0，完整 log 的 Node 20 警告關鍵字比對也為 0。這只涵蓋 PR 的 checkout/setup-node 與資料庫測試，不能當作正式 release／deploy 的證明；後續僅補記文件仍會自動觸發 PR checks，最終狀態另於 PR 與交付回報列出。

提交紀錄：`9b366ff0` 核准後建置、`9d3de400` Actions 升級、`134dd932` 契約測試、`2b878dc9` 診斷與復原文件、`87555610` 整合 main；最後的文件驗證紀錄 commit 見 PR。各新提交均含指定 Co-Authored-By。

## 失敗復原操作

- build/test 失敗：修正後重新推送；未動資料庫。
- release 在官方建置失敗：未動資料庫；修正後重新推送。
- release 在 migration 失敗：前端未發布；依 summary 的 dry-run 輸出排查，禁止自動回滾；修正後 Re-run failed jobs（db push 依 migration history 略過已套用者）。若重跑時上傳產物回 409，或 deploy 出現 Multiple artifacts，改在 main 用 workflow_dispatch 開新執行（先確認 main HEAD 仍是同一 commit）；需重新核准，已套用的 migration 會略過。若 API 檢查失敗，先核對契約／帳號設定，再重跑；DB 可能已成功。
- deploy 失敗、產物仍在（7 天內）：Re-run failed jobs，只重跑 deploy，同一 commit、同一產物。
- 產物已過期：Re-run all jobs（需重新核准；重建同一 commit；migration 已套用會略過）。若重跑時上傳產物回 409，或 deploy 出現 Multiple artifacts，改在 main 用 workflow_dispatch 開新執行（先確認 main HEAD 仍是同一 commit）；需重新核准，已套用的 migration 會略過。部署前檢查的原文：

  > 產物不存在或已過期：請對此執行按 Re-run all jobs（或對同一 commit 重新 workflow_dispatch），會在核准後重新建置；資料庫 migration 已套用者會被略過。

  workflow_dispatch 是 ref 選擇；main 已前進時不是同一 commit，應優先對原執行 Re-run all jobs。保留天數不是保證產物一定存在，人工刪除也會觸發 pre-check。
- 有舊的執行卡在等核准：不需要就 Reject，否則較新的推送會一直排隊被取消。

本工作僅準備復原指引與模擬，不核准、不重跑、不合併 PR。

## 尚未解決的風險

- 仍保留原 concurrency；單一待核准執行仍會阻塞，須人工管理 Reject，不宣稱佇列堵塞已自動解決。
- DB 與 Pages 無跨服務交易。DB push 或 API 檢查後 Pages 失敗仍有版本差，必須採向前修復；不可自動回滾 migration。
- release 上限 20 分鐘；依賴安裝、建置或外部服務過慢仍可能逾時。這個上限不延長 GitHub 的核准等待上限。
- 同一 commit 重建仍可能使用不同 npm registry／可移動 Action major tag；鎖檔與固定 CLI 降低漂移，未宣稱逐位元重現。
- 已確認：產物上傳後 DB 失敗再重跑 release，upload-artifact v4+ 同名上傳可能回 409；[deploy-pages v5 的 getArtifactMetadata 原始碼](https://github.com/actions/deploy-pages/blob/v5/src/internal/api-client.js#L79-L91) 會在同一次執行找到多於一個同名 github-pages 產物時直接拋出 Multiple artifacts 錯誤，並非自動挑選或替換。上述條件的實際重現與 workflow_dispatch 新執行備援仍待線上驗證。
- 環境 Required reviewers 與 github-pages 保護規則屬遠端設定；若 github-pages 原已另設 reviewer，仍需管理者檢視，程式未新增第二個 production-database gate。
- SC2016 是既有 migration-review 的 ShellCheck 提示，因明定該 job 只升版本而保留；正式完整部署、過期後復原、併發及 release/deploy Node 20 annotations 都待線上驗證。

## 回滾方案

revert 此 PR 的 merge commit（以新 PR 審核），不回退 DB migration。流程設計回到 `860c70a8` 的核准前建置／上傳 31 天產物、database-deploy 後部署狀態；若 main 已另合併版本升級 `60d9f6a1`，那些獨立升級仍保留，Git revert 不會撤銷別的 PR。回滾後舊產物與長核准等待、佇列阻塞風險重新存在。
