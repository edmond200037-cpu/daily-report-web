import { useState, type RefObject } from 'react';
import { createReorderable } from '@astryxdesign/core';
import { reorderMaterialTypes } from '../data/daily-repository';
import { renderApp } from '../main';
import { isReadOnlySite } from './sync-runtime';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState } from './state';
import { MasterDetailSheet } from './react-master-detail-sheet';
import { searchMasterItems } from '../settings/master-search';
import { addMaterialMemoryItemSettings, deleteMaterialTypeWithConfirm, rejectMaterialItemWithConfirm, saveMaterialMemoryItem, saveMaterialTypeSettings } from '../settings/settings-actions';

const materialFields = [['itemName', '品名'], ['specification', '規格'], ['supplier', '供應商'], ['unit', '單位']] as const;
const searchGroups = materialFields.map(([key, label]) => ({
  key, label,
  items: (parent: { id: string }) => appState.settingsMaterialMemory.filter((item) => item.materialTypeId === parent.id && item.fieldType === key),
}));

export function MaterialsSettings({ query, openParentId, finalFocusRef, onParentClose }: { query: string; openParentId?: string | null; finalFocusRef?: RefObject<HTMLElement | null>; onParentClose?: () => void }) {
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
    <List hasDividers density="spacious" reorderable={!hasQuery && !isReadOnly ? reorderable : undefined}>
      {rows.map((row) => <MasterDetailSheet key={`${row.parentId}:${row.groupKey ?? 'parent'}:${row.childId ?? ''}`} parent={row.parent} isReadOnly={isReadOnly} nameLabel="材料類型名稱" deleteLabel="刪除類型"
        autoOpen={row.kind === 'parent' && openParentId === row.parentId} finalFocusRef={openParentId === row.parentId ? finalFocusRef : undefined} onClose={openParentId === row.parentId ? onParentClose : undefined}
        groups={searchGroups.map((group) => ({ key: group.key, label: group.label, items: group.items(row.parent), onAdd: (value) => addMaterialMemoryItemSettings(row.parentId, group.key, value), onSave: (value, childId) => childId ? saveMaterialMemoryItem(childId, value) : Promise.resolve(false), onDelete: rejectMaterialItemWithConfirm }))}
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
