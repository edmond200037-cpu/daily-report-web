import { useMemo, type ComponentProps } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import type { SearchSource, SearchableItem } from '@astryxdesign/core/Typeahead';
import { SuggestInput } from './react-suggest-input';
import { appState } from './state';
import { notifyReact } from './react-store';
import { isReadOnlySite } from './sync-runtime';
import { showEntrySaveError } from '../daily/views/daily-entry';
import { tradeGroupKey } from '../daily/daily-output-model';
import { findSafetyCardGroup, safetyCardGroupIssues } from '../daily/safety-card-formatter';
import { rememberSafetyCourseDate } from '../data/safety-card-memory';
import type { DailyReportV3, SafetyCardGroup, SafetyCardRole, TradeSection } from '../domain/daily';

export const locked = () => isReadOnlySite() || appState.dateSwitching || appState.workspaceSwitching;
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
  // 進入整頁會自動放一列空職稱，沒填職稱不算已填。
  if (!group?.safetyRoles.some((role) => role.title.trim())) return '職安卡 未調查';
  return '職安卡 已填';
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
    <Grid columns={1} gap={2}>
      <DateInput label="課程日期" size="lg" presentation="native" value={(registration.date || null) as ComponentProps<typeof DateInput>['value']} isDisabled={locked()} onChange={(date) => setDate(date ? String(date) : '')} />
      <TextInput label="報名人數" size="lg" inputMode="numeric" value={registration.count} isDisabled={locked()}
        onChange={(value) => { if (locked()) return; daily.updateSafetyRegistration(group.id, role.id, registration.id, { count: value }); notifyReact(); }} />
    </Grid>
    <HStack gap={2} wrap="wrap">
      {dates.map((date) => <Button key={date} label={courseLabel(date)} size="lg" variant={registration.date === date ? 'primary' : 'secondary'} isDisabled={locked()} onClick={() => setDate(date)} />)}
      <Button label="刪除報名" size="lg" variant="ghost" isDisabled={locked()} onClick={() => { if (locked()) return; daily.removeSafetyRegistration(group.id, role.id, registration.id); notifyReact(); }} />
    </HStack>
  </VStack>;
}

export function RoleRow({ group, role, titles, dates }: { group: SafetyCardGroup; role: SafetyCardRole; titles: string[]; dates: string[] }) {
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
  // 新增報名時人數預設為尚未取得的工數，少打一次。
  const addRegistration = () => {
    if (locked()) return;
    const rest = unobtained(role);
    const registration = daily.addSafetyRegistration(group.id, role.id);
    if (registration && rest > 0) daily.updateSafetyRegistration(group.id, role.id, registration.id, { count: String(rest) });
    notifyReact();
  };
  const rest = unobtained(role);
  return <VStack gap={3} as="section" aria-label={role.title || '職稱'} data-safety-role={role.id}>
    <Grid columns={3} gap={2}>
      <SuggestInput label="職稱" searchSource={source} value={role.title} isDisabled={locked()} onChange={setTitle} onPick={(item: SearchableItem) => setTitle(item.label)} />
      <TextInput label="人數" size="lg" inputMode="numeric" value={role.workerCount} isDisabled={locked()}
        onChange={(value) => { if (locked()) return; daily.updateSafetyRole(group.id, role.id, { workerCount: value }); notifyReact(); }} />
      <TextInput label="已取得" size="lg" inputMode="numeric" value={role.obtained} isDisabled={locked()}
        onChange={(value) => { if (locked()) return; daily.updateSafetyRole(group.id, role.id, { obtained: value }); notifyReact(); }} />
    </Grid>
    {!role.title.trim() && titles.length > 0 && <HStack gap={2} wrap="wrap" data-safety-title-suggestions>
      {titles.slice(0, 5).map((name) => <Button key={name} label={name} size="lg" variant="secondary" isDisabled={locked()} onClick={() => setTitle(name)} />)}
    </HStack>}
    {role.registrations.map((registration) => <RegistrationRow key={registration.id} group={group} role={role} registration={registration} dates={dates} />)}
    <HStack gap={2} vAlign="center" hAlign="between">
      <Text data-safety-unobtained>{rest < 0 ? '人數超過職稱人數' : `未取得 ${rest} 工`}</Text>
      <HStack gap={2}>
        <Button label="新增報名" size="lg" variant="secondary" isDisabled={locked()} onClick={addRegistration} />
        <Button label="刪除職稱" size="lg" variant="ghost" isDisabled={locked()} onClick={remove} />
      </HStack>
    </HStack>
  </VStack>;
}
