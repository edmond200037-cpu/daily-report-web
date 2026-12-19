// 第二期合約：今日待辦首頁。見 docs/plans/phase2-today-contract.md。
import { useEffect, useState } from 'react';
import { Heading } from '@astryxdesign/core/Heading';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { appState } from './state';
import { useAppVersion } from './react-store';
import { listRecentFinalizedReports } from '../data/daily-repository';
import { loadLogs } from '../water-level/repository.js';
import { DEFAULT_HOME_VISIBILITY, effectiveHomeVisibility, loadHomeVisibility } from '../today/home-visibility';
import { computeTodayStatus, type FinalizedLike, type TodayRow, type WaterLogLike } from '../today/today-status';
import type { HomeVisibility } from '../today/home-visibility';

interface LoadedData { water: WaterLogLike[]; finalized: FinalizedLike[]; visibility: HomeVisibility }

// 色 token：待處理＝施工橘／量測綠（深色底都過 AA）；鎖定＝次要文字色（正常亮度灰字）。
const accent = (row: TodayRow) => (row.key === 'water' ? 'var(--color-text-green)' : 'var(--color-text-accent)');
const lineColor = (row: TodayRow) => (row.key === 'water' ? 'var(--color-border-green)' : 'var(--color-border-orange)');

export function TodayRows({ rows, highlight }: { rows: TodayRow[]; highlight?: TodayRow['key'] }) {
  return <List hasDividers>{rows.map((row) => {
    const pending = !row.done && !row.locked;
    const lit = row.key === highlight;
    return <ListItem key={row.key} data-today-row={row.key}
      label={<Text style={lit ? { fontWeight: 700 } : undefined}>{row.title}</Text>}
      description={<Text type="supporting" style={{ color: row.locked ? 'var(--color-text-secondary)' : undefined, opacity: row.done ? 0.75 : 1 }}>{row.done ? `✓ ${row.status}` : row.status}</Text>}
      endContent={pending ? <Text style={{ color: accent(row), fontWeight: 700 }}>待處理</Text> : undefined}
      href={row.href ?? undefined}
      data-today-highlight={lit ? '' : undefined}
      style={{ minBlockSize: '4rem', borderInlineStart: `${lit ? '0.25rem' : '0.125rem'} solid ${pending || lit ? lineColor(row) : 'transparent'}`, backgroundColor: lit ? 'var(--color-background-orange)' : undefined }} />;
  })}</List>;
}

export function TodayPage() {
  useAppVersion();
  const report = appState.daily.report;
  const [data, setData] = useState<LoadedData | null>(null);
  const switching = appState.workspaceSwitching || appState.dateSwitching;
  useEffect(() => {
    if (switching) return;
    let alive = true;
    void Promise.all([loadLogs(), listRecentFinalizedReports(), loadHomeVisibility()])
      .then(([water, finalized, visibility]) => { if (alive) setData({ water, finalized, visibility }); })
      .catch(() => { if (alive) setData({ water: [], finalized: [], visibility: { ...DEFAULT_HOME_VISIBILITY } }); });
    return () => { alive = false; };
  }, [report.date, report.siteId, switching]);

  if (!data || switching) return <VStack gap={4} padding={4}><Text type="supporting" role="status">讀取中…</Text></VStack>;

  const status = computeTodayStatus({ report, visibility: effectiveHomeVisibility(data.visibility), waterLogs: data.water, finalized: data.finalized, syncOperations: appState.accountSyncOperations });
  return <VStack gap={4} padding={4}>
    {/* 日期與工地由頂部列顯示（WorkspaceFrame），這裡不重複。 */}
    <Heading level={1} data-today-progress="">今日進度 {status.done}/{status.total}</Heading>
    {status.allDone && <Heading level={2}>今天都完成了</Heading>}
    <TodayRows rows={status.rows} highlight={status.allDone ? 'finalize' : undefined} />
    {status.unsynced > 0 && <Text type="supporting">{status.unsynced} 筆未同步</Text>}
  </VStack>;
}
