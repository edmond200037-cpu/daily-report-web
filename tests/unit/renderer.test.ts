import { describe, expect, it } from 'vitest';
import { formatDate } from '../../src/format/date-format';
import { formatDailyReport } from '../../src/daily/daily-formatter';
import { createDailyDraft, createTrade, createWorkItem, createMaterialEntry } from '../../src/domain/daily';
import { normalizeName } from '../../src/format/normalization';
import { renderTemplate, templateKeys } from '../../src/modules/special/template';
describe('日期與日報輸出', () => {
  it('依本地日曆格式化日期', () => expect(formatDate('2026-07-27')).toBe('7/27（一）'));
  const concrete = { ...createMaterialEntry(0), materialTypeSnapshot: '混凝土', itemName: '一般混凝土',
    supplierNameSnapshot: '天誠', quantity: '3', unit: '方', specification: '140kgf/cm2' };
  function construction() {
    const draft = createDailyDraft();
    const trade = createTrade('安全觀測', '允穩', 0);
    trade.status = 'complete';
    trade.workerCount = '4';
    trade.workItems.push({ ...createWorkItem(0), taskTextSnapshot: '數據收測' });
    draft.tradeSections.push(trade);
    return draft;
  }
  it('輸出單一施工子項目', () => {
    expect(formatDailyReport(construction())).toBe('安全觀測：允穩4工-數據收測。');
  });
  it('輸出多個子項目的編號', () => {
    const draft = construction();
    draft.standaloneMaterialEntries.push({ ...concrete, entryType: 'independent', connectedTradeSectionId: draft.tradeSections[0].id });
    expect(formatDailyReport(draft)).toContain('1.允穩4工-數據收測。\n2.混凝土-天誠：一般混凝土3方，140kgf/cm2。');
  });
  it('未連接的普通進料輸出成主要區塊', () => {
    const draft = createDailyDraft();
    draft.standaloneMaterialEntries.push({ ...concrete, quantity: '2.5', specification: '350kgf/cm2' });
    expect(formatDailyReport(draft)).toBe('今日進料：\n混凝土-天誠：一般混凝土2.5方，350kgf/cm2。');
  });
});
describe('名稱與模板', () => {
  it('名稱比較會移除頭尾與連續空白並忽略英文大小寫', () => expect(normalizeName('  Main   Site  ')).toBe('main site'));
  it('解析並渲染模板變數', () => { expect(templateKeys('本日{時間}勞檢。')).toEqual(['時間']); expect(renderTemplate('本日{時間}勞檢。', [{ key: '時間', type: 'time', required: true }], { 時間: '15:00' })).toBe('本日15:00勞檢。'); });
  it('拒絕不完整模板', () => expect(() => templateKeys('本日{時間')).toThrow());
});
