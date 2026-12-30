# 設定首頁 B 方案與首頁顯示子頁

## 分工與交付順序

共用工作目錄只派 **1 位 Claude Sonnet 5.6，effort medium**。首頁、計數與開關共用同一渲染入口，路由和契約要同批更新。下節整段交給實作者。完成後由另一位 Codex 依末節獨立驗收，只寫 artifacts 下的證據。兩人均不 commit、不 push、不覆蓋其他人的變更。

## 實作任務書

先讀 CLAUDE.md、docs/adr/015-settings-home-and-subpages.md、024-today-hub.md，以現行 React 程式和 ADR-024 的返回規則為準。對照 artifacts/settings-design/ 下 B.dc.html、Home.dc.html、preview.png 的第二、第四欄。只取版面和文字。依序做以下工作，僅可改下列具名檔案。全站繁中，保留清單子頁版面與操作。禁止新增依賴、修改 DB_VERSION、schema、SQL、migration、備份格式、formatter、驗證、記憶、定稿或同步邏輯。導覽、聚焦和讀取不得標 dirty、保存或排入同步。

### 1. 先補契約，再接路由與資料

先按第 3 節更新測試，確認舊版因預期差異失敗。以下程式路徑均相對 src/app/。

- state.ts 的 AppRoute 在 settings 分支新增 page 'home-visibility'。application.ts 的 parseRoute 將 #settings/home 精確映射到該頁。#settings 仍是 settings/home（內部 page 'home'），保留所有舊網址轉向。
- settings-route-runtime.ts 的 renderSettingsRoute 只讓 page 'data' 走 backup 與 refreshSettings。新頁直接掛載，不能落入目前的 backup 兜底。保留 memory 審核初始化。首頁同時讀 listMemoryCandidates() 和下表六組資料，沿用 src/settings/views/settings-view.ts 的 refreshSettings 所用匯入與水位 repository。新增檔 settings-home-counts.ts 匯出 loadSettingsHomeCounts(): Promise<SettingsHomeCounts>，型別為下表六個 key 到 number 的 Record。各取空搜尋時頂層列長度，包含真實的 0。

|依序顯示|href|key 與單位|讀取|
|---|---|---|---|
|工種・廠商|#settings/daily/trade-tasks|trades 工種|listMemories('trades', undefined, 'all')，含候選，不加廠商、工項或職稱|
|位置|#settings/daily/locations|locations 個|listMemories('locations')|
|材料|#settings/daily/materials|materials 類|listMaterialTypes()，不計子項|
|特殊事項|#settings/daily/templates|templates 則|listTemplates()|
|水位井位|#settings/water|water 井|src/water-level/repository.js 的 loadPoints()，不計讀值|
|工地名稱|#settings/daily/sites|sites 個|listMemories('sites')，不計帳號工地|

- 每次進首頁重新 Promise.all，等 isCurrent() 通過才發佈候選與數量。不要輪切 activeSection 或拿上次 settingsRows 快取。react-settings-route.tsx 的 mountSettingsPage、SettingsRoute 依序傳可選 counts?: SettingsHomeCounts 給 react-settings.tsx 的 SettingsHome，保留其他頁無參數呼叫。缺值用「—」，讀取失敗走既有錯誤提示，不顯示假零或前工地資料。SettingsRoute 在首頁 fallback 前分派匯出的 HomeVisibilitySettings（無必填 props，沿用井位的工地 key 以重載）。

### 2. 在 react-settings.tsx 完成兩頁

沿用 SettingsFrame、inert、殼層左上返回，首頁「← 今日」、子頁「← 設定」各一次。先跑 `npx @astryxdesign/cli@0.7.17 build "mobile settings grid"`，既有頁不重建模板。以 `npx @astryxdesign/cli@0.7.17 search switch` 等確認元件，對每個採用的元件先執行 `npx @astryxdesign/cli@0.7.17 component <Name>` 查實際 props。改框架前讀同版 docs layout。用 Astryx 排版、元件 props 與既有 theme token，無原生 div/span 排版、硬編 hex/px、新 CSS 或全域主題覆寫。

