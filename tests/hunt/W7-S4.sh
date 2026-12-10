#!/usr/bin/env bash
# 只操作本機測試站；從空白資料庫重現跨工種同名廠商誤刪草稿。
set -euo pipefail
AB="${AGENT_BROWSER_BIN:-agent-browser}"
b() { "$AB" --session W7 "$@"; }
out="artifacts/hunt/W7/S4-${1:-repro}"
mkdir -p "$out"
printf '%s' '{"schemaVersion":2,"exportType":"memories","data":{"sites":[{"id":"site1","name":"刪除範圍工地","status":"confirmed"}],"trade_types":[{"id":"trade-a","name":"水電","status":"confirmed"},{"id":"trade-b","name":"泥作","status":"confirmed"}],"trade_vendors":[{"id":"vendor-a","name":"共同廠商","tradeTypeId":"trade-a","status":"confirmed"},{"id":"vendor-b","name":"共同廠商","tradeTypeId":"trade-b","status":"confirmed"}],"trade_tasks":[{"id":"task-a","name":"配管","tradeTypeId":"trade-a","status":"confirmed"},{"id":"task-b","name":"粉刷","tradeTypeId":"trade-b","status":"confirmed"}]}}' > "$out/input.json"
fixture="$(pwd)/$out/input.json"
if command -v cygpath >/dev/null; then fixture="$(cygpath -w "$fixture")"; fi
b set device 'iPhone 15'
b open http://127.0.0.1:5307/#settings/data
b wait 'input[data-memory-backup-import]' --state attached
b eval "indexedDB.deleteDatabase('construction-daily-report')"
b reload
b wait 'input[data-memory-backup-import]' --state attached
b upload 'input[data-memory-backup-import]' "$fixture"
b wait --text '新增 7 筆'
b open http://127.0.0.1:5307/#daily
b find label '工地名稱' fill '刪除範圍工地'
b press Tab
add_trade() {
  b find role button click --name '新增施工紀錄'
  b find label '選擇工種' fill "$1"
  b wait 200
  b find role option click --name "$1"
  b find label '廠商' fill '共同廠商'
  b find label '人數' fill "$2"
  b find label '搜尋或輸入下一個工項' fill "$3"
  b press Enter
  b find role button click --name '完成施工紀錄'
  b wait 500
}
add_trade '水電' '3' '配管'
add_trade '泥作' '4' '粉刷'
b find role button click --name '檢查與預覽'
b wait 350
b find role button click --name '定稿並複製（草稿保留）'
b wait 500
b open http://127.0.0.1:5307/#daily
b screenshot "$out/before.png"
dump="(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>r(q.result)});const data={};for(const s of ['live_report_draft','daily_reports','trade_vendors','trade_types']){data[s]=await new Promise(r=>{const q=db.transaction(s).objectStore(s).getAll();q.onsuccess=()=>r(q.result)})}db.close();return data})()"
b eval "$dump" > "$out/before.json"
b open http://127.0.0.1:5307/#settings/daily/trade-tasks
b find role button click --name '水電 1 工項 · 1 廠商'
b wait 350
b find role button click --name '共同廠商'
b find role button click --name '刪除'
b wait 300
b snapshot > "$out/confirmation.txt"
b find role button click --name '確認'
b wait 500
b eval "$dump" > "$out/after.json"
b open http://127.0.0.1:5307/#daily
b snapshot > "$out/after.txt"
b screenshot "$out/after.png"
b errors > "$out/errors.txt"
node -e 'const fs=require("fs");const p=process.argv[1];const a=JSON.parse(fs.readFileSync(p+"/before.json","utf8"));const b=JSON.parse(fs.readFileSync(p+"/after.json","utf8"));if(a.live_report_draft[0].tradeSections.length!==2||b.live_report_draft[0].tradeSections.length!==0||b.trade_vendors.length!==1||JSON.stringify(a.daily_reports)!==JSON.stringify(b.daily_reports))process.exit(1);console.log("已重現：只刪水電廠商，兩筆施工草稿皆消失；泥作廠商仍在，定稿未變。");' "$out"
