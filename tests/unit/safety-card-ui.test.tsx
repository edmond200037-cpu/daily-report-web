import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dailyMarkup } from './helpers/react-daily';
import { appState } from '../../src/app/state';
import { DailyReview } from '../../src/app/react-daily';
import { RoleRow, unobtained } from '../../src/app/react-safety-card-sheet';
import { SafetyCardPage, SafetyCardReview, prepareSafetyCardGroups, setEditing } from '../../src/app/react-safety-card-page';
import { createTrade, createWorkItem } from '../../src/domain/daily';
import { tradeGroupKey } from '../../src/daily/daily-output-model';
import { copySafetyCard, openSafetyCardPage } from '../../src/daily/views/daily-events';
import { finalizeDailyReport } from '../../src/data/daily-repository';
import { commitInputMemories } from '../../src/daily/views/daily-entry';
import { buildFieldMutations } from '../../src/sync/field-mutations';

const fake = vi.hoisted(() => ({ issues: [] as Array<{ groupKey: string; tradeName: string; kind: 'missing' | 'invalid'; message: string }>, output: '', total: 0 }));
const controls = vi.hoisted(() => ({ buttons: new Map(), inputs: new Map() }));
vi.mock('../../src/daily/safety-card-formatter', async (original) => ({
  ...await original<typeof import('../../src/daily/safety-card-formatter')>(),
  safetyCardGroupIssues: () => fake.issues, formatSafetyCardReport: () => fake.output, safetyCardTradeTotal: () => fake.total,
}));
vi.mock('../../src/data/safety-card-memory', () => ({
  loadNoWorkerCountDefault: vi.fn(async () => false), saveNoWorkerCountDefault: vi.fn(async () => undefined),
  loadJobTitleSuggestions: vi.fn(async () => ['板模工']), loadSafetyCourseDates: vi.fn(async () => ['2027-01-15']), rememberSafetyCourseDate: vi.fn(async () => undefined),
}));
vi.mock('@astryxdesign/core/Button', async (original) => {
  const { Button } = await original<typeof import('@astryxdesign/core/Button')>();
  return { Button: (props: ComponentProps<typeof Button>) => { controls.buttons.set(props.label, props); return createElement(Button, props); } };
});
vi.mock('@astryxdesign/core/TextInput', async (original) => {
  const { TextInput } = await original<typeof import('@astryxdesign/core/TextInput')>();
  return { TextInput: (props: ComponentProps<typeof TextInput>) => { controls.inputs.set(props.label, props); return createElement(TextInput, props); } };
});
vi.mock('@astryxdesign/core/BottomSheet', () => ({
  BottomSheet: ({ children, isOpen }: { children: ReactNode; isOpen?: boolean }) => <section data-open={String(isOpen ?? true)}>{children}</section>,
}));
vi.mock('@astryxdesign/core/Toast', () => ({ useToast: () => vi.fn(() => vi.fn()) }));
vi.mock('../../src/daily/views/daily-entry', () => ({
  persistEntryDraft: vi.fn(), commitInputMemories: vi.fn(), showEntrySaveError: vi.fn(),
}));
vi.mock('../../src/data/daily-repository', async (original) => ({
  ...await original<typeof import('../../src/data/daily-repository')>(), finalizeDailyReport: vi.fn(), saveDailyDraft: vi.fn(),
}));

function setup() {
  dailyMarkup((daily) => {
    const trade = createTrade('模板工程', '甲廠商', 0, 'trade-1');
    Object.assign(trade, { workerCount: '3', status: 'complete' });
    trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '組模' }];
    daily.report.tradeSections = [trade];
  });
  const trade = appState.daily.report.tradeSections[0];
  fake.issues = [{ groupKey: tradeGroupKey(trade), tradeName: '模板工程', kind: 'missing', message: '未調查' }];
  fake.output = '職安卡文字'; fake.total = 3;
  return trade;
}
const renderReview = () => renderToStaticMarkup(<SafetyCardReview />);
const copy = () => controls.buttons.get('複製職安卡');