1. 設定標題下保留 ReadOnlyNotice。只在 appState.memoryCandidates.length > 0 顯示整列連結「N 筆新詞等你確認」到 #settings/memory，零筆無空位，仍可直接開審核網址。
2. 上表逐列填滿兩欄三排，左對齊圖示、名稱、數量，井位量測綠，其餘施工橘。細線分隔、無圓角卡片。整格單一可聚焦連結，圖示對輔助技術隱藏，讀出名稱和數量。
3. 「偶爾才用」一排四鍵，依序共用工地 → #settings/account、同步 → #settings/debug、備份 → #settings/data、首頁顯示 → #settings/home。下方用一行非互動摘要呈現 accountSites 依 accountActiveSiteId 找到的名稱或「本機模式」及「待同步 N 筆」（accountPendingCount，含 0，正數明示「未同步」）。長名可換行，筆數不得被擠掉。保留未登入的共用提示與末尾「版本 {APP_VERSION}」。移除重複 account 入口。
4. HomeVisibilitySettings 用 SettingsFrame 標題「首頁顯示」，說明「選『今日待辦』要出現哪幾項。」（畫面引號依 Home.dc.html）。沿用 homeVisibilityItems 順序 daily 施工日報、safetyCard 職安卡、water 水位、finalize 定稿複製。每列有名稱、有效狀態「顯示／隱藏」、具可存取名稱與 checked 語意的開關。整列一次操作只變更一次，支援 Tab、空白鍵與可見焦點。沿用 src/today/home-visibility 的 loadHomeVisibility、saveHomeVisibility，載入完成前防誤寫，切換立即存原始四布林值。用 effectiveHomeVisibility 顯示，daily 關時職安卡和定稿複製各禁用並顯示「需先開啟施工日報」，保留兩者原偏好，水位獨立。不得寫入草稿或雲端。

### 3. 測試與決策紀錄

- tests/unit/settings-grid-contract.test.ts 改掉首頁 List 和大 ToggleButton 斷言。測六格順序、單位、相異數量及零、無卡片、四鍵與版本、首頁沒有開關、子頁四開關。保留 MasterSettings 表單測試。
- tests/unit/settings-navigation-contract.test.ts 更新「主檔」、原地開關及空清單仍有入口的假設。以 settingsMarkup 分別注入零與多筆候選、本機、共用長名、有待同步及唯讀狀態，斷言 account 僅一處、空審核直達及所有 href。還原 fixture。tests/unit/today-navigation-contract.test.tsx 補兩個 hash 的 parseRoute 與殼層返回契約。
- 新增 tests/unit/settings-home-counts.test.ts，mock repository 驗證參數及六個相異長度，涵蓋候選、空資料、再次載入與拒絕讀取。不得以固定示意值取代查詢。
- tests/e2e/astryx-settings.spec.ts 加 settings/home 到 360、390、430 路由矩陣。原位置測試改由 href 找整格，以 touchscreen.tap 實點左上內縮 3 的位置，保留跳轉斷言。補下節手機尺寸、開關、重新整理與今日回歸流程。沿用既有新增工地和井位案例，新增前、後及刪除後回首頁比對原數、+1、原數。保留既有 CRUD、取消、備份與警告覆蓋。
- 新增 docs/adr/027-settings-home-grid.md，交代現場減少掃讀、兩層導覽、零候選隱藏與直達、計數口徑、共用及同步狀態、偏好不變，以及取代 ADR-015 哪些首頁規則、承接 ADR-024。完成條件為下節全過，交付檔案清單、指令結果與尚未驗證項目。

## Codex 獨立驗收

在同一 checkout 先查 git status --short、git diff --stat、git diff --check，另讀新檔。比對任務書白名單及禁止項，排除既有他人改動。PowerShell 逐項執行，每步檢查退出碼。

