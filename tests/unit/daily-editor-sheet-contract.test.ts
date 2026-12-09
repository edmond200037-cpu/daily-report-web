import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyMarkup } from './helpers/react-daily';
import { appState } from '../../src/app/state';
import { createTrade } from '../../src/domain/daily';
import { startMaterialEditor } from '../../src/daily/views/material-view';
import { startContactEntry } from '../../src/daily/views/contact-view';

const { sheets, confirmAction, persistEntryDraft } = vi.hoisted(() => ({
  sheets: new Map<string, { purpose: string; isOpen: boolean; onOpenChange: (open: boolean) => void }>(),
  confirmAction: vi.fn<(description: string) => Promise<boolean>>(),
  persistEntryDraft: vi.fn(),
}));

vi.mock('@astryxdesign/core/BottomSheet', () => ({
  BottomSheet: (props: { label: string; purpose: string; isOpen: boolean; onOpenChange: (open: boolean) => void }) => {
    sheets.set(props.label, props);
    return null;
  },
}));
vi.mock('../../src/app/react-confirm', () => ({ confirmAction }));
vi.mock('../../src/daily/views/daily-entry', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/daily/views/daily-entry')>(),
  persistEntryDraft,
}));

beforeEach(() => {
  sheets.clear();
  vi.clearAllMocks();
});

describe('日報編輯 Sheet 關閉契約', () => {
  it('四種編輯 Sheet 都允許下滑及遮罩關閉', () => {
    dailyMarkup();
    for (const label of ['施工紀錄', '進料', '聯絡事項', '特殊事項']) {
      expect(sheets.get(label)?.purpose).toBe('info');
    }
  });

  it('施工紀錄關閉只收合，不修改或儲存草稿', () => {
    dailyMarkup((daily) => {
      const trade = createTrade('測試工種', '', 0);
      daily.report.tradeSections.push(trade);
      daily.expandedId = trade.id;
    });
    const before = JSON.stringify(appState.daily.report);
    const update = vi.spyOn(appState.daily, 'update');
    const flush = vi.spyOn(appState.daily, 'flush');
    sheets.get('施工紀錄')!.onOpenChange(true);
    expect(appState.daily.expandedId).not.toBeNull();
    sheets.get('施工紀錄')!.onOpenChange(false);
    expect(appState.daily.expandedId).toBeNull();
    expect(JSON.stringify(appState.daily.report)).toBe(before);
    expect(update).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
    expect(persistEntryDraft).not.toHaveBeenCalled();
  });

  it.each(['進料', '聯絡事項'])('%s 關閉等待確認，取消後保留編輯器及輸入', async (label) => {
    let settle!: (confirmed: boolean) => void;
    confirmAction.mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
    dailyMarkup(() => {
      if (label === '進料') {
        startMaterialEditor('normal');
        appState.materialEditor!.value.itemName = '未儲存品名';
      } else {
        startContactEntry('測試工種');
        appState.contactEditor!.taskQuery = '未儲存聯絡事項';
      }
    });
    persistEntryDraft.mockClear();
    const editor = label === '進料' ? appState.materialEditor : appState.contactEditor;
    const before = JSON.stringify(editor);
    const update = vi.spyOn(appState.daily, 'update');
    const flush = vi.spyOn(appState.daily, 'flush');
    sheets.get(label)!.onOpenChange(false);
    expect(confirmAction).toHaveBeenCalledOnce();
    expect(label === '進料' ? appState.materialEditor : appState.contactEditor).toBe(editor);
    settle(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(label === '進料' ? appState.materialEditor : appState.contactEditor).toBe(editor);
    expect(JSON.stringify(editor)).toBe(before);
    expect(update).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
    expect(persistEntryDraft).not.toHaveBeenCalled();
  });
});
