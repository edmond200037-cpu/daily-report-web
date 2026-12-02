import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState, settingsState } from './state';
import { searchTradeManagement } from '../settings/trade-management';
import type { NamedMemory } from '../data/daily-repository';
import { NameForm, ManagedRows } from './react-settings';

export function TradeSettings({ query }: { query: string }) {
  const results = searchTradeManagement(appState.settingsTrades, appState.settingsAllTasks, query);
  const subgroup = (kind: 'tasks' | 'vendors', label: string, rows: NamedMemory[]) => <VStack gap={3} as="section" aria-label={label}>
    <Heading level={3}>{label}</Heading><Button label={`新增${label}`} size="lg" data-settings-action={kind === 'tasks' ? 'add-task' : 'add-vendor'} />
    {settingsState.adding && settingsState.editingKind === kind && <NameForm label={`${label}名稱`} />}
    <ManagedRows rows={rows} label={`${label}名稱`} kind={kind} />
  </VStack>;
  return <VStack gap={4}>
    <Button label="新增工種" size="lg" data-settings-action="add-trade" />
    {settingsState.adding && settingsState.editingKind === 'trade' && <NameForm label="工種名稱" />}
    <List hasDividers>{results.map(({ trade, matchingTasks, nameMatches }) => <ListItem key={trade.id} label={<VStack gap={3}>
      <Button label={`${trade.name}｜${appState.settingsAllTasks.filter((row) => row.tradeTypeId === trade.id).length} 工項 · ${appState.settingsAllVendors.filter((row) => row.tradeTypeId === trade.id).length} 廠商`} size="lg" variant="ghost" data-settings-action="toggle-trade-tasks" data-trade-type-id={trade.id} aria-expanded={settingsState.selectedTradeTypeId === trade.id} />
      {settingsState.selectedTradeTypeId === trade.id && <>
        {subgroup('tasks', '工項', query && !nameMatches ? matchingTasks : appState.settingsAllTasks.filter((row) => row.tradeTypeId === trade.id))}
        {subgroup('vendors', '廠商', appState.settingsAllVendors.filter((row) => row.tradeTypeId === trade.id))}
        {settingsState.editingKind === 'trade' && settingsState.editingId === trade.id ? <NameForm label="工種名稱" row={trade}><Button label="刪除工種" size="lg" variant="destructive" data-settings-action="delete-trade" data-trade-type-id={trade.id} /></NameForm> : <Button label="編輯工種名稱" size="lg" data-settings-action="edit-trade" data-trade-type-id={trade.id} />}
      </>}
    </VStack>} />)}</List>
    {!results.length && <Text>找不到符合的工種或工項。</Text>}
  </VStack>;
}
