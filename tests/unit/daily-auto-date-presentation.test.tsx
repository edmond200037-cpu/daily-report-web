import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { dailyMarkup } from './helpers/react-daily';
import { DailyDateNotices } from '../../src/app/react-daily';
import { appState } from '../../src/app/state';

describe('自動換日提示', () => {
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
