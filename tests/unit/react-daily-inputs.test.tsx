import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { addBarMarkup, dailyMarkup } from './helpers/react-daily';
import { appState } from '../../src/app/state';
import { DailyInputs } from '../../src/app/react-daily-inputs';
import { tradeGroupKey } from '../../src/daily/daily-output-model';
import { createContact, createMaterialEntry, createSpecial, createTrade, createWorkItem } from '../../src/domain/daily';
import { editContactEntry } from '../../src/daily/entry-workflow';
import { restoreWorkDrafts } from '../../src/daily/work-input';
import { previewContactEntry, previewMaterialEntry, previewTradeEntry } from '../../src/daily/entry-preview';
import { persistEntryDraft } from '../../src/daily/views/daily-entry';
import { materialValidation } from '../../src/daily/views/material-view';

// Portals have no server markup; expose only open sheets for layout contracts.
vi.mock('@astryxdesign/core/BottomSheet', () => ({
  BottomSheet: ({ isOpen, label, children }: { isOpen: boolean; label: string; children: ReactNode }) =>
    isOpen ? <section aria-label={`${label}面板`}>{children}</section> : null,
}));
vi.mock('../../src/daily/views/daily-entry', () => ({
  persistEntryDraft: vi.fn(), commitInputMemories: vi.fn(), showEntrySaveError: vi.fn(),
}));

const switchProps = vi.hoisted(() => new Map<string, any>());
const buttonProps = vi.hoisted(() => new Map<string, any>());
const saveDefault = vi.hoisted(() => vi.fn(async () => undefined));
const openPanel = vi.hoisted(() => vi.fn(() => true));
const groupIssues = vi.hoisted(() => ({ current: [] as any[] }));
const groupTotal = vi.hoisted(() => ({ current: 0 }));
vi.mock('@astryxdesign/core/ToggleButton', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@astryxdesign/core/ToggleButton')>();
  return { ...actual, ToggleButton: (props: ComponentProps<typeof actual.ToggleButton>) => { switchProps.set(props.label, props); return <actual.ToggleButton {...props} />; } };
});
vi.mock('@astryxdesign/core/Button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@astryxdesign/core/Button')>();
  return { Button: (props: ComponentProps<typeof actual.Button>) => { buttonProps.set(props.label, props); return <actual.Button {...props} />; } };
});
vi.mock('../../src/data/safety-card-memory', () => ({
  loadNoWorkerCountDefault: vi.fn(async () => false), saveNoWorkerCountDefault: saveDefault,
  loadJobTitleSuggestions: vi.fn(async () => []), loadSafetyCourseDates: vi.fn(async () => []), rememberSafetyCourseDate: vi.fn(async () => undefined),
}));
vi.mock('../../src/daily/safety-card-formatter', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/daily/safety-card-formatter')>(),
  safetyCardGroupIssues: () => groupIssues.current, safetyCardTradeTotal: () => groupTotal.current,
}));
vi.mock('../../src/daily/views/daily-events', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/daily/views/daily-events')>(), openSafetyCardPanel: openPanel,
}));

afterEach(() => { restoreWorkDrafts([]); vi.clearAllMocks(); switchProps.clear(); buttonProps.clear(); groupIssues.current = []; groupTotal.current = 0; });

function editors() {
  dailyMarkup((daily) => {
    const trade = createTrade('模板工程', '甲廠商', 0);
    trade.workerCount = '3';
    trade.workItems = [{ ...createWorkItem(0), taskTextSnapshot: '組模' }];
    daily.report.tradeSections = [trade];
    daily.expandedId = trade.id;
    const material = { ...createMaterialEntry(0), materialTypeSnapshot: '鋼筋', itemName: '#4鋼筋', supplierNameSnapshot: '乙供應商', quantity: '2', unit: '噸' };
    appState.materialEditor = { id: material.id, originalId: material.id, value: material, errors: [] };
    appState.contactEditor = editContactEntry({ ...createContact(0), tradeNameSnapshot: '模板工程', vendorNameSnapshot: '甲廠商' }, daily.report.date);
    appState.contactEditor.taskQuery = '確認圖面';
  });
  return appState.daily.report.tradeSections[0];
}

