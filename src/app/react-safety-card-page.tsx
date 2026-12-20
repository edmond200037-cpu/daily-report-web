// 第二期合約：職安卡整頁。見 docs/plans/phase2-today-contract.md §5。
import { useEffect, useState } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { Grid } from '@astryxdesign/core/Grid';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { appState } from './state';
import { notifyReact, useAppVersion } from './react-store';
import { RoleRow, locked, roleSummary, unassigned } from './react-safety-card-sheet';
import { isReadOnlySite } from './sync-runtime';
import { copySafetyCard } from '../daily/views/daily-events';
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

/** 外層列用的狀態文字：有問題顯示問題，否則至少一個職稱有名稱才算已填。 */
function groupStatus(report: typeof appState.daily.report, groupKey: string): string {
  const issue = safetyCardGroupIssues(report).find((row) => row.groupKey === groupKey);
  if (issue) return issue.message;
  const found = appState.daily.safetyCardGroupFor(groupKey);
  const group: SafetyCardGroup | undefined = found && findSafetyCardGroup(report, found.trade);
  return group?.safetyRoles.some((role) => role.title.trim()) ? '已填' : '未調查';
}

function rolesSummary(report: typeof appState.daily.report, groupKey: string): string {
  const found = appState.daily.safetyCardGroupFor(groupKey);
  const group = found && findSafetyCardGroup(report, found.trade);
  return group?.safetyRoles.filter((role) => role.title.trim()).map((role) => `${role.title.trim()} ${role.workerCount.trim() || 0} 工`).join('、') || '尚未填職稱';
}

