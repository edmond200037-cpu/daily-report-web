import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { settingsMarkup, appState, settingsState } from './helpers/react-settings';
import { MaterialsSettings } from '../../src/app/react-settings-materials';

const source = readFileSync(new URL('../../src/app/react-settings-materials.tsx', import.meta.url), 'utf8');
const render = (query = '', readOnly = false) => settingsMarkup(() => createElement(MaterialsSettings, { query }), () => {
  settingsState.activeSection = 'materials';
  appState.accountActiveSiteId = readOnly ? 'viewer-site' : null;
  appState.accountActiveSiteRole = readOnly ? 'viewer' : null;
  appState.materialTypes = [{ id: 'm', name: '混凝土' }, { id: 'empty', name: '空類型' }] as never;
  appState.settingsMaterialMemory = [
    { id: 'i', materialTypeId: 'm', fieldType: 'itemName', value: '預拌料' },
    { id: 's', materialTypeId: 'm', fieldType: 'specification', value: '280kg' },
    { id: 'v', materialTypeId: 'm', fieldType: 'supplier', value: '甲公司' },
    { id: 'u', materialTypeId: 'm', fieldType: 'unit', value: '立方米' },
  ] as never;
});

describe('材料設定主檔詳細 Sheet 版面契約', () => {
  it('主頁僅顯示類型摘要與非零欄位數量', () => {
    const html = render().replace(/<dialog[\s\S]*?<\/dialog>/g, '');
    expect(html).toContain('混凝土');
    expect(html).toContain('品名 1 · 規格 1 · 供應商 1 · 單位 1');
    expect(html).not.toContain('品名 0');
    expect(html).not.toContain('預拌料');
    expect(html).not.toContain('data-material-action');
    expect(html).not.toContain('新增材料類型');
    expect(html).toContain('data-density="spacious"');
  });
  it.each([['預拌料', '品名'], ['280kg', '規格'], ['甲公司', '供應商'], ['立方米', '單位']])('搜尋 %s 平鋪顯示值、所屬類型與欄位', (value, label) => {
    const html = render(value);
    expect(html).toContain(`${value} · 混凝土 · ${label}`);
    expect(html).not.toContain('空類型');
    expect(html).not.toContain('品名 1 ·');
  });
  it('類型名稱命中仍為摘要，搜尋忽略大小寫與前後空白', () => {
    expect(render('混凝')).toContain('品名 1 · 規格 1');
    expect(render(' 280KG ')).toContain('280kg · 混凝土 · 規格');
    expect(render('不存在')).toContain('沒有符合的資料。');
  });
  it('唯讀保留類型與搜尋查看入口並隱藏新增', () => {
    expect(render('', true)).toContain('混凝土');
    expect(render('', true)).not.toContain('新增材料類型');
    expect(render('甲公司', true)).toContain('甲公司 · 混凝土 · 供應商');
  });
  it('搜尋直達子項編輯，四欄提供新增，刪除與儲存使用共用 API', () => {
    expect(source).toContain("{ kind: 'child', groupKey: row.groupKey, childId: row.childId }");
    expect(source).toContain('saveMaterialMemoryItem(childId, value)');
    expect(source).toContain('onDelete: rejectMaterialItemWithConfirm');
    expect(source).toContain('onAdd: (value) => addMaterialMemoryItemSettings(row.parentId, group.key, value)');
    expect(source).toContain('saveMaterialTypeSettings(name, row.parentId)');
    expect(source).toContain('deleteMaterialTypeWithConfirm(row.parentId)');
    expect(source).toContain('deleteLabel="刪除類型"');
    expect(source).not.toContain('addLabel');
  });
  it('只有無搜尋且可寫才提供排序，沿用錯誤文字且 UI 不寫 dirty', () => {
    expect(source).toContain('reorderable={!hasQuery && !isReadOnly ? reorderable : undefined}');
    expect(source).toContain('isReorderable: () => !hasQuery && !isReadOnlySite()');
    expect(source).toContain('排序儲存失敗，已恢復原順序。');
    expect(source).not.toContain('settingsState');
    expect(source).not.toMatch(/<div|<span|#[\da-f]{6}|\d+px/);
  });
  it('主頁改由搜尋新增，移除額外 Sheet 並與詳細頁共用浮層', () => {
    const shared = readFileSync(new URL('../../src/app/react-master-detail-sheet.tsx', import.meta.url), 'utf8');
    const main = readFileSync(new URL('../../src/app/react-settings.tsx', import.meta.url), 'utf8');
    expect(source).not.toContain('AddNameSheet');
    expect(shared).not.toContain('export function AddNameSheet');
    expect(shared).toContain('<MasterAddPopup');
    expect(main).toContain('<MasterAddPopup');
    expect(main).toContain("saveTradeSettings(query, 'trade') : saveMaterialTypeSettings(query)");
    expect(main).toContain('event.nativeEvent.isComposing || event.keyCode === 229');
  });
});

