import { useRef, useState } from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { createReorderable } from '@astryxdesign/core';
import { reorderMaterialTypes } from '../data/daily-repository';
import { renderApp } from '../main';
import { isReadOnlySite } from './sync-runtime';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState } from './state';
import { confirmAction } from './react-confirm';
import { MasterDetailSheet } from './react-master-detail-sheet';
import { searchMasterItems } from '../settings/master-search';
import { deleteMaterialTypeWithConfirm, rejectMaterialItemWithConfirm, saveMaterialMemoryItem, saveMaterialTypeSettings } from '../settings/settings-actions';

const materialFields = [['itemName', '品名'], ['specification', '規格'], ['supplier', '供應商'], ['unit', '單位']] as const;
const searchGroups = materialFields.map(([key, label]) => ({
  key, label,
  items: (parent: { id: string }) => appState.settingsMaterialMemory.filter((item) => item.materialTypeId === parent.id && item.fieldType === key),
}));

function MaterialValueForm() {
  const [isOpen, setIsOpen] = useState(false);
  const [value, setValue] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const acting = useRef(false);
  const composing = useRef(false);
  const close = async () => {
    if (acting.current) return;
    acting.current = true;
    try {
      if (value && !await confirmAction('要捨棄修改嗎？')) return;
      setIsOpen(false);
    } finally { acting.current = false; }
  };
  const save = async () => {
    if (acting.current || composing.current || !value.trim() || isReadOnlySite()) return;
    acting.current = true;
    setIsBusy(true);
    setError('');
    try { if (await saveMaterialTypeSettings(value)) setIsOpen(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '儲存失敗，請重試。'); }
    finally { acting.current = false; setIsBusy(false); }
  };
  return <>
    <Button label="新增材料類型" size="lg" onClick={() => { setValue(''); setError(''); setIsOpen(true); }} />
    <BottomSheet label="新增材料類型" isOpen={isOpen} height="tall" purpose="form" padding={4} onOpenChange={(next) => { if (!next) void close(); }}>
      <form onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <VStack gap={3}>
          <Heading level={2}>新增材料類型</Heading>
          <TextInput label="材料類型名稱" size="lg" value={value} onChange={setValue} isRequired isDisabled={isBusy} onKeyDown={(event) => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
          <Button label="儲存" size="lg" variant="primary" type="submit" isDisabled={!value.trim()} isLoading={isBusy} />
          <Button label="取消" size="lg" isDisabled={isBusy} onClick={() => { void close(); }} />
          {error && <Text role="alert">{error}</Text>}
        </VStack>
      </form>
    </BottomSheet>
  </>;
}

export function MaterialsSettings({ query }: { query: string }) {
  const [error, setError] = useState('');
  const isReadOnly = isReadOnlySite();
  const hasQuery = query.trim().length > 0;
  const rows = searchMasterItems(appState.materialTypes, searchGroups, query);
  const reorderable = createReorderable({
    isReorderable: () => !hasQuery && !isReadOnlySite(),
    onReorder: ({ key, to }) => {
      const ids = appState.materialTypes.map((row) => row.id);
      const from = ids.indexOf(String(key));
      if (from < 0 || from === to) return;
      ids.splice(to, 0, ...ids.splice(from, 1));
      void reorderMaterialTypes(ids).then(() => renderApp()).catch(() => setError('排序儲存失敗，已恢復原順序。'));
    },
  });
  return <VStack gap={4}>
    {error && <Text role="alert">{error}</Text>}
    {!isReadOnly && <MaterialValueForm />}
    <List hasDividers density="spacious" reorderable={!hasQuery && !isReadOnly ? reorderable : undefined}>
      {rows.map((row) => <MasterDetailSheet key={`${row.parentId}:${row.groupKey ?? 'parent'}:${row.childId ?? ''}`} parent={row.parent} isReadOnly={isReadOnly} nameLabel="材料類型名稱" deleteLabel="刪除類型"
        groups={searchGroups.map((group) => ({ key: group.key, label: group.label, items: group.items(row.parent), onSave: (value, childId) => childId ? saveMaterialMemoryItem(childId, value) : Promise.resolve(false), onDelete: rejectMaterialItemWithConfirm }))}
        onRename={(name) => saveMaterialTypeSettings(name, row.parentId)} onDelete={() => deleteMaterialTypeWithConfirm(row.parentId)}
        trigger={(open) => <ListItem itemKey={!hasQuery && !isReadOnly ? row.parentId : undefined}
          label={row.kind === 'child' ? `${row.value} · ${row.parentName} · ${row.field}` : row.parentName}
          description={row.kind === 'parent' ? searchGroups.map((group) => { const count = group.items(row.parent).length; return count ? `${group.label} ${count}` : ''; }).filter(Boolean).join(' · ') : undefined}
          onClick={() => open(row.kind === 'child' ? { kind: 'child', groupKey: row.groupKey, childId: row.childId } : undefined)} />}
      />)}
    </List>
    {!rows.length && <Text>{hasQuery ? '沒有符合的資料。' : '尚無材料類型。'}</Text>}
  </VStack>;
}
