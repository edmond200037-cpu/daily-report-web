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
import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { app, appState } from './state';
import { activeDailyEditorDialog, automaticDateNotice, switchDailyDate } from './workspace-events';
import { selectSharedSiteFromWorkspace } from '../account/account-controller';
import { selectDailySite } from '../daily/views/daily-entry';
import { handleDailyAction } from '../daily/views/daily-events';
import { isReadOnlySite } from './sync-runtime';
import { ReadOnlyNotice } from './react-read-only';
import { formatDailyReport } from '../daily/daily-formatter';
import { formatSafetyCardReport, safetyCardIssues } from '../daily/safety-card-formatter';
import { validateTrade, validateWorkerCount } from '../daily/daily-validator';
import { formatDate } from '../format/date-format';
import { notifyReact } from './react-store';
import { dailySyncLabel } from '../daily/views/daily-view';
import { duplicateVendorTradeIds, groupOutputTrades } from '../daily/daily-output-model';

// The legacy dispatcher changes its button text. Keep that DOM outside React ownership.
async function dispatchDailyAction(action: string, id?: string, field?: string): Promise<void> {
  const command = document.createElement('button');
  command.dataset.dailyAction = action;
  if (id) command.dataset.id = id;
  if (field) command.dataset.field = field;
  await handleDailyAction(command, command);
  notifyReact();
}

// The typed text only becomes the site when a suggestion (or the add row) is picked.
function SiteNameInput({ source, isDisabled }: { source: SearchSource; isDisabled: boolean }) {
  const current = appState.daily.report.siteNameSnapshot;
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);
  return <SuggestInput label="工地名稱" searchSource={source} value={text} isDisabled={isDisabled}
    onChange={setText}
    onCommit={(typed) => { const name = typed.trim(); if (name && name !== current) void selectDailySite(name); }} onPick={(item) => { setText(item.label); void selectDailySite(item.label); }} />;
}

