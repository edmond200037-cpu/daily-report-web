import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { DateInput } from '@astryxdesign/core/DateInput';
import type { SearchSource, SearchableItem } from '@astryxdesign/core/Typeahead';
import { SuggestInput } from './react-suggest-input';
import { Selector } from '@astryxdesign/core/Selector';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { appState } from './state';
import { useAppVersion } from './react-store';
import { activeDailyEditorDialog, addDueContact, automaticDateNotice, canAddDueContacts, readDueCandidates, switchDailyDate } from './workspace-events';
import { pendingDue, type DueItem } from '../daily/carry-forward';
import { showEntrySaveError } from '../daily/views/daily-entry';
import { selectSharedSiteFromWorkspace } from '../account/account-controller';
import { selectDailySite } from '../daily/views/daily-entry';
import { focusTrade, copyDaily, finalizeDaily } from '../daily/views/daily-events';
import { isReadOnlySite } from './sync-runtime';
import { ReadOnlyNotice } from './react-read-only';
import { formatDailyReport } from '../daily/daily-formatter';
import { validateTrade, validateWorkerCount } from '../daily/daily-validator';
import { formatDate } from '../format/date-format';
import { dailySyncLabel } from '../daily/views/daily-view';
import { duplicateVendorTradeIds, groupOutputTrades } from '../daily/daily-output-model';

// The typed text only becomes the site when a suggestion (or the add row) is picked.
function SiteNameInput({ source, isDisabled }: { source: SearchSource; isDisabled: boolean }) {
  const current = appState.daily.report.siteNameSnapshot;
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);
  return <SuggestInput label="工地名稱" searchSource={source} value={text} isDisabled={isDisabled}
    onChange={setText}
    onCommit={(typed) => { const name = typed.trim(); if (name && name !== current) void selectDailySite(name); }} onPick={(item) => { setText(item.label); void selectDailySite(item.label); }} />;
}

export function DailyDateNotices({ pending, carried, contactsApplied = 0, carriedContacts = 0, trades = true, editorTarget }: { pending: boolean; carried: boolean; contactsApplied?: number; carriedContacts?: number; trades?: boolean; editorTarget?: HTMLElement | null }) {
  const hint = <Text type="supporting" display="block" role="status">已是新的一天，關閉後切換</Text>;
  const message = [
    contactsApplied > 0 ? `${trades ? '已帶入工種與工項，並' : '已'}加入今日預定的聯絡事項，請確認樓層與人數` : trades ? '已帶入前一天的工種與工項，請確認樓層' : '',
    carriedContacts > 0 ? `已帶入 ${carriedContacts} 項預定聯絡事項` : '',
  ].filter(Boolean).join('；');
  return <>
    {pending && (editorTarget ? createPortal(hint, editorTarget) : hint)}
    {carried && message && <Text type="supporting" role="status">{message}</Text>}
  </>;
}

export function DueContactList({ items, busy, onAdd }: { items: DueItem[]; busy: boolean; onAdd: (item: DueItem) => void }) {
  if (!items.length) return null;
  return <VStack gap={2}>
    <Text role="status">今日到期的聯絡事項尚未加入施工紀錄</Text>
    {items.map((item) => <VStack key={`${item.sourceDate}:${item.task.id}`} gap={1}>
      <Text display="block" style={{ overflowWrap: 'anywhere' }}>{item.contact.tradeNameSnapshot}-{item.contact.vendorNameSnapshot}：{item.text}{item.note && `（${item.note}）`}</Text>
      <Text type="supporting" display="block">來源 {formatDate(item.sourceDate)}{item.siteName && ` · ${item.siteName}`}{item.older && '，較早日報，請確認是否仍要施工'}</Text>
      <Button label={`加入施工紀錄：${item.contact.tradeNameSnapshot} ${item.text}`} size="lg" isLoading={busy} onClick={() => onAdd(item)} data-due-add>加入施工紀錄</Button>
    </VStack>)}
  </VStack>;
}

