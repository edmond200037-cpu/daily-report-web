import { TradeSettings } from './react-settings-trades';
import { MaterialsSettings } from './react-settings-materials';
import { useEffect, useRef, useState, type ReactNode, type SVGProps } from 'react';
import { Switch } from '@astryxdesign/core/Switch';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Icon } from '@astryxdesign/core/Icon';
import type { SettingsHomeCounts } from './settings-home-counts';
import { effectiveHomeVisibility, loadHomeVisibility, saveHomeVisibility, type HomeVisibility } from '../today/home-visibility';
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
export function SettingsFrame({ title, children, showReadOnlyNotice = false }: { title: string; children: ReactNode; showReadOnlyNotice?: boolean }) {
  return <VStack as="main" padding={4} gap={4} inert={appState.workspaceSwitching || appState.dateSwitching}>
    <Heading level={1}>{title}</Heading>
    {showReadOnlyNotice && <ReadOnlyNotice />}
    {children}
  </VStack>;
}
const homeVisibilityItems: Array<[keyof HomeVisibility, string]> = [['daily', '施工日報'], ['safetyCard', '職安卡'], ['water', '水位'], ['finalize', '定稿複製']];
export function HomeVisibilitySettings() {
  const [value, setValue] = useState<HomeVisibility | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { let alive = true; void loadHomeVisibility().then((next) => { if (alive) setValue(next); }).catch(() => { if (alive) setError('無法讀取首頁顯示設定，請重新載入。'); }); return () => { alive = false; }; }, []);
  const toggle = (key: keyof HomeVisibility, on: boolean) => {
    if (!value) return;
    const next = { ...value, [key]: on };
    setValue(next); setError('');
    void saveHomeVisibility(next).catch(() => { setValue(value); setError('儲存失敗，請重試。'); });
  };
  const shown = value && effectiveHomeVisibility(value);
  return <SettingsFrame title="首頁顯示">
    <Text color="secondary">選「今日待辦」要出現哪幾項。</Text>
    {error && <Text role="alert">{error}</Text>}
    <VStack gap={0} data-settings-home-visibility="true">
      {homeVisibilityItems.map(([key, label]) => {
        const locked = !!value && !value.daily && (key === 'safetyCard' || key === 'finalize');
        const on = !!shown?.[key];
        return <VStack key={key} style={{ borderBlockEnd: rule }}>
          {/* 整列包成 label：點任何位置都只觸發開關一次。 */}
          <HStack as="label" gap={3} align="center" paddingBlock={3} data-home-visibility-row={key}>
            <Text id={`home-visibility-${key}`} style={{ flex: 1 }}>{label}</Text>
            <Text color="secondary">{on ? '顯示' : '隱藏'}</Text>
            <Switch label={label} isLabelHidden value={on} isDisabled={!value || locked} aria-labelledby={`home-visibility-${key}`} aria-describedby={locked ? `home-visibility-${key}-locked` : undefined} onChange={(next) => toggle(key, next)} />
          </HStack>
          {locked && <Text id={`home-visibility-${key}-locked`} type="supporting" color="secondary">需先開啟施工日報</Text>}
        </VStack>;
      })}
    </VStack>
  </SettingsFrame>;
}
const rule = 'thin solid var(--color-border)';
type Glyph = (props: SVGProps<SVGSVGElement>) => ReactNode;
const glyph = (path: ReactNode): Glyph => (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...props}>{path}</svg>;
const gridCells: Array<{ key: keyof SettingsHomeCounts; name: string; unit: string; href: string; icon: Glyph }> = [
  { key: 'trades', name: '工種・廠商', unit: '工種', href: '#settings/daily/trade-tasks', icon: glyph(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5a6.5 6.5 0 0 1 3.5 5.5" /></>) },
  { key: 'locations', name: '位置', unit: '個', href: '#settings/daily/locations', icon: glyph(<><path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>) },
  { key: 'materials', name: '材料', unit: '類', href: '#settings/daily/materials', icon: glyph(<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9" />) },
  { key: 'templates', name: '特殊事項', unit: '則', href: '#settings/daily/templates', icon: glyph(<path d="M5 3h10l4 4v14H5zM15 3v4h4M8 12h8M8 16h6" />) },
  { key: 'water', name: '水位井位', unit: '井', href: '#settings/water', icon: glyph(<path d="M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3z" />) },
  { key: 'sites', name: '工地名稱', unit: '個', href: '#settings/daily/sites', icon: glyph(<path d="M4 21V5l8-2v18M12 9h8v12M2 21h20M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2" />) },
];
const occasionalLinks: Array<{ name: string; href: string; icon: Glyph }> = [
  { name: '共用工地', href: '#settings/account', icon: glyph(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>) },
  { name: '同步', href: '#settings/debug', icon: glyph(<path d="M4 11a8 8 0 0 1 14-4.5L20 8M20 4v4h-4M20 13a8 8 0 0 1-14 4.5L4 16M4 20v-4h4" />) },
  { name: '備份', href: '#settings/data', icon: glyph(<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4 16v4h16v-4" />) },
  { name: '首頁顯示', href: '#settings/home', icon: glyph(<path d="M3 11 12 4l9 7M5 10v10h14V10" />) },
];
export function SettingsHome({ counts }: { counts?: SettingsHomeCounts }) {
  const site = appState.accountSites.find((row) => row.id === appState.accountActiveSiteId);
  const candidates = appState.memoryCandidates.length;
  const pending = appState.accountPendingCount;
  return <SettingsFrame title="設定" showReadOnlyNotice>
    {candidates > 0 && <Link href="#settings/memory" color="inherit" display="block" style={{ display: 'block', border: 'thin solid var(--color-accent)', borderRadius: 'var(--radius-element)', background: 'var(--color-accent-muted)' }}>
      <HStack gap={3} align="center" paddingBlock={3} paddingInline={3}>
        <Text aria-hidden style={{ color: 'var(--color-accent)' }}>●</Text><Text style={{ flex: 1 }}>{candidates} 筆新詞等你確認</Text><Text aria-hidden>›</Text>
      </HStack>
    </Link>}
    <Grid columns={2} gap={0} data-settings-grid="true" style={{ borderBlockStart: rule }}>
      {gridCells.map((cell, index) => {
        const amount = `${counts?.[cell.key] ?? '—'} ${cell.unit}`;
        return <Link key={cell.key} href={cell.href} label={`${cell.name}，${amount}`} color="inherit" display="block" style={{ display: 'block', minWidth: 0, borderBlockEnd: rule, borderInlineEnd: index % 2 ? undefined : rule }}>
          <VStack gap={1} paddingBlock={3} paddingInline={3}>
            <Icon icon={cell.icon} size="lg" style={{ color: cell.key === 'water' ? 'var(--color-info)' : 'var(--color-accent)' }} />
            <Text weight="semibold">{cell.name}</Text>
            <Text type="supporting" color="secondary">{amount}</Text>
          </VStack>
        </Link>;
      })}
    </Grid>
    <VStack gap={1}>
      <Heading level={4} accessibilityLevel={2}>偶爾才用</Heading>
      <Grid columns={4} gap={2}>
        {occasionalLinks.map((link) => <Link key={link.href} href={link.href} color="inherit" display="block" style={{ display: 'block', minWidth: 0, borderRadius: 'var(--radius-element)', background: 'var(--color-background-muted)' }}>
          <VStack gap={1} align="center" paddingBlock={2}>
            <Icon icon={link.icon} size="lg" color="secondary" />
            <Text type="supporting">{link.name}</Text>
          </VStack>
        </Link>)}
      </Grid>
    </VStack>
    <VStack gap={0}>
      <HStack gap={1} justify="between" align="start" wrap="wrap" data-settings-status="true">
        <Text type="supporting" style={{ flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>{site?.name ?? '本機模式'}</Text>
        <Text type="supporting" style={{ flexShrink: 0 }}>待同步 {pending} 筆{pending > 0 && '（未同步）'}</Text>
      </HStack>
      {!appState.accountAuth.user && <Text type="supporting" color="secondary">登入後可共用工地</Text>}
      <Text type="supporting" color="secondary">版本 {APP_VERSION}</Text>
    </VStack>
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
