// 定稿複製頁：只顯示整體複製文字，不做任何編輯；每一段附跳轉到對應功能的連結。
import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { appState } from './state';
import { notifyReact, useAppVersion } from './react-store';
import { isReadOnlySite } from './sync-runtime';
import { copyDaily, copySafetyCard, finalizeDaily } from '../daily/views/daily-events';
import { formatDailyReport } from '../daily/daily-formatter';
import { validateDailyForFinalization } from '../daily/daily-validator';
import { formatSafetyCardReport, safetyCardGroupIssues } from '../daily/safety-card-formatter';
import { loadLogs } from '../water-level/repository.js';
import { formatWaterLogs } from '../water-level/formatter.js';
import { DEFAULT_HOME_VISIBILITY, effectiveHomeVisibility, loadHomeVisibility, type HomeVisibility } from '../today/home-visibility';

const preStyle = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit', margin: 0 } as const;

// 文字卡片本身就是跳轉連結（點卡片進入對應功能修改）；複製按鈕放在卡片外，避免誤觸跳轉。
function Block({ title, href, text, empty, notice, children }: { title: string; href: string; text: string; empty: string; notice?: string; children?: React.ReactNode }) {
  return <VStack gap={3} as="section" aria-label={title} className="daily-section" data-finalize-block={title}>
    <Heading level={2}>{title}</Heading>
    {notice && <Text role="status" type="supporting">{notice}</Text>}
    <List hasDividers><ListItem href={href} data-finalize-link={href} aria-label={`${title}，點此修改`} endContent={<Text aria-hidden>›</Text>}
      label={<pre style={preStyle}>{text || empty}</pre>} /></List>
    {children}
  </VStack>;
}

export function FinalizePage() {
  useAppVersion();
  const [water, setWater] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<HomeVisibility>({ ...DEFAULT_HOME_VISIBILITY });
  const report = appState.daily.report;
  const switching = appState.workspaceSwitching || appState.dateSwitching;
  useEffect(() => {
    let live = true;
    void Promise.all([loadLogs(), loadHomeVisibility()]).then(([logs, shown]) => { if (live) { setWater(formatWaterLogs(logs)); setVisibility(effectiveHomeVisibility(shown)); } }).catch(() => { if (live) setWater(''); });
    return () => { live = false; };
  }, [report.date, report.siteId, switching]);
  const dailyIssues = validateDailyForFinalization(report);
  const safetyIssues = safetyCardGroupIssues(report);
  const safetyText = formatSafetyCardReport(report);
  const waterText = water ?? '';
  const copyWater = () => { void navigator.clipboard.writeText(waterText).then(() => { appState.dailyCopyFeedback = '已複製水位。'; notifyReact(); }); };
  return <VStack gap={6} padding={4} as="main" aria-label="定稿複製">
    <Heading level={1}>定稿複製</Heading>
    <Text type="supporting">本頁只看與複製文字；點文字卡片可跳到對應功能修改。</Text>
    <output className="daily-output__feedback">{appState.dailyCopyFeedback}</output>
    <Block title="施工日報" href="#daily" text={formatDailyReport(report)} empty="尚無日報內容。"
      notice={dailyIssues.length ? `尚未完成：${dailyIssues[0]}` : undefined}>
      <Button label="複製日報文字" size="lg" isDisabled={switching || dailyIssues.length > 0} clickAction={() => copyDaily()} data-daily-action="copy" />
      {!isReadOnlySite() && <Button label="定稿並複製（草稿保留）" size="lg" variant="primary" isDisabled={switching || dailyIssues.length > 0} clickAction={() => finalizeDaily()} data-daily-action="finalize" />}
    </Block>
    {visibility.safetyCard && <Block title="職安卡" href="#daily/safety-card" text={safetyText} empty="尚無職安卡資料。"
      notice={safetyIssues.length ? `${safetyIssues[0].tradeName}：${safetyIssues[0].message}` : undefined}>
      <Button label="複製職安卡" size="lg" isDisabled={switching || !safetyText || safetyIssues.length > 0} clickAction={() => copySafetyCard()} data-daily-action="copy-safety-card" />
    </Block>}
    {visibility.water && <Block title="水位" href="#water-level" text={waterText} empty={water === null ? '讀取中…' : '近三天尚無水位紀錄。'}>
      <Button label="複製水位（近三天）" size="lg" isDisabled={switching || !waterText} onClick={copyWater} data-daily-action="copy-water" />
    </Block>}
  </VStack>;
}
