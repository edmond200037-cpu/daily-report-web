import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import type { SearchSource, SearchableItem } from '@astryxdesign/core/Typeahead';
import { SuggestInput } from './react-suggest-input';
import { appState } from './state';
import { notifyReact } from './react-store';
import { isReadOnlySite } from './sync-runtime';
import { closeSafetyCardPanel } from '../daily/views/daily-events';
import { showEntrySaveError } from '../daily/views/daily-entry';
import { tradeGroupKey } from '../daily/daily-output-model';
import { findSafetyCardGroup, safetyCardGroupIssues, safetyCardTradeTotal } from '../daily/safety-card-formatter';
import { loadJobTitleSuggestions, loadSafetyCourseDates, rememberSafetyCourseDate } from '../data/safety-card-memory';
import { localToday } from '../format/date-format';
import type { DailyReportV3, SafetyCardGroup, SafetyCardRole, TradeSection } from '../domain/daily';

const locked = () => isReadOnlySite() || appState.dateSwitching || appState.workspaceSwitching;
const count = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value) : 0);
/** 2027-01-15 -> 116.1.15（與職安卡輸出同格式）。 */
const courseLabel = (date: string) => { const [y, m, d] = date.split('-').map(Number); return y ? `${y - 1911}.${m}.${d}` : date; };
export const unobtained = (role: SafetyCardRole) => count(role.workerCount) - count(role.obtained) - role.registrations.reduce((sum, row) => sum + count(row.count), 0);

/** 工班列的職安卡狀態文字：只標在工班第一張要計人數的施工卡；整班不計人數時不顯示。 */
export function safetyCardMarker(report: DailyReportV3, trade: TradeSection): string | null {
  const key = tradeGroupKey(trade);
  if (trade.noWorkerCount || report.tradeSections.find((row) => !row.noWorkerCount && tradeGroupKey(row) === key)?.id !== trade.id) return null;
  const issue = safetyCardGroupIssues(report).find((row) => row.groupKey === key);
  if (issue) return `職安卡 ${issue.message.replace(/^職安卡/, '').split('：')[0]}`;
  const group = findSafetyCardGroup(report, trade);
  if (!group?.safetyRoles.length) return '職安卡 未調查';
  return `職安卡 ${group.safetyRoles.reduce((sum, role) => sum + count(role.obtained), 0)}/${safetyCardTradeTotal(report, key)}`;
}

function RegistrationRow({ group, role, registration, dates }: { group: SafetyCardGroup; role: SafetyCardRole; registration: SafetyCardRole['registrations'][number]; dates: string[] }) {
  const daily = appState.daily;
  const setDate = (date: string) => {
    if (locked()) return;
    daily.updateSafetyRegistration(group.id, role.id, registration.id, { date });
    if (date) void rememberSafetyCourseDate(date).catch(showEntrySaveError);
    notifyReact();
  };
  return <VStack gap={2} data-safety-registration={registration.id}>
    <HStack gap={2} vAlign="end">
      <VStack style={{ flex: 1, minWidth: 0 }}>
        <DateInput label="課程日期" size="lg" presentation="native" value={(registration.date || null) as ComponentProps<typeof DateInput>['value']} isDisabled={locked()} onChange={(date) => setDate(date ? String(date) : '')} />
      </VStack>
      <VStack style={{ width: '6rem', flexShrink: 0 }}>
        <TextInput label="報名人數" size="lg" inputMode="numeric" value={registration.count} isDisabled={locked()}
          onChange={(value) => { if (locked()) return; daily.updateSafetyRegistration(group.id, role.id, registration.id, { count: value }); notifyReact(); }} />
      </VStack>
    </HStack>
    <HStack gap={2} wrap="wrap">
      {dates.map((date) => <Button key={date} label={courseLabel(date)} size="lg" variant={registration.date === date ? 'primary' : 'secondary'} isDisabled={locked()} onClick={() => setDate(date)} />)}
      <Button label="刪除報名" size="lg" variant="ghost" isDisabled={locked()} onClick={() => { if (locked()) return; daily.removeSafetyRegistration(group.id, role.id, registration.id); notifyReact(); }} />
    </HStack>
  </VStack>;
}

