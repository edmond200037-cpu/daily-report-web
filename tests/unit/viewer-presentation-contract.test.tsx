import type { ComponentType } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { settingsMarkup, appState, settingsState } from './helpers/react-settings';
import { DailyContext, DailyReview } from '../../src/app/react-daily';
import { DailyInputs } from '../../src/app/react-daily-inputs';
import { DailyAddBar } from '../../src/app/react-daily-addbar';
import { MasterSettings, BackupSettings } from '../../src/app/react-settings';
import { WaterPointsSettings } from '../../src/app/react-water-points';
import { WaterContent, type WaterViewController } from '../../src/app/react-water';
import { readOnlyDailyActions } from '../../src/daily/views/daily-view';
import { createTrade, createWorkItem } from '../../src/domain/daily';

// Inspect sheet contents too, including a retained editor after a role change.
vi.mock('@astryxdesign/core/BottomSheet', () => ({ BottomSheet: ({ children }: { children: React.ReactNode }) => children }));

const notice = '唯讀：你是此工地的檢視者，無法修改';
type Role = 'viewer' | 'editor' | 'owner' | 'local';
function render(component: ComponentType, role: Role, prepare?: () => void) {
  return settingsMarkup(component, () => {
    appState.accountActiveSiteId = role === 'local' ? null : 'site';
    appState.accountActiveSiteRole = 'viewer';
    appState.accountSites = role === 'local' ? [] : [{ id: 'site', name: '測試工地', role, joinCode: 'TEST', createdAt: '' }];
    prepare?.();
  });
}
function Daily() {
  return <><DailyContext /><DailyAddBar /><DailyInputs /><DailyReview /></>;
}
const controller: WaterViewController = {
  logs: [{ id: 'log', measuredAt: '2026-12-09T09:00', battery: '2.8', readings: [{ pointId: 'point', pointNameSnapshot: '一號井', value: '10' }] }],
  editing: { id: '', measuredAt: '2026-12-09T09:00', battery: '', readings: [] },
  mode: 'entry', expandedHistoryId: 'log', outputOpen: true, importFeedback: [],
  handleInput: vi.fn(), handleAction: vi.fn(), preview: () => '水位預覽',
};
function Water() { return <WaterContent controller={controller} />; }

