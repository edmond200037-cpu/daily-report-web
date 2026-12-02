import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState } from './state';
import { isReadOnlySite } from './sync-runtime';
import { AddNameSheet, MasterDetailSheet } from './react-master-detail-sheet';
import { searchMasterItems } from '../settings/master-search';
import { deleteTradeChildWithConfirm, deleteTradeWithConfirm, saveTradeSettings } from '../settings/settings-actions';

export function TradeSettings({ query }: { query: string }) {
  const isReadOnly = isReadOnlySite();
  const groups = ([['tasks', '工項', appState.settingsAllTasks], ['vendors', '廠商', appState.settingsAllVendors]] as const).map(([key, label, rows]) => ({
    key, label, fieldLabel: `${label}名稱`,
    items: (parent: { id: string }) => rows.filter((row) => row.tradeTypeId === parent.id).map((row) => ({ id: row.id, value: row.name })),
  }));
  const results = searchMasterItems(appState.settingsTrades, groups, query);
  return <VStack gap={4}>
    {!isReadOnly && <AddNameSheet label="新增工種" fieldLabel="工種名稱" onSave={(name) => saveTradeSettings(name, 'trade')} />}
    <List hasDividers density="spacious">{results.map((result) => {
      const trade = result.parent;
      const detailGroups = groups.map((group) => ({
        ...group, items: group.items(trade),
        onAdd: (name: string) => saveTradeSettings(name, group.key, undefined, trade.id),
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
