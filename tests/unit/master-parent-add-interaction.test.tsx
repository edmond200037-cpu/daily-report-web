import { beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/react-settings';
import { appState, settingsState } from './helpers/react-settings';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { MasterSettings } from '../../src/app/react-settings';
import { MasterAddPopup } from '../../src/app/react-master-detail-sheet';

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, trade: vi.fn(), material: vi.fn() }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = initial;
    return [hooks.slots[index], (next: any) => { hooks.slots[index] = typeof next === 'function' ? next(hooks.slots[index]) : next; }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
}));
vi.mock('../../src/settings/settings-actions', () => ({ saveTradeSettings: hooks.trade, saveMaterialTypeSettings: hooks.material }));
vi.mock('../../src/app/shell', () => ({ normalizeSearch: (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase() }));

type Element = ReactElement<Record<string, any>>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const element = node as Element;
  if (element.type === MasterAddPopup) return elements(MasterAddPopup(element.props as Parameters<typeof MasterAddPopup>[0]));
  return [element, ...elements(element.props.children)];
}
const byLabel = (tree: Element[], label: string) => tree.find((element) => element.props.label === label)!;
const enter = (input: Element, extra = {}) => input.props.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault: vi.fn(), ...extra });
function setup(section: 'trade-tasks' | 'materials' | 'sites' = 'trade-tasks', readOnly = false) {
  Object.assign(appState, { settingsTrades: [{ id: 't', name: 'RC 基礎' }], materialTypes: [{ id: 'm', name: '混凝土' }], settingsRows: [],
    accountActiveSiteId: readOnly ? 'viewer-site' : null, accountActiveSiteRole: readOnly ? 'viewer' : null });
  settingsState.activeSection = section;
  const slots: unknown[] = [];
  const render = () => { hooks.slots = slots; hooks.cursor = 0; return elements(MasterSettings()); };
  const focus = vi.fn();
  const form = render().find((element) => element.type === 'form');
  if (form?.props.ref) form.props.ref.current = { querySelector: () => ({ focus }) };
  const input = () => render().find((element) => element.props.type === 'search')!;
  return { render, input, focus };
}
beforeEach(() => {
  hooks.trade.mockReset().mockImplementation(async (name: string) => { appState.settingsTrades.push({ id: 'new', name } as never); return true; });
  hooks.material.mockReset().mockImplementation(async (name: string) => { appState.materialTypes.push({ id: 'new', name } as never); return true; });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
});

