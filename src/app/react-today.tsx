// 第二期合約：今日待辦首頁。見 docs/plans/phase2-today-contract.md。
import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import { appState } from './state';
import { useAppVersion } from './react-store';
import { listRecentFinalizedReports } from '../data/daily-repository';
import { loadLogs } from '../water-level/repository.js';
import { DEFAULT_HOME_VISIBILITY, effectiveHomeVisibility, loadHomeVisibility } from '../today/home-visibility';
import { computeTodayStatus, type FinalizedLike, type TodayRow, type WaterLogLike } from '../today/today-status';
import { formatDate } from '../format/date-format';
import type { HomeVisibility } from '../today/home-visibility';

interface LoadedData { water: WaterLogLike[]; finalized: FinalizedLike[]; visibility: HomeVisibility }

// 色 token：待處理＝施工橘／量測綠（深色底都過 AA）；鎖定＝次要文字色（正常亮度灰字）。
const accent = (row: TodayRow) => (row.key === 'water' ? 'var(--color-text-green)' : 'var(--color-text-accent)');
const lineColor = (row: TodayRow) => (row.key === 'water' ? 'var(--color-border-green)' : 'var(--color-border-orange)');

export function TodayRows({ rows }: { rows: TodayRow[] }) {
  return <List hasDividers>{rows.map((row) => {
    const pending = !row.done && !row.locked;
    return <ListItem key={row.key} data-today-row={row.key}
      label={<Text>{row.title}</Text>}
      description={<Text type="supporting" style={{ color: row.locked ? 'var(--color-text-secondary)' : undefined, opacity: row.done ? 0.75 : 1 }}>{row.done ? `✓ ${row.status}` : row.status}</Text>}
      endContent={pending ? <Text style={{ color: accent(row), fontWeight: 700 }}>待處理</Text> : undefined}
      href={row.href ?? undefined}
      onClick={row.action === 'open-preview' ? () => { appState.safetyCardReopenPreview = true; } : undefined}
      style={{ minBlockSize: '4rem', borderInlineStart: `0.125rem solid ${pending ? lineColor(row) : 'transparent'}` }} />;
  })}</List>;
}

export function TodayPage() {
  useAppVersion();
  const showToast = useToast();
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

  const header = <VStack gap={1}><Heading level={1}>{formatDate(report.date)}</Heading>{report.siteNameSnapshot && <Text type="supporting">{report.siteNameSnapshot}</Text>}</VStack>;
  if (!data || switching) return <VStack gap={4} padding={3}>{header}<Text type="supporting" role="status">讀取中…</Text></VStack>;

  const status = computeTodayStatus({ report, visibility: effectiveHomeVisibility(data.visibility), waterLogs: data.water, finalized: data.finalized, syncOperations: appState.accountSyncOperations });
  const copy = async () => {
    try { await navigator.clipboard.writeText(status.copyText ?? ''); showToast({ body: '已複製日報', autoHideDuration: 3000 }); }
    catch { showToast({ body: '複製失敗，請到日報頁手動複製', autoHideDuration: 4000 }); }
  };
  return <VStack gap={4} padding={3}>
    {header}
    <Text type="supporting" data-today-progress="">今日進度 {status.done}/{status.total}</Text>
    {status.allDone && <VStack gap={2}><Heading level={2}>今天都完成了</Heading>{status.copyText && <Button label="再次複製日報" size="lg" variant="primary" clickAction={copy} />}</VStack>}
    <TodayRows rows={status.rows} />
    {status.unsynced > 0 && <Text type="supporting">{status.unsynced} 筆未同步</Text>}
  </VStack>;
}
