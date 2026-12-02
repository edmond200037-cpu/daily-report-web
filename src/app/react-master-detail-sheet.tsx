import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { isReadOnlySite } from './sync-runtime';
import { confirmAction } from './react-confirm';
import { normalizeSearch } from './shell';

type ActionResult = Promise<void | boolean>;
export type MasterEditTarget = { kind: 'rename' } | { kind: 'child'; groupKey: string; childId?: string };
export interface MasterDetailGroup {
  key: string;
  label: string;
  fieldLabel?: string;
  items: readonly { id: string; value: string }[];
  /** Omit for search only. Creation never navigates away from detail. */
  onAdd?: (value: string) => Promise<boolean>;
  onSave?: (value: string, childId?: string) => ActionResult;
  /** The callback owns the existing confirmation text and deletion workflow. */
  onDelete?: (childId: string) => ActionResult;
}

function MasterGroup({ group, query, onQuery, onActivate, registerForm, isReadOnly, isBusy, onAdd, onEdit }: {
  group: MasterDetailGroup; query: string; onQuery: (value: string) => void;
  onActivate: () => void; registerForm: (form: HTMLFormElement | null) => void;
  isReadOnly: boolean; isBusy: boolean;
  onAdd: (value: string) => Promise<boolean>; onEdit: (childId: string) => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const composing = useRef(false);
  const [existingId, setExistingId] = useState('');
  const keyword = normalizeSearch(query);
  const items = group.items.filter((child) => normalizeSearch(child.value).includes(keyword));
  const submit = async () => {
    if (isReadOnly || isBusy || composing.current || !keyword) return;
    const existing = group.items.find((child) => normalizeSearch(child.value) === keyword);
    if (existing) {
      setExistingId(existing.id);
      const row = document.getElementById(`${id}-${existing.id}`);
      row?.scrollIntoView({ block: 'nearest' });
      (row?.querySelector<HTMLElement>('button') ?? row)?.focus();
      return;
    }
    if (group.onAdd && await onAdd(query)) {
      onQuery('');
      setExistingId('');
      form.current?.querySelector('input')?.focus();
    }
  };
  return <VStack gap={3} as="section" aria-label={group.label} style={{ minWidth: 0 }}>
    <Heading level={3}>{group.label}</Heading>
    {!isReadOnly && <form ref={(node) => { form.current = node; registerForm(node); }} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <TextInput label={`${group.onAdd ? '搜尋或新增' : '搜尋'}${group.label}`} size="lg" value={query}
        isLabelHidden placeholder={`${group.onAdd ? '搜尋或新增' : '搜尋'}${group.label}`} onFocus={onActivate}
        onChange={(text) => { onQuery(text); setExistingId(''); }} isReadOnly={isBusy} autoComplete="off"
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          void submit();
        }} />
    </form>}
    {existingId && <Text role="status">已存在：{group.items.find((child) => child.id === existingId)?.value}</Text>}
    <List hasDividers density="spacious">{items.map((child) => <ListItem key={child.id} id={`${id}-${child.id}`} tabIndex={-1}
      isSelected={existingId === child.id} label={child.value}
      onClick={!isReadOnly && group.onSave ? () => onEdit(child.id) : undefined} />)}</List>
    {!items.length && <Text>{keyword ? '沒有符合的資料。' : '尚無資料。'}</Text>}
  </VStack>;
}
export interface MasterDetailSheetProps {
  parent: { id: string; name: string };
  groups: readonly MasterDetailGroup[];
  isReadOnly?: boolean;
  nameLabel?: string;
  deleteLabel?: string;
  onRename?: (value: string) => ActionResult;
  onDelete?: () => ActionResult;
  /** Open directly at a search hit, or call open() to show detail. Mount per parent key. */
  trigger: (open: (target?: MasterEditTarget) => void) => ReactNode;
}

