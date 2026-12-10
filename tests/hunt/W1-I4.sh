#!/usr/bin/env bash
set -euo pipefail
# 本機 Vite 必須已以固定 5301 埠啟動；只使用 W1 無頭 Chromium。
RUN="${1:-manual}"
OUT="artifacts/hunt/W1/I4-repro-$RUN"
mkdir -p "$OUT"
ab() { agent-browser --session W1 "$@"; }
ab set device "iPhone 15"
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
# 下一個 fill 的值是 U+200B；第二個是 U+00A0，請勿刪掉不可見字元。
ab find label '搜尋或輸入下一個工項' fill '​'
ab press Enter
ab find label '搜尋或輸入下一個工項' fill ' '
ab press Enter
ab snapshot > "$OUT/editor.txt"
ab screenshot "$OUT/editor.png"
ab find role button click --name '完成施工紀錄'
ab wait '[data-trade-editor]' --state detached
ab snapshot > "$OUT/completed.txt"
dump > "$OUT/after.json"
ab reload
ab snapshot > "$OUT/reload.txt"
dump > "$OUT/reload.json"
ab errors > "$OUT/errors.txt"
ab console > "$OUT/console.txt"
