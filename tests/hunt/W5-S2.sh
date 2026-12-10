#!/usr/bin/env bash
set -euo pipefail
ab() { agent-browser --session W5 "$@"; }
active() { ab tab --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).data.tabs.find(t=>t.active).tabId'; }
dump() { ab eval "new Promise((resolve,reject)=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=()=>{const db=r.result;const names=['live_report_draft','draft_partitions'];const tx=db.transaction(names);const result={};for(const name of names){const q=tx.objectStore(name).getAll();q.onsuccess=()=>result[name]=q.result;}tx.oncomplete=()=>{db.close();resolve(result)};tx.onerror=()=>reject(tx.error)}})"; }
out="artifacts/hunt/W5/S2-${1:-manual}"
mkdir -p "$out"
ab set device 'iPhone 15'
ab open http://127.0.0.1:5305/#daily
ab eval "new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('construction-daily-report');r.onsuccess=()=>resolve('deleted');r.onerror=()=>reject(r.error)})"
ab reload
ab wait --text 工地名稱
ab find role button click --name 新增施工紀錄
ab find role combobox fill 水電 --name 選擇工種
ab wait '[role=option]'
ab find role option click --name 水電 --exact
ab wait '[data-daily-field=vendorNameSnapshot]'
ab fill '[data-daily-field=vendorNameSnapshot]' 初始廠商
ab wait 800
a=$(active)
ab tab keep live
dump > "$out/before-db.json"
ab screenshot "$out/before.png"
ab tab new http://127.0.0.1:5305/#daily
ab wait --text 初始廠商
ab find role button click --name '水電｜初始廠商 未完成 · 人數未填 · 尚未填工項' --exact
b=$(active)
ab tab keep live
ab tab "$a"
ab fill '[data-daily-field=vendorNameSnapshot]' 分頁甲保存
ab wait 800
dump > "$out/A-db.json"
ab get text '[data-save-status]' > "$out/A-save-status.txt"
ab tab "$b"
ab fill '[data-daily-field=vendorNameSnapshot]' 分頁乙保存
ab wait 800
dump > "$out/B-db.json"
ab snapshot -i > "$out/B-ui.txt"
ab screenshot "$out/B.png"
ab tab "$a"
ab snapshot -i > "$out/A-stale-ui.txt"
ab get text '[data-save-status]' > "$out/A-stale-save-status.txt"
ab screenshot "$out/A-stale.png"
ab errors > "$out/errors.txt"
ab reload
ab wait --text 分頁乙保存
ab snapshot -i > "$out/reloaded-ui.txt"
ab screenshot "$out/reloaded.png"
ab tab close "$b"
grep -q 分頁甲保存 "$out/A-stale-ui.txt"
grep -q 分頁乙保存 "$out/B-db.json"
echo '已重現：分頁乙靜默覆蓋甲的同欄位；甲仍顯示自己的舊內容。'
