# 日報啟動剖析：先定位阻塞，再做等條件 A/B

## 測試範圍

- 原始基準 `3f6bba2a`；Windows Chrome 159、390×844 行動版視窗、觸控、CPU 4× 降速。測試入口為同機 production build 的 `/daily-report-web/#daily`。
- 量測只使用 127.0.0.1、新版面各自獨立的瀏覽器 context，禁用 HTTP 快取和 Service Worker。啟動時不外連、不登入。既有資料組為 22 個模擬日期、945 個歷史工項，另有當日標記工種；每次驗證讀回該標記。這不是實機手機、正式站網路或真實共用工地的時間。
- `readyMs`：自導覽起到首個可見、未停用、也不在 inert 區域內的「新增施工紀錄」，再用實際點擊驗證。不是初次畫面有文字的時刻。
- `previewMs`：自導覽起，按照固定步驟開啟編輯器、選工種、填廠商、輸入第一筆工項，直到文字進入畫面上的未送出預覽。逐次驗證焦點仍在欄位，且沒有新增已提交工項。這是腳本流程時間，不是人打字需要的時間。
- `clickToPreviewMs` 起算點是實際新增按鈕的 click event；`inputToPreviewMs` 只量該筆工項 input event 到預覽 DOM 更新。這兩項用於檢查是否把等待從載入移到首次編輯。

## 先剖析原始基準

用有 sourcemap 的暫存版本記錄 Chrome CPU sampling、Long Tasks 及 bootstrap 的 User Timing，各跑 3 次全新及 3 次有草稿。剖析會干擾時間，因此這批不與無剖析 A/B 混比較。

| 觀察 | 全新（p50） | 既有草稿（p50） |
|---|---:|---:|
| 開始執行 bootstrap | 638.9 ms | 563.2 ms |
| 恢復記憶／水位分區，兩者平行 | 89.4 ms | 67.8 ms |
| 讀取對應日報草稿 | 3.4 ms | 21.2 ms |
| 讀取建議／記憶清單 | 8.8 ms | 11.3 ms |
| 所有 IndexedDB 活動區間聯集 | 113.5 ms | 147.8 ms |
| 最後一次應用程式 render 呼叫 | 288.2 ms | 308.8 ms |
| 可開始填 | 1064.3 ms | 1003.9 ms |

最大的已定位可移除工作是**外層內容已隨頁捲動，卻還測量是否要成為內層捲動區**。六次取樣都反覆出現 Astryx 的 `AppShell/observeMainOverflow.js` 與 `hooks/useScrollOverflow.js`。其中 `observeMainOverflow` 的直接樣本時間約為全新 p50 121 ms、既有草稿 p50 157 ms。這些是帶取樣的堆疊觀察，有包含 layout 和渲染尾部，不是可直接相加或保證能省下的時間。畫面解析、首次掛載及其他 tab 溢位邏輯仍存在。

另一個較大的區段發生在 bootstrap 開始前，包含資源載入、JS 執行與最外層掛載；不能全部算成某一個資料庫操作或某一塊 JS。依本次剖析，批次化 7 筆記憶資料庫讀取最多只針對約 7–15 ms 的等待，而且這些階段有重疊。沒有為了較早顯示按鈕而延後載入離線草稿、分區、日期校驗、寫回或同步。

## 單一變因

僅試作把 `WorkspaceFrame` 的外層 `LayoutContent` 設為 `isScrollable={false}`。外層 `AppShell` 和 `Layout` 本來就使用 `height="auto"`，按文件是由整頁捲動。保留內部編輯器、抽屜與真正需要獨立捲動的區域，也不改任何儲存、同步、路由或延後載入次序。以 A/B 的可用時間與實際草稿結果決定是否保留。

## 無剖析 A/B 結果：不採用候選

兩個 production build 使用同一來源快照與 lockfile，唯一產品差別是上述 prop。剖析、測試與片段渲染不重疊；正式 A/B 開始前已停止另一個本機渲染工作。Chrome `159.0.8154.58`、Node `v25.2.1`。每種資料模式各 n=9 配對，先各暖機一次但不計入，交錯 A/B、B/A；每次仍建立新的 context。以下 p90 在 9 筆抽樣下是最慢一筆，不宜外推。配對差為每組「候選減基準」後的中位數，負數才代表提早。

