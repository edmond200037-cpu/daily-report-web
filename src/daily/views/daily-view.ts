import { appState } from '../../app/state';
import { notifyReact } from '../../app/react-store';
// 與同步頁同一套說法，一次只講一件最要緊的事：存檔問題 > 要你選 > 傳不上去 > 還沒上傳。
export function dailySyncLabel(): string {
  if (appState.dailySaveState === 'saving') return '儲存中…';
  if (appState.dailySaveState === 'conflict') return '兩個分頁改到同一格，你打的字還在。看一下另一個分頁再改一次。';
  if (appState.dailySaveState === 'error') return '存不起來！先不要關掉這個頁面';
  if (appState.dailySyncConflictCount) return `有 ${appState.dailySyncConflictCount} 個地方要你選`;
  if (appState.dailySyncBlockedCount) return `有 ${appState.dailySyncBlockedCount} 筆傳不上去`;
  if (appState.dailySyncPendingCount) return `有 ${appState.dailySyncPendingCount} 筆還沒上傳`;
  if (appState.dailySyncStatusUnknown) return '存在手機了，還不確定有沒有上傳';
  if (appState.daily.report.shared && appState.lastPulledAt) return '✓ 日報已上傳';
  return appState.dailyLastSavedAt ? `✓ 已存在手機 ${appState.dailyLastSavedAt}` : '會自動存在手機';
}
export const readOnlyDailyActions = new Set(['toggle-basics', 'toggle-trade', 'toggle-preview', 'toggle-contact', 'toggle-special', 'toggle-material', 'toggle-material-type', 'copy', 'copy-safety-card', 'copy-finalized', 'fix-entry']);
export function updateDailySaveStatus(): void { notifyReact(); }