/** Derived UI state only: showing hints never writes, saves or syncs. */
function DueContacts() {
  const report = appState.daily.report;
  const locked = appState.dateSwitching || appState.workspaceSwitching || Boolean(appState.workspaceLoadError);
  const editable = !locked && canAddDueContacts();
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ key: string; items: DueItem[]; error?: string }>();
  const key = JSON.stringify([appState.activeSyncEpoch, appState.accountAuth.user?.id, appState.accountActiveSiteId, report.siteId, report.siteNameSnapshot, report.date, automaticDateNotice.historyVersion, editable, retry]);
  useEffect(() => {
    if (!editable) return;
    let live = true;
    readDueCandidates().then((items) => { if (live) setFound({ key, items }); }, () => { if (live) setFound({ key, items: [], error: '無法檢查到期聯絡事項，請重試' }); });
    return () => { live = false; };
  }, [key]);
  if (!editable || found?.key !== key) return null;
  const add = async (item: DueItem) => {
    setBusy(true);
    try {
      await addDueContact(item);
      setBusy(false);
      // The pressed button disappears: next remaining item, else the title. Separate queries, a selector list follows document order.
      requestAnimationFrame(() => (document.querySelector<HTMLElement>('[data-due-add]') ?? document.querySelector<HTMLElement>('.daily-context h1'))?.focus());
    } catch (error) { setBusy(false); showEntrySaveError(error); setFound({ ...found, error: '加入失敗，請重試' }); }
  };
  return <>
    {found.error && <VStack gap={1}><Text role="alert">{found.error}</Text><Button label="重新檢查" size="lg" onClick={() => setRetry(retry + 1)} /></VStack>}
    <DueContactList items={pendingDue(report, found.items)} busy={busy} onAdd={(item) => { void add(item); }} />
  </>;
}

export function DailyContext() {
  const [open, setOpen] = useState(false);
  const report = appState.daily.report;
  const locked = appState.dateSwitching || appState.workspaceSwitching;
  // Keep the native dialog's single panel intact; the footer already reserves space for editor feedback.
  const editorNoticeTarget = automaticDateNotice.pending ? activeDailyEditorDialog()?.querySelector<HTMLElement>('.astryx-layout-footer > *') : undefined;
  const source = useMemo<SearchSource>(() => ({
    search: (query) => {
      const rows: SearchableItem[] = appState.dailySites.filter((site) => site.name.includes(query)).map((site) => ({ id: site.id, label: site.name }));
      if (query.trim() && !rows.some((row) => row.label === query.trim())) rows.push({ id: 'create', label: query.trim() });
      return rows;
    },
    bootstrap: () => [],
  }), []);
  const siteField = appState.accountAuth.user ? <Selector label="切換工地" size="lg" value={appState.accountActiveSiteId ?? ''}
    options={[{ value: '', label: '本機工作區' }, ...appState.accountSites.map((site) => ({ value: site.id, label: site.name }))]}
    onChange={(value) => { void selectSharedSiteFromWorkspace(value ?? ''); }} isDisabled={locked} />
    : <SiteNameInput source={source} isDisabled={locked || isReadOnlySite()} />;
  // The site is needed to finalize, so it stays on the summary row until one is chosen.
  const needsSite = !report.siteNameSnapshot;
  // 要人處理的同步問題改成整列按鈕；存檔中或存檔失敗時不帶去同步頁。
  const syncProblem = !['saving', 'conflict', 'error'].includes(appState.dailySaveState)
    && (appState.dailySyncConflictCount > 0 || appState.dailySyncBlockedCount > 0);
  return <VStack gap={2} padding={4} as="header" className="daily-context">
    <Heading level={1} tabIndex={-1}>施工日報</Heading>
    <ReadOnlyNotice />
    <HStack gap={2} vAlign="center" hAlign="between">
      {/* The summary text shrinks and truncates; the button never does. */}
      <VStack style={{ minWidth: 0 }}><Text maxLines={2}>{formatDate(report.date)}{report.siteNameSnapshot ? ` · ${report.siteNameSnapshot}` : ''}{!syncProblem && <> · <output data-save-status data-state={appState.dailySaveState}>{dailySyncLabel()}</output></>}</Text></VStack>
      <VStack style={{ flexShrink: 0 }}><Button label="變更" size="lg" variant="ghost" onClick={() => setOpen(true)} /></VStack>
    </HStack>
    {syncProblem && <Button label={`${dailySyncLabel()}，去處理 ›`} size="lg" href="#daily/sync" data-save-status data-state={appState.dailySaveState} />}
    {needsSite && siteField}
    <DailyDateNotices pending={automaticDateNotice.pending} carried={automaticDateNotice.carried} contactsApplied={automaticDateNotice.contactsApplied} carriedContacts={automaticDateNotice.carriedContacts} trades={automaticDateNotice.trades} editorTarget={editorNoticeTarget} />
    <DueContacts />
    <BottomSheet label="日報設定" isOpen={open} onOpenChange={setOpen} height="hug" padding={4}>
      <VStack gap={4}>
        <Heading level={2}>日報設定</Heading>
        <DateInput label="日報日期" value={report.date as ComponentProps<typeof DateInput>['value']} onChange={(date) => { if (date) void switchDailyDate(date); }} isDisabled={locked} size="lg" presentation="native" />
        {!needsSite && siteField}
        {!appState.accountAuth.user && <Text>本機工作區</Text>}
        <Button label="近 7 天日報" href="#daily/history" size="lg" variant="ghost" />
        <Button label="關閉" size="lg" onClick={() => setOpen(false)} />
      </VStack>
    </BottomSheet>
  </VStack>;
}

