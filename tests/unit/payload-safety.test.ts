import { describe, expect, it } from 'vitest';
import { assertRenderablePayload } from '../../src/sync/payload-safety';

describe('職安卡工項同步資料驗證', () => {
  const payload = (work: object) => ({ tradeSections: [{ id: 't1', workItems: [{ id: 'w1', ...work }] }] });

  it.each([{}, { safetyCard: true }, { safetyCard: false }])('接受舊工項或布林勾選狀態 %j', work => {
    expect(() => assertRenderablePayload(payload(work))).not.toThrow();
  });

  it.each(['true', 'false', '', 0, 1, null, [], {}, undefined])('拒絕非布林勾選狀態 %j', safetyCard => {
    expect(() => assertRenderablePayload(payload({ safetyCard }))).toThrow('同步欄位 safetyCard 必須是布林值。');
  });
});
