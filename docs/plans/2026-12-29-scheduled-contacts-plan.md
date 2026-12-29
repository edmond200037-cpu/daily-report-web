# 預定聯絡事項跨日帶入計畫

## 待決事項

### 阻擋實作的決策

**Q1．加入後，資料齊全的工種是否仍須強制退回未完成？** 這只擋住加入後的狀態規格與最終驗收，其他工作可以先做。

需求第 44 行屬補充條件。假設「混凝土／乙廠商」已填 3 人及「養護」，加入「澆置」後仍符合驗證。依 `PRODUCT.md:30`、`CLAUDE.md:104`，完整性由內容決定。`src/daily/input-workflow.ts:16-21,32-41` 在合併時重算，`src/daily/daily-controller.ts:30-36,80-81` 連手動標成 `draft` 後也會重算，`src/data/daily-repository.ts:158-161` 儲存時再算。樓層可空白，「不計人數」也可完整（`src/daily/daily-validator.ts:11-27`、`docs/adr/023-safety-card-groups.md:11`）。

**建議由需求方確認改為「新增後重算，缺資料才退回草稿，已齊全則提醒核對」**。驗收要看保存及重載後狀態。若堅持強制退回，先決定何時恢復、重載與共編如何保留，另行授權調整完整性契約。不得清空人數、插入空工項或繞過驗證。未裁定前不可將這一條報為通過。

### 不阻擋實作的邊界與建議

