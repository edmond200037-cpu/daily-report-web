import { describe, expect, it } from 'vitest';
import { createContact, createDailyDraft, createMaterialEntry, createTrade, createWorkItem } from '../../src/domain/daily';
import { appendContactTask, applyContactPlannedDate, editContactEntry } from '../../src/daily/entry-workflow';
import { formatDailyReport } from '../../src/daily/daily-formatter';
import { previewContactEntry, previewMaterialEntry, previewTradeEntry } from '../../src/daily/entry-preview';

function fixture() {
  const report = createDailyDraft('site', '測試工地', '2026-12-02');
  const trade = createTrade('模板工程', '甲廠商', 0);
  trade.workerCount = '3';
  trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '組模' }];
  report.tradeSections = [trade, { ...trade, id: 'other', vendorNameSnapshot: '其他廠商' }];
  const material = {
    ...createMaterialEntry(0), materialTypeSnapshot: '鋼筋', itemName: '#4鋼筋',
    supplierNameSnapshot: '乙供應商', quantity: '2', unit: '噸',
  };
  const contact = {
    ...createContact(0), tradeNameSnapshot: '模板工程', vendorNameSnapshot: '甲廠商',
    items: [{ id: 'task', content: '確認圖面', sortOrder: 0, createdAt: '', updatedAt: '' }],
  };
  report.contacts = [contact];
  report.specialItems = [{ id: 'special', content: '其他事項', sortOrder: 0, createdAt: '', updatedAt: '' }];
  report.standaloneMaterialEntries = [material];
  return { report, trade, material, editor: editContactEntry(contact, report.date) };
}

describe('單筆日報輸出預覽', () => {
  it('draft 施工紀錄強制預覽，隔離工地、其他施工紀錄與其他區塊且不改 report', () => {
    const { report, trade } = fixture();
    const before = structuredClone(report);
    expect(trade.status).toBe('draft');
    expect(previewTradeEntry(report, trade.id)).toBe('模板工程：甲廠商3工-組模。');
    expect(report).toEqual(before);
  });

  it('待加入工項依實際加入規則切分、去空白並接在最後，原工項不變', () => {
    const { report, trade } = fixture();
    const before = structuredClone(report);
    expect(previewTradeEntry(report, trade.id, ' 拆模 、 、 清理 '))
      .toBe('模板工程：甲廠商3工-組模、拆模、清理。');
    expect(report).toEqual(before);
    expect(trade.workItems).toHaveLength(1);
  });

  it('施工紀錄保留只連接至自己的獨立進料', () => {
    const { report, trade, material } = fixture();
    report.standaloneMaterialEntries.push(
      { ...material, id: 'linked', entryType: 'independent', connectedTradeSectionId: trade.id },
      { ...material, id: 'other-linked', entryType: 'independent', connectedTradeSectionId: 'other', itemName: '不應出現' },
    );
    expect(previewTradeEntry(report, trade.id))
      .toBe('模板工程：\n1.甲廠商3工-組模。\n2.鋼筋-乙供應商：#4鋼筋2噸。');
  });

  it('連接的獨立進料連同 draft 施工紀錄輸出，只預覽傳入進料且不改 entry 或 report', () => {
    const { report, trade, material } = fixture();
    const entry = { ...material, entryType: 'independent' as const, connectedTradeSectionId: trade.id };
    report.standaloneMaterialEntries.push({ ...entry, id: 'other-material', quantity: '10' });
    const before = structuredClone({ report, entry });
    expect(previewMaterialEntry(report, entry))
      .toBe('模板工程：\n1.甲廠商3工-組模。\n2.鋼筋-乙供應商：#4鋼筋2噸。');
    expect({ report, entry }).toEqual(before);
  });

  it('未連接或找不到施工紀錄的獨立進料不輸出', () => {
    const { report, material } = fixture();
    for (const connectedTradeSectionId of [null, 'missing']) {
      expect(previewMaterialEntry(report, { ...material, entryType: 'independent', connectedTradeSectionId })).toBe('');
    }
  });

  it('一般與舊版未設定 entryType 的進料單獨一行', () => {
    const { report, material } = fixture();
    for (const entryType of ['normal', undefined] as const) {
      expect(previewMaterialEntry(report, { ...material, entryType }))
        .toBe('今日進料：\n鋼筋-乙供應商：#4鋼筋2噸。');
    }
  });

  it('聯絡事項包括尚未加入的內容、預定日期和規格，不修改 editor 或 report', () => {
    const { report, editor } = fixture();
    editor.taskQuery = ' 進料。 ';
    editor.taskDetails = ' 2噸 ';
    editor.plannedDate = '2026-12-03';
    const before = structuredClone({ report, editor });
    expect(previewContactEntry(report, editor))
      .toBe('模板工程-甲廠商預定12/03(四)確認圖面；預定12/03(四)進料。2噸。');
    expect({ report, editor }).toEqual(before);
  });

  it.each([
    { plannedDate: '2026-12-04', plannedDateChanged: true },
    { plannedDate: '', plannedDateChanged: true },
    { plannedDate: '2026-12-04', plannedDateChanged: false },
  ])('日期修改與實際儲存流程一致：%j', (changes) => {
    const { report, editor } = fixture();
    editor.value.items[0].content = '預定12/03(四)確認圖面';
    Object.assign(editor, changes, { taskQuery: '進料', taskDetails: '2噸' });
    const saved = structuredClone(editor);
    appendContactTask(saved);
    applyContactPlannedDate(saved);
    const expected = formatDailyReport({
      ...report, siteNameSnapshot: '', tradeSections: [], standaloneMaterialEntries: [], specialItems: [],
      contacts: [saved.value],
    }).replace(/^-----------\n聯絡事項：\n1\./, '');
    expect(previewContactEntry(report, editor)).toBe(expected);
  });

  it('進料和聯絡預覽先套用儲存時的空白正規化，保持輸入原樣', () => {
    const { report, material, editor } = fixture();
    material.itemName = '  D   13  ';
    editor.value.vendorNameSnapshot = '  廠商　 A ';
    expect(previewMaterialEntry(report, material)).toContain('D 13');
    expect(previewContactEntry(report, editor)).toContain('廠商 A');
    expect(material.itemName).toBe('  D   13  ');
    expect(editor.value.vendorNameSnapshot).toBe('  廠商　 A ');
  });

  it('空白內容及不存在施工紀錄回傳空字串', () => {
    const { report, trade, editor } = fixture();
    trade.workItems = [];
    editor.value.items = [];
    editor.taskQuery = ' ';
    expect(previewTradeEntry(report, trade.id, ' 、 ')).toBe('');
    expect(previewTradeEntry(report, 'missing', '拆模')).toBe('');
    expect(previewMaterialEntry(report, createMaterialEntry(0))).toBe('');
    expect(previewContactEntry(report, editor)).toBe('');
  });
});
