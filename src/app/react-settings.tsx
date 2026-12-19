import { TradeSettings } from './react-settings-trades';
import { MaterialsSettings } from './react-settings-materials';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import { DEFAULT_HOME_VISIBILITY, loadHomeVisibility, saveHomeVisibility, type HomeVisibility } from '../today/home-visibility';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState, settingsState, memoryReviewState } from './state';
import { notifyReact } from './react-store';
import { sectionLabels, memoryCandidateLabels, floorRangeText, debugSnapshot } from '../settings/views/settings-view';
import { groupMemoryCandidates, confirmationSelection, rejectionSelection, memoryCandidateImpact } from '../settings/memory-review';
import { APP_VERSION } from '../version';
import { MasterAddPopup } from './react-master-detail-sheet';
import { normalizeSearch, preStyle } from './shell';
import { isReadOnlySite } from './sync-runtime';
import { ReadOnlyNotice } from './react-read-only';
import { saveTradeSettings, saveMaterialTypeSettings } from '../settings/settings-actions';

export { preStyle } from './shell';
export function SettingsFrame({ title, children, home = false, showReadOnlyNotice = false, backTo = 'settings' }: { title: string; children: ReactNode; home?: boolean; showReadOnlyNotice?: boolean; backTo?: 'settings' | 'today' }) {
  return <VStack as="main" padding={4} gap={4} inert={appState.workspaceSwitching || appState.dateSwitching}>
    <Heading level={1}>{title}</Heading>
    {showReadOnlyNotice && <ReadOnlyNotice />}
    {!home && <Button size="lg" label={backTo === 'today' ? '返回今日' : '返回設定'} href={backTo === 'today' ? '#today' : '#settings'} />}
    {children}
  </VStack>;
}
const homeVisibilityItems: Array<[keyof HomeVisibility, string]> = [['daily', '施工日報'], ['safetyCard', '職安卡'], ['water', '水位'], ['finalize', '定稿複製']];
function HomeVisibilitySettings() {
  const [value, setValue] = useState<HomeVisibility>(DEFAULT_HOME_VISIBILITY);
  useEffect(() => { let alive = true; void loadHomeVisibility().then((next) => { if (alive) setValue(next); }); return () => { alive = false; }; }, []);
  const toggle = (key: keyof HomeVisibility, on: boolean) => { const next = { ...value, [key]: on }; setValue(next); void saveHomeVisibility(next); };
  return <VStack gap={2} data-settings-home-visibility="true">
    {homeVisibilityItems.map(([key, label]) => {
      const locked = !value.daily && (key === 'safetyCard' || key === 'finalize');
      return <VStack key={key} gap={1}>
        <ToggleButton label={label} size="lg" isPressed={value[key] && !locked} isDisabled={locked} onPressedChange={(on) => toggle(key, on)} />
        {locked && <Text>需先開啟施工日報</Text>}
      </VStack>;
    })}
  </VStack>;
}
export function SettingsHome() {
  const site = appState.accountSites.find((row) => row.id === appState.accountActiveSiteId);
  return <SettingsFrame title="設定" home showReadOnlyNotice>
    <List hasDividers><ListItem label={site?.name ?? '本機模式'} description={appState.accountAuth.user ? `待同步 ${appState.accountPendingCount} 筆` : '登入後可共用工地'} href="#settings/account" />
      <ListItem label={`記憶審核（${appState.memoryCandidates.length} 筆待處理）`} href="#settings/memory" /></List>
    <Heading level={2}>首頁顯示</Heading>
    <HomeVisibilitySettings />
    <Heading level={2}>主檔</Heading>
    <List hasDividers>{sectionLabels.map(([key, label]) => <ListItem key={key} label={label} href={`#settings/daily/${key}`} />)}<ListItem label="水位井位" href="#settings/water" /></List>
    <Heading level={2}>資料與協作</Heading>
    <List hasDividers>{[['data', '備份與還原'], ['account', '多人共編'], ['debug', '同步診斷']].map(([key, label]) => <ListItem key={key} label={label} href={`#settings/${key}`} />)}</List>
    <Text>版本 {APP_VERSION}</Text>
  </SettingsFrame>;
}
type NameRow = { id: string; name: string; buildingRaw?: string; startFloorRaw?: string; endFloorRaw?: string };
function NameForm({ label, row, children }: { label: string; row?: NameRow; children?: ReactNode }) {
  const [name, setName] = useState(row?.name ?? '');
  const [building, setBuilding] = useState(row?.buildingRaw ?? '');
  const [start, setStart] = useState(row?.startFloorRaw ?? '');
  const [end, setEnd] = useState(row?.endFloorRaw ?? '');
  return <form data-settings-form={row ? 'edit' : 'add'} onInput={() => { settingsState.dirty = true; }}>
    <VStack gap={3}>
      {settingsState.activeSection === 'locations' && <><TextInput label="棟" htmlName="building" size="lg" value={building} onChange={setBuilding} /><Text>這個位置在哪幾層？</Text><TextInput label="起始樓層" htmlName="startFloor" size="lg" value={start} onChange={setStart} /><TextInput label="結束樓層" htmlName="endFloor" size="lg" value={end} onChange={setEnd} /></>}
      <TextInput label={label} htmlName="name" size="lg" value={name} onChange={setName} hasAutoFocus isRequired />
      <Button label="儲存" size="lg" type="submit" variant="primary" />
      <Button label="取消" size="lg" data-settings-action="cancel" />{children}
    </VStack>
  </form>;
}
function DeleteMemory({ row, kind }: { row: NameRow; kind: string }) {
  return <Button size="lg" label="刪除" variant="destructive" data-settings-action="delete" data-settings-kind={kind} data-id={row.id} data-name={row.name} />;
}
function ManagedRows({ rows, kind, label }: { rows: NameRow[]; kind: string; label: string }) {
  return <List hasDividers>{rows.map((row) => <ListItem key={row.id} label={isReadOnlySite() ? row.name : settingsState.editingId === row.id ? <NameForm label={label} row={row}>
    {kind === 'templates' ? <Button label="刪除" size="lg" variant="destructive" data-settings-action="delete-template" data-id={row.id} data-name={row.name} /> : <DeleteMemory row={row} kind={kind} />}
  </NameForm> : <Button label={row.name} size="lg" variant="ghost" data-settings-action={kind === 'tasks' ? 'edit-task' : kind === 'vendors' ? 'edit-vendor' : 'edit'} data-id={row.id} />}
  description={kind === 'locations' ? floorRangeText(row) : undefined} />)}</List>;
}
export function MasterSettings() {
  const [query, setQuery] = useState('');
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [openParentId, setOpenParentId] = useState<string | null>(null);
  const searchForm = useRef<HTMLFormElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const acting = useRef(false);
  const composing = useRef(false);
  const section = settingsState.activeSection;
  const canCreateParent = section === 'trade-tasks' || section === 'materials';
  const parentLabel = section === 'trade-tasks' ? '工種' : '材料類型';
  const searchLabel = `${isReadOnlySite() ? '搜尋' : '搜尋或新增'}${section === 'trade-tasks' ? '工種、工項或廠商' : '材料類型'}`;
  const parents = section === 'trade-tasks' ? appState.settingsTrades : appState.materialTypes;
  const keyword = normalizeSearch(query);
  const existingParent = canCreateParent && keyword ? parents.find((row) => normalizeSearch(row.name) === keyword) : undefined;
  const isNewParent = canCreateParent && !!keyword && !existingParent;
  const canAddParent = isSearchActive && isNewParent && !isReadOnlySite();
  const addParent = async () => {
    if (acting.current || composing.current || !isNewParent || isReadOnlySite()) return;
    searchInput.current = searchForm.current?.querySelector('input') ?? null;
    acting.current = true; setIsAdding(true); setAddError('');
    try {
      if (!await (section === 'trade-tasks' ? saveTradeSettings(query, 'trade') : saveMaterialTypeSettings(query))) return;
      setQuery('');
      const added = (section === 'trade-tasks' ? appState.settingsTrades : appState.materialTypes).find((row) => normalizeSearch(row.name) === keyword);
      if (added) setOpenParentId(added.id);
    } catch (cause) { setAddError(cause instanceof Error ? cause.message : '儲存失敗，請重試。'); }
    finally { acting.current = false; setIsAdding(false); }
  };
  const title = sectionLabels.find(([key]) => key === section)?.[1] ?? '主檔';
  const label = section === 'sites' ? '工地名稱' : section === 'locations' ? '位置' : '模板內容';
  const rows = section === 'templates' ? appState.settingsTemplates.map((row) => ({ id: row.id, name: row.text })) : appState.settingsRows;
  return <SettingsFrame title={title} showReadOnlyNotice>
    {canCreateParent ? <form ref={searchForm} onSubmit={(event) => { event.preventDefault(); void addParent(); }}
      onBlur={(event) => {
        // Hiding an in-flow button here would move the result before click.
        if (event.relatedTarget?.closest('li') && event.currentTarget.parentElement?.contains(event.relatedTarget)) return;
        if (!event.currentTarget.contains(event.relatedTarget)) setIsSearchActive(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && canAddParent && !composing.current && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault(); event.stopPropagation(); setIsSearchActive(false);
        }
      }}>
      <VStack data-master-input-container style={{ position: 'relative', minWidth: 0 }}>
        <TextInput label={searchLabel} placeholder={searchLabel} isLabelHidden
          size="lg" type="search" value={query} isReadOnly={isAdding} autoComplete="off"
          onChange={(text) => { setQuery(text); setIsSearchActive(true); }} onFocus={() => setIsSearchActive(true)}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) { if (event.key === 'Enter') event.preventDefault(); return; }
            if (event.key === 'Enter') { event.preventDefault(); void addParent(); }
          }} />
        {canAddParent && <MasterAddPopup label={`新增「${query}」為${parentLabel}`} isBusy={isAdding} onAdd={() => { void addParent(); }} />}
      </VStack>
      {existingParent && <Text role="status">已存在：{existingParent.name}</Text>}
      {addError && <Text role="alert">{addError}</Text>}
    </form> : <TextInput label={`搜尋${title}`} size="lg" type="search" value={query} onChange={setQuery} />}
    {section === 'trade-tasks' ? <TradeSettings query={query} openParentId={openParentId} finalFocusRef={searchInput} onParentClose={() => setOpenParentId(null)} /> : section === 'materials' ? <MaterialsSettings query={query} openParentId={openParentId} finalFocusRef={searchInput} onParentClose={() => setOpenParentId(null)} /> : <>
      {!isReadOnlySite() && <Button label={`新增${title}`} size="lg" data-settings-action="add" />}
      {!isReadOnlySite() && settingsState.adding && <NameForm label={label} />}
      <ManagedRows rows={rows.filter((row) => row.name.includes(query))} kind={section} label={label} />
      {!rows.length && <Text>尚無{title}。</Text>}
    </>}
  </SettingsFrame>;
}
export function MemoryReview() {
  const rows = appState.memoryCandidates;
  const groups = groupMemoryCandidates(rows);
  const keys = [...memoryReviewState.explicitKeys];
  const confirmation = confirmationSelection(keys, rows);
  const rejection = rejectionSelection(keys, rows);
  const effective = new Set(confirmation.keys);
  const select = (selectedKeys: typeof keys, checked: boolean) => { selectedKeys.forEach((key) => checked ? memoryReviewState.explicitKeys.add(key) : memoryReviewState.explicitKeys.delete(key)); notifyReact(); };
  const safeReject = rejection.keys.length > 0 && rows.filter((row) => rejection.keys.includes(row.key)).every((row) => !memoryCandidateImpact(appState.daily.report, row));
  return <SettingsFrame title="記憶審核" showReadOnlyNotice>
    <Text>待處理 {rows.length} 筆；累計 4 次有效套用後自動成為正式記憶。</Text>
    {memoryReviewState.feedback && <Text role={memoryReviewState.feedbackTone === 'error' ? 'alert' : 'status'}>{memoryReviewState.feedback}</Text>}
    {!rows.length ? <Text>目前沒有待審核的記憶。</Text> : !isReadOnlySite() && <CheckboxInput label="全選全部" value={rows.every((row) => memoryReviewState.explicitKeys.has(row.key))} onChange={(checked) => select(rows.map((row) => row.key), checked)} />}
    {groups.map((group) => <VStack key={group.kind} gap={3}>
      <Button label={`${memoryCandidateLabels[group.kind]}｜待處理 ${group.rows.length} 筆`} size="lg" data-memory-group-toggle={group.kind} aria-expanded={memoryReviewState.openKind === group.kind} />
      {memoryReviewState.openKind === group.kind && <>{!isReadOnlySite() && <CheckboxInput label="全選本區" value={group.rows.every((row) => memoryReviewState.explicitKeys.has(row.key))} onChange={(checked) => select(group.rows.map((row) => row.key), checked)} />}
        <List hasDividers>{group.rows.map((row) => <ListItem key={row.key} label={<VStack gap={2}>
          {!isReadOnlySite() && <CheckboxInput label={`選取${row.name}`} value={effective.has(row.key)} onChange={(checked) => select([row.key], checked)} />}
          <Button label={`${row.name}｜${Math.min(row.usageCount, 4)}/4`} size="lg" data-memory-detail-toggle={row.key} aria-expanded={memoryReviewState.expandedKeys.has(row.key)} />
          {memoryReviewState.expandedKeys.has(row.key) && <><Text>所屬資料：{row.parentName || '無'}；最近使用：{row.lastUsedAt || '尚無日期'}；目前草稿影響：{memoryCandidateImpact(appState.daily.report, row)} 筆</Text>{!isReadOnlySite() && <Button label="駁回此候選" size="lg" variant="destructive" data-memory-reject={row.key} />}</>}
        </VStack>} />)}</List></>}
    </VStack>)}
    {!isReadOnlySite() && !!keys.length && <VStack gap={3} as="aside" aria-label="批次操作"><Text>已選 {keys.length} 筆；確認另包含 {confirmation.addedParentCount} 筆必要資料，駁回另包含 {rejection.addedChildCount} 筆關聯候選。</Text>{!safeReject && <Text>含有草稿影響，請展開後逐筆駁回。</Text>}<Button label={`確認 ${confirmation.keys.length} 筆`} size="lg" data-memory-confirm /><Button label={`駁回 ${rejection.keys.length} 筆`} variant="destructive" size="lg" isDisabled={!safeReject} data-memory-reject-selected /></VStack>}
  </SettingsFrame>;
}
export function BackupSettings() {
  const file = useRef<HTMLInputElement>(null);
  return <SettingsFrame title="記憶備份與還原" showReadOnlyNotice><Text>只包含可重用主檔；不包含日報草稿、定稿日報或水位資料。匯入採合併去重。</Text><Button label="下載記憶備份" size="lg" data-settings-action="export-memory-backup" />{!isReadOnlySite() && <><Button label="匯入記憶備份" size="lg" onClick={() => file.current?.click()} /><input ref={file} hidden type="file" accept="application/json,.json" data-memory-backup-import="true" /></>}{appState.memoryBackupFeedback && <Text role="status">{appState.memoryBackupFeedback}</Text>}</SettingsFrame>;
}
export function DebugPanel() {
  return <VStack gap={3} as="section" aria-label="偵錯資訊"><Heading level={2}>偵錯資訊</Heading><Text>僅包含狀態與安全錯誤碼，不包含登入憑證、加入碼或日報內容。</Text><pre data-debug-output style={preStyle}>{JSON.stringify({ ...debugSnapshot(), stores: appState.settingsDebug }, null, 2)}</pre><Button label="複製偵錯資訊" size="lg" data-settings-action="copy-debug" /><Button label="清除偵錯紀錄" size="lg" data-settings-action="clear-debug" /></VStack>;
}
