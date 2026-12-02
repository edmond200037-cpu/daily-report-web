import { useState } from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { createReorderable } from '@astryxdesign/core';
import { reorderMaterialTypes } from '../data/daily-repository';
import { renderApp } from '../main';
import { isReadOnlySite } from './sync-runtime';
import { NameForm } from './react-settings';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState, settingsState } from './state';

function MaterialValueForm({ id, initial }: { id: string; initial: string }) {
  const [value, setValue] = useState(initial);
  return <form data-material-item-form={id}><VStack gap={3}><TextInput label="記憶值" htmlName="value" size="lg" value={value} onChange={setValue} /><Button label="儲存" size="lg" type="submit" /><Button label="取消" size="lg" data-material-action="cancel-item" /><Button label="刪除" variant="destructive" size="lg" data-material-action="delete-item" data-id={id} /></VStack></form>;
}
export function MaterialsSettings({ query }: { query: string }) {
  const [error, setError] = useState('');
  const reorderable = createReorderable({
    isReorderable: () => !query && !isReadOnlySite(),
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
    <Button label="新增材料類型" size="lg" data-settings-action="add-material-type" />
    {settingsState.adding && <NameForm label="材料類型名稱" />}
    <List hasDividers reorderable={reorderable}>{appState.materialTypes.filter((row) => row.name.includes(query)).map((row) => <ListItem key={row.id} itemKey={row.id} label={<VStack gap={3}>
      <Button label={row.name} size="lg" data-material-action="toggle-type" data-id={row.id} aria-expanded={settingsState.expandedMaterialTypeId === row.id} />
      {settingsState.expandedMaterialTypeId === row.id && <>
        {settingsState.editingId === row.id ? <NameForm label="材料類型名稱" row={row} /> : <Button label="重新命名類型" size="lg" data-settings-action="edit" data-id={row.id} />}
        <Button label="刪除類型" size="lg" variant="destructive" data-settings-action="delete-material-type" data-id={row.id} />
        {([['itemName', '品名'], ['specification', '規格'], ['supplier', '供應商'], ['unit', '單位']] as const).map(([field, label]) => <VStack gap={2} key={field}><Heading level={3}>{label}</Heading><List hasDividers>{appState.settingsMaterialMemory.filter((item) => item.materialTypeId === row.id && item.fieldType === field).map((item) => <ListItem key={item.id} label={settingsState.editingMaterialItemId === item.id ? <MaterialValueForm id={item.id} initial={item.value} /> : <Button label={item.value} size="lg" data-material-action="edit-item" data-id={item.id} />} />)}</List></VStack>)}
      </>}
    </VStack>} />)}</List>
  </VStack>;
}
