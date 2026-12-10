#!/usr/bin/env bash
# 前景跨午夜：Date 只作環境模擬，新增與完成全部由 agent-browser UI 操作。
# 先在本 worktree 啟動指定的 5309 dev server。預設重跑三次。
set -euo pipefail
cd "$(dirname "$0")/../.."
ab() { agent-browser --session W9 --headed false "$@"; }
OUT="artifacts/hunt/W9/I1-script"
mkdir -p "$OUT"
trap 'ab close >/dev/null 2>&1 || true' EXIT
cat > "$OUT/clock.js" <<'JS'
(() => {
  const RealDate = Date;
  function clock() {
    const spec = JSON.parse(localStorage.getItem('W9-clock') || 'null');
    return spec ? spec.time + (RealDate.now() - spec.anchor) * spec.rate : RealDate.now();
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
  ab eval "localStorage.setItem('W9-clock',JSON.stringify({time:Date.parse('2026-12-31T23:59:50+08:00'),anchor:performance.timeOrigin+performance.now(),rate:0}))"
  ab eval "new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('construction-daily-report');r.onsuccess=()=>resolve('deleted');r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('blocked'))})"
  ab reload
  ab wait --text '施工紀錄'
  ab find role button click --name '新增特殊事項' --exact
  ab find label '特殊事項內容' fill "跨午夜輸入${run}"
  dump "r${run}-before"
  ab eval "localStorage.setItem('W9-clock',JSON.stringify({time:Date.parse('2026-12-31T23:59:50+08:00'),anchor:performance.timeOrigin+performance.now(),rate:1}))"
  ab wait 12000
  ab eval "({now:new Date().toISOString(),local:new Date().toString()})" > "$OUT/r${run}-clock.json"
  dump "r${run}-after"
  if ab get text body | rg -q '已是新的一天'; then
    echo '本次已出現換日提示，原問題未重現。' >&2
    exit 1
  fi
  ab find role button click --name '完成特殊事項' --exact
  ab wait 700
  ab find role button click --name '新增特殊事項' --exact
  ab find label '特殊事項內容' fill "午夜後新增${run}"
  ab find role button click --name '完成特殊事項' --exact
  ab wait 700
  dump "r${run}-closed"
  body=$(ab get text body)
  [[ "$body" == *'12/31（四）'* && "$body" == *"午夜後新增${run}"* ]]
  rg -q '2026-12-31' "$OUT/r${run}-closed-db.json"
  echo "第 ${run} 次重現：時鐘已過午夜，介面仍為 12/31，午夜後資料存入前一天。"
done
