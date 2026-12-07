import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { MasterAddPopup, MasterDetailSheet, type MasterDetailSheetProps } from '../../src/app/react-master-detail-sheet';

// Shallow hook driver: tests transitions without mounting the application/runtime.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as Array<() => unknown>, confirm: vi.fn(async () => true) }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    const slots = hooks.slots;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (next: unknown) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useId: () => 'group',
  useEffect: (effect: () => unknown) => { hooks.effects.push(effect); },
}));
vi.mock('../../src/app/react-confirm', () => ({ confirmAction: hooks.confirm }));
vi.mock('../../src/app/sync-runtime', () => ({ isReadOnlySite: () => false }));
vi.mock('../../src/app/shell', () => ({ normalizeSearch: (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase() }));

type Element = ReactElement<Record<string, any>>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const element = node as Element;
  if (element.type === MasterAddPopup) return elements(MasterAddPopup(element.props as Parameters<typeof MasterAddPopup>[0]));
  return [element, ...elements(element.props.children)];
}
function driver(render: () => ReactNode) {
  const slots: unknown[] = [];
  return () => { hooks.slots = slots; hooks.cursor = 0; hooks.effects = []; return elements(render()); };
}
const byLabel = (tree: Element[], label: string) => tree.find((element) => element.props.label === label)!;
const groupElement = (tree: Element[]) => tree.find((element) => typeof element.type === 'function' && element.type.name === 'MasterGroup')!;
const enter = (input: Element, extra = {}) => input.props.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault: vi.fn(), ...extra });

beforeEach(() => { hooks.confirm.mockClear(); hooks.confirm.mockResolvedValue(true); });