下列是本計畫採用的解讀，沒有使用者確認的部分要在交接時保留標記。R1～R3 見 [需求第 24～35 行](2026-12-29-scheduled-contacts-requirements.md#需求使用者已對齊)，第 39～46 行是補充。

| 編號 | 查核結果與取捨 |
|---|---|
| N1 記憶 | `docs/adr/014-current-memory-and-sharing-contract.md:5-8`、`PRODUCT.md:31` 要求有效套用去重，第 4 次確認。`src/app/workspace-events.ts:40-60` 換日只保存，沒有主動學習。後續明確提交會掃整份日報，日期及列 ID 都是事件身分，所以不同日副本可能各計一次，即使只編了其他列。依需求第 52 行沿用此行為，未發現必然違反 ADR-014。不可承諾跨日只計一次。舊說明 `docs/glossary.md:23` 的「成功定稿才提交」及 `docs/input-workflow-2026-09-30.md:18-21` 的換日計次均不能用來增設提交點。另有舊風險，手打「澆置 30方」轉施工後，工項的記憶收集直接讀全文，只有標準尾綴會被拆進備註（`src/daily/carry-forward.ts:42-53`、`src/settings/memory-applications.ts:21-22,30-34`）。若要調整清洗規則須另確認。 |
| N2 歷史身分 | 聯絡及子項沒有跨日來源鍵（`src/domain/daily.ts:10-11`）。刪除、舊版漏帶、預開空稿無法分辨。按最近一次出現的同工種、廠商、工項判斷改期，含中間又隔空稿的情況。當同一日有兩個同名不同日期的項目，兩日期並存。只改文字或換廠商無法可靠追蹤。提示「一次」解讀為同一畫面同一項一列，重開仍可見，無永久已讀紀錄。建議逐項加入，避免把已刪除的歷史項目整批加入。 |
| N3 日期 | `src/daily/entry-workflow.ts:14-29,50-59,92-115` 接受無「預定」的日期前綴，日期選擇器寫入時省略年份，月份較小才推到明年。例：12/28 選隔年 12/31，存下的月日不足以辨別年份。沿用來源日解析及明示年份，不猜無法還原的日期，不改編輯器、格式或 formatter。A11 能處理，任意遠期排程未獲保證。 |
| N4 既有草稿 | R3 預設限較早草稿的到期項目，既有當日聯絡若明示同項改期，抑制舊提示。當天才手填、只存在當日的聯絡是否也要提示未確認，先沿用 `src/daily/carry-forward.ts:36-41` 排除當日來源。按加入只新增施工，不刪既有當日聯絡。「不留聯絡」適用於建立新稿。切工地載入無稿時先按現況只刷新提示，不擴充為自動建稿。 |
| N5 本機工地 | `src/data/daily-repository.ts:77-81,109-125` 本機以日期分區，共用才有帳號加工地隔離。不同本機名稱可能屬不同工地。建議當兩側可辨識且不同時，排除跨工地歷史提示，仍保留最近空稿作為不可回溯自動帶入的界線。名稱空白時無法確證歸屬，舊稿提示顯示來源日期及可用工地名，不改分區或擅自跳過近稿。 |
| N6 唯讀及零寫入 | A9、A10 檢查換日帶入、提示與加入造成的草稿、記憶與 outbox 變化。現有同步會收送，工地改名會對齊，離開舊日可能保存。尤其 `src/app/application.ts:125-130,169,197,211-213` 與 `src/app/sync-runtime.ts:158,266-271` 有獨立寫入路徑，viewer 對齊後又 flush 有風險，尚未動態重現。用乾淨且已對齊的測資及無提示對照組分離副作用。若換日或顯示提示本身寫入即失敗。若要求整個 App 含背景收件皆零寫入，須另定範圍，不停用同步來達標。 |
| N7 複製與並發 | 僅聯絡可保存、預覽，但 `src/app/react-daily.tsx:99-102,120-125` 沒有完整工種時停用複製。A1 驗複製需另配完整工種，A8 驗純聯絡。兩台離線裝置各自生成不同 UUID 時，既有欄位協定無法保證跨裝置語意唯一（`src/sync/field-mutations.ts:31-46,60-76`）。本次防同頁連按、過時結果與本機同日競寫，跨裝置未驗證。 |

## 一、分工計畫

基準為本工作樹 `52e88fce9f4ac1efb63aeacdd7d080390760921d` 與工作樹中未追蹤的需求檔。行號均指修改前。這份計畫是本輪唯一產物。`docs/data-model.md:3,8,11` 有舊版本與舊計次描述，實際版本依 `src/data/db.js:5` 為 19，計次依 ADR-014。以下工作待進入實作階段才執行，沒有啟動子代理或跑驗收。

**單一寫入者**為 Sonnet 5.6 子代理，依序領取 S1～S6。**另一個 Codex 子代理**獨立執行 V1、V2，唯讀程式、測試、文件，只留驗證產物於 `artifacts/` 及工具正常的忽略輸出。前一項交出檔案後才開始下一項。同一檔案不平行，驗證期間凍結修改。模型可用性在執行階段確認，不假稱已派工。

| 順序與負責人 | 檔案範圍 | 依賴與完成條件 |
|---|---|---|
| S1 Sonnet 5.6，先補回歸測試 | `tests/unit/daily-auto-date.test.ts`、`daily-date-switch.test.ts`、`daily-auto-date-presentation.test.tsx`、`sync-auth-epoch.test.ts`（同目錄），`tests/e2e/daily-safety-card-rollover.spec.ts` | 先讀守則、需求、本文。先跑原版對照，再加可重現的失敗案例，保留來源、分區與職安卡斷言。Q1 兩種狀態分開記錄。 |
| S2 Sonnet 5.6，分類與合併 | `src/daily/carry-forward.ts`、S1 的 `daily-auto-date.test.ts` | S1 後。A1～A4、A6、A7、A11 純函式與來源不變通過，既有到期合併語意保留。 |
| S3 Sonnet 5.6，保存與競寫 | `src/daily/daily-controller.ts`、`src/data/daily-repository.ts`、`tests/unit/daily-controller-save.test.ts`、S1 的 `daily-date-switch.test.ts` | S2 後。先補競寫測試，再加限定此次提交的保存前置檢查。一般 flush、衝突備份與初次空稿行為不變。 |
| S4 Sonnet 5.6，換日、提示與加入 | `src/app/workspace-events.ts`、`src/app/sync-runtime.ts`、S1 的 `daily-date-switch.test.ts`、`sync-auth-epoch.test.ts` | S3 後。A5、A8～A10 驗真實 controller 與假 IndexedDB。過期回應、連按、離線、儲存失敗重試通過。Q1 未裁定前只保留既有推導。 |
| S5 Sonnet 5.6，接畫面 | `src/app/react-daily.tsx`、S1 的呈現測試及 E2E | S4 後。日報頁能逐項操作，唯讀無按鈕，純提示不寫入，舊提示、預覽與編輯焦點正常。Q1 確認後補齊狀態驗收。 |
| S6 Sonnet 5.6，決策及交接 | 新增 `docs/adr/026-scheduled-contacts.md`，更新 `README.md` | S5 與 Q1 決議後。查編號未占用，記錄決議及限制，列變更清單、基準 SHA、測試命令與結果，交出工作樹。 |
| V1 Codex，獨立查核 | 唯讀 S1～S6、相關呼叫端及 §三自動檢查輸出 | S6 後。核對差異與行為，逐項記錄測試名稱、資料及 outbox 證據，兩種建置各有結果。 |
| V2 Codex，瀏覽器與交付 | 唯讀同一版本，`artifacts/scheduled-contacts/` | V1 後。兩種寬度各走 A1、A2、A5，交付 A1～A11 表、截圖、尺寸和未測項。失敗或阻塞如實列出。 |
| F Sonnet 5.6 修正 → Codex 複驗 | 限失敗所屬 S 任務檔案 | V1 或 V2 提供重現和預期後，驗證者先停，原實作者修正並交回。Codex 重跑失敗案例、相鄰回歸及完整關卡，舊報告不可當新版本證據。 |

全程不改需求、既有 ADR、資料模型、DB_VERSION、備份、formatter、定稿快照、記憶規則、Supabase、依賴或基準答案。不 commit、不 push、不碰正式站。若 Q1 選擇超出範圍，先退回決策人，不把它塞進 S3。

## 二、實作計畫

### 2.1 資料流及呼叫點

把「建立新稿」與「查詢提示」分開。新稿只取最近一份較早草稿，提示才向前查歷史。這樣即使沒有走換日流程，開啟日報也能看到待處理項目。下表為本工作樹搜尋到的受影響介面直接呼叫者，包含測試及動態匯入。測試路徑省略共同前綴 `tests/unit/`。

| 介面 | 呼叫者與相容性 |
|---|---|
| `switchDailyDate`、`automaticDailyDate` | 手動 `src/app/react-daily.tsx:84`，自動 `src/app/workspace-events.ts:20-30`，冷啟動 `src/app/application.ts:219`，回前景 `src/app/sync-runtime.ts:271`。另有 `daily-date-switch.test.ts:28-44`、`tests/e2e/daily-single-page.spec.ts:254-276`。保留單參數與延後換日。 |
| `prepareTodayDraft`、`applyDueContacts` | 正式入口分別為 `src/app/workspace-events.ts:48`、`src/daily/carry-forward.ts:74`。前者另見 `daily-auto-date.test.ts:40,78,86,119,149,180,191,196,200`、`phase1-data.test.ts:168-173`，後者見 `daily-auto-date.test.ts:56,63,70,72,90,95,106`。保留後者的輸入、回傳形狀及傳入順序，以呼叫端限制自動來源。 |
| `carryForwardTrades`、`carryForwardSafetyCards`、`possibleDuplicateTradeIds` | `src/daily/carry-forward.ts:74-76`、`src/app/react-daily-inputs.tsx:1101`，測試 `daily-auto-date.test.ts:138,171-176,205`、`phase1-data.test.ts:163-166`、`phase1-golden.test.ts:101`、`work-item-building.test.ts:47`。不改工項、職稱、棟號、重複標記。 |
| `contactTaskParts` | `src/daily/carry-forward.ts:40`、`src/daily/entry-workflow.ts:33,45`、`src/app/react-daily-inputs.tsx:832`，另見 `contact-scheduling-memory.test.ts:18,94-96`。保留解析介面，編輯、預覽共用路徑 `src/daily/entry-preview.ts:44-45`、`src/daily/views/daily-events.ts:103-126` 不動。 |
| `loadEarlierDailyDrafts`、`loadDailyDraftForDate`、`replaceReport` | 前兩者由 `src/app/workspace-events.ts:49-50` 讀取，另有 `src/data/daily-repository.ts:106-107` 的前稿查詢及 `src/app/sync-runtime.ts:93,131` 的指定日期查詢。replace 只在 `src/app/workspace-events.ts:54`、`src/app/sync-runtime.ts:95`。無需改查詢或 replace 簽章。 |
| `DailyController.flush`、`saveDailyDraft` | 正式程式只有 `src/daily/daily-controller.ts:51` 呼叫後者。前者由同檔 `:34`、`src/app/workspace-events.ts:41,57`、`src/app/sync-runtime.ts:78,158,269`、`src/app/application.ts:169,197,212`、`src/app/react-daily-inputs.tsx:88,419,983,1046`、`src/daily/views/daily-entry.ts:25,54,60,70`、`src/daily/views/daily-events.ts:58,88,121,159` 使用。新增參數可省略，既有進料、聯絡編輯器的副本提交及所有直接測試呼叫維持原路徑。 |
| `switchActiveDataPartition`、`refreshAfterSync` | 前者入口在 `src/account/account-controller.ts:42,79,221,300,384,454`，涵蓋選工地、離開、認證、重抓、建立。後者由 `src/app/sync-runtime.ts:164,234` 手動與背景同步共用。保留簽章。 |
| `automaticDateNotice`、`DailyDateNotices`、`DailyContext` | `src/app/workspace-events.ts:13,24,29,43-61`、`src/app/react-daily.tsx:39-52,80`、`src/app/react-shell.tsx:16-24,32-36`。SSR 入口 `daily-auto-date-presentation.test.tsx:12-18`、`viewer-presentation-contract.test.tsx:26-27`、`daily-sync-label.test.ts:24-32`，狀態斷言 `daily-date-switch.test.ts:33`。保留 pending portal 與原有 props，新增可選值。 |

交接前重跑 `rg -n 'prepareTodayDraft|applyDueContacts|switchDailyDate|contactTaskParts|automaticDateNotice|DailyDateNotices|loadEarlierDailyDrafts|replaceReport\(|saveDailyDraft\(|\.flush\(' src tests scripts`，核對新增介面、mock 與呼叫端。下列函式名稱與型別是設計提案，行號指既有插入位置。

### 2.2 S2 · `src/daily/carry-forward.ts`

1. **逐項解析**（第 32～58 行）。抽出 `scheduledItems(source: DailyReportV3): ScheduledItem[]`。每列只留來源日、來源工地名、父子 ID、工種與廠商 ID／快照、原始 content、解析後 dueDate、text、note。每個子項用 `contactTaskParts(item.content, source.date)`，只將既有末尾 `（數量／規格：…）` 拆為 note。用標準 ISO 日期往返檢查排除 02/30 等無效日，不用今天或目標日補年。空白工項、只有規格、無有效日期不轉施工、不建立空殼。保留源資料，不以記憶清洗函式當比對鍵。
2. **只複製未到期列**。新增 `carryForwardContacts(source: DailyReportV3, date: string): ContactItem[]`。要求 `source.date < date < dueDate`，維持父子相對順序，過濾後各層重編 sortOrder。用 `createContact`、`timestamp`、`crypto.randomUUID()`（`src/domain/daily.ts:21-27`）重建父子，僅移植四個工種／廠商欄位和原始 content，原樣保留日期前綴與規格。不可展開舊物件帶入舊 ID、舊時間或 legacy 欄位。穩定 ID 在建稿產生一次，讀提示、重繪、重載都不重生。
3. **共用比對與套用**。從第 45～54 行抽出 `matchesParty(a,b)`、`sameTask(a,b)`、`hasWork(trades,item)`。工種、廠商各自符合非空 ID 相等或 `normalizeName` 相等，兩欄皆須符合，再比較正規化工項正文（`src/format/normalization.ts:1-2`）。不把日期、規格、備註或新 UUID 放入語意比對。先查所有符合的施工列，避免只查第一張卡漏掉已有工項。未命中才沿用首張符合者或建立工種，逐項附加，保留既有位置、人數、工項、備註。加入實際成功才加計數。抽出 `applyScheduledItems(trades: TradeSection[], items: ScheduledItem[]): { trades: TradeSection[]; contactsApplied: number }`，維持 clone 輸入，舊 `applyDueContacts(trades, sources, date)` 過濾來源和日期後委派。只在實際套用時建立施工 ID。
4. **改建稿決策**（第 61～78 行）。維持 loadToday → 有網路則 pull → 重讀，已存在含空白稿、剛拉下稿永遠優先。擴充結果為 `{ report, carried, contactsApplied, carriedContacts: ContactItem[], existing: boolean }`。已有稿回原稿、兩空陣列、0、true，建稿函式不用讀歷史。新稿按 `loadEarlierDailyDrafts` 已排序去重的第一份取來源，空白也算。只將 `source ? [source] : []` 傳給到期套用。未到期放在 carriedContacts，工種及已轉施工項放 carried。維持工地與 safetyCards 在 report 的舊契約。不要先把新聯絡塞進 replace 的基準，否則比較可能無差異。無來源回正常空稿。
5. **歷史提示**。新增純函式 `dueCandidates(earlier: DailyReportV3[], target: DailyReportV3): ScheduledItem[]` 及 `pendingDue(report: DailyReportV3, candidates: ScheduledItem[]): ScheduledItem[]`。歷史資料從新到舊，先按來源日整批處理，同日先檢查有無今日到期，再用該日所有有效日期的同項遮住更舊版本。即使改到過去也遮住舊日，不替過期補提示。不可預先只篩今日，否則會漏看改期。無同項的空稿不封鎖更早**提示**。同項同日多筆只取排序第一筆，保留其規格。以 target.date 為目標。套用 N5 時先過濾不相符工地（本機兩側都有 siteId 先比 ID，否則比非空正規化名稱，共用以分區為準），再比對改期。pendingDue 每次拿目前施工、當日明示改期再過濾，加入或手填相同工項立即消失。候選鍵用來源日及父子 ID，點擊時再核對日期、正文、規格與工種廠商，不能只靠鍵或索引。

| 目標日狀態 | 最近稿未到期 | 最近稿到期 | 只有更早稿到期且未被改期取代 |
|---|---|---|---|
| 新稿可編輯 | 複製聯絡 | 合併至施工，去重 | 只提示 |
| 已有稿可編輯 | 不補 | 施工缺少時提示 | 施工缺少時提示 |
| 唯讀或共用權限未明 | 不帶入、不保存 | 無加入按鈕 | 無加入按鈕 |

### 2.3 S3 · 保存與競態

**為何要碰保存入口**。第 1 個分頁準備新稿後，第 2 個分頁可能先建立當日稿。兩個不同 UUID 在 `src/sync/field-mutations.ts:60-76` 可被視為相容新增。只在畫面停用按鈕或只在 flush 前再讀一次，仍有讀寫間隙。以下限制在新功能的兩個呼叫，沿用原交易，不增加資料欄位。

- `src/data/daily-repository.ts:128-145,157-178`。給 `saveDailyDraft(report, baseline?, guard?: DraftSaveGuard)` 增加可選參數。建議型別 `{ scope: SharedScope | null; date: string; expected: string | null; current: () => boolean }`。expected 是最後讀到的目標稿 `dailyDraftContent`，null 表示必須仍不存在。先核對實際 scope、日期，再於原 readwrite 交易讀出 partitionBefore 後、合併與任何 put/delete 前同步比對 current 與預期內容。兩邊用相同的複本正規化與 `src/daily/input-workflow.ts:6-7`，避開 activeTab、updatedAt 假衝突。遇舊資料正規化重建缺失 ID 時保守中止，禁止循環重送。失配丟專用 `DraftChanged`，不寫目標與 outbox。guard 不序列化，不在交易中等網路。一般 `DailyEditConflict` 仍按第 145～155 行保存衝突備份。
- `src/daily/daily-controller.ts:33-60`。擴充 `flush(edit?, guard?): Promise<void>`，帶 guard 一律搭配 edit，沿用排隊、提交副本與成功後三方合併，不共用無編輯的 queued 快徑。guard 缺省走原呼叫。排到執行時檢查仍為同一工作區，再做 edit。guard 路徑用切換鎖或加入按鈕呈現忙碌，避免提前發出 saving。若前置條件失效，取消這次候選、保留先前 dirty／錯誤狀態，交呼叫端重讀，不派發 local-data-saved 或把取消標成已儲存。真正寫入錯誤保持原 error／conflict 路徑，失敗後下次無關 flush 不得偷加該筆（`tests/unit/daily-controller-save.test.ts:112-119`）。
- 首次換日只在確認舊日已 flush 後替換基準。若競寫發生，使用已存在的新稿重新走 R3，無成功通知。若新稿保存失敗且尚未被編輯，恢復切換前已保存的日報及原日期，明示切換失敗，不能留下會被下一次 flush 保存成空白的假新稿。加入時若目標已變，先經 `mergeRemote` 保留現有編輯，重算提示、請使用者確認後再按。目標消失或合併衝突就停下並顯示錯誤，不覆寫或自動重送。
- 共用草稿仍由 repository 產生 `daily-patch`。日期、內容與 ID 依原協定傳遞。新聯絡是 `contacts` upsert 內含 items，新施工卡是 `tradeSections` upsert 內含 workItems，既有卡加工項才是帶 parentId 的 `workItems`。允許同一操作附 order。不要假設有獨立的 items collection（`src/sync/field-mutations.ts:21-55`、`docs/adr/0001-field-mutations-for-site-collaboration.md:5-13`）。

### 2.4 S4 · `src/app/workspace-events.ts` 與 `src/app/sync-runtime.ts`

**換日**（workspace-events 第 13、20～30、33～68 行）。

1. 保留先保存舊日編輯暫存、capture、flush、讀分區、線上同步、重讀的順序。先檢查唯讀。共用工作區須核對帳號、工地與可編輯角色，沿用 `isReadOnlySite` 及 `canEditSite`（`src/app/sync-runtime.ts:115-117`、`src/domain/shared.ts:19-20`），不要把共用角色 null 當 editor。本機 scope 為 null 且沒有選擇共用工地才按本機處理。唯讀載入已有稿或當日空殼，不套入前稿內容、不觸發本功能的保存。舊稿 flush、讀目標或讀新稿來源失敗時停在原日，只有現有 pull 失敗才允許本機回退。
2. `!existing && (carried.length > 0 || carriedContacts.length > 0)` 且有權限才用一次 `daily.flush(draft => { … }, guard)` 同時安裝兩個陣列與更新時間，expected 為 null。保留既有職安卡處理，不順帶改純職稱存檔條件。禁止逐項 update 或先 update 再用另一條路保存。成功後才顯示 8 秒通知。狀態新增帶入聯絡子項數與是否有前稿工種，分清「只有未到期聯絡」「只有轉施工」「只有工種」「混合」。舊計時器先取消，再以 epoch 與日期驗證，不得關掉下一天通知。
3. 以 `activeSyncEpoch`、帳號、工地、controller、預期日期及鎖狀態檢查每個 await 的結果，切換前比舊日、replace 後比新日。讀取回來即使同日期也要防 A→B→A。早退、catch、finally 都不可在新工作區回填狀態、解別人的鎖或顯示舊錯誤，僅清自己取得的忙碌狀態。沿用換日本身的背景排程，不在提示查詢觸發同步。

**查詢與加入**。在 workspace-events 匯出以下小介面，React 只負責顯示與呼叫。

- `readDueCandidates(key: string): Promise<ScheduledItem[]>` 只調 `loadEarlierDailyDrafts(date)` 及純函式，核對實際作用域（`src/sync/context.ts:5-15`）。不呼叫 prepare、flush、update、runSyncOnce 或 renderApp。已有稿仍能在日報頁讀歷史，新稿多一次唯讀查詢換取單一路徑。查詢失敗只顯示「無法檢查到期聯絡事項，請重試」，不用空陣列冒充成功。
- `addDueContact(key: string, selected: ScheduledItem): Promise<'added' | 'refresh' | 'stale'>`。按下後第一個 await 前取得模組內單次操作鎖，對目前 key 立即停用全部加入按鈕。驗證非切換、非唯讀、非定稿中、無 workspaceLoadError，且按鈕仍屬目前報表。先等既有保存完成，沒有待存內容時不為查詢而 flush。再讀 scope、來源、目標稿，與最新 live report 一起重判改期及重複。若內容已變、已存在或無候選，刷新即可，禁止送出空 edit。只套用使用者看過且選取的那一項。加入操作分成可作廢的讀取階段及短暫的提交階段，開始提交前最後一次核對權限與 key，切換只等後者。
- 以 `daily.flush(edit, guard)` 在提交副本上重新檢查，呼叫 applyScheduledItems 並只替換施工陣列，實際新增才更新時間。先有待存編輯或目標稿晚到時，保留本機意圖，重算後再決定，不整份 replace。成功後透過現有保存狀態與 notifyReact 更新，正常排程背景同步。錯誤用 `showEntrySaveError` 及可見的行內重試訊息，保留候選，finally 釋放本次鎖。若交易已提交但 UI 已過期，只丟棄畫面回應，重讀分區確認，不承諾能撤銷已完成交易。來源與目標未在同一交易讀取，最後核對後才改動的前稿仍可能影響結果，列為剩餘競態。
- `src/app/sync-runtime.ts:70-117,122-138,193-236,284-299`。換工地或帳號時沿用現有 epoch 作廢機制。在 workspace-events 提供 `waitForDueCommit(): Promise<void>`，只等當前提交，無提交立即返回。換日與切分區要在取得切換鎖及遞增 epoch 前等候，返回後重驗切換條件，再依原流程 replace，避免舊 flush 對新稿 merge。讀提示不阻塞切換。自動換日若延後須在解除後 resume。同步有 dailyPulled 且 epoch 有效時，在既有 merge 後遞增 UI 專用 `automaticDateNotice.historyVersion` 並 notifyReact，涵蓋只改到前稿的拉取。不要依賴 renderApp 必然發生，聚焦時第 236 行可能跳過。不要把 `runSyncOnce`、`commitInputMemories` 包進另一層 `withWorkspaceLock`（`src/sync/engine.ts:483-489`、`src/sync/workspace-lock.ts:4-10`）。
- **記憶邊界**。新增的帶入、提示、點擊都不另叫學習 API。沿用現有輸入提交、切工地及定稿時機（`src/daily/views/daily-events.ts:71,91,126,175`、`src/app/react-daily-inputs.tsx:452,469`、`src/app/sync-runtime.ts:76-82`）。`src/daily/views/daily-entry.ts:55-72` 交給 `src/settings/memory-applications.ts:17-35,46-58,76-97,126-132` 去重及回填。驗證標準規格留在聯絡原文、轉施工進 note，記憶只含正文。

### 2.5 S5 · `src/app/react-daily.tsx:39-91`

- 在現有 DailyContext 內以 `useEffect` 依 `[activeSyncEpoch, userId, accountActiveSiteId, 本機工地識別, report.date, historyVersion, locked, role, retry]` 觸發讀取，卸載或依賴變更作廢前次請求。每次讀取另有遞增序號，結果必須與目前 key 一致才可呈現，切換時立即隱藏舊清單。不要用整份 report、全域 React version 或每次按鍵觸發歷史掃描。每次 render 以現有 report 重新過濾候選，不能只依 report 物件參照做 memo。提示只存候選摘要及讀取、錯誤、忙碌狀態，不複製整份日報。
- 冷啟動 `src/app/application.ts:202-222` 讀最近更新稿，若剛好是今天，`src/daily/auto-date.ts:12-26` 直接結束。換工地 `src/app/sync-runtime.ts:87-101` 也不走 switchDailyDate，且 `src/account/account-controller.ts:42-46` 在切換返回後才設新工地。以上都由日報頁掛載或 key 改變觸發，無須改 bootstrap、帳號控制器或 `#today`。本機改工地 `src/daily/views/daily-entry.ts:14-28` 同理。通知渲染沿用 `src/app/react-store.ts:5-15`，不用額外全域監聽。
- 沿用 DailyDateNotices 的 pending portal。短通知例「已帶入 1 項預定聯絡事項」，只有轉施工用「已加入今日預定的聯絡事項，請確認樓層與人數」，混合情形按實際非零項組合，避免把多天前說成昨天。**待加入提示獨立於 8 秒通知**。以 Astryx Text、VStack、Button 在日期下方逐項列出來源日、工種、廠商、正文及規格，更早來源註明「較早日報，請確認是否仍要施工」。按鈕「加入施工紀錄」具可辨識的項目名稱，支援 Enter、Space，長字換行，觸控至少 44×44。只在可編輯時渲染。成功後焦點移至下一項或日報標題，保留原編輯器與 IME。
- 沿用既有頁框。實作前依 AGENTS.md 讀 `npx @astryxdesign/cli@0.7.17 build "施工日報到期聯絡事項提示"` 與 `npx @astryxdesign/cli@0.7.17 component Button`，Text、VStack 同樣查 props。不要 scaffold、加 CSS 或改主題。

### 2.6 測試異動與 ADR

| 檔案與原位置 | 必須更新或新增的覆蓋 |
|---|---|
| `tests/unit/daily-auto-date.test.ts:24-52,53-98,99-128,178-202` | 32～52 的「非最近稿自動新增」改為 A6 只提示，原有新工種、規格拆分、新 ID、來源不動斷言移至最近稿到期案例。75～88、189～198 保留 prepare 已有稿不自動讀舊稿的斷言，另測 UI 查詢確實讀舊稿。178～188 改名並實際放無日期／未到期項目，驗正負例。新增 A1～A4、A7、A11，含晚更新舊稿、同日 legacy 去重、同名不同日、同 ID 改名、不同 ID 同名、規格不同、改期後又空稿、非法日期、純規格、跨年。保留 53～73 的舊合併斷言。 |
| `tests/unit/daily-date-switch.test.ts:7-46` | 改成可切換權限、scope、離線及延遲 Promise，重置通知與計時器。用真實 DailyController、fake-indexeddb 和 repository 跑連續換日、點擊連按與重試、A5～A10。比較來源、目標、dirty、回讀 ID、outbox 內容及 memory_application_events，不能只看畫面。新增跨日副本透過既有明確提交後才計次、同筆重試去重。 |
| `tests/unit/daily-controller-save.test.ts:12-20,87-119` | 保留初次明確 flush 與失敗不污染。補 guard 取消、排隊期間換 scope、存檔後本機新輸入仍在。交易層競寫另在 daily-date-switch 用真實 repository 注入第二寫入者，確認同日不覆蓋、不產生第二筆。 |
| `tests/unit/sync-auth-epoch.test.ts:14-18,42-64,124-145,244-254` | 補必要 mock 及 deferred 測試。舊查詢晚到或失敗、同日換工地、A→B→A、切換中按舊按鈕、權限降級、只拉前稿、舊 timer、加入保存途中切換。確認當前提示與新分區不受污染。 |
| `tests/unit/daily-auto-date-presentation.test.tsx:7-20` | 保留 role、pending、無副作用 spy。新增純聯絡、只轉施工、混合、空清單、逐項、唯讀、忙碌與錯誤。SSR 手動傳入候選，另用真瀏覽器證明 effect 和事件。 |
| `tests/e2e/daily-safety-card-rollover.spec.ts:54-85` | 第 73 行改為到期前 1、當日 0，施工反向，斷言日期與內容。因前一天也有一筆，先等畫面日期變更及保存完成再切，防止假通過。第 77 行核對實際通知。保留離線與恢復連線後重載。日期 helper 是 +2 天（`tests/e2e/helpers/report-date.ts:12-20`），本案例改用 `shiftISO(dates.reportISO, 3)` 設定到期日，兩個中間日也逐日驗證，勿改共用 helper。新增同日冷啟動、8 秒後仍可按、A5 連按及重載案例。 |

沿用 `tests/unit/contact-scheduling-memory.test.ts:14-41,47-98`、`tests/unit/input-workflow.test.ts:28-37,45-58,80-100`、`tests/unit/viewer-presentation-contract.test.tsx:37-55`、`tests/unit/phase1-data.test.ts:163-173` 作回歸。不要刪除到期日 contacts 為空的正確斷言。

**S6 文件**。新 `docs/adr/026-scheduled-contacts.md` 記錄前稿與歷史分流、改期比對與歧義、權限、記憶、Q1 最終決議、競寫限制、離線及測試邊界。引用 `docs/adr/024-today-hub.md:11-16,20-22` 補充手動／自動換日，保留首頁。遵循 `docs/adr/019-astryx-react-ia.md:7-15` 與 ADR-014。依 `CLAUDE.md:139-141` 更新 `README.md:41,47-51` 歷日自動套用舊描述及已知限制。沿用既有領域詞，不增詞條。若編號已占用則順延。

## 三、驗證計畫

### 3.1 V1 指令與判定

以下給獨立 Codex 執行。規劃時查到預設 `node -v` 為 v25.2.1，未執行 Node 22、測試、建置或 UI。PowerShell 在倉庫根目錄執行。先以 npm 取得 Node 22 可執行檔目錄，僅調本次終端 PATH。已有 Node 22 時直接選其目錄。不要改 package、lockfile 或 Vite 設定。

```powershell
git status --short --branch
git rev-parse HEAD
git diff --check
git diff --cached --check
$node22 = (npx --yes --package=node@22 -- node -p "process.execPath" | Select-Object -Last 1)
$env:Path = (Split-Path -Parent $node22) + ';' + $env:Path
node -v
if ((node -p "process.versions.node.split('.')[0]") -ne '22') { throw '尚未切到 Node 22' }
npx tsc -p tsconfig.json --noEmit
npm test
npm run test:e2e:types
$env:BASE_PATH = './'
npm run build
$env:BASE_PATH = '/daily-report-web/'
npm run build
$env:BASE_PATH = './'
$env:DAILY_E2E_DATE = '2026-12-28'
npm run test:e2e -- tests/e2e/daily-safety-card-rollover.spec.ts --grep '離線換日|到期提示'
```

每行獨立記錄退出碼、版本、測試檔數及通過／失敗／跳過，不可用最後一行代替全部。兩個 build 都須 exit 0，檢查各自 `dist/index.html` 資產路徑後再建下一版。`package.json:6-14`、`vite.config.ts:7,47` 可核對指令。Vitest 不含 E2E。若跑完整 `npm run test:e2e`，既有失敗須用同基準、環境與測資證明，不可事先列為已知。Playwright 的 390 寬與報告位置見 `playwright.config.ts:8-37`。

**逐案重跑**。請 S1～S5 在新測試名稱加 `A1 ` 至 `A11 ` 前綴（含半形空白）。以下每個編號各跑一次，將 A1 換成該案，逐一確認該列每個指定測試檔都有命中。U 指 daily-auto-date，D 指 daily-date-switch，P 指 daily-auto-date-presentation，S 指 sync-auth-epoch，C 指 daily-controller-save。B 指下一節的 agent-browser 步驟。

```powershell
npm test -- tests/unit/daily-auto-date.test.ts tests/unit/daily-date-switch.test.ts tests/unit/daily-auto-date-presentation.test.tsx tests/unit/sync-auth-epoch.test.ts tests/unit/daily-controller-save.test.ts -t 'A1 ' --reporter=verbose
```

**固定資料**。每案全新 IDBFactory，使用實際 createDailyDraft、createContact、saveDailyDraft，僅 mock 網路、角色、時間、延遲及指定例外。共用模式用假 scope，禁連正式服務。基準為「測試工地」，2026-12-28 的「混凝土／乙廠商／預定12/31(四)澆置（數量／規格：30方）」。次年為 2027。每步等保存完成才重讀，以 `src/data/db.js:25-26` 的 get/list 讀取分區、outbox 和事件，不自行開庫。

| 編號及指令對應 | 操作 | 預期與應附證據 |
|---|---|---|
| A1 · U、D、B1 | 12/28→29→30，分別跑手動與自動。每一天比原始內容、父子 ID 及 formatDailyReport。 | 兩天各 1 父 1 子，原文與主檔 ID 不變，父子 UUID 每日不同，12/28 不變。文字各含一次「混凝土-乙廠商預定12/31(四)澆置30方。」（`src/daily/daily-formatter.ts:73-83`）。附兩日清單與複製結果。 |
| A2 · U、D、B2 | 接 A1 開 12/31，回讀、再切走切回。 | 目標工種僅一個澆置，note 為 30方，無該聯絡、無重複提示。附工項 ID、數量、來源不變與重載結果。 |
| A3 · U、D | 12/29 刪除該聯絡並確實保存，開 30、31。 | 兩天皆無自動聯絡或施工。30 無提示，31 依補充規則可見一筆歷史提示，未按不寫。列出兩日各三種筆數。 |
| A4 · U、D | 12/29 用現有改期流程改至 01/02，開 12/31、01/02。另測改期後中隔空稿及同名兩日期並存。 | 31 只保留新日期聯絡，無舊施工或舊提示。01/02 僅一次施工。附兩個來源解析日、候選及施工明細。 |
| A5 · U、D、C、P、B5 | 預存 31 空稿及另案完整同工種「養護」含備註。測 pull 後才出現、冷啟動已在 31、先手填同項、快速兩按、交易拒絕再試、另一分頁先存。 | 點前完全不補，已施工者無提示。按後只多一筆，舊備註、人數、ID 不變，提示消失。共享假資料只增一次目標 daily-patch。失敗無半筆、可重試，競寫不重複。完整性另列 Q1 結論與重載狀態。 |
| A6 · U、D | 先存 12/29 空分區，再存 28 的預定，開 30、31。另測尚未存 31 時只找到更早來源。 | 30 不帶入，31 即使是新稿也只提示 28 的一筆，按下才加入。附來源日期排序、空分區與點前後差異。 |
| A7 · U、D | 12/28 同父放 12/31、12/29、無日期、12/27 四子，目標 29。另放全數淘汰的父列。 | 只留 31 的子項，29 轉施工，另兩筆忽略，無空殼。附 sortOrder、新舊 ID、原文及 note 對照。 |
| A8 · D、P | 來源零工種只有未到期聯絡，換日後重新建立 controller 讀目標，本機及假共用各跑。 | 回讀 0 工種、1 聯絡，父子 ID 與第一次保存相同，通知只提聯絡。共用 patch 有 contacts 及 items ID，無記憶事件，本機無 outbox。 |
| A9 · D、P、S | 同一假共用工地依序測 viewer 新稿、已有稿、editor 查詢途中降為 viewer，直接叫舊 handler。 | 無加入按鈕、無帶入保存、無新增操作。附 SSR、保存 spy、分區及 queue 前後值；另查頁面隱藏後的獨立 flush 風險。 |
| A10 · D、P、S | 已存且已對齊的同日稿，等其他保存完成後取基線。只看提示、重繪、等待逾 8 秒，另測查詢失敗、冷啟動、快速換帳號／工地與舊回應晚到。 | 提示持續可操作，dirty、updatedAt、草稿、outbox 全列及記憶事件不變，查詢不調 update、flush、sync。新分區不見舊提示或舊錯誤。附前後深比較及呼叫次數。 |
| A11 · U、D | 12/30 含預定 12/31，直跳 2027-01-02。加正對照預定 01/02。 | 前者解析為 2026-12-31，無帶入、施工、提示。正對照解析為 2027-01-02 且轉施工一次。附來源與結果。 |

### 3.2 V2 · agent-browser 實際操作

等 Playwright 釋放 5317。用同一 Node 22 環境執行 `node --experimental-strip-types scripts/start-e2e-server.ts`。這是已隔離的 Vite 開發伺服器，清空兩個共用環境值，限定 127.0.0.1（`scripts/start-e2e-server.ts:3-24`）。另一終端先讀技能與 `agent-browser skills get core`。**360×800、430×932 各走 B1→B2，另開乾淨工作階段走 B5**。不可使用日常瀏覽器或清除真實資料。

為免冷啟動自動開系統今日，驗證階段可在 artifacts 放以下 init script，令測試工作階段從本機時間 12/28 中午開始，保留時鐘走動。重新載入若要停在 31，先在同一測試頁以 `'sessionStorage.setItem("qa-day","2026-12-31")' | agent-browser --session $s eval --stdin` 設定再 reload，確認畫面日期。只調測試瀏覽器。

```powershell
$dir = 'artifacts/scheduled-contacts'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
@'
(() => {
const RealDate = Date
const day = sessionStorage.getItem('qa-day') || '2026-12-28'
const offset = new RealDate(day + 'T12:00:00').getTime() - RealDate.now()
window.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])) }
  static now() { return RealDate.now() + offset }
}
})()
'@ | Set-Content -Encoding UTF8 -LiteralPath "$dir/clock.js"
$w = 360
$h = 800
$case = 'A1-A2'
$s = agent-browser session id --scope worktree --prefix "contacts-$w-$case"
agent-browser --session $s --init-script "$dir/clock.js" open 'http://127.0.0.1:5317/#daily'
agent-browser --session $s set viewport $w $h
agent-browser --session $s snapshot -i
```

改寬度、案例時換 session 前綴，確認資料為空。首屏以 `'import("/src/config/runtime-config.ts").then(m=>m.runtimeConfig.mode)' | agent-browser --session $s eval --stdin` 只取模式，非 local 就中止。每次操作後重新 snapshot，依當下 ref 執行 `agent-browser --session $s click '@eN'`、`agent-browser --session $s fill '@eN' '2026-12-29'`。日期走「變更 → 日報日期 → 關閉」，等待頁首目標日與保存完成。不得直接改 appState 代替點擊。

1. **B1／A1**。12/28 在工地名稱輸入「測試工地」並選取建議。新增施工紀錄「泥作／甲廠商／砌牆／2 人」，方便驗證複製。新增聯絡事項，選混凝土、填乙廠商、預定日期 2026-12-31、數量／規格 30方、聯絡工項澆置，加入聯絡工項並完成（`src/app/react-daily-inputs.tsx:747-821,1212,1258-1279`）。依序切 29、30，先截聯絡，再補齊當日泥作人數，開「檢查與預覽」及「複製日報文字」，比對 A1 原文與 formatter 呈現的差異。剪貼簿讀取若遭拒，分開記預覽與實際複製結果。
2. **B2／A2**。切 31，確認不再有該聯絡，只有一筆混凝土澆置。打開施工明細看備註，截圖。關閉後設 qa-day 再重載，實查沒有第二筆。保留先前泥作作對照。
3. **B5／A5**。新 session，先從 28 開 31，建立同工種乙廠商「養護」3 人並填備註「保留」，確認保存。回 28 新增上述預定，重開 31。確認只有養護，提示逾 8 秒仍在。設 qa-day 重載再查。截點前畫面、量按鈕、快速連按，再查只有一次澆置、舊註與人數不變、提示消失，截點後與重載畫面。另一寬度加驗鍵盤。若第二次 ref 已消失，連按互斥另以 D 的同時呼叫證明。

量測用 PowerShell 傳含雙引號的程式時，若命令列吃掉引號，改以 here-string 管線接 `agent-browser --session $s eval --stdin`。每個狀態記錄寬度、捲動與可見操作按鈕實測高度，尤其 B5 點擊前必須量到加入按鈕。空清單不能當合格。截圖檔名中的 step 依案例換成 `A1-29`、`A1-30`、`A2-31`、`A5-before`、`A5-after`、`A5-reload`。檢查截圖無遮擋、文字溢出，頁面 scrollWidth 不大於 clientWidth，按鈕高度至少 44 CSS px。記下 console 與 page errors。

```powershell
$step = 'A5-before'
agent-browser --session $s snapshot
'({width:innerWidth,client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,buttons:Array.from(document.querySelectorAll("button")).filter(b=>b.getClientRects().length).map(b=>[b.innerText,b.getBoundingClientRect().width,b.getBoundingClientRect().height])})' | agent-browser --session $s eval --stdin
agent-browser --session $s screenshot "$dir/$w-$step.png"
agent-browser --session $s console
agent-browser --session $s errors
```

每個 session 結束用 `agent-browser --session $s close`。停止本次開的伺服器。核對 git status、未追蹤檔及實作前後差異，避免驗證階段變動程式或測試。

### 3.3 回報格式

每案一列，A1、A2、A5 分列兩種寬度或在證據欄同列兩份路徑。狀態只填「通過／失敗／阻塞／未測」。缺證據的子項獨立列出。失敗附最短重現、影響、實際錯誤、負責修正的 S 編號及複驗結果。

| 案號 | 狀態 | 指令與測試全名／寬度及操作 | 預期 | 實際及前後筆數、ID | 日誌、截圖、尺寸 | 待決或退回 |
|---|---|---|---|---|---|---|
| A1～A11 逐列展開 | 待填 | 待填 | 對應上表 | 待填 | artifacts 相對路徑 | 待填 |

- **本機自動檢查及瀏覽器**列工作樹、SHA 與未提交差異、Node 版本、各命令退出碼與統計、兩種 BASE_PATH、逐案表、未收斂事項。fake-indexeddb、假角色與桌面窄視窗均屬本機。
- **隔離 DB** 記錄實際有無執行 PostgreSQL 行為測試。本案未改 SQL，沒做就寫「未執行」。
- **線上與實機** 分列正式 OAuth、Realtime、跨裝置、手機觸控與部署。這次不碰正式 Supabase，沒驗就寫「未驗證」。
