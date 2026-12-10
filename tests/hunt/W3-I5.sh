#!/usr/bin/env bash
# 疑似：連接／改接／解除後兩筆施工仍 complete；與內容自動判定規則衝突待釐清。
set -euo pipefail
AB="${AGENT_BROWSER_BIN:-agent-browser}"
RUN="${1:-manual}"
OUT="artifacts/hunt/W3/I5-repro-$RUN"
mkdir -p artifacts/hunt/W3
ab() { "$AB" --session W3 "$@"; }
dump() { ab eval "new Promise(ok=>{const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>{const d=q.result;const r=d.transaction('live_report_draft').objectStore('live_report_draft').getAll();r.onsuccess=()=>{d.close();ok(r.result)}}})"; }
settle() { ab wait 'dialog[open]' --state hidden; ab wait 900; ab snapshot -i > /dev/null; }
trade() {
  ab click '[data-daily-action=add-trade]'
  ab find role combobox fill --name 選擇工種 "$1"
  ab wait '[role=option]'
  ab find role option click --name "$1" --exact
  ab fill '[data-daily-field=vendorNameSnapshot]' "$2"
  ab fill '[data-daily-field=workerCount]' 3
  ab find role combobox fill --name 搜尋或輸入下一個工項 綁紮
  ab press Enter
  ab click '[data-daily-action=finish-entry]'
  settle
}
connection() {
  ab find role combobox click --name 連接工種 --exact
  ab wait '[role=option]'
  ab find role option click --name "$1" --exact
}
ab close
ab set device 'Pixel 7'
ab open http://127.0.0.1:5303/#daily
ab eval "new Promise((ok,no)=>{const q=indexedDB.deleteDatabase('construction-daily-report');q.onsuccess=()=>ok('deleted');q.onerror=()=>no(String(q.error))})"
ab reload
ab wait '[data-daily-action=add-trade]'
trade 鋼筋 測試廠商
trade 模板 模板廠商
ab click '[data-daily-action=add-normal-material]'
ab find role combobox fill --name 材料類型 鋼材
ab find role combobox fill --name 品名 鋼筋
ab find role combobox fill --name 規格 D10
ab find role combobox fill --name 供應商 材料商
ab fill '[data-material-field=quantity]' 1
ab find role combobox fill --name 單位 m
ab click '[data-daily-action=save-material]'
settle
ab screenshot "$OUT-before.png"
dump > "$OUT-before-db.json"
ab click '[data-material] button:first-of-type'
ab wait '[data-material-field=quantity]'
ab wait 400
connection '鋼筋｜測試廠商'
ab wait 900
dump > "$OUT-connected-db.json"
connection '模板｜模板廠商'
ab wait '[role=alertdialog]'
ab snapshot > "$OUT-confirmation.txt"
ab find role button click --name 確認 --exact
ab wait 900
dump > "$OUT-reconnected-db.json"
connection 不連接
ab wait 900
ab click '[data-daily-action=save-material]'
settle
dump > "$OUT-after-db.json"
ab screenshot "$OUT-after.png"
ab snapshot > "$OUT-snapshot.txt"
ab errors > "$OUT-errors.txt"
test "$(grep -c '"status": "complete"' "$OUT-reconnected-db.json")" -eq 2
echo '已重現：改接後兩筆施工仍 complete，單一連接 ID 保留。'
ab close
