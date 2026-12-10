#!/usr/bin/env bash
# 本機 Vite 必須已在 5305 啟動；僅使用 W5 headless session。
set -euo pipefail
ab() { agent-browser --session W5 "$@"; }
out="artifacts/hunt/W5/I1-${1:-manual}"
mkdir -p "$out"
ab set device 'Pixel 7'
ab open http://127.0.0.1:5305/#daily
ab eval "new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('construction-daily-report');r.onsuccess=()=>resolve('deleted');r.onerror=()=>reject(r.error)})"
ab reload
ab wait --text 工地名稱
ab find role button click --name 新增施工紀錄
ab find role combobox fill 水電 --name 選擇工種
ab wait '[role=option]'
ab find role option click --name 水電 --exact
ab wait '[data-daily-field=vendorNameSnapshot]'
ab wait 800
ab snapshot -i > "$out/before.txt"
ab screenshot "$out/before.png"
ab eval "new Promise(resolve=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=()=>{const db=r.result;const q=db.transaction('live_report_draft').objectStore('live_report_draft').getAll();q.onsuccess=()=>{db.close();resolve(q.result)}}})" > "$out/before-db.json"
# 同一 batch 連續執行原生 UI 輸入及重整，不使用 eval 觸發。
ab profiler start
started=$(date +%s%3N)
ab batch --json 'fill [data-daily-field=vendorNameSnapshot] W5立即重整廠商' 'reload' > "$out/action.json"
elapsed=$(( $(date +%s%3N) - started ))
echo "$elapsed" > "$out/fill-reload-upper-bound-ms.txt"
ab profiler stop "$out/timing-trace.json"
node -e 'const fs=require("fs");const events=JSON.parse(fs.readFileSync(process.argv[1],"utf8")).traceEvents;const unload=events.filter(e=>e.name==="Document::DispatchBeforeUnloadEvent"&&e.ph==="X").sort((a,b)=>a.ts-b.ts)[0];const input=events.filter(e=>e.name==="EventDispatch"&&e.args?.data?.type==="input"&&e.ts<unload.ts).sort((a,b)=>b.ts-a.ts)[0];const ms=(unload.ts-input.ts)/1000;console.log(JSON.stringify({inputToBeforeUnloadMs:ms,within300ms:ms<=300}));if(ms>300)process.exit(2)' "$out/timing-trace.json" > "$out/timing-summary.json"
ab wait --text 水電
ab snapshot -i > "$out/after.txt"
ab screenshot "$out/after.png"
ab eval "new Promise((resolve,reject)=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=()=>{const db=r.result;const q=db.transaction('live_report_draft').objectStore('live_report_draft').getAll();q.onsuccess=()=>{db.close();resolve(q.result)};q.onerror=()=>reject(q.error)}})" > "$out/after-db.json"
ab errors > "$out/errors.txt"
if grep -q W5立即重整廠商 "$out/after.txt" "$out/after-db.json"; then
  echo '未重現：輸入已保存'; exit 1
fi
echo '已重現：已建立的施工紀錄輸入廠商後立即重整，廠商名稱遺失。'