function RoleRow({ group, role, titles, dates }: { group: SafetyCardGroup; role: SafetyCardRole; titles: string[]; dates: string[] }) {
  const daily = appState.daily;
  const showToast = useToast();
  const source = useMemo<SearchSource>(() => ({
    search: (query) => titles.filter((name) => name.includes(query) && name !== query.trim()).map((name) => ({ id: name, label: name })),
    bootstrap: () => [],
  }), [titles]);
  const setTitle = (title: string) => { if (locked()) return; daily.updateSafetyRole(group.id, role.id, { title, jobTitleId: null }); notifyReact(); };
  const remove = () => {
    if (locked()) return;
    const restore = daily.removeSafetyRoleForUndo(group.id, role.id);
    if (!restore) return;
    notifyReact();
    const dismiss = showToast({ body: '已刪除職稱，6 秒內可復原', autoHideDuration: 6000,
      endContent: <Button label="復原" size="lg" onClick={() => { if (locked()) return; restore(); dismiss(); notifyReact(); }} /> });
  };
  const rest = unobtained(role);
  return <VStack gap={3} as="section" aria-label={role.title || '職稱'} data-safety-role={role.id}>
    <SuggestInput label="職稱" searchSource={source} value={role.title} isDisabled={locked()} onChange={setTitle} onPick={(item: SearchableItem) => setTitle(item.label)} />
    <HStack gap={2}>
      <TextInput label="人數" size="lg" inputMode="numeric" value={role.workerCount} isDisabled={locked()}
        onChange={(value) => { if (locked()) return; daily.updateSafetyRole(group.id, role.id, { workerCount: value }); notifyReact(); }} />
      <TextInput label="已取得人數" size="lg" inputMode="numeric" value={role.obtained} isDisabled={locked()}
        onChange={(value) => { if (locked()) return; daily.updateSafetyRole(group.id, role.id, { obtained: value }); notifyReact(); }} />
    </HStack>
    {role.registrations.map((registration) => <RegistrationRow key={registration.id} group={group} role={role} registration={registration} dates={dates} />)}
    <HStack gap={2} vAlign="center" hAlign="between">
      <Text data-safety-unobtained>{rest < 0 ? '人數超過職稱人數' : `未取得 ${rest} 工`}</Text>
      <HStack gap={2}>
        <Button label="新增報名" size="lg" variant="secondary" isDisabled={locked()} onClick={() => { if (locked()) return; daily.addSafetyRegistration(group.id, role.id); notifyReact(); }} />
        <Button label="刪除職稱" size="lg" variant="ghost" isDisabled={locked()} onClick={remove} />
      </HStack>
    </HStack>
  </VStack>;
}

function PanelBody({ groupKey }: { groupKey: string }) {
  const report = appState.daily.report;
  const found = appState.daily.safetyCardGroupFor(groupKey);
  const tradeTypeId = found?.trade.tradeTypeId ?? null;
  const [titles, setTitles] = useState<string[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void loadJobTitleSuggestions(tradeTypeId).then((rows) => { if (live) setTitles(rows); }).catch(() => undefined);
    void loadSafetyCourseDates(localToday()).then((rows) => { if (live) setDates(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, [tradeTypeId]);
  if (!found?.group) return null;
  const group = found.group;
  const issue = safetyCardGroupIssues(report).find((row) => row.groupKey === groupKey);
  const holders = report.tradeSections.filter((row) => tradeGroupKey(row) === groupKey).reduce((sum, row) => sum + count(row.safetyCardHolders ?? ''), 0);
  const hasHolders = report.tradeSections.some((row) => tradeGroupKey(row) === groupKey && row.safetyCardHolders?.trim());
  const title = found.trade.tradeNameSnapshot || '工班';
  return <Layout height="fill"
    content={<LayoutContent padding={4} label="工班職安卡"><VStack gap={4}>
      <Heading level={2}>{title}　合計 {safetyCardTradeTotal(report, groupKey)} 工</Heading>
      {hasHolders && <Text type="supporting">原填：{holders} 人取得</Text>}
      {group.safetyRoles.map((role) => <RoleRow key={role.id} group={group} role={role} titles={titles} dates={dates} />)}
    </VStack></LayoutContent>}
    footer={<LayoutFooter hasDivider padding={4} label="職安卡操作"><VStack gap={3}>
      <Text role="status" data-safety-issue>{issue ? issue.message : '職安卡資料完整'}</Text>
      <HStack gap={2}>
        <Button label="新增職稱" size="lg" variant="secondary" isDisabled={locked()} onClick={() => { if (locked()) return; appState.daily.addSafetyRole(group.id); notifyReact(); }} />
        <Button label="完成" size="lg" variant="primary" onClick={closeSafetyCardPanel} />
      </HStack>
    </VStack></LayoutFooter>} />;
}

/** 工班職安卡面板：開關只改 UI 狀態，不寫入草稿。 */
export function SafetyCardSheet() {
  const panel = appState.safetyCardPanel;
  const isOpen = Boolean(panel && appState.daily.safetyCardGroupFor(panel.groupKey)?.group);
  return <BottomSheet label="工班職安卡" isOpen={isOpen} onOpenChange={(open) => { if (!open) closeSafetyCardPanel(); }} purpose="info" height="tall" padding={0}>
    {panel && isOpen && <PanelBody groupKey={panel.groupKey} />}
  </BottomSheet>;
}
