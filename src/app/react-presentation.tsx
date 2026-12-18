import { useRef } from 'react';
import { useFooterSafety } from './react-editing-safety';
import { siteWaterTheme as waterTheme } from '../themes/site-water.js';
import type { ReactNode } from 'react';
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import zhTW from '@astryxdesign/core/locales/zh-TW.json';
import { astryxOverrides } from './astryx-locale';
import { Theme } from '@astryxdesign/core/theme';
import { AppShell } from '@astryxdesign/core/AppShell';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import type { FinalizedDailyReport } from '../domain/daily';
import { themes, defaultThemeSlug } from '../astryx-themes';

// Frame follows shell-top-nav: navigation above one centered content region.
export function WorkspaceFrame({ selected, title, children, footer, addBar }: { selected: string; title?: string; children: ReactNode; footer?: ReactNode; addBar?: ReactNode }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  useFooterSafety(contentRef, footerRef, Boolean(footer));
  return <InternationalizationProvider locale="zh-TW" messages={{ 'zh-TW': zhTW }} overrides={astryxOverrides}><Theme theme={selected === 'water-level' ? waterTheme : themes[defaultThemeSlug]}>
    <AppShell height="auto" variant="surface" topNav={<VStack gap={0}>
      <HStack as="nav" aria-label="頁面導覽" padding={2} gap={2} align="center" justify="between">
        {selected === 'today' ? <>
          <Button href="#daily" variant="ghost" size="lg" label={title || '今日'} />
          <Button href="#settings" variant="ghost" size="lg" isIconOnly label="設定" icon={<Text aria-hidden>⚙</Text>} />
        </> : <Button href="#today" variant="ghost" size="lg" label="← 今日" />}
      </HStack>
      {addBar}
    </VStack>}>
      <Layout height="auto" contentWidth="60rem" content={<LayoutContent ref={contentRef}>{children}</LayoutContent>}
        footer={footer ? <LayoutFooter ref={footerRef} hasDivider padding={0} label="日報檢查與複製">{footer}</LayoutFooter> : undefined} />
    </AppShell>
  </Theme></InternationalizationProvider>;
}

export function ReportHistoryList({ reports }: { reports: FinalizedDailyReport[] }) {
  return <VStack padding={4} gap={4}>
    <Heading level={1}>近 7 天日報</Heading>
        <List hasDividers>{reports.map((report) => <ListItem key={report.id}
      label={`${report.siteNameSnapshot}｜${report.date}`} description={<VStack gap={3}>
        <Text>定稿：{new Date(report.finalizedAt).toLocaleString('zh-TW')}</Text>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{report.outputText}</pre>
        <Button label="再次複製" size="lg" clickAction={() => navigator.clipboard.writeText(report.outputText)} />
      </VStack>} />)}</List>
    {!reports.length && <Text>近 7 天尚無已定稿日報。</Text>}
    <Text>日報定稿後保留 7 天，超過期限會自動清除。</Text>
  </VStack>;
}
