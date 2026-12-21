import { useRef, useState } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { SharedSiteDetails, siteRoleLabel } from '../account/shared-site-details';
import { handleAccountClick, handleAccountSubmit, runAuthAction } from '../account/account-controller';
import type { AccountPageState } from '../account/account-view';
import type { ConflictReview } from '../sync/conflict-review';
import { app, appState } from './state';
import { SettingsFrame, DebugPanel, preStyle } from './react-settings';
const action = (label: string, name: string, data: Record<string, string> = {}, disabled = false) => <Button label={label} size="lg" data-account-action={name} isDisabled={disabled || appState.accountActionBusy} {...data} />;
// 收合列預設只有一行字高，撐到觸控下限。
const trigger = (label: string) => <Text weight="semibold" style={{ display: 'flex', alignItems: 'center', minHeight: 'var(--spacing-12)' }}>{label}</Text>;
// 每次操作後帳號資料會重新載入、整塊重掛；開合狀態放在元件外才不會自己收起來。
const openSections = new Set<string>();
function Section({ name, children }: { name: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(() => openSections.has(name));
  return <Collapsible trigger={trigger(name)} isOpen={open} onOpenChange={(next) => { if (next) openSections.add(name); else openSections.delete(name); setOpen(next); }}>{children}</Collapsible>;
}
function AccountForm({ kind }: { kind: 'create-site' | 'request-join' }) {
  const [value, setValue] = useState('');
  const create = kind === 'create-site';
  return <form data-account-form={kind} onReset={() => setValue('')}><VStack gap={3}><Heading level={3}>{create ? '建立新工地' : '用加入碼申請加入'}</Heading><TextInput label={create ? '工地名稱' : '加入碼'} htmlName={create ? 'name' : 'joinCode'} size="lg" value={value} onChange={setValue} isRequired isDisabled={appState.accountActionBusy} /><Button label={create ? '建立並成為管理員' : '送出申請'} size="lg" type="submit" isDisabled={appState.accountActionBusy} /></VStack></form>;
}
// BottomSheet portals live outside the legacy event root. Forward only those events.
const sheetEvents = {
  onClick: (event: React.MouseEvent<HTMLElement>) => { if (!app.contains(event.target as Node)) void handleAccountClick(event.nativeEvent); },
  onSubmit: (event: React.FormEvent<HTMLElement>) => { if (!app.contains(event.target as Node)) { event.preventDefault(); void handleAccountSubmit(event.nativeEvent); } },
};
export function SharedSiteContent({ state }: { state: AccountPageState }) {
  const [siteId, setSiteId] = useState<string | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [tab, setTab] = useState('join');
  const joinTrigger = useRef<HTMLButtonElement>(null);
  const siteTrigger = useRef<HTMLButtonElement>(null);
  if (!state.auth.enabled) return <Text>目前使用本機模式。資料只存在這台裝置。啟用雲端服務後，才可登入與跨裝置共用工地。</Text>;
  if (!state.auth.user) return <VStack gap={3}><Text>登入後才能使用共用工地。每位成員使用自己的帳號；登入成功後仍需建立工地或經管理員核准加入。</Text><Button label="使用 Google 登入" size="lg" isDisabled={appState.accountActionBusy} onClick={() => { void runAuthAction('sign-in'); }} /></VStack>;
  const user = state.auth.user;
  const active = state.sites.find((site) => site.id === state.activeSiteId);
  const selected = state.sites.find((site) => site.id === siteId);
  return <VStack gap={4} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <Heading level={2}>目前工地</Heading>
    <Text>{active ? `${active.name} · ${siteRoleLabel(active.role)} · 目前使用` : '尚未選擇共用工地'}</Text>
    <Heading level={2}>我的工地</Heading>
    <List hasDividers>{state.sites.map((site) => <ListItem key={site.id}
      label={<Text style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{site.name}</Text>}
      description={<VStack gap={2}>
        <Text style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{siteRoleLabel(site.role)}{site.id === state.activeSiteId ? ' · 使用中' : ''}{site.role === 'owner' ? ` · 待審核 ${state.requests.filter((row) => row.siteId === site.id).length} 筆` : ''}</Text>
        <HStack gap={2}>
          <Button label={site.role === 'owner' ? '管理 ›' : '詳情 ›'} aria-label={`${site.role === 'owner' ? '管理' : '詳情'} ${site.name}`} size="lg" onClick={(event) => { siteTrigger.current = event.currentTarget; setSiteId(site.id); }} />
          {(state.sites.length > 1 || !active) && action(site.id === state.activeSiteId ? '使用中' : '切換', 'select-site', { 'data-site-id': site.id }, site.id === state.activeSiteId)}
        </HStack>
      </VStack>} />)}</List>
    {!state.sites.length ? <><Text>目前還沒有可使用的工地。</Text><AccountForm kind="request-join" /><AccountForm kind="create-site" /></> : <Button label="+ 加入或建立工地" size="lg" ref={joinTrigger} onClick={() => { setTab('join'); setJoinOpen(true); }} />}
    <Text>登入帳號：{user.email ?? user.id}</Text><Button label="登出" size="lg" isDisabled={appState.accountActionBusy} onClick={() => { void runAuthAction('sign-out'); }} />
    <Button label="查看同步狀態" href="#settings/debug" size="lg" />
    <BottomSheet label={selected?.name ?? '工地詳細資料'} isOpen={Boolean(selected)} onOpenChange={(open) => { if (!open) setSiteId(null); }} finalFocusRef={siteTrigger} height="capped" padding={4}>
      <VStack gap={4} {...sheetEvents}>{selected && <SharedSiteDetails state={state} site={selected} />}</VStack>
    </BottomSheet>
    <BottomSheet label="加入或建立工地" isOpen={joinOpen} onOpenChange={setJoinOpen} finalFocusRef={joinTrigger} purpose="form" height="hug" padding={4}>
      {joinOpen && <VStack gap={4} {...sheetEvents}>
        <TabList aria-label="加入或建立工地" size="lg" layout="fill" value={tab} onChange={setTab}><Tab label="加入" value="join" /><Tab label="建立" value="create" /></TabList>
        <AccountForm key={tab} kind={tab === 'join' ? 'request-join' : 'create-site'} />
        {state.feedback && <Text role="status">{state.feedback}</Text>}
        {state.error && <Text role="alert">{state.error}</Text>}
      </VStack>}
    </BottomSheet>
  </VStack>;
}
function ConflictChoice({ path, cloudExists = true, label = '採用' }: { path: string; cloudExists?: boolean; label?: string }) {
  const [value, setValue] = useState(cloudExists ? 'cloud' : 'local');
  return <><Selector label={label} size="lg" value={value} onChange={(next) => setValue(next ?? 'cloud')} options={[{ value: 'cloud', label: '雲端', isDisabled: !cloudExists }, { value: 'local', label: '本機' }]} /><input type="hidden" data-conflict-choice={path} value={value} /></>;
}
// 衝突用白話描述：陣列項目顯示名稱，欄位顯示中文，不露出識別碼與 JSON。
const FIELD_LABELS: Record<string, string> = { siteNameSnapshot: '工地名稱', tradeSections: '工種', tradeNameSnapshot: '工種名稱', vendorNameSnapshot: '廠商', workerCount: '人數', noWorkerCount: '不計人數', safetyCardHolders: '職安卡人數', workItems: '工項', materialEntries: '進料', standaloneMaterialEntries: '進料', contacts: '聯絡事項', specialItems: '特殊事項', safetyCards: '職安卡', note: '備註', content: '內容', quantity: '數量', unit: '單位', itemName: '品名', specification: '規格', supplierNameSnapshot: '供應商', materialTypeSnapshot: '材料類型', locationTextSnapshot: '位置', taskTextSnapshot: '工程內容', buildingRaw: '棟別', startFloorRaw: '起始樓層', endFloorRaw: '結束樓層', safetyCard: '職安卡', points: '水位井', logs: '水位紀錄', payload: '內容', name: '名稱' };
const plain = (value: unknown): string => {
  if (value === undefined) return '（沒有）';
  if (value === null || value === '') return '（空白）';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value !== 'object') return String(value);
  const row = value as Record<string, unknown>;
  return String(row.name || row.tradeNameSnapshot || row.taskTextSnapshot || row.itemName || row.content || row.title || '一筆資料');
};
function describePath(review: ConflictReview, path: string): string {
  let nodes: unknown[] = [review.local, review.cloud];
  const parts: string[] = [];
  for (const segment of path.split('/').filter(Boolean)) {
    const inList = nodes.some(Array.isArray);
    nodes = nodes.map((node) => Array.isArray(node) ? node.find((row) => (row as { id?: string })?.id === segment) : (node as Record<string, unknown> | undefined)?.[segment]);
    const label = inList ? plain(nodes[0] ?? nodes[1]) : FIELD_LABELS[segment];
    if (label) parts.push(label);
  }
  return parts.join(' › ') || '內容';
}
const NOISE = /\/(id|createdAt|updatedAt|sortOrder|status|normalized_name|usage_count|finalized_usage_count)$/;
function ConflictContent({ review }: { review: ConflictReview }) {
  const memory = review.entity === 'memory-entry';
  const cloudExists = !memory || typeof review.cloud.id === 'string';
  const visible = review.diffs.filter((diff) => !NOISE.test(diff.path));
  const shown = visible.length ? visible : review.diffs;
  const choose = (label: string, side: 'local' | 'cloud', disabled = false) => action(label, 'resolve-conflict', { 'data-conflict-id': review.id, 'data-choose': side }, disabled);
  return <form data-conflict-review={review.id}><VStack gap={3}>
    <Text weight="semibold">{review.reportDate || (review.kind === 'water' ? '水位' : '工地記憶')}</Text>
    {memory
      // 記憶整筆二選一，只需要看兩邊的名稱。
      ? <VStack gap={1}><Text>手機：{plain(review.local.payload ?? review.local)}</Text><Text>雲端：{!cloudExists ? '（沒有）' : review.cloud.deleted ? '（已刪除）' : plain(review.cloud.payload ?? review.cloud)}</Text></VStack>
      : shown.slice(0, 3).map((diff) => <VStack gap={1} key={diff.path}><Text type="supporting">{describePath(review, diff.path)}</Text><Text>手機：{plain(diff.local)}</Text><Text>雲端：{plain(diff.cloud)}</Text></VStack>)}
    {!memory && shown.length > 3 && <Text type="supporting">還有 {shown.length - 3} 處不同</Text>}
    {choose('留手機的', 'local')}{choose('留雲端的', 'cloud', !cloudExists)}
    {!memory && shown.length > 1 && <Collapsible trigger={trigger('一項一項選')} defaultIsOpen={false}><VStack gap={3}>
      {review.diffs.map((diff) => <ConflictChoice key={diff.path} path={diff.path} label={describePath(review, diff.path)} />)}
      {action('照我選的送出', 'resolve-conflict', { 'data-conflict-id': review.id })}
    </VStack></Collapsible>}
  </VStack></form>;
}
function ImportConflict({ entry }: { entry: NonNullable<AccountPageState['importPreview']>['conflict'][number] }) {
  const [checked, setChecked] = useState(false);
  return <CheckboxInput label={`${entry.kind}：${String(entry.payload.name ?? entry.payload.value ?? entry.payload.text ?? entry.normalized_name)}`} value={checked} onChange={setChecked} isDisabled={entry.base_revision === undefined} data-memory-import-conflict="" ref={(node) => { if (node) node.value = entry.id; }} />;
}
export function SyncDiagnosticsContent({ state }: { state: AccountPageState }) {
  if (!state.auth.enabled) return <Text>目前使用本機模式；雲端同步未啟用，仍可查看本機偵錯資訊。</Text>;
  if (!state.auth.user) return <Button label="前往共用工地登入，登入後才能診斷同步" href="#settings/account" size="lg" />;
  const active = state.sites.find((site) => site.id === state.activeSiteId);
  if (!active) return <Button label="請先選擇要診斷的工地" href="#settings/account" size="lg" />;
  const operations = state.operations ?? [];
  const kindLabel = (entity: string) => entity.startsWith('daily') ? '施工日報' : entity.startsWith('water') ? '水位' : '工地記憶';
  const statusLabel = { pending: '待同步', sending: '同步中', failed: '等待重試', blocked: '已停止重試', conflict: '需要處理衝突' };
  const error = (row: typeof operations[number]) => row.lastErrorCode === '23505' ? '雲端已有同名記憶；立即同步會接管雲端版本。' : row.lastErrorCode === '23503' ? '子項目正在等待父層工種完成；請重試已停止的項目。' : [row.lastErrorCode, row.lastError, row.lastErrorHint].filter(Boolean).join('｜');
  const summary = (row: typeof operations[number]) => {
    const payload = row.payload as { reportDate?: string; date?: string; changes?: { collection: string; field?: string }[] };
    return [payload.reportDate || payload.date ? `日報日期 ${payload.reportDate ?? payload.date}` : '', ...(payload.changes ?? []).map((change) => change.field ? `${change.collection}.${change.field}` : change.collection)].filter(Boolean).join('｜');
  };
  const busyImport = operations.some((row) => row.entity === 'memory' || row.entity === 'memory-entry' && ['pending', 'sending', 'blocked'].includes(row.status));
  const preview = state.importPreview;
  const reviews = state.conflicts ?? [];
  const viewer = active.role === 'viewer';
  const conflicts = Math.max(reviews.length, operations.filter((row) => row.status === 'conflict').length);
  // 舊版整份記憶快照不能重送，交給進階區的管理員匯入流程。
  const blocked = operations.filter((row) => row.status === 'blocked' && row.entity !== 'memory').length;
  const waiting = operations.filter((row) => row.status !== 'conflict' && !(row.status === 'blocked' && row.entity !== 'memory')).length;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const main = (label: string, name: string, disabled = false) => <Button label={label} size="lg" variant="primary" data-account-action={name} isDisabled={disabled || appState.accountActionBusy} />;
  const status = state.operationsStatus === 'loading' ? { title: '檢查中…', note: '', button: null }
    : state.operationsStatus === 'error' ? { title: '讀不到待上傳清單', note: '資料沒有被刪除。', button: main('重新讀取', 'retry-load-account') }
    : conflicts ? { title: `有 ${conflicts} 個地方要你選`, note: '選好之前，兩個版本都還在。', button: reviews.length ? null : main('看哪裡不一樣', 'load-conflict-reviews') }
    : blocked ? { title: `有 ${blocked} 筆傳不上去`, note: viewer ? '你是檢視者，沒有上傳權限。' : '資料還在手機裡。', button: viewer ? main('放棄這些修改', 'discard-blocked', state.syncing) : main('再試一次', 'retry-blocked', state.syncing) }
    : waiting ? { title: `有 ${waiting} 筆還沒上傳`, note: offline ? '目前沒網路。資料在手機裡，連上網路會自動上傳。' : '資料在手機裡，不會不見。', button: offline ? null : main(state.syncing ? '上傳中…' : '現在上傳', 'sync-now', state.syncing) }
    : { title: '✓ 都上傳好了', note: offline ? '目前沒網路。' : '不用做任何事。', button: null };
  return <VStack gap={5}>
    <VStack gap={2}><Text type="supporting">{active.name}</Text><Heading level={2}>{status.title}</Heading>{status.note && <Text>{status.note}</Text>}</VStack>
    {status.button}
    {reviews[0] && <ConflictContent key={reviews[0].id} review={reviews[0]} />}
    {!conflicts && !blocked && !waiting && action(state.syncing ? '同步中…' : '抓最新資料', 'sync-now', {}, state.syncing || offline)}
    <Section name="還是怪怪的？"><VStack gap={3}>
      <Text>把這個工地換成雲端版本。手機原本的資料會先備份。</Text>
      {action('備份並重抓雲端資料', 'reset-from-cloud', {}, state.syncing)}
      {blocked > 0 && !viewer && action('放棄傳不上去的修改', 'discard-blocked', {}, state.syncing)}
    </VStack></Section>
    <Section name="進階"><VStack gap={4}>
      {(conflicts > 0 || blocked > 0 || waiting > 0) && action('立即同步', 'sync-now', {}, state.syncing || offline)}
      {!!operations.length && <><Heading level={3}>待同步項目（{operations.length}）</Heading><List hasDividers>{operations.map((row) => <ListItem key={row.id} label={`${kindLabel(row.entity)}｜${statusLabel[row.status]}`} description={<Text>{summary(row)}｜建立 {new Date(row.createdAt).toLocaleString('zh-TW')}｜{row.attempts} 次嘗試｜{error(row)}</Text>} />)}</List></>}
      {operations.some((row) => row.status === 'blocked' && ['PGRST202', '42883'].includes(row.lastErrorCode ?? '')) && action('檢查並安全重試', 'retry-missing-rpc')}
      {action('下載處理前備份', 'export-conflict-backups')}
      <Heading level={3}>修復舊同步項目</Heading><Text>先預覽，再下載備份，最後確認執行。</Text>
      {action('預覽同步修復', 'preview-sync-recovery')}{action('下載修復前備份', 'export-sync-recovery-backup', {}, !state.recoveryPreview)}
      {state.recoveryPreview && (state.recoveryPreview.targetOperationIds.length
        ? <><pre style={preStyle}>{JSON.stringify(state.recoveryPreview, null, 2)}</pre>{action('確認執行同步修復', 'apply-sync-recovery')}</>
        : <Text role="status">沒有需要修復的舊同步項目。</Text>)}
      {active.role === 'owner' && <>
        <Heading level={3}>匯入舊本機記憶</Heading><Text>先比對本機記憶與目前工地；原始資料與既有雲端快照保留。</Text>{action('預覽匯入', 'preview-memory-import', {}, busyImport)}
        {operations.some((row) => row.entity === 'memory') && action('預覽舊版待送快照', 'preview-legacy-memory-import')}
        {busyImport && <Text>請先完成同步修復或目前的記憶匯入，避免重複排入。</Text>}
        {preview && <><Text>新增 {preview.add.length} 筆、相同 {preview.duplicate.length} 筆、衝突 {preview.conflict.length} 筆。</Text><List hasDividers>{preview.add.map((entry) => <ListItem key={entry.id} label={`${entry.kind}：${String(entry.payload.name ?? entry.payload.value ?? entry.payload.text ?? entry.normalized_name)}`} />)}</List><Text>衝突預設略過，可逐筆採用本機內容。</Text>{preview.conflict.map((entry) => <ImportConflict key={entry.id} entry={entry} />)}{action('確認匯入所選項', 'confirm-memory-import')}</>}
      </>}
      <Button label="切換或管理工地" href="#settings/account" size="lg" />
    </VStack></Section>
  </VStack>;
}
export function AccountRoute() {
  const debug = appState.renderedRoute?.page === 'debug';
  const state: AccountPageState = { view: debug ? 'debug' : 'account', syncing: appState.syncInFlight, auth: appState.accountAuth, sites: appState.accountSites, activeSiteId: appState.accountActiveSiteId, pendingCount: appState.accountPendingCount, requests: appState.accountRequests, members: appState.accountMembers, people: appState.accountPeople, sitePendingCounts: appState.accountSitePendingCounts, feedback: appState.accountFeedback, error: appState.accountError, diagnostics: appState.accountSyncDiagnostics, operations: appState.accountSyncOperations, operationsStatus: appState.accountQueueStatus, conflicts: appState.accountConflictReviews, importPreview: appState.memoryImportSiteId === appState.accountActiveSiteId ? appState.memoryImportPreview : null, recoveryPreview: appState.syncRecoverySiteId === appState.accountActiveSiteId ? appState.syncRecoveryPreview : null };
  return <SettingsFrame title={debug ? '同步' : '共用工地'}>
    {state.feedback && <Text role="status">{state.feedback}</Text>}{(state.error || appState.accountLoadError) && <Text role="alert">{[state.error, appState.accountLoadError].filter(Boolean).join('；')}</Text>}
    {!appState.accountLoadCoreReady ? <Text role="status">正在載入共用工地…目前階段：{appState.accountLoadStage ?? '準備中'}。超過 15 秒將顯示錯誤與重試。</Text> : debug ? <SyncDiagnosticsContent state={state} /> : <SharedSiteContent key={state.auth.user?.id} state={state} />}
    {appState.accountLoadExtrasPending && <Text role="status">工地已可使用，成員與同步診斷仍在載入…</Text>}
    {debug
      ? <Section name="除錯資訊"><VStack gap={3}>{action('重新讀取', 'retry-load-account')}<DebugPanel /></VStack></Section>
      : action('重新讀取', 'retry-load-account')}
  </SettingsFrame>;
}
