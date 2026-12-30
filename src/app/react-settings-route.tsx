import { mountContent } from './react-content';
import { appState } from './state';
import { useAppVersion } from './react-store';
import { SettingsHome, HomeVisibilitySettings, MasterSettings, MemoryReview, BackupSettings } from './react-settings';
import { WaterPointsSettings } from './react-water-points';
import { AccountRoute } from './react-account';
import type { SettingsHomeCounts } from './settings-home-counts';
function SettingsRoute({ counts }: { counts?: SettingsHomeCounts }) {
  useAppVersion();
  const route = appState.renderedRoute;
  if (route?.module === 'account') return <AccountRoute />;
  if (route?.module === 'water-level') return <WaterPointsSettings key={appState.accountActiveSiteId ?? 'local'} />;
  if (route?.module === 'daily') return <MasterSettings key={location.hash} />;
  if (route?.page === 'memory') return <MemoryReview />;
  if (route?.page === 'data') return <BackupSettings />;
  if (route?.page === 'home-visibility') return <HomeVisibilitySettings key={appState.accountActiveSiteId ?? 'local'} />;
  return <SettingsHome counts={counts} />;
}
export function mountSettingsPage(counts?: SettingsHomeCounts) { mountContent(<SettingsRoute counts={counts} />); }