/** UI state is local. Callbacks alone commit changes; false keeps the editor open. */
export function MasterDetailSheet({ parent, groups, isReadOnly = false, nameLabel = '名稱', deleteLabel = '刪除此項目', onRename, onDelete, trigger }: MasterDetailSheetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [page, setPage] = useState<MasterEditTarget | null>(null);
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [activeGroupKey, setActiveGroupKey] = useState('');
  const [keyboardInset, setKeyboardInset] = useState(0);
  const forms = useRef<Record<string, HTMLFormElement | null>>({});
  // 部分行動鍵盤只縮小視覺視窗，Sheet 的版面高度仍維持不變。
  useEffect(() => {
    if (!isOpen || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const update = () => setKeyboardInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [isOpen]);
  const [value, setValue] = useState('');
  const [initialValue, setInitialValue] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  // Synchronous guards also cover repeated clicks before React has rendered.
  const acting = useRef(false);
  const composing = useRef(false);
  const group = page?.kind === 'child' ? groups.find((row) => row.key === page.groupKey) : undefined;
  const canEdit = !!page && !isReadOnly && (page.kind === 'rename' ? !!onRename : !!group?.onSave);
  const isChanged = !!page && value !== initialValue;
  const hasPendingInput = Object.values(queries).some((text) => text.length > 0);
  const activeGroup = groups.find((row) => row.key === activeGroupKey);
  const activeQuery = queries[activeGroupKey] ?? '';
  const canAdd = !page && !isReadOnly && activeGroup?.onAdd && normalizeSearch(activeQuery)
    && !activeGroup.items.some((child) => normalizeSearch(child.value) === normalizeSearch(activeQuery));

  const edit = (target: MasterEditTarget) => {
    if (isReadOnly || acting.current) return;
    const selected = target.kind === 'child' ? groups.find((row) => row.key === target.groupKey) : undefined;
    const child = selected?.items.find((row) => target.kind === 'child' && row.id === target.childId);
    if (target.kind === 'rename' ? !onRename : !selected?.onSave || !child) return;
    const next = target.kind === 'rename' ? parent.name : child?.value ?? '';
    setValue(next);
    setInitialValue(next);
    setError('');
    setPage(target);
  };
  const open = (target?: MasterEditTarget) => {
    if (isOpen || acting.current) return;
    setPage(null);
    setQueries({});
    setError('');
    setIsOpen(true);
    if (target) edit(target);
  };
  const leave = async (close: boolean) => {
    if (acting.current) return;
    acting.current = true;
    try {
      if ((isChanged || (close && hasPendingInput)) && !await confirmAction('要捨棄修改嗎？')) return;
      setPage(null);
      setError('');
      if (close) { setQueries({}); setIsOpen(false); }
    } finally { acting.current = false; }
  };
  const add = async (row: MasterDetailGroup, text: string): Promise<boolean> => {
    if (isReadOnly || acting.current || !row.onAdd) return false;
    acting.current = true;
    setIsBusy(true);
    setError('');
    try { return await row.onAdd(text); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '新增失敗，請重試。'); return false; }
    finally { acting.current = false; setIsBusy(false); }
  };
  const run = async (action: () => ActionResult, close = false) => {
    if (isReadOnly || acting.current) return;
    acting.current = true;
    setIsBusy(true);
    setError('');
    try {
      if (await action() === false) return;
      if (page?.kind === 'child') setQueries((current) => ({ ...current, [page.groupKey]: '' }));
      setPage(null);
      if (close) setIsOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失敗，請重試。');
    } finally { acting.current = false; setIsBusy(false); }
  };
  const save = () => {
    if (!canEdit || !page || composing.current) return;
    if (page.kind === 'rename' && onRename) void run(() => onRename(value));
    else if (page.kind === 'child' && group?.onSave) void run(() => group.onSave!(value, page.childId));
  };
  return <>
    {trigger(open)}
    <BottomSheet label={parent.name} isOpen={isOpen} height="tall" purpose="form" padding={4} onOpenChange={(next) => { if (!next) void leave(true); }}>
      {/* 撐滿短清單；按鈕保留正常排版空間，讓最後一列仍可捲動到可見處。 */}
      <VStack style={{ minHeight: '100%', minWidth: 0, paddingBottom: canAdd ? keyboardInset : 0 }}>
      <VStack gap={4} style={{ minWidth: 0, flexShrink: 0, overflowWrap: 'anywhere' }}>
        {page && !isReadOnly ? <>
          <Button label="返回" size="lg" width="fit-content" variant="ghost" isDisabled={isBusy} onClick={() => { void leave(false); }} />
          <Heading level={2}>{page.kind === 'rename' ? '改名' : `編輯${group?.label ?? ''}`}</Heading>
          <form onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onSubmit={(event) => { event.preventDefault(); save(); }}>
            <VStack gap={3}>
              <TextInput label={page.kind === 'rename' ? nameLabel : group?.fieldLabel ?? group?.label ?? '內容'} size="lg" value={value} onChange={setValue} isRequired isDisabled={isBusy} onKeyDown={(event) => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
              <Button label="儲存" size="lg" variant="primary" type="submit" isDisabled={!canEdit || !value.trim()} isLoading={isBusy} />
              <Button label="取消" size="lg" isDisabled={isBusy} onClick={() => { void leave(false); }} />
              {page.kind === 'rename' && onDelete && <Button label={deleteLabel} size="lg" variant="destructive" isDisabled={isBusy} onClick={() => { void run(onDelete, true); }} />}
              {page.kind === 'child' && page.childId && group?.onDelete && <Button label="刪除" size="lg" variant="destructive" isDisabled={isBusy} onClick={() => { void run(() => group.onDelete!(page.childId!)); }} />}
            </VStack>
          </form>
        </> : <>
          <Heading level={2}>{!isReadOnly && onRename
            ? <Button label={`改名：${parent.name}`} size="lg" variant="ghost" isDisabled={isBusy}
              style={{ fontSize: 'inherit', fontWeight: 'inherit', maxWidth: '100%', height: 'auto', minHeight: 'var(--size-element-lg)', whiteSpace: 'normal' }}
              onClick={() => edit({ kind: 'rename' })}>{parent.name}</Button>
            : parent.name}</Heading>
          {groups.map((row) => <MasterGroup key={row.key} group={row} query={queries[row.key] ?? ''}
            onActivate={() => setActiveGroupKey(row.key)} registerForm={(form) => { forms.current[row.key] = form; }}
            onQuery={(text) => { setActiveGroupKey(row.key); setQueries((current) => ({ ...current, [row.key]: text })); }}
            isReadOnly={isReadOnly} isBusy={isBusy} onAdd={(text) => add(row, text)}
            onEdit={(childId) => edit({ kind: 'child', groupKey: row.key, childId })} />)}
          {!isReadOnly && onDelete && <Button label={deleteLabel} size="lg" variant="destructive" isLoading={isBusy} onClick={() => { void run(onDelete, true); }} />}
        </>}
        {error && <Text role="alert">{error}</Text>}
        <Button label="關閉" size="lg" isDisabled={isBusy} onClick={() => { void leave(true); }} />
      </VStack>
      {canAdd && <VStack padding={2} data-master-add-bar style={{ position: 'sticky', bottom: keyboardInset, marginTop: 'auto', flexShrink: 0, zIndex: 1, background: 'var(--color-background-surface)', minWidth: 0 }}>
        <Button label={`新增「${activeQuery}」到${activeGroup.label}`} size="lg" variant="primary" width="100%"
          style={{ minHeight: 'var(--spacing-12)', height: 'auto', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
          isDisabled={isBusy} onPointerDown={(event) => event.preventDefault()}
          onClick={() => forms.current[activeGroupKey]?.requestSubmit()} />
      </VStack>}
      </VStack>
    </BottomSheet>
  </>;
}

export function AddNameSheet({ label, fieldLabel, onSave }: { label: string; fieldLabel: string; onSave: (name: string) => Promise<boolean> }) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const acting = useRef(false);
  const composing = useRef(false);
  const close = async () => {
    if (acting.current) return;
    acting.current = true;
    try { if (!name || await confirmAction('要捨棄修改嗎？')) setIsOpen(false); }
    finally { acting.current = false; }
  };
  const save = async () => {
    if (acting.current || composing.current || !name.trim() || isReadOnlySite()) return;
    acting.current = true;
    setIsBusy(true);
    setError('');
    try { if (await onSave(name)) setIsOpen(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '儲存失敗，請重試。'); }
    finally { acting.current = false; setIsBusy(false); }
  };
  // Preserve the existing trade/material heading, error placement and spacing.
  const isTrade = fieldLabel === '工種名稱';
  const form = <form onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <VStack gap={3}>
      {!isTrade && <Heading level={2}>{label}</Heading>}
      <TextInput label={fieldLabel} size="lg" value={name} onChange={setName} isRequired isDisabled={isBusy} onKeyDown={(event) => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
      <Button label="儲存" size="lg" type="submit" variant="primary" isDisabled={!name.trim()} isLoading={isBusy} />
      <Button label="取消" size="lg" isDisabled={isBusy} onClick={() => { void close(); }} />
      {!isTrade && error && <Text role="alert">{error}</Text>}
    </VStack>
  </form>;
  return <>
    <Button label={label} size="lg" onClick={() => { setName(''); setError(''); setIsOpen(true); }} />
    <BottomSheet label={label} isOpen={isOpen} height="tall" purpose="form" padding={4} onOpenChange={(next) => { if (!next) void close(); }}>
      {isTrade ? <VStack gap={4}>
        <Heading level={2}>{label}</Heading>
        {form}
        {error && <Text role="alert">{error}</Text>}
      </VStack> : form}
    </BottomSheet>
  </>;
}