describe('詳細 Sheet 搜尋新增與導覽', () => {
  it('外部開啟進詳細頁並聚焦首群組，關閉通知主頁且提供搜尋回焦目標', async () => {
    const focus = vi.fn(); const onClose = vi.fn(); const finalFocusRef = { current: {} as HTMLElement };
    const props: MasterDetailSheetProps = { parent: { id: 'new', name: '新工種' }, groups: [{ key: 'tasks', label: '工項', items: [] }],
      autoOpen: true, finalFocusRef, onClose, trigger: () => null };
    const render = driver(() => MasterDetailSheet(props));
    expect(byLabel(render(), '新工種').props.isOpen).toBe(false);
    hooks.effects[0]();
    const tree = render();
    expect(byLabel(tree, '新工種').props.isOpen).toBe(true);
    expect(groupElement(tree)).toBeDefined();
    const content = tree.find((element) => element.props['data-master-sheet-content'] !== undefined)!;
    const querySelector = vi.fn(() => ({ focus })); content.props.ref.current = { querySelector };
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { callback(); return 1; });
    hooks.effects[1]();
    expect(querySelector).toHaveBeenCalledWith('section input'); expect(focus).toHaveBeenCalledOnce();
    expect(byLabel(tree, '新工種').props.finalFocusRef).toBe(finalFocusRef);
    byLabel(tree, '關閉').props.onClick(); await Promise.resolve();
    expect(byLabel(render(), '新工種').props.isOpen).toBe(false); expect(onClose).toHaveBeenCalledOnce();
    props.autoOpen = false;
    render(); hooks.effects[0](); expect(byLabel(render(), '新工種').props.isOpen).toBe(false);
    vi.unstubAllGlobals();
  });
  it('外部開啟不繞過唯讀限制', () => {
    const render = driver(() => MasterDetailSheet({ parent: { id: 't', name: '唯讀' }, groups: [], autoOpen: true, isReadOnly: true, trigger: () => null }));
    render(); hooks.effects[0](); expect(byLabel(render(), '唯讀').props.isOpen).toBe(false);
  });
  function setup(overrides: Partial<MasterDetailSheetProps> = {}) {
    let open!: (target?: { kind: 'rename' }) => void;
    const add = vi.fn(async () => true);
    const props: MasterDetailSheetProps = {
      parent: { id: 't', name: '土木' },
      groups: [{ key: 'tasks', label: '工項', items: [{ id: 'a', value: 'RC 基礎' }], onAdd: add, onSave: vi.fn(async () => true) }],
      onRename: vi.fn(async () => true), trigger: (callback) => { open = callback; return null; }, ...overrides,
    };
    const render = driver(() => MasterDetailSheet(props));
    render(); open();
    let current: Element[] = [];
    const draws = props.groups.map((_, index) => driver(() => (current[index].type as (props: any) => ReactNode)(current[index].props)));
    const renderGroup = (index = 0) => { current = render().filter((element) => typeof element.type === 'function' && element.type.name === 'MasterGroup'); return draws[index](); };
    return { render, renderGroup, props, add };
  }
  it('連續新增只清空輸入框，Sheet 與詳細頁不變，焦點留在輸入框', async () => {
    const { render, renderGroup, add } = setup();
    const focus = vi.fn();
    for (const value of ['開挖', '模板', '綁紮']) {
      let tree = renderGroup();
      tree.find((element) => element.type === 'form')!.props.ref.current = { querySelector: () => ({ focus }) };
      byLabel(tree, '搜尋或新增工項').props.onChange(value);
      tree = renderGroup();
      enter(byLabel(tree, '搜尋或新增工項'));
      await vi.waitFor(() => expect(add).toHaveBeenLastCalledWith(value));
      await Promise.resolve();
      expect(byLabel(renderGroup(), '搜尋或新增工項').props.value).toBe('');
      expect(byLabel(render(), '土木').props.isOpen).toBe(true);
      expect(byLabel(render(), '改名：土木')).toBeDefined();
    }
    expect(add).toHaveBeenCalledTimes(3);
    expect(focus).toHaveBeenCalledTimes(3);
  });
  it('正規化重複值提示並聚焦既有列，不寫入', async () => {
    const { renderGroup, add } = setup();
    const focus = vi.fn(); const scrollIntoView = vi.fn();
    vi.stubGlobal('document', { getElementById: () => ({ scrollIntoView, querySelector: () => ({ focus }) }) });
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('  rc　基礎  ');
    const tree = renderGroup();
    expect(tree.find((element) => element.props.role === 'status')?.props.children).toEqual(['已存在：', 'RC 基礎']);
    expect(byLabel(tree, 'RC 基礎').props.isSelected).toBe(true);
    expect(tree.some((element) => element.props['data-master-add-popup'] !== undefined)).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    enter(byLabel(tree, '搜尋或新增工項'));
    expect(add).not.toHaveBeenCalled();
    expect(renderGroup().some((element) => element.props.role === 'status')).toBe(true);
    expect(focus).toHaveBeenCalledOnce(); expect(scrollIntoView).toHaveBeenCalledOnce();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('RC');
    expect(renderGroup().some((element) => element.props.role === 'status')).toBe(false);
    expect(byLabel(renderGroup(), 'RC 基礎').props.isSelected).toBe(false);
    vi.unstubAllGlobals();
  });
  it('組字事件與 keyCode 229 的 Enter 不新增', () => {
    const { renderGroup, add } = setup();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('開挖');
    const input = byLabel(renderGroup(), '搜尋或新增工項');
    enter(input, { nativeEvent: { isComposing: true } }); enter(input, { keyCode: 229 });
    input.props.onCompositionStart(); enter(input); input.props.onCompositionEnd();
    expect(add).not.toHaveBeenCalled();
  });
  it('未送出文字關閉需確認，取消捨棄仍留在詳細頁', async () => {
    const { render, renderGroup } = setup();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('未送出');
    hooks.confirm.mockResolvedValue(false);
    byLabel(render(), '關閉').props.onClick();
    await Promise.resolve();
    expect(hooks.confirm).toHaveBeenCalledWith('要捨棄修改嗎？');
    expect(byLabel(render(), '土木').props.isOpen).toBe(true);
  });
  it('標題開啟改名，儲存回詳細頁', async () => {
    const { render, props } = setup();
    byLabel(render(), '改名：土木').props.onClick();
    byLabel(render(), '名稱').props.onChange('新工種');
    render().find((element) => element.type === 'form')!.props.onSubmit({ preventDefault: vi.fn() });
    await vi.waitFor(() => expect(props.onRename).toHaveBeenCalledWith('新工種'));
    await Promise.resolve();
    expect(byLabel(render(), '改名：土木')).toBeDefined();
    expect(byLabel(render(), '土木').props.isOpen).toBe(true);
  });
  it('點既有工項編輯後儲存回詳細頁，仍在同一 Sheet', async () => {
    const { render, renderGroup, props } = setup();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('RC');
    byLabel(renderGroup(), 'RC 基礎').props.onClick();
    byLabel(render(), '工項').props.onChange('新工項');
    render().find((element) => element.type === 'form')!.props.onSubmit({ preventDefault: vi.fn() });
    await vi.waitFor(() => expect(props.groups[0].onSave).toHaveBeenCalledWith('新工項', 'a'));
    await Promise.resolve();
    expect(byLabel(render(), '改名：土木')).toBeDefined();
    expect(byLabel(render(), '土木').props.isOpen).toBe(true);
    expect(byLabel(renderGroup(), '搜尋或新增工項').props.value).toBe('');
  });
  it('新增按鈕與 Enter 共用新增路徑，重複點擊只新增一次並保留詳細頁', async () => {
    const { render, renderGroup, add } = setup();
    const focus = vi.fn();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('梁筋');
    const form = renderGroup().find((element) => element.type === 'form')!;
    form.props.ref.current = { querySelector: () => ({ focus }) };
    const button = byLabel(renderGroup(), '新增「梁筋」到工項');
    const preventDefault = vi.fn(); button.props.onPointerDown({ preventDefault });
    button.props.onClick(); button.props.onClick();
    await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(preventDefault).toHaveBeenCalledOnce(); expect(focus).toHaveBeenCalledOnce();
    expect(byLabel(renderGroup(), '搜尋或新增工項').props.value).toBe('');
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeUndefined();
    expect(byLabel(render(), '土木').props.isOpen).toBe(true);
    expect(byLabel(render(), '改名：土木')).toBeDefined();
  });
  it('新增按鈕位於輸入框後方並占用一般流空間，不建立底部新增列', () => {
    const { render, renderGroup } = setup();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('梁筋');
    const tree = renderGroup();
    const container = tree.find((element) => element.props['data-master-input-container'] !== undefined)!;
    const children = container.props.children.filter(isValidElement) as Element[];
    expect(children[0].props.label).toBe('搜尋或新增工項');
    const popup = elements(children[1]).find((element) => element.props['data-master-add-popup'] !== undefined)!;
    expect(popup.props['data-master-add-popup']).toBe(true);
    expect(container.props.style.position).toBe('relative');
    expect(popup.props.style.position).toBeUndefined();
    expect(popup.props.style.insetBlockStart).toBeUndefined();
    expect(popup.props.style.insetInline).toBeUndefined();
    expect(popup.props.style.zIndex).toBeUndefined();
    expect(elements(children[1]).some((element) => element.props.label === '新增「梁筋」到工項')).toBe(true);
    expect(byLabel(elements(children[1]), '新增「梁筋」到工項').props.variant).toBe('secondary');
    expect([...render(), ...tree].some((element) => element.props['data-master-add-bar'] !== undefined)).toBe(false);
  });
  it('詳細頁刪除與關閉位於獨立底部區，群組只在可捲動內容內', () => {
    const { render } = setup({ onDelete: vi.fn(async () => true) });
    const tree = render();
    const frame = tree.find((element) => element.props['data-master-sheet-frame'] !== undefined)!;
    const content = tree.find((element) => element.props['data-master-sheet-content'] !== undefined)!;
    const actions = tree.find((element) => element.props['data-master-sheet-actions'] !== undefined)!;
    expect(frame.props.style).toMatchObject({ height: '100%', minHeight: 0, overflow: 'hidden' });
    expect(content.props.style).toMatchObject({ flex: 1, minHeight: 0, overflow: 'auto' });
    expect(actions.props.style.flexShrink).toBe(0);
    expect(groupElement(elements(content))).toBeDefined();
    expect(byLabel(elements(content), '刪除此項目')).toBeUndefined();
    expect(byLabel(elements(content), '關閉')).toBeUndefined();
    expect(byLabel(elements(actions), '刪除此項目')).toBeDefined();
    expect(byLabel(elements(actions), '關閉')).toBeDefined();
    expect(groupElement(elements(actions))).toBeUndefined();
    byLabel(tree, '改名：土木').props.onClick();
    expect(render().some((element) => element.props['data-master-sheet-actions'] !== undefined)).toBe(false);
    expect(byLabel(render(), '儲存')).toBeDefined();
  });
  it('唯讀底部區僅有關閉，即使提供刪除 callback 也不顯示', () => {
    const { render } = setup({ isReadOnly: true, onDelete: vi.fn(async () => true) });
    const actions = render().find((element) => element.props['data-master-sheet-actions'] !== undefined)!;
    expect(elements(actions).filter((element) => element.props.label).map((element) => element.props.label)).toEqual(['關閉']);
  });
  it('Escape 收起但保留輸入，重新聚焦或輸入可展開，離開群組則收起', () => {
    const { render, renderGroup } = setup();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('梁筋');
    const event = { key: 'Escape', nativeEvent: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    const form = () => renderGroup().find((element) => element.type === 'form')!;
    form().props.onKeyDown({ ...event, nativeEvent: { isComposing: true } });
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeDefined();
    form().props.onKeyDown(event);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeUndefined();
    expect(byLabel(renderGroup(), '搜尋或新增工項').props.value).toBe('梁筋');
    expect(byLabel(render(), '土木').props.isOpen).toBe(true);
    byLabel(renderGroup(), '搜尋或新增工項').props.onFocus();
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeDefined();
    form().props.onBlur({ currentTarget: { contains: () => true }, relatedTarget: { closest: () => null } });
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeDefined();
    form().props.onBlur({ currentTarget: { contains: () => false, parentElement: { contains: () => true } }, relatedTarget: { closest: () => ({}) } });
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeDefined();
    form().props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null });
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeUndefined();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('梁筋二');
    expect(byLabel(renderGroup(), '新增「梁筋二」到工項')).toBeDefined();
  });
  it('空白與正規化完全相同隱藏按鈕，切換群組改變新增目標', () => {
    const { render, renderGroup } = setup({ groups: [
      { key: 'tasks', label: '工項', items: [{ id: 'a', value: 'RC 基礎' }], onAdd: vi.fn(async () => true) },
      { key: 'vendors', label: '廠商', items: [], onAdd: vi.fn(async () => true) },
    ] });
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('  rc　基礎 ');
    expect(render().some((element) => element.props['data-master-add-bar'] !== undefined)).toBe(false);
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('   ');
    expect(byLabel(renderGroup(), '新增「   」到工項')).toBeUndefined();
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('梁筋');
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeDefined();
    const vendor = render().filter((element) => typeof element.type === 'function' && element.type.name === 'MasterGroup')[1];
    vendor.props.onQuery('建材行');
    expect(byLabel(renderGroup(1), '新增「建材行」到廠商')).toBeDefined();
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeUndefined();
    groupElement(render()).props.onActivate();
    expect(byLabel(renderGroup(), '新增「梁筋」到工項')).toBeDefined();
    expect(byLabel(renderGroup(), '搜尋或新增工項').props.isLabelHidden).toBe(true);
    expect(byLabel(renderGroup(), '搜尋或新增工項').props.placeholder).toBe('搜尋或新增工項');
  });
  it('刪除成功後清空該組搜尋，取消編輯則保留', async () => {
    const { render, renderGroup } = setup({ groups: [{ key: 'tasks', label: '工項', items: [{ id: 'a', value: 'RC 基礎' }], onSave: vi.fn(async () => true), onDelete: vi.fn(async () => true) }] });
    byLabel(renderGroup(), '搜尋工項').props.onChange('RC');
    byLabel(renderGroup(), 'RC 基礎').props.onClick();
    byLabel(render(), '取消').props.onClick(); await Promise.resolve();
    expect(byLabel(renderGroup(), '搜尋工項').props.value).toBe('RC');
    byLabel(renderGroup(), 'RC 基礎').props.onClick();
    byLabel(render(), '刪除').props.onClick(); await Promise.resolve();
    expect(byLabel(renderGroup(), '搜尋工項').props.value).toBe('');
  });
  it('新增失敗保留原輸入與詳細頁以供重試', async () => {
    const { render, renderGroup, add } = setup();
    add.mockResolvedValue(false);
    byLabel(renderGroup(), '搜尋或新增工項').props.onChange('開挖');
    enter(byLabel(renderGroup(), '搜尋或新增工項'));
    await vi.waitFor(() => expect(add).toHaveBeenCalledWith('開挖'));
    await Promise.resolve();
    expect(byLabel(renderGroup(), '搜尋或新增工項').props.value).toBe('開挖');
    expect(byLabel(render(), '改名：土木')).toBeDefined();
  });
  it('未提供 onAdd 只搜尋；唯讀不顯示輸入框與可點標題', () => {
    const { renderGroup } = setup({ groups: [{ key: 'itemName', label: '品名', items: [] }] });
    expect(byLabel(renderGroup(), '搜尋品名')).toBeDefined();
    const readOnly = setup({ isReadOnly: true });
    expect(byLabel(readOnly.render(), '改名：土木')).toBeUndefined();
    expect(byLabel(readOnly.renderGroup(), '搜尋或新增工項')).toBeUndefined();
    groupElement(readOnly.render()).props.onQuery('唯讀');
    expect(byLabel(readOnly.renderGroup(), '新增「唯讀」到工項')).toBeUndefined();
    const searchOnly = setup({ groups: [{ key: 'tasks', label: '工項', items: [] }] });
    groupElement(searchOnly.render()).props.onQuery('僅搜尋');
    expect(byLabel(searchOnly.renderGroup(), '新增「僅搜尋」到工項')).toBeUndefined();
  });
});
