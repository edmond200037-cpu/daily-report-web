import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { dailyMarkup } from './helpers/react-daily';
import { DailyDateNotices, DueContactList } from '../../src/app/react-daily';
import { appState } from '../../src/app/state';

describe('自動換日提示', () => {
  it('A8 只帶入聯絡、只轉施工與混合情形各有正確通知文字', () => {
    const only = renderToStaticMarkup(<DailyDateNotices pending={false} carried trades={false} carriedContacts={1} />);
    expect(only).toContain('已帶入 1 項預定聯絡事項'); expect(only).not.toContain('工種');
    const due = renderToStaticMarkup(<DailyDateNotices pending={false} carried trades={false} contactsApplied={1} />);
    expect(due).toContain('已加入今日預定的聯絡事項，請確認樓層與人數'); expect(due).not.toContain('工種');
    expect(renderToStaticMarkup(<DailyDateNotices pending={false} carried carriedContacts={2} />)).toContain('已帶入前一天的工種與工項，請確認樓層；已帶入 2 項預定聯絡事項');
  });
  it('A5 到期提示逐項列出內容與加入按鈕，較早來源註明；A9 無項目時不渲染', () => {
    const item = { sourceDate: '2026-12-28', siteName: '工地', contact: { tradeNameSnapshot: '混凝土', vendorNameSnapshot: '乙廠商' }, task: { id: 't' }, date: '2026-12-31', text: '澆置', note: '30方', older: true, otherDates: [] } as never;
    const html = renderToStaticMarkup(<DueContactList items={[item]} busy={false} onAdd={() => {}} />);
    for (const text of ['混凝土', '乙廠商', '澆置', '30方', '較早日報，請確認是否仍要施工', '加入施工紀錄', 'data-due-add']) expect(html).toContain(text);
    expect(renderToStaticMarkup(<DueContactList items={[]} busy={false} onAdd={() => {}} />)).toBe('');
  });
  it('延後換日提示及帶入提醒使用可讀的文字狀態，不修改或保存草稿', () => {
    dailyMarkup();
    const before = structuredClone(appState.daily.report);
    const update = vi.spyOn(appState.daily, 'update'); const flush = vi.spyOn(appState.daily, 'flush');
    expect(renderToStaticMarkup(<DailyDateNotices pending carried={false} />)).toContain('已是新的一天，關閉後切換');
    const carried = renderToStaticMarkup(<DailyDateNotices pending={false} carried />);
    expect(carried).toContain('已帶入前一天的工種與工項，請確認樓層'); expect(carried).toContain('role="status"');
    const applied = renderToStaticMarkup(<DailyDateNotices pending={false} carried contactsApplied={1} />);
    expect(applied).toContain('已帶入工種與工項，並加入今日預定的聯絡事項，請確認樓層與人數');
    expect(applied).toContain('role="status"');
    expect(renderToStaticMarkup(<DailyDateNotices pending={false} carried={false} />)).toBe('');
    expect(appState.daily.report).toEqual(before); expect(update).not.toHaveBeenCalled(); expect(flush).not.toHaveBeenCalled();
  });
});
