#!/usr/bin/env bash
# 千筆記憶時，候選工種出現在一般工種建議且排在正式主檔之前。
set -euo pipefail
AB="${AGENT_BROWSER_BIN:-agent-browser}"
b() { "$AB" --session W7 "$@"; }
out="artifacts/hunt/W7/S5-${1:-repro}"
mkdir -p "$out"
node -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],JSON.stringify({schemaVersion:2,exportType:"memories",data:{trade_types:Array.from({length:1000},(_,i)=>({id:"stress-"+i,name:"壓測工種"+String(i).padStart(4,"0"),status:i<500?"candidate":"confirmed"}))}}));' "$out/input.json"
fixture="$(pwd)/$out/input.json"
if command -v cygpath >/dev/null; then fixture="$(cygpath -w "$fixture")"; fi
b set device 'Pixel 7'
b open http://127.0.0.1:5307/#settings/data
b wait 'input[data-memory-backup-import]' --state attached
b eval "indexedDB.deleteDatabase('construction-daily-report')"
b reload
b wait 'input[data-memory-backup-import]' --state attached
b upload 'input[data-memory-backup-import]' "$fixture"
b wait --text '新增 1000 筆'
dump="(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>r(q.result)});const rows=await new Promise(r=>{const q=db.transaction('trade_types').objectStore('trade_types').getAll();q.onsuccess=()=>r(q.result)});db.close();return rows})()"
b eval "$dump" > "$out/before.json"
b screenshot "$out/before.png"
b open http://127.0.0.1:5307/#daily
b find role button click --name '新增施工紀錄'
b find label '選擇工種' fill '壓測工種'
b wait 250
b snapshot > "$out/pixel.txt"
b screenshot "$out/pixel.png"
b set device 'iPhone 15'
b snapshot > "$out/iphone.txt"
b screenshot "$out/iphone.png"
b set viewport 360 800
b snapshot > "$out/360.txt"
b screenshot "$out/360.png"
b errors > "$out/errors.txt"
b eval "$dump" > "$out/after.json"
node -e 'const fs=require("fs");const p=process.argv[1];const rows=JSON.parse(fs.readFileSync(p+"/after.json","utf8"));if(rows.length!==1000||rows.filter(r=>r.status==="candidate").length!==500)process.exit(1);for(const name of ["pixel","iphone","360"]){const text=fs.readFileSync(p+"/"+name+".txt","utf8");if(!text.includes("option \"壓測工種0000\""))process.exit(1)}console.log("已重現：500 筆候選沒有被排除，壓測工種0000 出現在三種裝置的一般建議中。");' "$out"
