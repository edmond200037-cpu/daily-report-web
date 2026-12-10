#!/usr/bin/env bash
# 疑似：初始化混合合法／非法數量後，合法明細仍加總，但整組合計消失。
# eval 僅用於計畫允許的資料庫初始化及核對，不能據此判確認 bug。
set -euo pipefail
AB="${AGENT_BROWSER_BIN:-agent-browser}"
RUN="${1:-manual}"
OUT="artifacts/hunt/W3/S3-repro-$RUN"
mkdir -p artifacts/hunt/W3
ab() { "$AB" --session W3 "$@"; }
dump() { ab eval "new Promise(ok=>{const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>{const d=q.result;const r=d.transaction('live_report_draft').objectStore('live_report_draft').getAll();r.onsuccess=()=>{d.close();ok(r.result)}}})"; }
ab close
ab set device 'Pixel 7'
ab open http://127.0.0.1:5303/#daily
ab eval "new Promise((ok,no)=>{const q=indexedDB.deleteDatabase('construction-daily-report');q.onsuccess=()=>ok('deleted');q.onerror=()=>no(String(q.error))})"
ab reload
ab wait '[data-daily-action=toggle-preview]'
ab screenshot "$OUT-before.png"
dump > "$OUT-before-db.json"
ab eval "new Promise((ok,no)=>{const stamp=new Date().toISOString();const n=new Date();const date=n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0');const materials=['0.1','0.2','bad','-1','0'].map((quantity,index)=>({id:crypto.randomUUID(),entryType:'normal',connectedTradeSectionId:null,materialTypeId:null,materialTypeSnapshot:'鋼材',itemName:'鋼筋',supplierId:null,supplierNameSnapshot:'材料商',quantity,unit:'m',specification:'D10',note:'',sortOrder:index,createdAt:stamp,updatedAt:stamp}));const report={id:'current',date,siteId:null,siteNameSnapshot:'W3測試工地',activeTab:'engineering',tradeSections:[],standaloneMaterialEntries:materials,supplies:[],contacts:[],specialItems:[],createdAt:stamp,updatedAt:stamp};const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>{const d=q.result;const t=d.transaction(['live_report_draft','draft_partitions'],'readwrite');t.objectStore('draft_partitions').clear();t.objectStore('live_report_draft').put(report);t.oncomplete=()=>{d.close();ok('seeded')};t.onerror=()=>no(String(t.error))}})"
ab reload
ab wait '[data-daily-action=toggle-preview]'
ab click '[data-daily-action=toggle-preview]'
ab wait 'dialog[open]'
ab get text 'pre:first-of-type' > "$OUT-actual.txt"
grep -F '鋼筋0.3m' "$OUT-actual.txt"
grep -F '鋼筋badm' "$OUT-actual.txt"
if grep -F '合計' "$OUT-actual.txt"; then
  echo '未重現：合計仍存在。' >&2
  exit 1
fi
ab screenshot "$OUT-after.png"
ab snapshot > "$OUT-snapshot.txt"
dump > "$OUT-after-db.json"
ab errors > "$OUT-errors.txt"
echo '已重現疑似項目：合法明細 0.3m 可見，但整組合計消失。'
ab close
