import { useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState } from './state';
import { isReadOnlySite } from './sync-runtime';
import { confirmAction } from './react-confirm';
import { MasterDetailSheet } from './react-master-detail-sheet';
import { searchMasterItems } from '../settings/master-search';
import { deleteTradeChildWithConfirm, deleteTradeWithConfirm, saveTradeSettings } from '../settings/settings-actions';

function AddTradeSheet() {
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
    try { if (await saveTradeSettings(name, 'trade')) setIsOpen(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '儲存失敗，請重試。'); }
    finally { acting.current = false; setIsBusy(false); }
  };
  return <>
    <Button label="新增工種" size="lg" onClick={() => { setName(''); setError(''); setIsOpen(true); }} />
    <BottomSheet label="新增工種" isOpen={isOpen} height="tall" purpose="form" padding={4} onOpenChange={(next) => { if (!next) void close(); }}>
      <VStack gap={4}>
        <Heading level={2}>新增工種</Heading>
        <form onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <VStack gap={3}>
            <TextInput label="工種名稱" size="lg" value={name} onChange={setName} isRequired isDisabled={isBusy} onKeyDown={(event) => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
            <Button label="儲存" size="lg" type="submit" variant="primary" isDisabled={!name.trim()} isLoading={isBusy} />
            <Button label="取消" size="lg" isDisabled={isBusy} onClick={() => { void close(); }} />
          </VStack>
        </form>
        {error && <Text role="alert">{error}</Text>}
      </VStack>
    </BottomSheet>
  </>;
}

export function TradeSettings({ query }: { query: string }) {
  const isReadOnly = isReadOnlySite();
  const groups = ([['tasks', '工項', appState.settingsAllTasks], ['vendors', '廠商', appState.settingsAllVendors]] as const).map(([key, label, rows]) => ({
    key, label, fieldLabel: `${label}名稱`, addLabel: `＋新增${label}`,
    items: (parent: { id: string }) => rows.filter((row) => row.tradeTypeId === parent.id).map((row) => ({ id: row.id, value: row.name })),
  }));
  const results = searchMasterItems(appState.settingsTrades, groups, query);
  return <VStack gap={4}>
    {!isReadOnly && <AddTradeSheet />}
    <List hasDividers density="spacious">{results.map((result) => {
      const trade = result.parent;
      const detailGroups = groups.map((group) => ({
        ...group, items: group.items(trade),
        onSave: (name: string, childId?: string) => saveTradeSettings(name, group.key, childId, trade.id),
        onDelete: (childId: string) => deleteTradeChildWithConfirm(group.key, childId, group.items(trade).find((child) => child.id === childId)?.value ?? ''),
      }));
      return <MasterDetailSheet key={`${trade.id}:${result.groupKey ?? 'trade'}:${result.childId ?? ''}`} parent={trade} groups={detailGroups} isReadOnly={isReadOnly} nameLabel="工種名稱" deleteLabel="刪除工種"
        onRename={(name) => saveTradeSettings(name, 'trade', trade.id)} onDelete={() => deleteTradeWithConfirm(trade.id)}
        trigger={(open) => <ListItem label={result.kind === 'child' ? `${result.value} · ${result.parentName} · ${result.field}` : trade.name}
          description={result.kind === 'parent' ? `${detailGroups[0].items.length} 工項 · ${detailGroups[1].items.length} 廠商` : undefined}
          onClick={() => open(result.kind === 'child' ? { kind: 'child', groupKey: result.groupKey, childId: result.childId } : undefined)} />} />;
    })}</List>
    {!results.length && <Text>{query.trim() ? '找不到符合的工種、工項或廠商。' : '尚無工種。'}</Text>}
  </VStack>;
}
