#!/usr/bin/env bash
# 重現：數量驗證訊息直接顯示內部 quantity 欄位名稱。
set -euo pipefail
AB="${AGENT_BROWSER_BIN:-agent-browser}"
RUN="${1:-manual}"
OUT="artifacts/hunt/W3/I2-repro-$RUN"
mkdir -p artifacts/hunt/W3
ab() { "$AB" --session W3 "$@"; }
ab close
ab set device "${DEVICE:-iPhone 15}"
ab open http://127.0.0.1:5303/#daily
ab eval "new Promise((ok,no)=>{const q=indexedDB.deleteDatabase('construction-daily-report');q.onsuccess=()=>ok('deleted');q.onerror=()=>no(String(q.error))})"
ab reload
ab wait '[data-daily-action=add-normal-material]'
ab screenshot "$OUT-before.png"
ab eval "new Promise(ok=>{const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>{const d=q.result;const r=d.transaction('live_report_draft').objectStore('live_report_draft').getAll();r.onsuccess=()=>{d.close();ok(r.result)}}})" > "$OUT-before-db.json"
ab click '[data-daily-action=add-normal-material]'
ab find role combobox fill --name 材料類型 鋼材
ab find role combobox fill --name 品名 鋼筋
ab find role combobox fill --name 規格 D10
ab find role combobox fill --name 供應商 材料商
ab fill '[data-material-field=quantity]' '1,000'
ab find role combobox fill --name 單位 m
ab click '[data-daily-action=save-material]'
ab wait --text 'quantity:請輸入大於 0 的數量。'
ab snapshot > "$OUT-snapshot.txt"
ab screenshot "$OUT-after.png"
ab get text 'dialog[open]' > "$OUT-actual.txt"
grep -F 'quantity:請輸入大於 0 的數量。' "$OUT-actual.txt"
ab eval "new Promise(ok=>{const q=indexedDB.open('construction-daily-report');q.onsuccess=()=>{const d=q.result;const r=d.transaction('live_report_draft').objectStore('live_report_draft').getAll();r.onsuccess=()=>{d.close();ok(r.result)}}})" > "$OUT-after-db.json"
ab errors > "$OUT-errors.txt"
echo '已重現：數量錯誤提示包含 quantity:。'
ab close