export function DailyDateNotices({ pending, carried, contactsApplied = 0, editorTarget }: { pending: boolean; carried: boolean; contactsApplied?: number; editorTarget?: HTMLElement | null }) {
  const hint = <Text type="supporting" display="block" role="status">已是新的一天，關閉後切換</Text>;
  return <>
    {pending && (editorTarget ? createPortal(hint, editorTarget) : hint)}
    {carried && <Text type="supporting" role="status">{contactsApplied > 0 ? '已帶入工種與工項，並加入今日預定的聯絡事項，請確認樓層與人數' : '已帶入前一天的工種與工項，請確認樓層'}</Text>}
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
  return <VStack gap={2} padding={4} as="header" className="daily-context">
    <VisuallyHidden as="h1">施工日報</VisuallyHidden>
    <ReadOnlyNotice />
    <HStack gap={2} vAlign="center" hAlign="between">
      {/* The summary text shrinks and truncates; the button never does. */}
      <VStack style={{ minWidth: 0 }}><Text maxLines={2}>{formatDate(report.date)}{report.siteNameSnapshot ? ` · ${report.siteNameSnapshot}` : ''} · <output data-save-status data-state={appState.dailySaveState}>{dailySyncLabel()}</output></Text></VStack>
      <VStack style={{ flexShrink: 0 }}><Button label="變更" size="lg" variant="ghost" onClick={() => setOpen(true)} /></VStack>
    </HStack>
    {needsSite && siteField}
    <DailyDateNotices pending={automaticDateNotice.pending} carried={automaticDateNotice.carried} contactsApplied={automaticDateNotice.contactsApplied} editorTarget={editorNoticeTarget} />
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
  const [open, setOpen] = useState(false);
  const finalFocusRef = useRef<HTMLElement | null>(null);
  const report = appState.daily.report;
  const drafts = report.tradeSections.filter((trade) => trade.status === 'draft');
  const complete = report.tradeSections.length - drafts.length;
  const locked = appState.workspaceSwitching || appState.dateSwitching;
  const unavailable = Boolean(drafts.length || appState.contactEditor);
  const safetyIssues = safetyCardIssues(report);
  const safetyPreview = formatSafetyCardReport(report);
  const changeOpen = (value: boolean) => { if (value) finalFocusRef.current = null; setOpen(value); appState.dailyPreviewOpen = value; };
  return <VStack paddingBlock={2} paddingInline={4}>
    <HStack gap={3} vAlign="center">
      <Text type="supporting" maxLines={2}>{report.tradeSections.length} 筆施工 · {report.tradeSections.reduce((sum, trade) => sum + (validateWorkerCount(trade.workerCount) ? Number(trade.workerCount) : 0), 0)} 人 · {report.contacts.length} 筆聯絡 · {unavailable ? `尚有 ${drafts.length + Number(Boolean(appState.contactEditor))} 筆需補填` : complete ? '齊全' : '尚無施工紀錄'}</Text>
      <Button label="檢查與預覽" variant="primary" size="lg" data-daily-action="toggle-preview" isDisabled={locked} onClick={() => changeOpen(true)} />
    </HStack>
    <BottomSheet label="檢查與預覽" isOpen={open} onOpenChange={changeOpen} finalFocusRef={finalFocusRef} height="hug" padding={0}>
      <Layout height="fill" style={{ height: '70dvh' }} content={<LayoutContent padding={4} label="日報預覽文字"><VStack gap={4}>
        <Heading level={2}>檢查與預覽</Heading>
        <List hasDividers>{drafts.map((trade) => <ListItem key={trade.id} label={trade.tradeNameSnapshot || '施工紀錄'}
          description={validateTrade(trade, appState.daily.linkedMaterialEntries(trade.id))[0]?.message ?? '請整理重複廠商'}
          endContent={!isReadOnlySite() && <Button label="補填" data-daily-action="fix-entry" data-id={trade.id} size="lg" clickAction={async () => {
            const issue = validateTrade(trade, appState.daily.linkedMaterialEntries(trade.id))[0]?.field;
            await dispatchDailyAction('fix-entry', trade.id);
            const field = issue === 'vendor' ? 'vendorNameSnapshot' : issue === 'workerCount' ? 'workerCount' : issue === 'trade' ? 'tradeNameSnapshot' : '';
            finalFocusRef.current = app.querySelector<HTMLElement>(field ? `[data-trade-editor="${CSS.escape(trade.id)}"] [data-daily-field="${field}"]` : `[data-continuous-work="${CSS.escape(trade.id)}"]`);
            changeOpen(false);
          }} />} />)}</List>
        {duplicateVendorTradeIds(report).size > 0 && <Text>同一工種存在重複廠商施工卡；預覽保留原內容，但不能定稿。</Text>}
        {groupOutputTrades(report, false).some((group) => new Set(group.sections.map((trade) => trade.tradeNameSnapshot.trim())).size > 1) && <Text>同一工種的名稱快照不一致；預覽採最前施工卡名稱。</Text>}
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{formatDailyReport(report) || '填寫施工紀錄後，這裡會顯示日報預覽。'}</pre>
        <Heading level={3}>職安卡</Heading>
        <List hasDividers>{safetyIssues.map((issue) => {
          const trade = report.tradeSections.find((entry) => entry.id === issue.tradeId)!;
          return <ListItem key={trade.id} label={`${trade.tradeNameSnapshot}｜${trade.vendorNameSnapshot}`}
            description={issue.message}
            endContent={!isReadOnlySite() && <Button label="填寫" data-daily-action="fix-entry" data-id={trade.id} data-field="safetyCardHolders" size="lg" isDisabled={locked || isReadOnlySite()} clickAction={async () => {
              appState.safetyCardExpandedTradeId = trade.id;
              await dispatchDailyAction('fix-entry', trade.id, 'safetyCardHolders');
              finalFocusRef.current = app.querySelector<HTMLElement>(`[data-trade-editor="${CSS.escape(trade.id)}"] [data-daily-field="safetyCardHolders"]`);
              changeOpen(false);
            }} />} />;
        })}</List>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{safetyPreview || '尚無職安卡資料'}</pre>
        <Button label="查看近 7 天" href="#daily/history" size="lg" />
      </VStack></LayoutContent>} footer={<LayoutFooter hasDivider padding={4} label="預覽固定操作"><VStack gap={2}>
        <Button label="複製日報文字" size="lg" isDisabled={unavailable || !complete || locked} clickAction={() => dispatchDailyAction('copy')} data-daily-action="copy" />
        <Button label="複製職安卡" size="lg" isDisabled={!safetyPreview || safetyIssues.some((issue) => issue.kind === 'invalid') || locked} clickAction={() => dispatchDailyAction('copy-safety-card')} data-daily-action="copy-safety-card" />
        {!isReadOnlySite() && <Button label="定稿並複製（草稿保留）" size="lg" variant="primary" data-daily-action="finalize" isDisabled={unavailable || !complete || locked || isReadOnlySite()}
          clickAction={() => dispatchDailyAction('finalize')} />}
        <output className="daily-output__feedback">{appState.dailyCopyFeedback}</output>
        <Button label="關閉預覽" size="lg" onClick={() => changeOpen(false)} />
      </VStack></LayoutFooter>} />
    </BottomSheet>
  </VStack>;
}
