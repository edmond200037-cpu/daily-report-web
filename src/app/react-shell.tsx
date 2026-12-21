import { useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { WorkspaceFrame, ReportHistoryList, FooterSlot } from './react-presentation';
import { formatDate } from '../format/date-format';
import { app, appState } from './state';
import { useAppVersion } from './react-store';
import { DailyContext, DailyReview } from './react-daily';
import { DailyAddBar } from './react-daily-addbar';
import { ConfirmationDialog } from './react-confirm';
import { TodayPage } from './react-today';
import { FinalizePage } from './react-finalize-page';
import { SafetyCardPage, SafetyCardReview } from './react-safety-card-page';

// Frame follows shell-top-nav: navigation above one centered content region.
function Shell() {
  useAppVersion();
  const host = useRef<HTMLElement>(null);
  useLayoutEffect(() => { host.current?.append(app); }, []);
  const route = appState.renderedRoute;
  const report = appState.daily?.report;
  const daily = route?.module === 'daily' && route.page === 'main';
  const history = route?.module === 'daily' && route.page === 'history';
  const today = route?.module === 'today' && route.page === 'main';
  const finalize = route?.module === 'today' && route.page === 'finalize';
  const safetyCard = route?.module === 'daily' && route.page === 'safety-card';
  const waterMain = route?.module === 'water-level' && route.page === 'main';
  const shellPage = history || today || finalize || safetyCard;
  const selected = today ? 'today' : location.hash.startsWith('#settings') ? 'settings' : route?.module === 'water-level' ? 'water-level' : 'daily';
  const back = route?.module === 'account' && route.from === 'daily' ? { href: '#daily', label: '← 日報' }
    : selected === 'settings' && location.hash !== '#settings' ? { href: '#settings', label: '← 設定' } : undefined;
  return <WorkspaceFrame selected={selected} back={back} title={report ? `${formatDate(report.date)}${report.siteNameSnapshot ? `｜${report.siteNameSnapshot}` : ''}` : undefined} footer={daily ? <DailyReview /> : safetyCard ? <SafetyCardReview /> : waterMain ? <FooterSlot /> : undefined} addBar={daily ? <DailyAddBar /> : undefined}>
        <ConfirmationDialog />
        {daily && <DailyContext />}
        {history && <ReportHistoryList reports={appState.finalizedReports} />}
        {today && <TodayPage />}
        {finalize && <FinalizePage />}
        {safetyCard && <SafetyCardPage />}
        <section ref={host} hidden={shellPage} aria-label="工作內容" />
  </WorkspaceFrame>;
}

export function mountReactShell(): void {
  const root = createRoot(document.querySelector('#app')!);
  flushSync(() => root.render(<Shell />));
}
