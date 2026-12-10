#!/usr/bin/env bash
set -euo pipefail
ab() { agent-browser --session W6 "$@"; }
OUT="${1:-artifacts/hunt/W6/I1-repro}"
mkdir -p "$OUT"
ab set offline off
ab set device "Pixel 7"
ab open 'http://127.0.0.1:5306/#daily'
ab eval "new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('construction-daily-report');r.onsuccess=()=>resolve('deleted');r.onerror=()=>reject(r.error)})"
ab reload
ab wait --text '工地名稱'
ab find label '工地名稱' fill 'W6測試工地'
ab press Enter
ab find role button click --name '新增施工紀錄'
ab find label '選擇工種' fill '模板'
ab wait '[role=option]'
ab press Enter
ab wait --text '完成施工紀錄'
ab find label '廠商' fill 'W6廠商'
ab find label '人數' fill '3' --exact
ab find label '搜尋或輸入下一個工項' fill '配管'
ab press Enter
ab wait 300
ab find role button click --name '完成施工紀錄'
ab wait 500
preview() { ab find role button click --name '檢查與預覽'; ab wait --text '定稿並複製'; ab wait 700; }
finalize() { ab find role button click --name '定稿並複製（草稿保留）'; ab wait 500; ab wait '[data-daily-action=finalize]:not([disabled])'; }
dump() { ab eval "new Promise((resolve,reject)=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=()=>{const d=r.result;const names=Array.from(d.objectStoreNames);const t=d.transaction(names);const out={};names.forEach(n=>{const q=t.objectStore(n).getAll();q.onsuccess=()=>out[n]=q.result});t.oncomplete=()=>{d.close();resolve(out)}};r.onerror=()=>reject(r.error)})"; }
preview
finalize
# A again: adjacent identical output is correctly deduplicated.
finalize
dump > "$OUT/before.json"
ab screenshot "$OUT/before.png"
# B, then restore A through the UI.
for count in 4 3; do
  ab find role button click --name '關閉預覽'
  ab wait 400
  ab click '[data-daily-action=toggle-trade] button'
  ab wait --text '完成施工紀錄'
  ab find label '人數' fill "$count" --exact
  ab find role button click --name '完成施工紀錄'
  ab wait 500
  preview
  finalize
done
dump > "$OUT/after.json"
ab screenshot "$OUT/after.png"
ab snapshot > "$OUT/after.txt"
ab errors > "$OUT/errors.txt"
ab eval "new Promise(resolve=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=()=>{const d=r.result;const q=d.transaction('daily_reports').objectStore('daily_reports').getAll();q.onsuccess=()=>{const rows=q.result;d.close();resolve({snapshots:rows.length,distinctOutputs:new Set(rows.map(x=>x.outputText)).size,outputs:rows.map(x=>x.outputText)})}}})" > "$OUT/result.json"
cat "$OUT/result.json"
