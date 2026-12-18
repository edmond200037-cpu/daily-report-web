import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dailyMarkup } from './helpers/react-daily';
import { appState } from '../../src/app/state';
import { DailyReview } from '../../src/app/react-daily';
import { SafetyCardSheet, unobtained } from '../../src/app/react-safety-card-sheet';
import { createTrade, createWorkItem } from '../../src/domain/daily';
import { tradeGroupKey } from '../../src/daily/daily-output-model';
import { closeSafetyCardPanel, copySafetyCard, openSafetyCardPanel } from '../../src/daily/views/daily-events';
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
const renderReview = () => renderToStaticMarkup(<DailyReview />);
const copy = () => controls.buttons.get('複製職安卡');

beforeEach(() => {
  controls.buttons.clear(); controls.inputs.clear();
  vi.stubGlobal('window', { setTimeout: vi.fn(), clearTimeout: vi.fn(), dispatchEvent: vi.fn() });
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  appState.accountActiveSiteId = null; appState.accountActiveSiteRole = null;
  appState.safetyCardPanel = null; appState.safetyCardReopenPreview = false;
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('職安卡預覽與複製', () => {
  it('預覽依工班列出問題，填寫按鈕開啟該工班面板並於關閉後回到預覽', () => {
    const trade = setup();
    const before = structuredClone(appState.daily.report);
    const html = renderReview();
    expect(html).toContain('模板工程'); expect(html).toContain('未調查'); expect(html).toContain('職安卡文字');
    expect(controls.buttons.get('填寫')).toMatchObject({ 'data-daily-action': 'fix-safety-card', 'data-group-key': tradeGroupKey(trade), size: 'lg' });
    expect(appState.daily.report).toEqual(before);
    controls.buttons.get('填寫').onClick();
    expect(appState.safetyCardPanel).toEqual({ groupKey: tradeGroupKey(trade), returnToPreview: true });
    expect(appState.daily.report.safetyCards).toHaveLength(1);
    closeSafetyCardPanel();
    expect(appState.safetyCardPanel).toBeNull();
    expect(appState.safetyCardReopenPreview).toBe(true);
  });
  it('從主畫面開啟的面板關閉後不要求回到預覽', () => {
    const trade = setup();
    openSafetyCardPanel(tradeGroupKey(trade));
    closeSafetyCardPanel();
    expect(appState.safetyCardReopenPreview).toBe(false);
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
    expect(openSafetyCardPanel('x')).toBe(false);
    appState.accountActiveSiteId = null; appState.accountActiveSiteRole = null;
    appState.workspaceSwitching = true;
    renderReview(); expect(copy().isDisabled).toBe(true);
  });
  it('預覽與面板開關不產生 mutation、不保存', () => {
    const trade = setup();
    const before = structuredClone(appState.daily.report);
    const flush = vi.spyOn(appState.daily, 'flush');
    renderReview();
    appState.safetyCardPanel = { groupKey: tradeGroupKey(trade), returnToPreview: false };
    renderToStaticMarkup(<SafetyCardSheet />);
    appState.safetyCardPanel = null;
    expect(buildFieldMutations('daily', before as never, appState.daily.report as never)).toEqual([]);
    expect(flush).not.toHaveBeenCalled();
  });
});

describe('工班職安卡面板', () => {
  it('第一次開啟建立 group（id＝工種 id）並補一列空白職稱；再次開啟不重複建立', () => {
    const trade = setup();
    expect(openSafetyCardPanel(tradeGroupKey(trade))).toBe(true);
    const [group] = appState.daily.report.safetyCards!;
    expect(group).toMatchObject({ id: 'trade-1', tradeTypeId: 'trade-1', tradeNameSnapshot: '模板工程' });
    expect(group.safetyRoles).toHaveLength(1);
    expect(group.safetyRoles[0]).toMatchObject({ title: '', workerCount: '', obtained: '', registrations: [] });
    closeSafetyCardPanel(); openSafetyCardPanel(tradeGroupKey(trade));
    expect(appState.daily.report.safetyCards).toHaveLength(1); expect(group.safetyRoles).toHaveLength(1);
  });
  it('無工種 id 的工班 group 使用 UUID', () => {
    dailyMarkup((daily) => { daily.report.tradeSections = [createTrade('舊工種', '', 0)]; });
    const trade = appState.daily.report.tradeSections[0];
    openSafetyCardPanel(tradeGroupKey(trade));
    expect(appState.daily.report.safetyCards![0].id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('面板顯示工班名與合計、職稱／人數／已取得、未取得自動計算、問題與原填提示', () => {
    const trade = setup();
    trade.safetyCardHolders = '2';
    openSafetyCardPanel(tradeGroupKey(trade));
    const daily = appState.daily; const group = daily.report.safetyCards![0]; const role = group.safetyRoles[0];
    daily.updateSafetyRole(group.id, role.id, { title: '板模工', workerCount: '5', obtained: '2' });
    const registration = daily.addSafetyRegistration(group.id, role.id, '2027-01-15')!;
    daily.updateSafetyRegistration(group.id, role.id, registration.id, { count: '1' });
    expect(unobtained(role)).toBe(2);
    fake.issues = [{ groupKey: tradeGroupKey(trade), tradeName: '模板工程', kind: 'invalid', message: '人數不符：職稱合計 5 工，工班 3 工' }];
    const html = renderToStaticMarkup(<SafetyCardSheet />);
    expect(html).toContain('模板工程'); expect(html).toContain('合計 3 工');
    expect(html).toContain('未取得 2 工'); expect(html).toContain('原填：2 人取得');
    expect(html).toContain('人數不符：職稱合計 5 工，工班 3 工');
    for (const label of ['職稱', '人數', '已取得人數', '課程日期', '報名人數', '新增報名', '新增職稱', '刪除職稱', '完成']) expect(html).toContain(label);
    expect(controls.inputs.get('已取得人數')).toMatchObject({ size: 'lg', inputMode: 'numeric', value: '2' });
  });
  it('面板內新增／修改／刪除職稱與報名列，刪除可復原，id 皆為 UUID', () => {
    const trade = setup();
    openSafetyCardPanel(tradeGroupKey(trade));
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
    expect(added.registrations).toEqual([]);
    const restore = daily.removeSafetyRoleForUndo(group.id, added.id)!;
    expect(group.safetyRoles).toHaveLength(1);
    restore(); restore();
    expect(group.safetyRoles.map((role) => role.title)).toEqual(['', '鋼筋工']);
  });
  it('鎖定或唯讀時面板欄位停用，且不寫入', () => {
    const trade = setup();
    openSafetyCardPanel(tradeGroupKey(trade));
    const role = appState.daily.report.safetyCards![0].safetyRoles[0];
    appState.dateSwitching = true;
    renderToStaticMarkup(<SafetyCardSheet />);
    expect(controls.inputs.get('人數').isDisabled).toBe(true);
    controls.inputs.get('人數').onChange('9');
    expect(role.workerCount).toBe('');
    appState.dateSwitching = false;
  });
  it('面板關閉時不渲染內容', () => {
    setup();
    expect(renderToStaticMarkup(<SafetyCardSheet />)).not.toContain('新增職稱');
  });
});
