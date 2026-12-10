#!/usr/bin/env bash
# 第一次有效套用後，尚未確認的廠商就出現在一般聯絡廠商建議。
set -euo pipefail
AB="${AGENT_BROWSER_BIN:-agent-browser}"
b() { "$AB" --session W7 "$@"; }
out="artifacts/hunt/W7/I1-${1:-repro}"
mkdir -p "$out"
b set device 'Pixel 7'
b open http://127.0.0.1:5307/#settings/data
b wait 'input[data-memory-backup-import]' --state attached
b eval "indexedDB.deleteDatabase('construction-daily-report')"
b reload
b wait 'input[data-memory-backup-import]' --state attached
b open http://127.0.0.1:5307/#daily
b find label '工地名稱' fill '候選工地'
b find role button click --name '新增施工紀錄'
b find label '選擇工種' fill '水電'
b wait 200
b find role option click --name '水電'
b find label '廠商' fill '候選廠商'
b find label '人數' fill '2'
b find label '搜尋或輸入下一個工項' fill '配管'
b press Enter
b find role button click --name '完成施工紀錄'
b wait 500
dump="(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>r(q.result)});const data={};for(const s of ['trade_types','trade_vendors','memory_application_events']){data[s]=await new Promise(r=>{const q=db.transaction(s).objectStore(s).getAll();q.onsuccess=()=>r(q.result)})}db.close();return data})()"
b eval "$dump" > "$out/before.json"
b screenshot "$out/before.png"
# 正常走設定再返回日報，刷新主檔快取，沒有呼叫 app 函式。
b open http://127.0.0.1:5307/#settings
b open http://127.0.0.1:5307/#daily
b find role button click --name '新增聯絡事項'
b find label '選擇工種' fill '水電'
b wait 200
b find role option click --name '水電'
b find label '聯絡廠商' fill '候選'
b wait 250
b get text '[role=listbox]' > "$out/suggestions.txt"
b snapshot > "$out/after.txt"
b screenshot "$out/after.png"
b eval "$dump" > "$out/after.json"
b errors > "$out/errors.txt"
node -e 'const fs=require("fs");const p=process.argv[1];const data=JSON.parse(fs.readFileSync(p+"/after.json","utf8"));const row=data.trade_vendors.find(r=>r.name==="候選廠商");if(!row||row.status!=="candidate"||row.usageCount!==1||!fs.readFileSync(p+"/suggestions.txt","utf8").includes("候選廠商"))process.exit(1);console.log("已重現：usageCount=1、candidate 的廠商出現在一般聯絡廠商建議。");' "$out"
# 清除本次尚未提交的聯絡輸入，讓下一次從清庫開始不遇 beforeunload。
b find role button click --name '取消聯絡輸入'
b wait 350
b find role button click --name '確認'
b wait 350
