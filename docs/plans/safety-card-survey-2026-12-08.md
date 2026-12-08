# 職安卡調查（2026-12-08）

## 決策（已與使用者確認）

- 來源：每個**已完成**工程條目（`TradeSection`）＝職安卡一個編號項目；人數沿用 `workerCount`，只填「職安卡取得人數」。
- 新欄位：`TradeSection.safetyCardHolders?: string`（與 `workerCount` 同為字串）。空白或缺欄位＝未調查；`'0'`＝皆未取得。
- 單日事實：不進記憶、不升 `DB_VERSION`（舊草稿缺欄位即未調查）。修改此欄位**不**讓條目退回未完成。
- 共用工地：同步當日草稿；新 migration 把 `safetyCardHolders` 加進 `tradeSections` 允許欄位。正式套用走 CI `production-database` 人工核准。
- 日報 formatter（`daily-formatter.ts`）、定稿快照、`outputText` 指紋**不變**。

## 輸出格式（新檔 `src/daily/safety-card-formatter.ts`）

```
職安卡:
泥作工班:
1.地磚貼飾(7工-3工取得、4工未取得)。
2.室內打底粉光(5工-皆取得)。

雜工:
1.打石(2工-皆未取得)。
```

- 依 `groupOutputTrades(report)`（只含已完成條目，順序沿用）分組。
- 工班標題：工種名稱 trim 後以「工」或「工班」結尾則原樣，否則加「工班」；後接半形 `:`。
- 項目名稱：該條目工項的 `taskTextSnapshot` trim、去空、去重（保留首次順序），以「、」串接；不含樓層／位置／備註。無工項名稱的條目不輸出。
- 結果：X＝N →`皆取得`；X＝0 →`皆未取得`；其他 →`X工取得、(N-X)工未取得`。每項結尾 `。`。
- 編號在每個工班內從 1 起，只算實際輸出的項目；沒有任何項目的工班整段省略；工班間空一行。
- 沒有可輸出項目時回傳 `''`。

## 檢查（`safetyCardIssues(report)`，只看已完成條目）

- 未調查（空白）：提示「未調查」，不擋複製，該項不輸出。
- 不是 0 或正整數（`/^(0|[1-9]\d*)$/`），或大於 `workerCount`：錯誤，**擋「複製職安卡」**，不擋日報複製／定稿，該項不輸出。

## 介面

- 工程條目編輯器「人數」下方：`TextInput` label「職安卡取得人數」、`inputMode="numeric"`、`data-daily-field="safetyCardHolders"`，說明文字「空白＝未調查」；唯讀／鎖定時停用；觸控 ≥ 44px。
- 檢查與預覽 BottomSheet：日報預覽下方加「職安卡」小標、未調查／錯誤清單、職安卡預覽文字（空時「尚無職安卡資料」）；footer 加「複製職安卡」（`data-daily-action="copy-safety-card"`），空或有錯誤時停用；viewer 可用；只複製，不定稿、不建快照、不計記憶。回饋「已複製職安卡。」。

## 任務拆解

| # | 負責 | 內容 | 相依 |
|---|---|---|---|
| T1 | Codex | 型別、formatter、檢查、controller 更新方法、payload-safety、單元測試 | — |
| T2 | Codex | migration + DB 行為測試 | — |
| T3 | Codex | 編輯器欄位、預覽區、複製動作、版面契約測試 | T1 |
| T4 | Sonnet | agent-browser 手機寬度驗收 | T3 |

## 驗收標準

1. 上方範例（泥作、石材、油漆、欄杆鐵件、防水、樓梯扶手、模板）由對應條目產生**逐字相同**輸出；另有雜工（標題不加工班）、未調查省略、錯誤省略、同名工項去重、空結果 `''` 的單元測試。
2. `formatDailyReport` 既有測試全過且輸出不變。
3. 改 `safetyCardHolders` 後條目 `status` 維持 `complete`；欄位隨草稿保存／重新載入保留；產生 `set tradeSections.safetyCardHolders` 欄位 mutation。
4. `assertRenderablePayload` 對非字串 `safetyCardHolders` 拒絕。
5. DB：含 `safetyCardHolders` 的 upsert 與 set 被接受；未知欄位仍拒絕；`anon_execute` 皆 false。
6. `npx tsc -p tsconfig.json --noEmit`、`npm test`、Node 22 下 `vite build` 皆過。
7. 360／390／430px：無水平捲動、新欄位與按鈕 ≥ 44px、預覽文字正確、複製內容正確、錯誤時按鈕停用、重新整理後保留。

## 尚未涵蓋

- 舊版 PWA 整筆 upsert 同一條目可能把欄位蓋空（更新後消失，不處理）。
- 正式 Supabase／實機手機驗收需另行進行。