beforeEach(() => {
  controls.buttons.clear(); controls.inputs.clear();
  vi.stubGlobal('window', { setTimeout: vi.fn(), clearTimeout: vi.fn(), dispatchEvent: vi.fn() });
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  appState.accountActiveSiteId = null; appState.accountActiveSiteRole = null;
  appState.safetyCardTarget = null;
  vi.stubGlobal('location', { hash: '#daily' });
  vi.stubGlobal('CSS', { escape: (value: string) => value });
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('職安卡預覽與複製', () => {
  it('日報預覽只看日報：不出現職安卡問題、文字與複製按鈕', () => {
    setup();
    const html = renderToStaticMarkup(<DailyReview />);
    expect(html).not.toContain('職安卡'); expect(html).not.toContain('copy-safety-card');
    expect(controls.buttons.has('複製職安卡')).toBe(false);
  });
  it('職安卡預覽依工班列出問題，填寫按鈕打開該工班編輯', () => {
    const trade = setup();
    const html = renderReview();
    expect(html).toContain('模板工程'); expect(html).toContain('未調查'); expect(html).toContain('職安卡文字');
    expect(controls.buttons.get('填寫')).toMatchObject({ 'data-daily-action': 'fix-safety-card', size: 'lg' });
    controls.buttons.get('填寫').onClick();
    expect(renderToStaticMarkup(<SafetyCardPage />)).toContain(`data-safety-group="${tradeGroupKey(trade)}"`);
    setEditing(null);
  });
  it('任何工班有問題都不可複製職安卡（按鈕與動作層）；無問題才可複製且不改草稿', async () => {
    setup();
    renderReview();
    expect(copy().isDisabled).toBe(true);
    await copySafetyCard();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    fake.issues = [];
    renderReview(); expect(copy()).toMatchObject({ size: 'lg', isDisabled: false });
    const before = structuredClone(appState.daily.report);
    await copySafetyCard();
    expect(navigator.clipboard.writeText).toHaveBeenCalledExactlyOnceWith('職安卡文字');
    expect(appState.dailyCopyFeedback).toBe('已複製職安卡。');
    expect(appState.daily.report).toEqual(before);
    expect(finalizeDailyReport).not.toHaveBeenCalled(); expect(commitInputMemories).not.toHaveBeenCalled();
  });
  it('viewer 看得到問題與複製，但沒有填寫入口；工作區鎖定時不可複製', () => {
    setup();
    appState.accountActiveSiteId = 'viewer-site'; appState.accountActiveSiteRole = 'viewer';
    fake.issues = [];
    renderReview(); expect(copy().isDisabled).toBe(false);
    fake.issues = [{ groupKey: 'x', tradeName: '模板工程', kind: 'missing', message: '未調查' }];
    expect(renderReview()).toContain('未調查'); expect(renderReview()).not.toContain('data-daily-action="fix-safety-card"');
    expect(openSafetyCardPage('x')).toBe(false); expect(location.hash).toBe('#daily');
    appState.accountActiveSiteId = null; appState.accountActiveSiteRole = null;
    appState.workspaceSwitching = true;
    renderReview(); expect(copy().isDisabled).toBe(true);
  });
  it('預覽與導向不產生 mutation、不保存', () => {
    const trade = setup();
    const before = structuredClone(appState.daily.report);
    const flush = vi.spyOn(appState.daily, 'flush');
    renderReview();
    openSafetyCardPage(tradeGroupKey(trade));
    expect(buildFieldMutations('daily', before as never, appState.daily.report as never)).toEqual([]);
    expect(flush).not.toHaveBeenCalled();
  });
});

// 外層只列工班；編輯 Sheet 內容在有目標（點列或預覽「填寫」）時才出現。
const renderPage = (open = true) => {
  appState.safetyCardTarget = open ? tradeGroupKey(appState.daily.report.tradeSections[0]) : null;
  setEditing(null);
  return renderToStaticMarkup(<><SafetyCardPage /><SafetyCardReview /></>);
};

describe('職安卡整頁', () => {
  it('第一次進入建立 group（id＝工種 id），職稱預設一列、人數預設工班合計；再次進入不重複建立', () => {
    setup();
    prepareSafetyCardGroups();
    const [group] = appState.daily.report.safetyCards!;
    expect(group).toMatchObject({ id: 'trade-1', tradeTypeId: 'trade-1', tradeNameSnapshot: '模板工程' });
    expect(group.safetyRoles).toHaveLength(1);
    expect(group.safetyRoles[0]).toMatchObject({ title: '', workerCount: '3', obtained: '', registrations: [] });
    prepareSafetyCardGroups();
    expect(appState.daily.report.safetyCards).toHaveLength(1); expect(group.safetyRoles).toHaveLength(1);
  });
  it('無工種 id 的工班 group 使用 UUID', () => {
    dailyMarkup((daily) => { const trade = createTrade('舊工種', '', 0); trade.workerCount = '1'; daily.report.tradeSections = [trade]; });
    prepareSafetyCardGroups();
    expect(appState.daily.report.safetyCards![0].id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('不計人數的工班不列出、不建立 group', () => {
    dailyMarkup((daily) => {
      const normal = createTrade('模板工程', '甲', 0, 'trade-1'); normal.workerCount = '3';
      const machine = createTrade('機具工程', '乙', 1, 'trade-2'); machine.noWorkerCount = true;
      daily.report.tradeSections = [normal, machine];
    });
    prepareSafetyCardGroups();
    expect(appState.daily.report.safetyCards!.map((group) => group.id)).toEqual(['trade-1']);
    const html = renderPage();
    expect(html).toContain('模板工程'); expect(html).not.toContain('機具工程');
  });
  it('外層只列工班：名稱、狀態、合計與職稱摘要；沒開 Sheet 時不出現編輯欄位', () => {
    const trade = setup();
    prepareSafetyCardGroups();
    const group = appState.daily.report.safetyCards![0];
    appState.daily.updateSafetyRole(group.id, group.safetyRoles[0].id, { title: '組模', workerCount: '4' });
    fake.issues = [];
    const html = renderPage(false);
    expect(html).toContain(`data-safety-group-row="${tradeGroupKey(trade)}"`);
    expect(html).toContain('已填 · 合計 3 工 · 組模 4 工'); expect(html).toContain('1 個工班');
    expect(html).toContain('檢查與預覽');
    expect(html).not.toContain('新增職稱'); expect(html).not.toContain('已取得');
  });
  it('預覽「填寫」帶來的目標直接打開該工班的編輯 Sheet', () => {
    setup();
    prepareSafetyCardGroups();
    expect(renderPage()).toContain('新增職稱');
  });
  it('依日報順序列出工班，Sheet 內顯示合計與問題，預覽含複製按鈕', () => {
    const trade = setup();
    prepareSafetyCardGroups();
    fake.issues = [{ groupKey: tradeGroupKey(trade), tradeName: '模板工程', kind: 'invalid', message: '職安卡資料不完整' }];
    const html = renderPage();
    expect(html).toContain('模板工程'); expect(html).toContain('合計 3 工'); expect(html).toContain('職安卡資料不完整');
    expect(html).toContain('職安卡文字');
    expect(html).toContain(`data-safety-group="${tradeGroupKey(trade)}"`);
    for (const label of ['職稱', '人數', '已取得', '新增報名', '新增職稱', '刪除職稱']) expect(html).toContain(label);
    expect(copy()).toMatchObject({ size: 'lg', isDisabled: true });
    fake.issues = [];
    // 自動放的空職稱列不算已填。
    expect(renderPage()).toContain('未調查'); expect(copy().isDisabled).toBe(false);
  });
  it('新增職稱前顯示尚未分配人數，新職稱人數帶入剩下的人數；多個職稱時摺疊成摘要列', () => {
    const trade = setup();
    trade.workerCount = '20'; fake.total = 20;
    prepareSafetyCardGroups();
    const group = appState.daily.report.safetyCards![0]; const role = group.safetyRoles[0];
    appState.daily.updateSafetyRole(group.id, role.id, { title: '模板組立', workerCount: '10', obtained: '3' });
    const registration = appState.daily.addSafetyRegistration(group.id, role.id)!;
    appState.daily.updateSafetyRegistration(group.id, role.id, registration.id, { count: '2', date: '2027-01-15' });
    expect(renderPage()).toContain('尚未分配 10 工');
    controls.buttons.get('新增職稱').onClick();
    expect(group.safetyRoles[1].workerCount).toBe('10');
    const html = renderPage();
    expect(html).toContain('已全部分配');
    expect(html).toContain('3 有 · 2 排課 · 5 未取得');
    expect(html.match(/data-safety-role="/g)).toBeNull(); // 多個職稱重新打開時全部摺疊
    expect(html.match(/data-safety-role-row="/g)).toHaveLength(2);
  });
  it('日報調整施工順序後，職安卡列跟著同樣順序', () => {
    setup();
    const second = createTrade('鋼筋工程', '乙廠商', 1, 'trade-2');
    Object.assign(second, { workerCount: '2', status: 'complete' });
    appState.daily.report.tradeSections.push(second);
    const order = () => [...renderPage(false).matchAll(/data-safety-group-row="([^"]+)"/g)].map((match) => match[1]);
    expect(order()).toEqual([tradeGroupKey(appState.daily.report.tradeSections[0]), tradeGroupKey(second)]);
    appState.daily.reorderTrades(1, 0);
    expect(order()[0]).toBe(tradeGroupKey(second));
  });
  it('職稱可直接點建議；人數與已取得在同一列；已取得留空視為 0', async () => {
    setup();
    prepareSafetyCardGroups();
    const group = appState.daily.report.safetyCards![0]; const role = group.safetyRoles[0];
    const html = renderToStaticMarkup(<RoleRow group={group} role={role} titles={['板模工']} dates={[]} />);
    expect(html).toContain('data-safety-title-suggestions');
    controls.buttons.get('板模工').onClick();
    expect(role.title).toBe('板模工');
    expect(controls.inputs.get('已取得')).toMatchObject({ size: 'lg', inputMode: 'numeric', value: '' });
    expect(unobtained(role)).toBe(3);
  });
  it('新增報名時人數預設為未取得工數', () => {
    setup(); prepareSafetyCardGroups();
    const group = appState.daily.report.safetyCards![0]; const role = group.safetyRoles[0];
    appState.daily.updateSafetyRole(group.id, role.id, { obtained: '1' });
    renderPage();
    controls.buttons.get('新增報名').onClick();
    expect(role.registrations).toHaveLength(1); expect(role.registrations[0].count).toBe('2');
  });
  it('新增／修改／刪除職稱與報名列，刪除可復原，id 皆為 UUID', () => {
    setup(); prepareSafetyCardGroups();
    const daily = appState.daily; const group = daily.report.safetyCards![0];
    const added = daily.addSafetyRole(group.id)!;
    expect(added.id).toMatch(/^[0-9a-f-]{36}$/); expect(group.safetyRoles.map((role) => role.sortOrder)).toEqual([0, 1]);
    daily.updateSafetyRole(group.id, added.id, { title: '鋼筋工', workerCount: '2' });
    expect(daily.updateSafetyRole(group.id, added.id, { title: '鋼筋工' })).toBe(false);
    const registration = daily.addSafetyRegistration(group.id, added.id)!;
    expect(registration.id).toMatch(/^[0-9a-f-]{36}$/);
    daily.updateSafetyRegistration(group.id, added.id, registration.id, { date: '2027-01-15', count: '1' });
    expect(unobtained(added)).toBe(1);
    expect(daily.removeSafetyRegistration(group.id, added.id, registration.id)).toBe(true);
    const restore = daily.removeSafetyRoleForUndo(group.id, added.id)!;
    expect(group.safetyRoles).toHaveLength(1);
    restore(); restore();
    expect(group.safetyRoles.map((role) => role.title)).toEqual(['', '鋼筋工']);
  });
  it('鎖定時欄位停用且不寫入、不建立 group', () => {
    setup();
    appState.dateSwitching = true;
    prepareSafetyCardGroups();
    expect(appState.daily.report.safetyCards ?? []).toHaveLength(0);
    appState.dateSwitching = false;
    prepareSafetyCardGroups();
    const role = appState.daily.report.safetyCards![0].safetyRoles[0];
    appState.dateSwitching = true;
    renderPage();
    expect(controls.inputs.get('人數').isDisabled).toBe(true);
    controls.inputs.get('人數').onChange('9');
    expect(role.workerCount).toBe('3');
    appState.dateSwitching = false;
  });
  it('檢視者看得到內容與複製，但不建立 group、欄位全停用', () => {
    setup();
    appState.accountActiveSiteId = 'viewer-site'; appState.accountActiveSiteRole = 'viewer';
    prepareSafetyCardGroups();
    expect(appState.daily.report.safetyCards ?? []).toHaveLength(0);
    expect(renderPage()).not.toContain('新增職稱');
    appState.accountActiveSiteId = null; appState.accountActiveSiteRole = null;
    prepareSafetyCardGroups();
    appState.accountActiveSiteId = 'viewer-site'; appState.accountActiveSiteRole = 'viewer';
    fake.issues = [];
    const html = renderPage();
    expect(html).toContain('模板工程'); expect(copy().isDisabled).toBe(false);
    expect(controls.inputs.get('人數').isDisabled).toBe(true);
    expect(controls.buttons.get('新增職稱').isDisabled).toBe(true);
  });
});
