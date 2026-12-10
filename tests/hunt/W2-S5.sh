#!/usr/bin/env bash
# 純 UI 操作造成 IndexedDB 保存時間更新；不改 app 程式碼。
# 前置：Node 22 npm ci；npx vite --port 5302 --strictPort --host 127.0.0.1。
set -euo pipefail
RUN=${RUN:-manual}
OUT="artifacts/hunt/W2/S5-$RUN"
mkdir -p "$OUT"
ab() { agent-browser --session W2 --headed false "$@"; }
dump() {
  ab eval "new Promise((resolve,reject)=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=async()=>{const db=r.result,out={};for(const n of db.objectStoreNames){out[n]=await new Promise((a,b)=>{const q=db.transaction(n).objectStore(n).getAll();q.onsuccess=()=>a(q.result);q.onerror=()=>b(q.error);});}db.close();resolve(out);};r.onerror=()=>reject(r.error);})" > "$OUT/$1-db.json"
}
# 離開 app，防止舊頁面未完成的自動保存回填剛刪除的 DB。
ab open http://127.0.0.1:5302/package.json
ab set device 'Pixel 7'
ab eval "new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('construction-daily-report');r.onsuccess=()=>resolve('deleted');r.onerror=()=>reject(r.error);})"
ab open http://127.0.0.1:5302/#daily
ab reload
ab wait 'button[aria-label="新增施工紀錄"]'
dump empty
ab find role button click --name '新增施工紀錄'
ab find label '選擇工種' fill '模板'
ab press ArrowDown
ab press Enter
ab wait '.daily-work-composer input'
ab find label '廠商' fill '測試廠商'
ab find label '人數' fill '3'
ab fill '.daily-work-composer input' '配管'
ab press Enter
ab find role button click --name '關閉' --exact
ab wait 'dialog[open]' --state hidden
# 先初始化受測路由，基準不包含首次載入的初始化寫入。
ab find role link click --name '水位變化' --exact
ab find role link click --name '施工日報' --exact
ab wait 1000
dump before
ab screenshot "$OUT/before.png"
ab snapshot -i > "$OUT/before-snapshot.txt"
for ((i=0; i<25; i++)); do
  ab find role button click --name '檢查與預覽' > /dev/null
  ab find role button click --name '關閉預覽' > /dev/null
  ab wait 'dialog[open]' --state hidden > /dev/null
done
for ((i=0; i<25; i++)); do
  ab click '[data-trade] button:not([data-astryx-list-reorder])' > /dev/null
  ab find role button click --name '關閉' --exact > /dev/null
  ab wait 'dialog[open]' --state hidden > /dev/null
done
ab click '[data-trade] button:not([data-astryx-list-reorder])'
for ((i=0; i<50; i++)); do
  ab click 'dialog[open] [data-entry-preview] button' > /dev/null
done
ab find role button click --name '關閉' --exact
ab wait 'dialog[open]' --state hidden
dump before-navigation
# 50 次切換導覽，之前已有 150 次 UI 開關；全程沒有輸入或修改資料。
for ((i=0; i<25; i++)); do
  ab find role link click --name '水位變化' --exact > /dev/null
  ab find role link click --name '施工日報' --exact > /dev/null
done
ab wait 1000
dump after
ab screenshot "$OUT/after.png"
ab snapshot -i > "$OUT/after-snapshot.txt"
ab errors > "$OUT/errors.txt"
# 純本機 JSON 證據比較；沒有使用其他瀏覽器或 app 內部函式。
node -e 'const fs=require("fs"),p=process.argv[1],read=n=>JSON.parse(fs.readFileSync(p+"/"+n+"-db.json","utf8")),a=read("before"),c=read("before-navigation"),b=read("after");const changed=Object.keys(a).filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));const first150Same=JSON.stringify(a)===JSON.stringify(c);if(changed.length!==1||changed[0]!=="draft_partitions")throw Error("差異不只分區，需人工檢查："+changed);const old=a.draft_partitions[0].updatedAt,newer=b.draft_partitions[0].updatedAt;for(const d of [a,b])for(const row of d.draft_partitions)delete row.updatedAt;if(JSON.stringify(a)!==JSON.stringify(b))throw Error("不是單純保存時間差異");fs.writeFileSync(p+"/comparison.json",JSON.stringify({changedStores:changed,first150Same,beforeUpdatedAt:old,afterUpdatedAt:newer,reportContentEqual:true},null,2));if(old===newer)throw Error("未重現保存時間更新");console.log("重現：前 150 次 UI 操作不改資料；導覽後僅 draft_partitions.updatedAt 改變，日報內容完全相同。",first150Same);' "$OUT"
