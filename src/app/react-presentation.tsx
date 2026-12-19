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
import { LayerProvider } from '@astryxdesign/core/Layer';
import { List, ListItem } from '@astryxdesign/core/List';
import type { FinalizedDailyReport } from '../domain/daily';
import { themes, defaultThemeSlug } from '../astryx-themes';

// Frame follows shell-top-nav: navigation above one centered content region.
export function WorkspaceFrame({ selected, title, children, footer, addBar, back = { href: '#today', label: '← 今日' } }: { selected: string; title?: string; children: ReactNode; footer?: ReactNode; addBar?: ReactNode; back?: { href: string; label: string } }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  useFooterSafety(contentRef, footerRef, Boolean(footer));
  return <InternationalizationProvider locale="zh-TW" messages={{ 'zh-TW': zhTW }} overrides={astryxOverrides}><Theme theme={selected === 'water-level' ? waterTheme : themes[defaultThemeSlug]}><LayerProvider toast={{ position: 'topEnd', inset: { top: 96 } }}>
    <AppShell height="auto" variant="surface" topNav={<VStack gap={0}>
      <HStack as="nav" aria-label="頁面導覽" paddingBlock={2} paddingInline={5} gap={2} align="center" justify="between">
        {selected === 'today' ? <>
          <Button href="#daily" variant="ghost" size="lg" label={title || '今日'} />
          <Button href="#settings" variant="ghost" size="lg" isIconOnly label="設定" icon={<Text aria-hidden>⚙</Text>} />
        </> : <Button href={back.href} variant="ghost" size="lg" label={back.label} />}
      </HStack>
      {addBar}
    </VStack>}>
      <Layout height="fill" contentWidth="60rem" content={<LayoutContent ref={contentRef}>{children}</LayoutContent>}
        footer={footer ? <LayoutFooter ref={footerRef} hasDivider padding={0} label="日報檢查與複製">{footer}</LayoutFooter> : undefined} />
    </AppShell>
  </LayerProvider></Theme></InternationalizationProvider>;
}

/** 殼層底部固定列的插槽；水位內容在另一個 React root，用 portal 放進來（空時整列隱藏，見 styles.css）。 */
export const FOOTER_SLOT_ID = 'workspace-footer-slot';
export function FooterSlot() { return <VStack id={FOOTER_SLOT_ID} data-footer-slot="" paddingBlock={2} paddingInline={8} />; }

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
