import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dailyMarkup } from './helpers/react-daily';
import { app, appState } from '../../src/app/state';
import { DailyReview } from '../../src/app/react-daily';
import { DailyInputs } from '../../src/app/react-daily-inputs';
import { createTrade, createWorkItem } from '../../src/domain/daily';
import { formatSafetyCardReport } from '../../src/daily/safety-card-formatter';
import { handleDailyAction } from '../../src/daily/views/daily-events';
import { finalizeDailyReport } from '../../src/data/daily-repository';
import { commitInputMemories } from '../../src/daily/views/daily-entry';
import { buildFieldMutations } from '../../src/sync/field-mutations';
import { renderApp } from '../../src/main';

const controls = vi.hoisted(() => ({ inputs: new Map(), buttons: new Map(), collapsibles: [] as Array<ComponentProps<typeof import('@astryxdesign/core/Collapsible').Collapsible>> }));
vi.mock('@astryxdesign/core/Collapsible', async (original) => {
  const { Collapsible } = await original<typeof import('@astryxdesign/core/Collapsible')>();
  return { Collapsible: (props: ComponentProps<typeof Collapsible>) => {
    controls.collapsibles.push(props);
    return createElement(Collapsible, props);
  } };
});
vi.mock('@astryxdesign/core/TextInput', async (original) => {
  const { TextInput } = await original<typeof import('@astryxdesign/core/TextInput')>();
  return { TextInput: (props: ComponentProps<typeof TextInput>) => {
    controls.inputs.set(props.label, props);
    return createElement(TextInput, props);
  } };
});
vi.mock('@astryxdesign/core/Button', async (original) => {
  const { Button } = await original<typeof import('@astryxdesign/core/Button')>();
  return { Button: (props: ComponentProps<typeof Button>) => {
    controls.buttons.set(props.label, props);
    return createElement(Button, props);
  } };
});
vi.mock('@astryxdesign/core/BottomSheet', () => ({
  BottomSheet: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
vi.mock('../../src/daily/views/daily-entry', () => ({
  persistEntryDraft: vi.fn(), commitInputMemories: vi.fn(), showEntrySaveError: vi.fn(),
}));
vi.mock('../../src/data/daily-repository', async (original) => ({
  ...await original<typeof import('../../src/data/daily-repository')>(), finalizeDailyReport: vi.fn(),
}));

function setup(value = '2') {
  dailyMarkup((daily) => {
    const trade = createTrade('模板工程', '甲廠商', 0);
    Object.assign(trade, { workerCount: '3', safetyCardHolders: value, status: 'complete' });
    trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '組模' }];
    daily.report.tradeSections = [trade];
    daily.expandedId = trade.id;
  });
  return appState.daily.report.tradeSections[0];
}
const renderReview = () => renderToStaticMarkup(<DailyReview />);
const copy = () => controls.buttons.get('複製職安卡');
const command = () => ({ dataset: { dailyAction: 'copy-safety-card' } }) as unknown as HTMLElement;

beforeEach(() => {
  controls.collapsibles.length = 0;
  appState.safetyCardExpandedTradeId = null;
  controls.inputs.clear(); controls.buttons.clear();
  vi.stubGlobal('window', { setTimeout: vi.fn(), clearTimeout: vi.fn(), dispatchEvent: vi.fn() });
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  appState.accountActiveSiteId = null;
  appState.accountActiveSiteRole = null;
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('職安卡填寫與複製介面', () => {
  it('預設收合，摘要與錯誤可見，切換只改 UI，不保存或產生 mutation', () => {
    const trade = setup();
    const before = structuredClone(appState.daily.report);
    const saveState = appState.dailySaveState;
    const update = vi.spyOn(appState.daily, 'update');
    const flush = vi.spyOn(appState.daily, 'flush');
    expect(controls.collapsibles.at(-1)?.isOpen).toBe(false);
    expect(renderToStaticMarkup(<DailyInputs />)).toContain('職安卡 2/3・組模');
    controls.collapsibles.at(-1)!.onOpenChange!(true);
    expect(appState.safetyCardExpandedTradeId).toBe(trade.id);
    renderToStaticMarkup(<DailyInputs />);
    expect(controls.collapsibles.at(-1)?.isOpen).toBe(true);
    controls.collapsibles.at(-1)!.onOpenChange!(false);
    expect(appState.safetyCardExpandedTradeId).toBeNull();
    expect(appState.daily.report).toEqual(before);
    expect(buildFieldMutations('daily', { ...before }, { ...appState.daily.report })).toEqual([]);
    expect(appState.dailySaveState).toBe(saveState);
    expect(update).not.toHaveBeenCalled(); expect(flush).not.toHaveBeenCalled();
    trade.safetyCardHolders = '';
    expect(renderToStaticMarkup(<DailyInputs />)).toContain('職安卡 未調查');
    trade.safetyCardHolders = '4';
    expect(renderToStaticMarkup(<DailyInputs />)).toContain('職安卡取得人數不可超過施工人數。');
    trade.workerCount = '1.5';
    expect(() => renderToStaticMarkup(<DailyInputs />)).not.toThrow();
  });

  it('預覽填寫先展開，再指定 finalFocusRef 的欄位', async () => {
    const trade = setup('');
    renderReview();
    const input = { scrollIntoView: vi.fn(), focus: vi.fn() };
    Object.assign(app, { querySelector: vi.fn(() => {
      expect(appState.safetyCardExpandedTradeId).toBe(trade.id);
      return input;
    }) });
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    vi.stubGlobal('document', { activeElement: input, createElement: () => ({ dataset: {} }) });
    await controls.buttons.get('填寫').clickAction();
    expect(input.focus).toHaveBeenCalled();
  });
  it('欄位在原三欄之後，數字鍵盤、大尺寸、說明與 data 選擇器正確，改值維持完成', () => {
    const trade = setup();
    const input = controls.inputs.get('職安卡取得人數');
    expect(input).toMatchObject({ size: 'lg', inputMode: 'numeric', description: '空白＝未調查', value: '2', isDisabled: false, 'data-daily-field': 'safetyCardHolders' });
    const html = renderToStaticMarkup(<DailyInputs />);
    expect(html.indexOf('data-daily-field="safetyCardHolders"')).toBeGreaterThan(html.indexOf('data-daily-field="workerCount"'));
    const markDraft = vi.spyOn(appState.daily, 'updateTradeOutputData');
    input.onChange('1');
    expect(trade.safetyCardHolders).toBe('1');
    expect(trade.status).toBe('complete');
    expect(markDraft).not.toHaveBeenCalled();
  });

  it('舊資料缺欄位顯示空白，切換工作區時不可修改', () => {
    const trade = setup(); delete trade.safetyCardHolders;
    appState.workspaceSwitching = true;
    renderToStaticMarkup(<DailyInputs />);
    const input = controls.inputs.get('職安卡取得人數');
    expect(input.value).toBe(''); expect(input.isDisabled).toBe(true);
    input.onChange('1'); expect(trade.safetyCardHolders).toBeUndefined();
  });

  it('預覽顯示職安卡文字，單純呈現不改資料、不保存', () => {
    setup();
    const before = structuredClone(appState.daily.report);
    const update = vi.spyOn(appState.daily, 'update');
    const flush = vi.spyOn(appState.daily, 'flush');
    const html = renderReview();
    expect(html).toContain(formatSafetyCardReport(appState.daily.report));
    expect(html).toContain('data-daily-action="copy-safety-card"');
    expect(copy()).toMatchObject({ size: 'lg', isDisabled: false });
    expect(appState.daily.report).toEqual(before);
    expect(update).not.toHaveBeenCalled(); expect(flush).not.toHaveBeenCalled();
  });

  it('未調查列顯示工種、廠商與填寫入口，空預覽不可複製', () => {
    const trade = setup('');
    const html = renderReview();
    expect(html).toContain('模板工程｜甲廠商'); expect(html).toContain('未調查');
    expect(html).toContain('尚無職安卡資料'); expect(copy().isDisabled).toBe(true);
    expect(controls.buttons.get('填寫')).toMatchObject({ 'data-daily-action': 'fix-entry', 'data-id': trade.id, 'data-field': 'safetyCardHolders' });
  });

  it('部分有效但另有 invalid 時只擋職安卡，不擋日報複製或定稿', () => {
    setup();
    const invalid = { ...structuredClone(appState.daily.report.tradeSections[0]), id: 'invalid', vendorNameSnapshot: '乙廠商', safetyCardHolders: '4' };
    appState.daily.report.tradeSections.push(invalid);
    renderReview();
    expect(formatSafetyCardReport(appState.daily.report)).not.toBe('');
    expect(copy().isDisabled).toBe(true);
    expect(controls.buttons.get('複製日報文字').isDisabled).toBe(false);
    expect(controls.buttons.get('定稿並複製（草稿保留）').isDisabled).toBe(false);
  });

  it('部分未調查仍可複製有效資料，viewer 可複製，工作區鎖定則不可複製', () => {
    setup();
    appState.daily.report.tradeSections.push({ ...structuredClone(appState.daily.report.tradeSections[0]), id: 'missing', safetyCardHolders: '' });
    appState.accountActiveSiteId = 'viewer-site'; appState.accountActiveSiteRole = 'viewer';
    renderReview(); expect(copy().isDisabled).toBe(false);
    controls.inputs.clear();
    renderToStaticMarkup(<DailyInputs />);
    expect(controls.inputs.has('職安卡取得人數')).toBe(false);
    appState.workspaceSwitching = true;
    renderReview(); expect(copy().isDisabled).toBe(true);
  });

  it('複製動作寫入職安卡原文與回饋，不改草稿、不定稿、不保存記憶', async () => {
    setup();
    const before = structuredClone(appState.daily.report);
    const flush = vi.spyOn(appState.daily, 'flush');
    const button = command();
    await handleDailyAction(button, button);
    expect(navigator.clipboard.writeText).toHaveBeenCalledExactlyOnceWith(formatSafetyCardReport(before));
    expect(appState.dailyCopyFeedback).toBe('已複製職安卡。');
    expect(appState.daily.report).toEqual(before);
    expect(finalizeDailyReport).not.toHaveBeenCalled(); expect(commitInputMemories).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
  });

  it.each(['', '4'])('動作層也拒絕空白或錯誤值 %s', async (value) => {
    setup(value);
    const button = command(); await handleDailyAction(button, button);
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('填寫沿用 fix-entry 展開與指定欄位焦點，不更改 report', async () => {
    const trade = setup('');
    const before = structuredClone(appState.daily.report);
    appState.daily.expandedId = null;
    const input = { scrollIntoView: vi.fn(), focus: vi.fn() };
    const querySelector = vi.fn(() => input);
    Object.assign(app, { querySelector });
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    vi.stubGlobal('document', { activeElement: input });
    const button = { dataset: { dailyAction: 'fix-entry', id: trade.id, field: 'safetyCardHolders' } } as unknown as HTMLElement;
    vi.mocked(renderApp).mockImplementationOnce(async () => {
      expect(appState.safetyCardExpandedTradeId).toBe(trade.id);
    });
    await handleDailyAction(button, button);
    expect(appState.daily.expandedId).toBe(trade.id);
    expect(querySelector).toHaveBeenCalledWith(`[data-trade-editor="${trade.id}"] [data-daily-field="safetyCardHolders"]`);
    expect(input.focus).toHaveBeenCalled();
    expect(appState.daily.report).toEqual(before);
  });
});