```powershell
npx tsc -p tsconfig.json --noEmit
if ($LASTEXITCODE) { throw '型別失敗' }
npm test
if ($LASTEXITCODE) { throw '單元失敗' }
foreach ($base in './','/daily-report-web/') {
  $env:BASE_PATH = $base
  npx -y -p node@22 node node_modules/vite/bin/vite.js build
  if ($LASTEXITCODE) { throw "建置失敗 $base" }
}
Remove-Item Env:BASE_PATH
npx playwright test tests/e2e/astryx-settings.spec.ts
if ($LASTEXITCODE) { throw '設定 E2E 失敗' }
npx playwright test
if ($LASTEXITCODE) { throw '全套 E2E 失敗' }
```

使用獨立 PowerShell 工作階段。Node 25 不直接跑 Vite。Playwright 由既有設定管理隔離測試站 5317，不手動啟停任何站。人工驗收只用協調者已開的 5300，使用 agent-browser 獨立 session，絕不操作 settings session。

```powershell
agent-browser --session gridqa1230 open 'http://127.0.0.1:5300/#settings'
agent-browser --session gridqa1230 set viewport 360 844
agent-browser --session gridqa1230 snapshot -i
agent-browser --session gridqa1230 eval 'JSON.stringify([innerWidth,innerHeight,document.documentElement.scrollWidth,document.documentElement.scrollHeight,scrollY])'
agent-browser --session gridqa1230 screenshot artifacts/grid-360.png
agent-browser --session gridqa1230 set viewport 390 844
agent-browser --session gridqa1230 screenshot artifacts/grid-390.png
```

兩尺寸各跑下列流程。每次換頁重新 snapshot -i，以 `agent-browser --session gridqa1230 click @e1` 的形式操作當次實際編號。最後即使失敗也執行 `agent-browser --session gridqa1230 close`。

1. 今日齒輪 → 設定。兩頁記錄 viewport、scrollWidth、scrollHeight，寬不得超過 360／390。以 eval 取 getBoundingClientRect()，記錄六格、四鍵、提醒、返回、四開關實際命中區的寬高和四邊，寬高各 ≥44 CSS px。六格兩個 x、三個 y，四鍵同一排。用 elementFromPoint 核對中心及各邊內縮 3 的點確實命中同一操作，無遮擋。390×844 首頁在 scrollY=0、含提醒時也須版本底 ≤844、文件與內部主捲動區皆無垂直溢出。截圖核對長名、未同步、唯讀及無候選狀態。按實際前景與合成背景算 WCAG 對比，普通文字 ≥4.5:1，大字 ≥3:1。
2. 逐一點表內六格及四鍵，核對完整 hash、標題、返回設定。各清單清空搜尋比頂層列數，空頁為 0。以隔離測試資料驗證 N=0、N>0、點提醒進審核、審完返回更新，重新整理仍正確。共用與唯讀無線上帳號時用測試 fixture，標明模擬範圍。
3. 進首頁顯示、重整與直接開網址。先關職安卡、保留定稿開，再關施工日報。兩列均隱藏且鎖定，點擊無效，水位仍可切換。重整、返回設定再回今日，確認三項消失且水位符合偏好。重開日報，職安卡仍關、定稿仍開。Tab 及 Space 驗證開關，Enter 驗證連結，焦點可見。恢復原偏好。核對導覽前後草稿、dirty、outbox 無異動，切換只走既有本機偏好與分區保存。
4. 記錄各命令退出碼、通過／失敗／跳過數、量測值、截圖、console 和 page errors。任何錯路、假數、狀態遺失、額外寫入、尺寸或對比未達、測試失敗均不通過，附重現步驟及預期／實際。缺證據列未驗證。桌面手機模擬、本機自動測試、隔離 DB、線上 OAuth／Realtime 和手機實機分開回報。