| 資料 | 指標 | 基準 p50 / p90 | 候選 p50 / p90 | 配對 p50 差 | 候選較快 |
|---|---|---:|---:|---:|---:|
| 全新 | 可開始填 | 1122.7 / 1228.1 ms | 1062.0 / 1346.6 ms | +25.7 ms | 3/9 |
| 全新 | 未送出預覽 | 3307.4 / 3812.7 ms | 3189.1 / 3846.1 ms | +12.8 ms | 4/9 |
| 全新 | 按新增到未送出預覽 | 1659.1 / 2027.0 ms | 1608.5 / 1910.2 ms | −95.4 ms | 6/9 |
| 全新 | 工項 input 到預覽 | 27.6 / 37.7 ms | 29.7 / 35.0 ms | +1.7 ms | 2/9（1 平手） |
| 既有草稿 | 可開始填 | 940.3 / 1150.3 ms | 987.8 / 1152.6 ms | +37.7 ms | 3/9 |
| 既有草稿 | 未送出預覽 | 2774.3 / 3188.0 ms | 2984.4 / 3438.8 ms | +82.3 ms | 4/9 |
| 既有草稿 | 按新增到未送出預覽 | 1372.6 / 1584.4 ms | 1469.1 / 1749.0 ms | +39.3 ms | 2/9 |
| 既有草稿 | 工項 input 到預覽 | 20.9 / 25.9 ms | 24.9 / 28.1 ms | +2.2 ms | 3/9 |

36 次皆可正常使用、不外連、未送出預覽正確且不掉焦點。候選與基準的首屏 JS 僅差 16 B；較少檢查不代表瀏覽器整條路徑會提早完成。全新的個別中位數看似快，但相鄰配對多數沒有改善，既有草稿更沒有受益。這輪不改捲動、日報或資料流程；只保留量測工具與報告。這組離線資料夾具驗的是本機資料讀回，沒有用 Service Worker 驗可離線開啟；已拒絕的試作不會被發布。

下一個值得驗證的地方是 **bootstrap 開始前的約 0.56–0.64 秒**：以同一版本用細分的 Chrome Performance trace 分開追 `EvaluateScript`、編譯和樣式／layout，再把 JS trace 對應到 bundle 模組和第一次 shell 掛載。只針對能實際省掉、不是延到打開第一個編輯器的工作做下一次變因對照。這輪沒有把套件熱點當成已確立的整體根因，也沒有為了改善測試數字而跳過舊草稿還原。

## 可重跑

從兩個乾淨快照各自使用同一版 Node 與相同 lockfile。`$env:BASE_PATH='/daily-report-web/'; npm run build` 建 production，分開存放兩份 dist。在安裝相同 Playwright 相依套件的專案根目錄執行：

```powershell
node scripts/benchmark-daily-startup.mjs --build <baseline-dist> --compare-build <candidate-dist> --label baseline --compare-label candidate --samples 9 --out <fresh.json>
node scripts/benchmark-daily-startup.mjs --build <baseline-dist> --compare-build <candidate-dist> --label baseline --compare-label candidate --samples 9 --compare-stored --out <stored.json>
```

剖析時另外以 `npm run build -- --sourcemap` 產生符號對映，腳本加 `--profile --samples 3 --out <profile.json>`。每次結果內的 `diagnostics.cpuProfile` 可以取出為 Chrome DevTools 的 `.cpuprofile`，用該次 dist 的 `.js.map` 對映 bundle 行欄位置。若要重現 bootstrap 分段，只在暫存源碼中於 `bootstrap()` 起頭放 `performance.mark('phase4:bootstrap-start')`，並在每個資料載入／最終 render 的 `await` 前後用 `performance.measure('phase4:<name>', { start, end })`；`--profile` 會輸出這些標記，不把探針加進應用程式。