describe('React 日報輸入區', () => {
  it('衝突提示顯示在開啟的編輯面板內並保留輸入', () => {
    editors();
    appState.dailySaveState = 'conflict';
    const markup = renderToStaticMarkup(<DailyInputs />);
    expect(markup).toMatch(/role="alert"[^>]*>編輯衝突/);
    expect(markup).toContain('甲廠商');
    appState.dailySaveState = 'saved';
  });

  it.each([
    ['materialTypeSnapshot', '', '請填寫材料類型。'],
    ['itemName', '', '請填寫品名。'],
    ['supplierNameSnapshot', '', '請填寫供應商。'],
    ['unit', '', '請填寫單位。'],
    ...['1,000', '1.', '.5', '００'].map((quantity) => ['quantity', quantity, '請輸入大於 0 的數量。'] as const),
  ] as const)('進料錯誤只顯示中文並保留 %s 的原輸入 %s', (field, input, message) => {
    editors();
    const editor = appState.materialEditor!;
    Object.assign(editor.value, { [field]: input });
    const before = structuredClone(editor.value);
    const reportBefore = structuredClone(appState.daily.report);
    editor.errors = materialValidation(editor.value);
    expect(editor.errors).toEqual([`${field}:${message}`]);
    const html = renderToStaticMarkup(<DailyInputs />);
    expect(html).toContain(message);
    expect(html).not.toContain(`${field}:`);
    expect(editor.value).toEqual(before);
    expect(appState.daily.report).toEqual(reportBefore);
  });

  it('人數旁有「不計人數」開關：開啟隱藏人數欄、寫入 noWorkerCount 並記住工種預設；關閉移除屬性', () => {
    const trade = editors();
    trade.tradeTypeId = 'trade-1';
    let html = renderToStaticMarkup(<DailyInputs />);
    expect(html).toContain('不計人數');
    expect(html).toContain('data-daily-field="workerCount"');
    expect(html.indexOf('data-daily-field="workerCount"')).toBeLessThan(html.indexOf('不計人數</'));
    for (const text of ['職安卡取得人數', '列入職安卡的工項', 'astryx-collapsible-trigger']) expect(html).not.toContain(text);
    expect(switchProps.get('不計人數')).toMatchObject({ isPressed: false, isDisabled: false, size: 'lg' });
    switchProps.get('不計人數').onPressedChange(true);
    expect(trade.noWorkerCount).toBe(true);
    expect(saveDefault).toHaveBeenLastCalledWith('trade-1', true);
    html = renderToStaticMarkup(<DailyInputs />);
    expect(html).not.toContain('data-daily-field="workerCount"');
    expect(html).toContain('不計人數 · ');
    switchProps.get('不計人數').onPressedChange(false);
    expect('noWorkerCount' in trade).toBe(false);
    expect(saveDefault).toHaveBeenLastCalledWith('trade-1', false);
  });
  it('鎖定中不可切換不計人數', () => {
    const trade = editors();
    appState.dateSwitching = true;
    renderToStaticMarkup(<DailyInputs />);
    expect(switchProps.get('不計人數').isDisabled).toBe(true);
    switchProps.get('不計人數').onPressedChange(true);
    expect(trade.noWorkerCount).toBeUndefined();
    appState.dateSwitching = false;
  });
  it('工班列顯示職安卡狀態文字（非 Badge）：未調查、人數不符、取得/合計；不計人數不顯示', () => {
    const trade = editors();
    const marker = () => buttonProps.get(`職安卡 未調查`);
    renderToStaticMarkup(<DailyInputs />);
    expect(marker()).toMatchObject({ 'data-safety-marker': trade.id, size: 'lg', variant: 'ghost' });
    groupIssues.current = [{ groupKey: `id:${trade.tradeTypeId}`, tradeName: trade.tradeNameSnapshot, kind: 'invalid', message: '人數不符：職稱合計 2 工，工班 3 工' }];
    trade.tradeTypeId = null; groupIssues.current[0].groupKey = `legacy-name:${trade.tradeNameSnapshot}`;
    renderToStaticMarkup(<DailyInputs />);
    expect(buttonProps.has('職安卡 人數不符')).toBe(true);
    groupIssues.current = [];
    appState.daily.report.safetyCards = [{ id: 'g', tradeTypeId: null, tradeNameSnapshot: trade.tradeNameSnapshot, sortOrder: 0, createdAt: '', updatedAt: '',
      safetyRoles: [{ id: 'r', jobTitleId: null, title: '板模工', workerCount: '3', obtained: '3', registrations: [], sortOrder: 0, createdAt: '', updatedAt: '' }] }];
    groupTotal.current = 3;
    renderToStaticMarkup(<DailyInputs />);
    expect(buttonProps.has('職安卡 3/3')).toBe(true);
    buttonProps.clear();
    trade.noWorkerCount = true;
    expect(renderToStaticMarkup(<DailyInputs />)).not.toContain('職安卡');
  });
  it('點工班列標記開啟該工班面板（不冒泡到列），純 UI 開關不寫入草稿', () => {
    const trade = editors();
    renderToStaticMarkup(<DailyInputs />);
    const before = structuredClone(appState.daily.report);
    const stop = vi.fn();
    buttonProps.get('職安卡 未調查').onClick({ stopPropagation: stop });
    expect(stop).toHaveBeenCalled();
    expect(openPanel).toHaveBeenCalledWith(tradeGroupKey(trade));
    expect(appState.daily.report).toEqual(before);
  });
  it('工項詳細區滿寬，棟與樓層三等欄、位置與備註各一列，操作兩等欄並保留復原契約', () => {
    const source = readFileSync(new URL('../../src/app/react-daily-inputs.tsx', import.meta.url), 'utf8');
    const editor = source.split('function WorkEditor(')[1].split('function EntryPreview(')[0];
    expect(editor).toContain('<Grid columns={3} gap={2} data-work-floor-layout>');
    expect(editor).toContain('value={work.buildingRaw}');
    expect(editor).toContain('normalizeBuilding(work.buildingRaw)');
    expect(editor).toContain('placeholder="如 A"');
    expect(source).not.toContain('FloorModel');
    expect(editor).not.toContain('inlineFloorField');
    const labels = ['棟', '起始樓層', '結束樓層', '位置', '備註', '完成，返回工項', '移除位置與備註'];
    const positions = labels.map((label) => editor.indexOf(`label="${label}"`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(editor).toContain("handle.style.position = 'absolute'");
    expect(editor).toContain("paddingInlineEnd: 'calc(var(--spacing-12) + var(--spacing-2))'");
    expect(source).not.toContain("marginInline: 'calc(-1 * var(--spacing-2))'");
    expect(source).toMatch(/data-inline-work=\{work\.id\}[\s\S]*?width="100%"/);
    expect(editor).toContain('rows={2}');
    expect(editor).toContain("setProperty('field-sizing', 'content')");
    expect(editor).toContain('<Grid columns={2} gap={1} data-work-detail-actions>');
    expect(editor).toContain('for (const key of workDetailFields)');
    expect(editor.match(/inputMode="text"/g)).toHaveLength(2);
    expect(editor.match(/autoCapitalize="characters"/g)).toHaveLength(2);
    expect(editor.match(/hasAutoCorrect=\{false\}/g)).toHaveLength(2);
  });
  it('工項使用左滑刪除及原生排序，施工面板不再重複刪除入口', () => {
    const trade = editors();
    const html = renderToStaticMarkup(<DailyInputs />);
    const sheet = html.split('aria-label="施工紀錄面板"')[1].split('aria-label="進料面板"')[0];
    const source = readFileSync(new URL('../../src/app/react-daily-inputs.tsx', import.meta.url), 'utf8');
    const editor = source.split('function TradeEditor(')[1].split('function MaterialEditor(')[0];
    expect(editor).toMatch(/itemKey=\{work.id\}\s+swipe=\{swipe\}\s+isDisabled=\{locked\(\)\}/);
    expect(editor).toContain('removeWorkItemForUndo(trade.id, workId)');
    expect(editor).toContain('if (locked()) return;');
    expect(editor).toContain('isDisabled: locked()');
    expect(editor).toContain('autoHideDuration: 6000');
    expect(editor).toContain('label="復原"');
    expect(sheet).toContain(`data-inline-work="${trade.workItems[0].id}"`);
    expect(sheet).toContain('data-astryx-list-reorder');
    for (const text of ['刪除施工紀錄', '刪除工項', '工項功能', '位置、樓層與備註']) expect(sheet).not.toContain(text);
    expect(source).toContain('interceptHandleTap(li, () => setDetails((open) => !open))');
    const workEditor = source.split('function WorkEditor(')[1].split('function EntryPreview(')[0];
    expect(workEditor).not.toContain('DropdownMenu');
    expect(workEditor).not.toContain('BottomSheet');
  });

  it('四區依工作順序呈現，新增動作在工具列', () => {
    const html = dailyMarkup();
    expect(
      [...html.matchAll(/<section[^>]*aria-label="([^"]+)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual(['施工紀錄', '進料', '聯絡事項', '特殊事項']);
    for (const action of [
      'add-trade',
      'add-normal-material',
      'add-contact',
      'add-special',
    ])
      expect(addBarMarkup()).toContain(`data-daily-action="${action}"`);
  });

  it('三個編輯面板在操作 footer 的主要按鈕之前顯示單筆輸出，捲動內容與特殊事項不加預覽', () => {
    const trade = editors();
    const special = createSpecial(0);
    appState.daily.report.specialItems = [special];
    appState.justAddedEntry = { kind: 'special', id: special.id };
    const html = renderToStaticMarkup(<DailyInputs />);
    expect(html.match(/<section[^>]*aria-label="輸出預覽"/g)).toHaveLength(3);
    expect(html.match(/<h3[^>]*aria-label="輸出預覽"/g)).toHaveLength(3);
    expect(html.match(/aria-expanded="true" aria-controls=/g)).toHaveLength(3);
    for (const output of [
      previewTradeEntry(appState.daily.report, trade.id),
      previewMaterialEntry(appState.daily.report, appState.materialEditor!.value),
      previewContactEntry(appState.daily.report, appState.contactEditor!),
    ]) expect(html).toContain(output);
    const panels = html.split(/aria-label="(?:施工紀錄|進料|聯絡事項)面板"/).slice(1);
    expect(panels[0].indexOf('aria-label="輸出預覽"')).toBeGreaterThan(panels[0].indexOf('data-daily-field="workerCount"'));
    expect(panels[0].indexOf('aria-label="輸出預覽"')).toBeGreaterThan(panels[0].indexOf('搜尋或輸入下一個工項'));
    expect(panels[1].indexOf('aria-label="輸出預覽"')).toBeGreaterThan(panels[1].indexOf('材料類型'));
    expect(panels[2].indexOf('aria-label="輸出預覽"')).toBeGreaterThan(panels[2].indexOf('聯絡廠商'));
    for (const [index, name] of ['施工紀錄', '進料', '聯絡事項'].entries()) {
      const panel = panels[index].split('aria-label="特殊事項面板"')[0];
      const footerStart = panel.indexOf(`aria-label="${name}操作"`);
      expect(footerStart).toBeGreaterThan(-1);
      expect(panel.slice(0, footerStart)).not.toContain('aria-label="輸出預覽"');
      const footer = panel.slice(footerStart).split('</footer>')[0];
      expect(footer).toContain('aria-label="輸出預覽"');
      expect(footer).toContain('aria-expanded="true"');
      expect(footer).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-controls=/);
      expect(footer).not.toContain('<style');
      const heading = footer.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/);
      expect(heading).toBeTruthy();
      expect(heading![1]).toMatch(/^<button\b[\s\S]*<\/button>$/);
      expect(heading![1].match(/<button\b/g)).toHaveLength(1);
      expect(heading![1]).not.toContain('<pre');
      const output = [
        previewTradeEntry(appState.daily.report, trade.id),
        previewMaterialEntry(appState.daily.report, appState.materialEditor!.value),
        previewContactEntry(appState.daily.report, appState.contactEditor!),
      ][index];
      expect(heading![1]).not.toContain(output);
      expect(footer.indexOf('</h3>')).toBeLessThan(footer.indexOf(output));
      const controlledId = footer.match(/aria-expanded="true" aria-controls="([^"]+)"/)?.[1];
      expect(controlledId).toBeTruthy();
      expect(footer).toContain(`id="${controlledId}"`);
      const action = ['finish-entry', 'save-material', 'save-contact'][index];
      expect(footer.indexOf('aria-label="輸出預覽"')).toBeLessThan(footer.indexOf(`data-daily-action="${action}"`));
      expect(footer).toContain('max-height:30dvh;overflow-y:auto;min-height:0');
      expect(footer).not.toContain(`刪除${name}`);
    }
    expect(html.split('aria-label="特殊事項面板"')[1]).not.toContain('aria-label="輸出預覽"');
    appState.justAddedEntry = null;
    expect(html).toContain('white-space:pre-wrap;overflow-wrap:anywhere;font:inherit');
  });

  it('尚未加入的工項草稿進入預覽，report、工項與保存流程不變', () => {
    const trade = editors();
    const before = structuredClone(appState.daily.report);
    const update = vi.spyOn(appState.daily, 'update');
    const flush = vi.spyOn(appState.daily, 'flush');
    for (const text of ['拆', '拆模']) {
      restoreWorkDrafts([[trade.id, text]]);
      const html = renderToStaticMarkup(<DailyInputs />);
      expect(html).toContain(previewTradeEntry(appState.daily.report, trade.id, text));
      expect(html).toContain(`組模、${text}。`);
    }
    expect(appState.daily.report).toEqual(before);
    expect(trade.workItems).toHaveLength(1);
    expect(update).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
    expect(persistEntryDraft).not.toHaveBeenCalled();
  });

  it('獨立進料未連接與一般空白內容有清楚提示', () => {
    editors();
    Object.assign(appState.materialEditor!.value, { entryType: 'independent', connectedTradeSectionId: null });
    appState.contactEditor!.taskQuery = '';
    const html = renderToStaticMarkup(<DailyInputs />);
    expect(html).toContain('獨立進料尚未連接工種，不會輸出到日報。');
    expect(html).toContain('填寫必要欄位後，這裡會顯示這筆的輸出文字。');
  });

  it('開關面板及修改 editor-local 草稿不改 report，也不因顯示預覽寫入草稿', () => {
    const trade = editors();
    const before = structuredClone(appState.daily.report);
    const material = appState.materialEditor;
    const contact = appState.contactEditor;
    const update = vi.spyOn(appState.daily, 'update');
    const flush = vi.spyOn(appState.daily, 'flush');
    for (const open of [false, true, false, true]) {
      appState.daily.expandedId = open ? trade.id : null;
      appState.materialEditor = open ? material : null;
      appState.contactEditor = open ? contact : null;
      if (open) {
        material!.value.quantity = '5';
        contact!.taskQuery = '通知進料';
      }
      renderToStaticMarkup(<DailyInputs />);
      expect(appState.daily.report).toEqual(before);
    }
    expect(update).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
    expect(persistEntryDraft).not.toHaveBeenCalled();
  });

  it('工項預覽沿用局部 query，不新增整頁通知或改變 Typeahead 組字保護', () => {
    const source = readFileSync('src/app/react-daily-inputs.tsx', 'utf8');
    expect(source).toContain('previewTradeEntry(appState.daily.report, trade.id, query)');
    expect(source).toContain('event.nativeEvent.isComposing');
    expect(source).toContain('event.keyCode === 229');
    expect(source).toContain('key={epoch}');
    const display = source.slice(source.indexOf('function EntryPreview('), source.indexOf('function TradeEditor('));
    expect(display).not.toMatch(/notifyReact|persistEntryDraft|\.flush\(|\.update\(/);
  });
});