describe('檢視者呈現契約', () => {
  it('日報 viewer 只有唯讀提示、展開、預覽與複製，保留中的編輯器不會顯示', () => {
    const html = render(Daily, 'viewer', () => {
      const trade = createTrade('模板', '', 0);
      trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '組模' }];
      appState.daily.report.tradeSections = [trade];
      appState.daily.expandedId = trade.id;
    });
    expect(html).toContain(notice);
    expect(html).toContain('模板');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('檢查與預覽');
    expect(html).toContain('複製日報文字');
    expect(html).not.toContain('複製職安卡'); // 日報預覽只看日報
    expect(html).not.toContain('職安卡 未調查'); // 日報內不再顯示職安卡標記
    expect(html).not.toContain('data-safety-marker');
    for (const text of ['data-daily-add-bar', 'data-astryx-list-reorder', '刪除施工紀錄', '定稿並複製', '補填</button>', 'data-inline-work', 'data-daily-field']) expect(html).not.toContain(text);
  });
  it.each(['editor', 'owner', 'local'] as const)('日報 %s 保留新增、編輯與定稿', (role) => {
    const html = render(Daily, role, () => { const trade = createTrade('模板', '', 0); appState.daily.report.tradeSections = [trade]; appState.daily.expandedId = trade.id; });
    expect(html).not.toContain(notice);
    expect(html).toContain('data-daily-add-bar');
    expect(html).toContain('data-daily-action="finalize"');
    expect(html).not.toContain('刪除施工紀錄');
    expect(html).toContain('data-astryx-list-reorder');
  });
  it.each(['entry', 'history', 'import'])('水位 viewer 在 %s 模式保留量測與輸出，隱藏寫入控制', (mode) => {
    controller.mode = mode;
    const html = render(Water, 'viewer');
    expect(html).toContain(notice);
    expect(html).toContain('一號井');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('複製最近三天');
    for (const text of ['輸入水位', '貼上匯入', '儲存量測', '編輯量測', '刪除量測', '<input', '<textarea']) expect(html).not.toContain(text);
  });
  it.each(['entry', 'history', 'import'])('水位 editor 保留 %s 操作', (mode) => {
    controller.mode = mode;
    const html = render(Water, 'editor');
    expect(html).not.toContain(notice);
    expect(html).toContain('貼上匯入');
    expect(html).toContain(mode === 'entry' ? '儲存量測' : mode === 'history' ? '刪除量測' : '解析並匯入');
  });
  it.each(['trade-tasks', 'materials', 'sites'] as const)('記憶設定 viewer 在 %s 有唯讀提示且只保留搜尋與閱讀', (section) => {
    const html = render(MasterSettings, 'viewer', () => { settingsState.activeSection = section; settingsState.adding = true; });
    expect(html).toContain(notice);
    expect(html).toContain('搜尋');
    expect(html).not.toContain('搜尋或新增');
    expect(html).not.toContain('data-settings-action="add"');
    expect(html).not.toContain('data-settings-form');
    expect(html).not.toContain('data-astryx-list-reorder');
  });
  it.each(['trade-tasks', 'materials', 'sites'] as const)('記憶設定 editor 保留 %s 操作', (section) => {
    const html = render(MasterSettings, 'editor', () => { settingsState.activeSection = section; });
    expect(html).not.toContain(notice);
    expect(html).toContain(section === 'sites' ? '新增工地' : '搜尋或新增');
  });
  it.each(['viewer', 'editor'] as const)('水位點與記憶匯入的 %s 權限一致', (role) => {
    const points = render(WaterPointsSettings, role);
    const backup = render(BackupSettings, role);
    if (role === 'viewer') {
      expect(points).toContain(notice);
      expect(points).not.toContain('新增井位');
      expect(backup).not.toContain('匯入記憶備份');
      expect(backup).not.toContain('type="file"');
    } else {
      expect(points).not.toContain(notice);
      expect(points).toContain('新增井位');
      expect(backup).toContain('匯入記憶備份');
    }
  });
  it('保留職安卡複製的唯讀事件白名單', () => {
    expect(readOnlyDailyActions.has('copy-safety-card')).toBe(true);
    expect(readOnlyDailyActions.has('finalize')).toBe(false);
  });
});

describe('職安卡整頁（檢視者）', () => {
  it('檢視者看得到工班與職稱，但所有編輯控制停用', async () => {
    const { SafetyCardPage: Page, SafetyCardReview } = await import('../../src/app/react-safety-card-page');
    const SafetyCardPage = () => <><Page /><SafetyCardReview /></>;
    const { prepareSafetyCardGroups } = await import('../../src/app/react-safety-card-page');
    const html = render(SafetyCardPage, 'viewer', () => {
      const trade = createTrade('模板', '', 0, 'trade-1'); trade.workerCount = '2';
      appState.daily.report.tradeSections = [trade];
      appState.accountActiveSiteId = null; appState.accountActiveSiteRole = null;
      prepareSafetyCardGroups();
      appState.accountActiveSiteId = 'site'; appState.accountActiveSiteRole = 'viewer';
      appState.safetyCardTarget = 'id:trade-1'; // 檢視者可點開看（沒有「填寫」入口，直接給目標）
    });
    expect(html).toContain('模板'); expect(html).toContain('複製職安卡');
    for (const label of ['新增職稱', '新增報名', '刪除職稱']) expect(html).toMatch(new RegExp(`aria-disabled="true"[^>]*>(?:(?!</button>).)*${label}`));
    expect(html).not.toMatch(/<input(?![^>]*disabled)[^>]*inputMode="numeric"/);
  });
});