/** 編輯單一工班的職稱與報名（在 Sheet 內）。 */
function GroupEditor({ groupKey, title }: { groupKey: string; title: string }) {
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
  const tradeName = group?.tradeNameSnapshot ?? '';
  const [dates, setDates] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void loadSafetyCourseDates(localToday(), tradeName).then((rows) => { if (live) setDates(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, [tradeName]);
  // 只放 UI 狀態：同時只展開一個職稱；只有一個職稱時直接展開。
  const [openRole, setOpenRole] = useState<string | null>(() => group?.safetyRoles.length === 1 ? group.safetyRoles[0].id : null);
  const total = safetyCardTradeTotal(report, groupKey);
  const rest = group ? unassigned(total, group.safetyRoles) : 0;
  // 新增職稱時人數預設為尚未分配的工數，並直接展開。
  const addRole = () => {
    if (locked() || !group) return;
    const role = appState.daily.addSafetyRole(group.id);
    if (role && rest > 0) appState.daily.updateSafetyRole(group.id, role.id, { workerCount: String(rest) });
    if (role) setOpenRole(role.id);
    notifyReact();
  };
  return <VStack gap={3} as="section" aria-label={title} data-safety-group={groupKey}>
    <Heading level={2}>{title}　合計 {total} 工</Heading>
    <Text data-safety-issue role="status" type="supporting">{groupStatus(report, groupKey)}</Text>
    {group && <List hasDividers>{group.safetyRoles.map((role) => {
      const isOpen = openRole === role.id;
      return <ListItem key={role.id} data-safety-role-row={role.id}
        label={<Button label={`${role.title.trim() || '未填職稱'}　${role.workerCount.trim() || 0} 工`} size="lg" variant="ghost" width="100%" aria-expanded={isOpen}
          style={{ justifyContent: 'space-between', textAlign: 'start' }}
          endContent={<Icon icon="chevronDown" style={{ transform: isOpen ? 'rotate(180deg)' : undefined }} />}
          onClick={() => setOpenRole(isOpen ? null : role.id)} />}
        description={isOpen ? <RoleRow group={group} role={role} titles={titles} dates={dates} /> : roleSummary(role)} />;
    })}</List>}
    {group && <Text data-safety-unassigned>{rest > 0 ? `尚未分配 ${rest} 工` : rest < 0 ? `職稱人數超過合計 ${-rest} 工` : '已全部分配'}</Text>}
    {group && <Button label="新增職稱" size="lg" variant="secondary" isDisabled={locked()} onClick={addRole} />}
  </VStack>;
}

// 只放 UI 狀態：開關 Sheet 不寫入草稿、不產生 mutation。頁面與底部預覽列共用，改動後 notifyReact 重繪。
let editingKey: string | null = null;
export const setEditing = (key: string | null) => { editingKey = key; notifyReact(); };
const openGroup = (key: string) => { prepareSafetyCardGroups(); setEditing(key); };

export function SafetyCardPage() {
  useAppVersion();
  // 預覽「填寫」帶來的目標直接打開該工班。
  if (appState.safetyCardTarget) editingKey = appState.safetyCardTarget;
  useEffect(() => () => { editingKey = null; }, []);
  useEffect(() => {
    prepareSafetyCardGroups();
    appState.safetyCardTarget = null;
  }, []);
  const report = appState.daily.report;
  const groups = safetyCardGroups(report);
  const editingGroup = groups.find((group) => group.key === editingKey);
  const switching = appState.workspaceSwitching || appState.dateSwitching;
  const closeEditor = () => setEditing(null);
  return <VStack gap={4} padding={4} as="main" aria-label="職安卡">
    <VStack gap={3} as="section" className="daily-section" aria-label="職安卡工班">
      <Heading level={1}>職安卡</Heading>
      {groups.length === 0 && <Text type="supporting">今日沒有需要職安卡的工班</Text>}
      <List hasDividers>
        {groups.map((group) => <ListItem key={group.key} itemKey={group.key} data-safety-group-row={group.key} isDisabled={switching}
          label={group.title} onClick={() => openGroup(group.key)}
          description={`${groupStatus(report, group.key)} · 合計 ${safetyCardTradeTotal(report, group.key)} 工 · ${rolesSummary(report, group.key)}`} />)}
      </List>
    </VStack>
    <BottomSheet label="職安卡" isOpen={Boolean(editingGroup)} onOpenChange={(value) => { if (!value) closeEditor(); }} purpose="info" height="tall" padding={0}>
      <Layout height="fill" content={<LayoutContent padding={4} label="職安卡">
        {editingGroup && <GroupEditor key={editingGroup.key} groupKey={editingGroup.key} title={editingGroup.title} />}
      </LayoutContent>} footer={<LayoutFooter hasDivider padding={4} label="職安卡操作"><Grid columns={1}><Button label="完成" size="lg" variant="primary" onClick={closeEditor} /></Grid></LayoutFooter>} />
    </BottomSheet>
  </VStack>;
}

/** 固定在畫面底部的摘要與「檢查與預覽」，比照日報 DailyReview（由 Shell 放進 WorkspaceFrame footer）。 */
export function SafetyCardReview() {
  useAppVersion();
  const [previewOpen, setPreviewOpen] = useState(false);
  const report = appState.daily.report;
  const groups = safetyCardGroups(report);
  const issues = safetyCardGroupIssues(report);
  const preview = formatSafetyCardReport(report);
  const switching = appState.workspaceSwitching || appState.dateSwitching;
  const uninvestigated = groups.filter((group) => groupStatus(report, group.key) === '未調查').length;
  return <VStack paddingBlock={2} paddingInline={8}>
    <HStack gap={3} vAlign="center" data-safety-review>
      <VStack style={{ flex: 1, minWidth: 0 }}><Text type="supporting">{groups.length} 個工班 · {uninvestigated ? `${uninvestigated} 個未調查` : issues.length ? `${issues.length} 個需補填` : '齊全'}</Text></VStack>
      <Button label="檢查與預覽" variant="primary" size="lg" data-daily-action="toggle-safety-preview" isDisabled={switching} onClick={() => setPreviewOpen(true)} />
    </HStack>
    <BottomSheet label="檢查與預覽" isOpen={previewOpen} onOpenChange={setPreviewOpen} height="hug" padding={0}>
      <Layout height="fill" style={{ height: '70dvh' }} content={<LayoutContent padding={4} label="職安卡預覽文字"><VStack gap={4} data-safety-preview>
        <Heading level={2}>檢查與預覽</Heading>
        <List hasDividers>{issues.map((issue) => <ListItem key={issue.groupKey} label={issue.tradeName} description={issue.message}
          endContent={!isReadOnlySite() && <Button label="填寫" data-daily-action="fix-safety-card" size="lg" isDisabled={switching} onClick={() => { setPreviewOpen(false); openGroup(issue.groupKey); }} />} />)}</List>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit', margin: 0 }}>{preview || '尚無可輸出的職安卡'}</pre>
      </VStack></LayoutContent>} footer={<LayoutFooter hasDivider padding={4} label="預覽固定操作"><VStack gap={2}>
        <Button label="複製職安卡" size="lg" variant="primary" data-daily-action="copy-safety-card" isDisabled={!preview || issues.length > 0 || switching} clickAction={() => copySafetyCard()} />
        <output className="daily-output__feedback">{appState.dailyCopyFeedback}</output>
        <Button label="關閉預覽" size="lg" onClick={() => setPreviewOpen(false)} />
      </VStack></LayoutFooter>} />
    </BottomSheet>
  </VStack>;
}
