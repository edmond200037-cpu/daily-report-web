# 施工日報｜效能與功能驗收

基準為 `d310416`，候選版套用 `src/app/react-daily-inputs.tsx`、`src/daily/work-input.ts` 和 `src/sync/engine.ts`。以下使用合成資料，不讀取正式帳號或工地資料。

## 重現方式

在隔離副本執行。基準副本也要放入同一份 `scripts/bench-daily.mjs`，不要混用兩版的產物。兩版用相同的鎖檔、Node、瀏覽器與機器。

```sh
npm ci
npm test
npm run build
npm run test:e2e:types
npx playwright install chromium
node scripts/bench-daily.mjs
```

- 如已有 Chromium，可用環境變數 `DAILY_CHROMIUM_PATH` 指向可執行檔。缺瀏覽器時 `node scripts/bench-daily.mjs --assets-only` 只量原始碼與建置，不代表互動通過。
- 本次使用 Linux、Node v24.24.0、Chromium 158.0.8127.0、390 × 844 CSS px、台北時區。腳本強制本機模式、全新瀏覽器環境、阻擋外站與 Service Worker，在臨時目錄建置正式版，從 `/#daily` 操作。
- 依序跑「基準、候選、候選、基準、基準、候選」。每輪每組 10 次暖身後量 50 次，表中是三輪各自分位數的中位數，不是把六輪資料混合計算。P95 使用最近秩法。
- 資料組是 3 筆施工紀錄／24 筆記憶工項，與 48 筆施工紀錄／720 筆記憶工項。每筆有 3 個既有工項，前 4 筆各連一筆進料。先驗證進料進入預覽，再交替填入「配管1」「配管2」，每次確認候選項與未儲存的輸出文字，結束檢查焦點和游標。
- 從瀏覽器收到 `input` 事件至預覽 DOM 出現新文字，用 MutationObserver 量測；不含網路、鍵盤輸入法、螢幕繪製與自動化往返。真機注音、離線升級、正式同步另外驗收。這不是整站速度或 INP。

## 量測結果

| 項目 | 基準 | 候選 |
|---|---:|---:|
| 3 筆／24 工項 P50（ms） | 5.3 | 6.7 |
| 3 筆／24 工項 P95（ms） | 8.4 | 10.9 |
| 48 筆／720 工項 P50（ms） | 7 | 5.6 |
| 48 筆／720 工項 P95（ms） | 15.9 | 10.3 |
| Vite 建置（ms） | 10,940 | 8,987 |
| TS/TSX 行數 | 8,341 | 8,369 |
| TS/TSX 位元組 | 576,228 | 577,538 |
| JS gzip 位元組 | 649,078 | 649,239 |
| CSS gzip 位元組 | 58,798 | 58,798 |
| 入口 JS + CSS gzip 位元組 | 705,518 | 705,679 |

`src` 的 TS/TSX 實體行數含空行、註解；另列 LF 正規化後位元組，避免只靠排版縮行。排除測試、宣告檔、產生的 `astryx-themes.ts` 和 `themes/site-paper/sitePaperTheme.ts`，不計 JS、CSS 與 SQL。gzip 是每個 JS/CSS 資產個別壓縮後加總；入口只加總 HTML 直接引用的 JS/CSS，不含圖片、字型或回應標頭。Vite 建置不含 tsc。

基準最大的三個 TS/TSX 檔為 `app/react-daily-inputs.tsx`（1,376 行）、`data/daily-repository.ts`（543 行）及 `sync/engine.ts`（482 行）。依入口追蹤，`sync/legacy-daily-recovery.ts` 未找到靜態匯入；`daily/entry-presentation.ts`、`modules/special/template.ts`、`shared/feedback.ts`、`shared/html.ts` 仍有測試使用。應先確認舊資料救援和範本需求，不應為了行數刪除。主題來源 `themes/water-theme.ts` 是建置輸入，不能只看執行時匯入。

## 如何判讀

大量資料的中位延遲降低 20%，但小資料由 5.3 ms 增至 6.7 ms，觀察到退步。負載波動明顯：候選版大量資料 P95 三輪分別為 9.3、32.3、10.3 ms。不能宣稱全站變快，也沒有證據支持 100 倍。

後續整合 `src/sync/recovery.ts` 及移除未引用的 `src/sync/legacy-daily-recovery.ts` 後，再獨立建置與跑一次相同兩組互動。此版為 8,329 行（比基準少 12 行，約 0.14%，並非 90%）、574,336 位元組；JS gzip 649,263、CSS gzip 58,798、入口合計 705,703 位元組（比基準多 185）。單輪小組 P50/P95 為 6.0/10.0 ms，大組 6.0/9.9 ms，僅作整合檢查，不混入上表三輪結果。

施工列表從逐列重掃所有工種，改為每次繪製只建立一次重複工種集合。48 筆時該函式由 48 次變 1 次，這是呼叫次數，不是整個畫面快 48 倍。基準已有 88 份單元測試檔、719 個通過案例；另用 `npm run test:e2e` 檢查完整填報與定稿文字、草稿、組字、設定及水位流程，不能用此基準腳本取代既有測試。
