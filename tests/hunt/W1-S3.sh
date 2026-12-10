#!/usr/bin/env bash
set -euo pipefail
# 本機 Vite 必須已以固定 5301 埠啟動；只使用 W1 無頭 Chromium。
RUN="${1:-manual}"
OUT="artifacts/hunt/W1/S3-repro-$RUN"
mkdir -p "$OUT"
ab() { agent-browser --session W1 "$@"; }
ab set device "Pixel 7"
ab open 'http://127.0.0.1:5301/#daily'
ab eval "new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('construction-daily-report');r.onsuccess=()=>resolve('deleted');r.onerror=reject})"
ab reload
ab wait 'button[aria-label=新增施工紀錄]'
dump() {
  ab eval "new Promise((resolve,reject)=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=()=>{const d=r.result;const q=d.transaction('live_report_draft').objectStore('live_report_draft').getAll();q.onsuccess=()=>{d.close();resolve(q.result)};q.onerror=reject};r.onerror=reject})"
}
dump > "$OUT/before.json"
ab screenshot "$OUT/before.png"
ab find label '工地名稱' fill '測試工地'
ab find role button click --name '新增施工紀錄'
ab find label '選擇工種' fill '測試工種'
ab wait '[role=option]'
ab find role option click --name '測試工種'
ab find label '廠商' fill '測試廠商'
ab find label '人數' fill '1'
ab find label '搜尋或輸入下一個工項' fill '配管'
ab press Enter
ab click '[data-trade-editor] [data-astryx-list-reorder]'
ab find label '起始樓層' fill 'RF'
ab find label '結束樓層' fill 'B3'
ab find label '備註' click
ab snapshot > "$OUT/RF-B3.txt"
ab find role button click --name '完成施工紀錄'
ab wait '[data-trade-editor]' --state detached
dump > "$OUT/RF-B3-completed.json"
ab click '[data-trade]'
ab wait '[data-trade-editor]'
ab click '[data-trade-editor] [data-astryx-list-reorder]'
ab find label '起始樓層' fill '5'
ab find label '結束樓層' fill '2'
ab find label '備註' click
ab snapshot > "$OUT/5-2.txt"
ab find role button click --name '完成施工紀錄'
ab wait '[data-trade-editor]' --state detached
dump > "$OUT/5-2-completed.json"
ab click '[data-trade]'
ab wait '[data-trade-editor]'
ab click '[data-trade-editor] [data-astryx-list-reorder]'
ab find label '起始樓層' fill '3'
ab find label '結束樓層' fill '3'
ab find label '備註' click
ab snapshot > "$OUT/editor.txt"
ab screenshot "$OUT/editor.png"
ab find role button click --name '完成施工紀錄'
ab snapshot > "$OUT/completed.txt"
dump > "$OUT/after.json"
ab reload
ab snapshot > "$OUT/reload.txt"
dump > "$OUT/reload.json"
ab errors > "$OUT/errors.txt"
ab console > "$OUT/console.txt"
