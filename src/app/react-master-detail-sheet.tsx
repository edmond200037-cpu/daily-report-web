import { useRef, useState, type ReactNode } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { isReadOnlySite } from './sync-runtime';
import { confirmAction } from './react-confirm';
import { searchMasterItems } from '../settings/master-search';

type ActionResult = Promise<void | boolean>;
export type MasterEditTarget = { kind: 'rename' } | { kind: 'child'; groupKey: string; childId?: string };
export interface MasterDetailGroup {
  key: string;
  label: string;
  fieldLabel?: string;
  items: readonly { id: string; value: string }[];
  /** Omit to hide creation. Save receives undefined childId for a new value. */
  addLabel?: string;
  onSave?: (value: string, childId?: string) => ActionResult;
  /** The callback owns the existing confirmation text and deletion workflow. */
  onDelete?: (childId: string) => ActionResult;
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
  const [query, setQuery] = useState('');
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
  const count = groups.reduce((total, row) => total + row.items.length, 0);
  const matches = searchMasterItems([parent], groups.map((row) => ({ key: row.key, label: row.label, items: () => row.items })), query);
  const visibleIds = new Set(matches.filter((row) => row.kind === 'child').map((row) => `${row.groupKey}\0${row.childId}`));
  const hasQuery = query.trim().length > 0;

  const edit = (target: MasterEditTarget) => {
    if (isReadOnly || acting.current) return;
    const selected = target.kind === 'child' ? groups.find((row) => row.key === target.groupKey) : undefined;
    const child = selected?.items.find((row) => target.kind === 'child' && row.id === target.childId);
    if (target.kind === 'rename' ? !onRename : !selected?.onSave || (target.childId ? !child : !selected.addLabel)) return;
    const next = target.kind === 'rename' ? parent.name : child?.value ?? '';
    setValue(next);
    setInitialValue(next);
    setError('');
    setPage(target);
  };
  const open = (target?: MasterEditTarget) => {
    if (isOpen || acting.current) return;
    setPage(null);
    setQuery('');
    setError('');
    setIsOpen(true);
    if (target) edit(target);
  };
  const leave = async (close: boolean) => {
    if (acting.current) return;
    acting.current = true;
    try {
      if (isChanged && !await confirmAction('要捨棄修改嗎？')) return;
      setPage(null);
      setError('');
      if (close) setIsOpen(false);
    } finally { acting.current = false; }
  };
  const run = async (action: () => ActionResult, close = false) => {
    if (isReadOnly || acting.current) return;
    acting.current = true;
    setIsBusy(true);
    setError('');
    try {
      if (await action() === false) return;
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
      <VStack gap={4} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {page && !isReadOnly ? <>
          <Button label="返回" size="lg" width="fit-content" variant="ghost" isDisabled={isBusy} onClick={() => { void leave(false); }} />
          <Heading level={2}>{page.kind === 'rename' ? '改名' : page.childId ? `編輯${group?.label ?? ''}` : group?.addLabel ?? '新增'}</Heading>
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
          {count > 8 && <TextInput label="篩選詳細內容" type="search" size="lg" value={query} onChange={setQuery} />}
          <Heading level={2}>{parent.name}</Heading>
          {!isReadOnly && onRename && <Button label="改名" size="lg" onClick={() => edit({ kind: 'rename' })} />}
          {groups.map((row) => {
            const items = row.items.filter((child) => !hasQuery || visibleIds.has(`${row.key}\0${child.id}`));
            return <VStack key={row.key} gap={3} as="section" aria-label={row.label}>
              <Heading level={3}>{row.label}</Heading>
              <List hasDividers density="spacious">{items.map((child) => <ListItem key={child.id} label={child.value} onClick={!isReadOnly && row.onSave ? () => edit({ kind: 'child', groupKey: row.key, childId: child.id }) : undefined} />)}</List>
              {!items.length && <Text>{hasQuery ? '沒有符合的資料。' : '尚無資料。'}</Text>}
              {!isReadOnly && row.addLabel && row.onSave && <Button label={row.addLabel} size="lg" onClick={() => edit({ kind: 'child', groupKey: row.key })} />}
            </VStack>;
          })}
          {!isReadOnly && onDelete && <Button label={deleteLabel} size="lg" variant="destructive" isLoading={isBusy} onClick={() => { void run(onDelete, true); }} />}
        </>}
        {error && <Text role="alert">{error}</Text>}
        <Button label="關閉" size="lg" isDisabled={isBusy} onClick={() => { void leave(true); }} />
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