describe('主頁搜尋兼新增父項', () => {
  it.each(['trade-tasks', 'materials'] as const)('%s 新增清空搜尋並要求開啟新父項 Sheet，關閉後清除開啟狀態', async (section) => {
    const { render, input, focus } = setup(section);
    const label = section === 'trade-tasks' ? '工種' : '材料類型';
    const save = section === 'trade-tasks' ? hooks.trade : hooks.material;
    for (const name of ['新項一', '新項二']) {
      input().props.onChange(name);
      const button = byLabel(render(), `新增「${name}」為${label}`);
      expect(button.props.variant).toBe('secondary');
      const preventDefault = vi.fn(); button.props.onPointerDown({ preventDefault });
      button.props.onClick(); button.props.onClick();
      await vi.waitFor(() => expect(input().props.value).toBe(''));
      expect(preventDefault).toHaveBeenCalledOnce();
      const detailList = render().find((element) => element.props.openParentId !== undefined)!;
      expect(detailList.props.openParentId).toBe('new');
      expect(detailList.props.query).toBe('');
      expect(detailList.props.finalFocusRef.current).toEqual({ focus });
      detailList.props.onParentClose();
      expect(render().find((element) => element.props.onParentClose)!.props.openParentId).toBe(null);
    }
    expect(save).toHaveBeenCalledTimes(2); expect(focus).not.toHaveBeenCalled();
    expect(save).toHaveBeenLastCalledWith(...(section === 'trade-tasks' ? ['新項二', 'trade'] : ['新項二']));
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });
  it('只排除同名父項，子項命中不阻止新增，空白不送出', () => {
    const { render, input } = setup();
    appState.settingsAllTasks = [{ id: 'child', name: '綁紮', tradeTypeId: 't' }] as never;
    input().props.onChange('  rc　基礎  ');
    expect(render().some((element) => element.props['data-master-add-popup'] !== undefined)).toBe(false);
    enter(input()); expect(hooks.trade).not.toHaveBeenCalled();
    input().props.onChange('綁紮');
    expect(byLabel(render(), '新增「綁紮」為工種')).toBeDefined();
    input().props.onChange('  '); enter(input()); expect(hooks.trade).not.toHaveBeenCalled();
  });
  it.each([['trade-tasks', '  rc　基礎 ', 'RC 基礎'], ['materials', ' 混凝土 ', '混凝土']] as const)('%s 同名父項輸入當下提示已存在', (section, query, name) => {
    const { render, input } = setup(section);
    input().props.onChange(query);
    expect(render().find((element) => element.props.role === 'status')?.props.children).toEqual(['已存在：', name]);
    expect(render().some((element) => element.props['data-master-add-popup'] !== undefined)).toBe(false);
    input().props.onChange('新值');
    expect(render().some((element) => element.props.role === 'status')).toBe(false);
  });
  it('結果列取得焦點時保留新增按鈕位置，避免點擊中途移動', () => {
    const { render, input } = setup();
    input().props.onChange('綁紮');
    const form = () => render().find((element) => element.type === 'form')!;
    form().props.onBlur({ currentTarget: { parentElement: { contains: () => true } }, relatedTarget: { closest: () => ({}) } });
    expect(byLabel(render(), '新增「綁紮」為工種')).toBeDefined();
    form().props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null });
    expect(byLabel(render(), '新增「綁紮」為工種')).toBeUndefined();
  });
  it('Enter 新增，組字與 keyCode 229 不送出，Escape 保留文字並收起', async () => {
    const { render, input } = setup();
    input().props.onChange('組字工種');
    enter(input(), { nativeEvent: { isComposing: true } }); enter(input(), { keyCode: 229 });
    input().props.onCompositionStart(); enter(input()); input().props.onCompositionEnd();
    expect(hooks.trade).not.toHaveBeenCalled();
    const event = { key: 'Escape', nativeEvent: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    render().find((element) => element.type === 'form')!.props.onKeyDown(event);
    expect(input().props.value).toBe('組字工種'); expect(byLabel(render(), '新增「組字工種」為工種')).toBeUndefined();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    input().props.onFocus(); expect(byLabel(render(), '新增「組字工種」為工種')).toBeDefined();
    enter(input()); await vi.waitFor(() => expect(input().props.value).toBe(''));
    expect(hooks.trade).toHaveBeenCalledOnce();
  });
  it('唯讀仍可搜尋但不顯示新增，其他設定區維持既有搜尋', () => {
    const readOnly = setup('materials', true);
    readOnly.input().props.onChange('新材料'); enter(readOnly.input());
    expect(readOnly.input().props.label).toBe('搜尋材料類型');
    expect(readOnly.render().some((element) => element.props['data-master-add-popup'] !== undefined)).toBe(false);
    expect(hooks.material).not.toHaveBeenCalled();
    const other = setup('sites'); expect(other.input().props.label).toBe('搜尋工地');
    expect(other.input().props.onKeyDown).toBeUndefined();
  });
  it('儲存失敗保留搜尋；拋錯顯示既有錯誤位置', async () => {
    const { render, input } = setup('materials');
    hooks.material.mockResolvedValue(false); input().props.onChange('失敗材料'); enter(input());
    await vi.waitFor(() => expect(hooks.material).toHaveBeenCalledOnce());
    expect(input().props.value).toBe('失敗材料');
    expect(render().find((element) => element.props.onParentClose)!.props.openParentId).toBe(null);
    hooks.material.mockRejectedValue(new Error('儲存暫停')); enter(input());
    await vi.waitFor(() => expect(render().some((element) => element.props.role === 'alert')).toBe(true));
    expect(input().props.value).toBe('失敗材料');
    expect(render().find((element) => element.props.onParentClose)!.props.openParentId).toBe(null);
  });
});
