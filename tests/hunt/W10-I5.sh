#!/usr/bin/env bash
set -euo pipefail
# 先以 Node 22 npm ci、npm run build，並在 5310 啟動 vite preview。
# 只操作 W10 專屬 headless Chromium；不接正式後端。
ab() { agent-browser --session W10 "$@"; }
device="${1:-Pixel 7}"
case "$device" in pixel) device='Pixel 7';; iphone) device='iPhone 15';; 360) device='360';; esac
label="${2:-manual}"
out="artifacts/hunt/W10/I5-repro-$label"
mkdir -p "$out"
ab open http://127.0.0.1:5310/#daily
ab eval "indexedDB.deleteDatabase('construction-daily-report')"
# 關閉舊文件，避免測試初始化刪庫被尚未結束的連線阻塞。
ab close
ab open http://127.0.0.1:5310/#daily
if [[ "$device" == "360" ]]; then ab set device 'Pixel 7'; ab set viewport 360 800; else ab set device "$device"; fi
ab reload
ab wait 'button[aria-label="新增施工紀錄"]'
ab find role link click --name 水位變化 --exact
ab wait 'button[aria-label="開啟行事曆"]'
dump='(async()=>{const db=await new Promise((ok,no)=>{const r=indexedDB.open("construction-daily-report");r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});const result={};for(const name of db.objectStoreNames){result[name]=await new Promise((ok,no)=>{const r=db.transaction(name).objectStore(name).getAll();r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}db.close();return result})()'
ab eval "$dump" > "$out/before-idb.json"
ab snapshot > "$out/before.txt"
ab screenshot "$out/before.png"
ab get box 'button[aria-label="開啟行事曆"]' --json > "$out/calendar.json"
ab get box 'button[aria-label="開啟 量測時間時間"]' --json > "$out/time.json"
ab find role button click --name 開啟行事曆 --exact
ab press Escape
ab find role button click --name '開啟 量測時間時間' --exact
ab press Escape
ab snapshot > "$out/after.txt"
ab screenshot "$out/after.png"
ab eval "$dump" > "$out/after-idb.json"
ab errors > "$out/errors.txt"
ab console > "$out/console.txt"
node -e 'const fs=require("fs"); for(const name of ["calendar","time"]){const r=JSON.parse(fs.readFileSync(process.argv[1]+"/"+name+".json","utf8"));if(!r.success || r.data.width>=44 && r.data.height>=44)throw Error("未重現: "+name); console.log("重現 "+name+": "+r.data.width+" x "+r.data.height+" < 44 x 44");}' "$out"
