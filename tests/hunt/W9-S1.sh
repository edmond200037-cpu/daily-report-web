#!/usr/bin/env bash
# 前景時鐘每秒前進一天，最多前進 30 天；透過 UI 連續新增 30 筆。
# 與 W9-I1 為同一個自動換日排程問題，應合併評估。
set -euo pipefail
cd "$(dirname "$0")/../.."
ab() { agent-browser --session W9 --headed false "$@"; }
OUT='artifacts/hunt/W9/S1-script'
mkdir -p "$OUT"
trap 'ab close >/dev/null 2>&1 || true' EXIT
cat > "$OUT/clock.js" <<'JS'
(() => {
  const RealDate = Date;
  function clock() {
    const s = JSON.parse(localStorage.getItem('W9-clock') || 'null');
    return s ? s.time + Math.min((RealDate.now() - s.anchor) * s.rate, 30 * 86400000) : RealDate.now();
  }
  class TestDate extends RealDate {
    constructor(...args) { if (!args.length) super(clock()); else super(...args); }
    static now() { return clock(); }
  }
  window.Date = TestDate;
})();
JS
ab close >/dev/null 2>&1 || true
ab --init-script "$OUT/clock.js" open 'http://127.0.0.1:5309/#daily'
ab set device 'Pixel 7'
dump() {
  ab eval "new Promise((resolve,reject)=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=()=>{const db=r.result;const tx=db.transaction(['live_report_draft','draft_partitions']);const out={};for(const name of ['live_report_draft','draft_partitions']){const q=tx.objectStore(name).getAll();q.onsuccess=()=>out[name]=q.result;}tx.oncomplete=()=>{db.close();resolve(out)};tx.onerror=()=>reject(tx.error)};r.onerror=()=>reject(r.error)})" > "$OUT/$1-db.json"
  ab snapshot > "$OUT/$1-snapshot.txt"
  ab screenshot "$OUT/$1.png"
  ab errors > "$OUT/$1-errors.txt"
}
for run in $(seq 1 "${RUNS:-3}"); do
  ab eval "localStorage.setItem('W9-clock',JSON.stringify({time:Date.parse('2026-12-01T12:00:00+08:00'),anchor:performance.timeOrigin+performance.now(),rate:0}))"
  ab eval "new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('construction-daily-report');r.onsuccess=()=>resolve('deleted');r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('blocked'))})"
  ab reload
  ab wait --text '施工紀錄'
  dump "r${run}-before"
  ab eval "localStorage.setItem('W9-clock',JSON.stringify({time:Date.parse('2026-12-01T12:00:00+08:00'),anchor:performance.timeOrigin+performance.now(),rate:86400}))"
  for item in $(seq 1 30); do
    echo "第 ${run} 輪，第 ${item} 筆 UI 輸入"
    ab wait 1000
    ab scrollintoview 'button[aria-label="新增特殊事項"]'
    ab find role button click --name '新增特殊事項' --exact
    ab wait 500
    ab find label '特殊事項內容' fill "加速第${item}筆"
    ab scrollintoview 'button[data-daily-action="toggle-special"]'
    ab find role button click --name '完成特殊事項' --exact
    ab wait 500
  done
  ab eval "({now:new Date().toISOString(),local:new Date().toString()})" > "$OUT/r${run}-clock.json"
  dump "r${run}-after"
  body=$(ab get text body)
  [[ "$body" == *'12/1（二）'* && "$body" == *'加速第30筆'* ]]
  rg -q '2026-12-31T04:00:00.000Z' "$OUT/r${run}-clock.json"
  echo "第 ${run} 次重現：已前進 30 天，30 筆 UI 輸入仍保存在 12/1。"
done
