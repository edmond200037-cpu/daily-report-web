import { useId, useRef, useState, type ReactNode } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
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

function MasterGroup({ group, query, onQuery, isActive, onActivate, onDeactivate, isReadOnly, isBusy, onAdd, onEdit }: {
  group: MasterDetailGroup; query: string; onQuery: (value: string) => void;
  isActive: boolean; onActivate: () => void; onDeactivate: () => void;
  isReadOnly: boolean; isBusy: boolean;
  onAdd: (value: string) => Promise<boolean>; onEdit: (childId: string) => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const composing = useRef(false);
  const [existingId, setExistingId] = useState('');
  const keyword = normalizeSearch(query);
  const items = group.items.filter((child) => normalizeSearch(child.value).includes(keyword));
  const canAdd = isActive && !isReadOnly && !!group.onAdd && !!keyword
    && !group.items.some((child) => normalizeSearch(child.value) === keyword);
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
    {!isReadOnly && <form ref={form} onSubmit={(event) => { event.preventDefault(); void submit(); }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onDeactivate(); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && canAdd && !composing.current && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault(); event.stopPropagation(); onDeactivate();
        }
      }}>
      <VStack data-master-input-container style={{ position: 'relative', minWidth: 0 }}>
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
      {canAdd && <VStack gap={0} data-master-add-popup style={{ position: 'absolute', insetBlockStart: '100%', insetInline: 0, zIndex: 2, background: 'var(--color-background-popover)', borderRadius: 'var(--radius-element)', overflow: 'hidden' }}>
        <Divider />
        <Button label={`新增「${query}」到${group.label}`} size="lg" variant="secondary" width="100%"
          style={{ minHeight: 'var(--spacing-12)', height: 'auto', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
          isDisabled={isBusy} onPointerDown={(event) => event.preventDefault()} onClick={() => { void submit(); }} />
      </VStack>}
      </VStack>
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
    setActiveGroupKey('');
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
      <VStack gap={4} data-master-sheet-frame style={{ height: '100%', minHeight: 0, minWidth: 0, overflow: 'hidden' }}>
      <VStack gap={4} data-master-sheet-content style={{ flex: 1, minHeight: 0, minWidth: 0, overflow: 'auto', overflowWrap: 'anywhere' }}>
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
            isActive={activeGroupKey === row.key} onActivate={() => setActiveGroupKey(row.key)}
            onDeactivate={() => setActiveGroupKey((current) => current === row.key ? '' : current)}
            onQuery={(text) => { setActiveGroupKey(row.key); setQueries((current) => ({ ...current, [row.key]: text })); }}
            isReadOnly={isReadOnly} isBusy={isBusy} onAdd={(text) => add(row, text)}
            onEdit={(childId) => edit({ kind: 'child', groupKey: row.key, childId })} />)}
        </>}
        {error && <Text role="alert">{error}</Text>}
        {page && !isReadOnly && <Button label="關閉" size="lg" isDisabled={isBusy} onClick={() => { void leave(true); }} />}
      </VStack>
      {(!page || isReadOnly) && <VStack gap={3} data-master-sheet-actions style={{ flexShrink: 0, minWidth: 0 }}>
        <Divider />
        {!isReadOnly && onDelete && <Button label={deleteLabel} size="lg" variant="destructive" style={{ minHeight: 'var(--spacing-12)' }} isLoading={isBusy} onClick={() => { void run(onDelete, true); }} />}
        <Button label="關閉" size="lg" style={{ minHeight: 'var(--spacing-12)' }} isDisabled={isBusy} onClick={() => { void leave(true); }} />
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
