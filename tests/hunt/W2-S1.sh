#!/usr/bin/env bash
# 疑似：合成 compositionstart 未收到 compositionend 時，關閉 sheet 後完成操作被殘留旗標擋下。
# 前置：Node 22 npm ci；npx vite --port 5302 --strictPort --host 127.0.0.1。
# 本腳本不能證明真實中文輸入法會漏送 compositionend，因此不得升級為確認 bug。
set -euo pipefail
DEVICE=${DEVICE:-Pixel 7}
RUN=${RUN:-manual}
OUT="artifacts/hunt/W2/S1-$RUN"
mkdir -p "$OUT"
ab() { agent-browser --session W2 --headed false "$@"; }
dump() {
  ab eval "new Promise((resolve,reject)=>{const r=indexedDB.open('construction-daily-report');r.onsuccess=async()=>{const db=r.result,out={};for(const n of db.objectStoreNames){out[n]=await new Promise((a,b)=>{const q=db.transaction(n).objectStore(n).getAll();q.onsuccess=()=>a(q.result);q.onerror=()=>b(q.error);});}db.close();resolve(out);};r.onerror=()=>reject(r.error);})" > "$OUT/$1-db.json"
  ab eval 'Object.fromEntries(Object.entries(localStorage))' > "$OUT/$1-localStorage.json"
}
ab open http://127.0.0.1:5302/package.json
ab set device "$DEVICE"
if [[ ${NARROW:-0} == 1 ]]; then ab set viewport 360 800; fi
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
ab fill '.daily-work-composer input' '已提交'
ab press Enter
ab fill '.daily-work-composer input' '未完組字'
ab screenshot "$OUT/before.png"
dump before
# 計畫 §2 容許的 composition 介面事件；沒有呼叫 app 內部函式或修改 app 狀態。
ab eval "for(const el of document.querySelectorAll('.daily-work-composer input'))el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'字'}));"
ab find role button click --name '關閉' --exact
ab wait 'dialog[open]' --state hidden
ab find text '模板｜測試廠商' click
ab wait '.daily-work-composer input'
ab find role button click --name '完成施工紀錄'
ab wait 500
ab snapshot -i > "$OUT/after-snapshot.txt"
ab get count '[data-inline-work]' > "$OUT/work-count.txt"
ab get value '.daily-work-composer input' > "$OUT/pending.txt"
ab screenshot "$OUT/after.png"
dump after
ab errors > "$OUT/errors.txt"
if [[ $(tr -d '\r\n' < "$OUT/work-count.txt") != 1 ]] || [[ $(tr -d '\r\n' < "$OUT/pending.txt") != 未完組字 ]]; then
  printf '%s\n' '疑似問題未重現：請人工檢查證據。' >&2
  exit 1
fi
printf '%s\n' '疑似問題重現：完成操作後仍只有 1 個工項，待輸入文字未消耗。'
# 對照：補送 compositionend，完成操作應恢復，且原有工項不遺失。
ab eval "for(const el of document.querySelectorAll('.daily-work-composer input'))el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'字'}));"
ab find role button click --name '完成施工紀錄'
ab wait 'dialog[open]' --state hidden
ab find text '模板｜測試廠商' click
ab wait '.daily-work-composer input'
ab get count '[data-inline-work]' > "$OUT/recovered-count.txt"
dump recovered
ab snapshot -i > "$OUT/recovered-snapshot.txt"
if [[ $(tr -d '\r\n' < "$OUT/recovered-count.txt") != 2 ]]; then
  printf '%s\n' '對照未達預期 2 個工項，請人工檢查。' >&2
  exit 1
fi
