// 第二期合約：職安卡整頁。見 docs/plans/phase2-today-contract.md §5。
import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { appState } from './state';
import { notifyReact, useAppVersion } from './react-store';
import { RoleRow, locked } from './react-safety-card-sheet';
import { copySafetyCard, scrollAndFocus } from '../daily/views/daily-events';
import { groupOutputTrades } from '../daily/daily-output-model';
import { findSafetyCardGroup, formatSafetyCardReport, safetyCardGroupIssues, safetyCardTradeTotal } from '../daily/safety-card-formatter';
import { loadJobTitleSuggestions, loadSafetyCourseDates } from '../data/safety-card-memory';
import { localToday } from '../format/date-format';
import type { SafetyCardGroup } from '../domain/daily';

/** 需要職安卡的工班（依日報順序；整班不計人數者不列）。 */
export const safetyCardGroups = (report: typeof appState.daily.report) =>
  groupOutputTrades(report, false).filter((group) => group.sections.some((trade) => !trade.noWorkerCount));

/** 第一次進入：還沒有 group 的工班建立 group，並補一列空白職稱（人數預設為工班合計）。 */
export function prepareSafetyCardGroups(): void {
  const daily = appState.daily;
  if (locked()) return;
  for (const { key } of safetyCardGroups(daily.report)) {
    const group = daily.ensureSafetyCardGroup(key);
    if (!group || group.safetyRoles.length) continue;
    const role = daily.addSafetyRole(group.id);
    const total = safetyCardTradeTotal(daily.report, key);
    if (role && total > 0) daily.updateSafetyRole(group.id, role.id, { workerCount: String(total) });
  }
  notifyReact();
}

function GroupSection({ groupKey, title, dates }: { groupKey: string; title: string; dates: string[] }) {
  const report = appState.daily.report;
  const found = appState.daily.safetyCardGroupFor(groupKey);
  const group: SafetyCardGroup | undefined = found && findSafetyCardGroup(report, found.trade);
  const tradeTypeId = found?.trade.tradeTypeId ?? null;
  const [titles, setTitles] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void loadJobTitleSuggestions(tradeTypeId).then((rows) => { if (live) setTitles(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, [tradeTypeId]);
  const issue = safetyCardGroupIssues(report).find((row) => row.groupKey === groupKey);
  const status = issue ? issue.message : group?.safetyRoles.some((role) => role.title.trim()) ? '已填' : '未調查';
  return <VStack gap={3} as="section" aria-label={title} data-safety-group={groupKey} tabIndex={-1}>
    <HStack gap={2} vAlign="center" hAlign="between">
      <Heading level={3}>{title}　合計 {safetyCardTradeTotal(report, groupKey)} 工</Heading>
      <Text data-safety-issue role="status" type="supporting">{status}</Text>
    </HStack>
    {group?.safetyRoles.map((role) => <RoleRow key={role.id} group={group} role={role} titles={titles} dates={dates} />)}
    {group && <Button label="新增職稱" size="lg" variant="secondary" isDisabled={locked()} onClick={() => { if (locked()) return; appState.daily.addSafetyRole(group.id); notifyReact(); }} />}
  </VStack>;
}

export function SafetyCardPage() {
  useAppVersion();
  const [dates, setDates] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void loadSafetyCourseDates(localToday()).then((rows) => { if (live) setDates(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  useEffect(() => {
    prepareSafetyCardGroups();
    const target = appState.safetyCardTarget;
    appState.safetyCardTarget = null;
    if (target) requestAnimationFrame(() => scrollAndFocus(`[data-safety-group="${CSS.escape(target)}"] input`));
  }, []);
  const report = appState.daily.report;
  const groups = safetyCardGroups(report);
  const issues = safetyCardGroupIssues(report);
  const preview = formatSafetyCardReport(report);
  return <VStack gap={4} padding={4} as="main" aria-label="職安卡">
    <VStack gap={3} data-safety-preview>
      <Heading level={2}>職安卡</Heading>
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit', margin: 0 }}>{preview || '尚無可輸出的職安卡'}</pre>
      <Button label="複製職安卡" size="lg" variant="primary" data-daily-action="copy-safety-card" isDisabled={!preview || issues.length > 0 || appState.workspaceSwitching || appState.dateSwitching} clickAction={() => copySafetyCard()} />
      <output className="daily-output__feedback">{appState.dailyCopyFeedback}</output>
    </VStack>
    {groups.length === 0 && <Text type="supporting">今日沒有需要職安卡的工班</Text>}
    {groups.map((group) => <GroupSection key={group.key} groupKey={group.key} title={group.title} dates={dates} />)}
  </VStack>;
}