export function DailyReview() {
  useAppVersion();
  const [open, setOpen] = useState(false);
  const finalFocusRef = useRef<HTMLElement | null>(null);
  const report = appState.daily.report;
  const drafts = report.tradeSections.filter((trade) => trade.status === 'draft');
  const complete = report.tradeSections.length - drafts.length;
  const locked = appState.workspaceSwitching || appState.dateSwitching;
  const unavailable = Boolean(drafts.length || appState.contactEditor);
  const changeOpen = (value: boolean) => { if (value) finalFocusRef.current = null; setOpen(value); };
  return <VStack paddingBlock={2} paddingInline={8}>
    <HStack gap={3} vAlign="center">
      <VStack style={{ flex: 1, minWidth: 0 }}><Text type="supporting">{report.tradeSections.length} 筆施工 · {report.tradeSections.reduce((sum, trade) => sum + (!trade.noWorkerCount && validateWorkerCount(trade.workerCount) ? Number(trade.workerCount) : 0), 0)} 人 · {report.contacts.length} 筆聯絡 · {unavailable ? `尚有 ${drafts.length + Number(Boolean(appState.contactEditor))} 筆需補填` : complete ? '齊全' : '尚無施工紀錄'}</Text></VStack>
      <Button label="檢查與預覽" variant="primary" size="lg" data-daily-action="toggle-preview" isDisabled={locked} onClick={() => changeOpen(true)} />
    </HStack>
    <BottomSheet label="檢查與預覽" isOpen={open} onOpenChange={changeOpen} finalFocusRef={finalFocusRef} height="hug" padding={0}>
      <Layout height="fill" style={{ height: '70dvh' }} content={<LayoutContent padding={4} label="日報預覽文字"><VStack gap={4}>
        <Heading level={2}>檢查與預覽</Heading>
        <List hasDividers>{drafts.map((trade) => <ListItem key={trade.id} label={trade.tradeNameSnapshot || '施工紀錄'}
          description={validateTrade(trade, appState.daily.linkedMaterialEntries(trade.id))[0]?.message ?? '請整理重複廠商'}
          endContent={!isReadOnlySite() && <Button label="補填" data-daily-action="fix-entry" data-id={trade.id} size="lg" clickAction={async () => {
            finalFocusRef.current = await focusTrade(trade.id);
            changeOpen(false);
          }} />} />)}</List>
        {duplicateVendorTradeIds(report).size > 0 && <Text>同一工種存在重複廠商施工卡；預覽保留原內容，但不能定稿。</Text>}
        {groupOutputTrades(report, false).some((group) => new Set(group.sections.map((trade) => trade.tradeNameSnapshot.trim())).size > 1) && <Text>同一工種的名稱快照不一致；預覽採最前施工卡名稱。</Text>}
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{formatDailyReport(report) || '填寫施工紀錄後，這裡會顯示日報預覽。'}</pre>
        <Button label="查看近 7 天" href="#daily/history" size="lg" />
      </VStack></LayoutContent>} footer={<LayoutFooter hasDivider padding={4} label="預覽固定操作"><VStack gap={2}>
        <Button label="複製日報文字" size="lg" isDisabled={unavailable || !complete || locked} clickAction={() => copyDaily()} data-daily-action="copy" />
        {!isReadOnlySite() && <Button label="定稿並複製（草稿保留）" size="lg" variant="primary" data-daily-action="finalize" isDisabled={unavailable || !complete || locked || isReadOnlySite()}
          clickAction={() => finalizeDaily()} />}
        <output className="daily-output__feedback">{appState.dailyCopyFeedback}</output>
        <Button label="關閉預覽" size="lg" onClick={() => changeOpen(false)} />
      </VStack></LayoutFooter>} />
    </BottomSheet>
  </VStack>;
}
