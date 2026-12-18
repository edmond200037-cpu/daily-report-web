import { notifyAction } from '../../app/react-confirm';
import { renderApp } from '../../main';
import { app, appState } from '../../app/state';
import { normalizeName } from '../../format/normalization';
import { notifyReact } from '../../app/react-store';
import { scheduleBackgroundSync, isReadOnlySite } from '../../app/sync-runtime';
import { finalizeDailyReport } from '../../data/daily-repository';
import { formatDailyReport } from '../daily-formatter';
import { formatSafetyCardReport, safetyCardGroupIssues } from '../safety-card-formatter';
import { validateTrade, validateDailyForFinalization } from '../daily-validator';
import { applyContactPlannedDate, applyMaterialEntry, contactForReport, applyContactEntry } from '../entry-workflow';
import { updateDailySaveStatus } from './daily-view';
import { materialValidation } from './material-view';
import { appendPendingContactTask } from './contact-view';
import { persistEntryDraft, showEntrySaveError, commitInputMemories, capturePendingWork } from './daily-entry';

/** The field may sit in a bottom sheet that is still opening, so retry a few frames until it takes focus; then leave focus alone. */
export function scrollAndFocus(selector: string, frames = 15): void {
  const input = app.querySelector<HTMLElement>(selector);
  input?.scrollIntoView({ block: 'center' });
  input?.focus({ preventScroll: true });
  if (frames > 0 && document.activeElement !== input) requestAnimationFrame(() => scrollAndFocus(selector, frames - 1));
}

const switching = () => appState.workspaceSwitching || appState.dateSwitching;
const cannotEdit = () => switching() || isReadOnlySite();

function tradeFieldSelector(id: string): string {
  const trade = appState.daily.trade(id)!;
  const issue = validateTrade(trade, appState.daily.linkedMaterialEntries(id))[0]?.field;
  const name = (issue === 'vendor' ? 'vendorNameSnapshot' : issue === 'workerCount' ? 'workerCount' : issue === 'trade' ? 'tradeNameSnapshot' : '');
  return name ? `[data-trade-editor="${CSS.escape(trade.id)}"] [data-daily-field="${name}"]` : `[data-continuous-work="${CSS.escape(trade.id)}"]`;
}

export async function focusTrade(id: string): Promise<HTMLElement | null> {
  if (!appState.daily.trade(id)) return null;
  appState.daily.expandedId = id;
  await renderApp();
  if (!appState.daily.trade(id)) return null;
  const selector = tradeFieldSelector(id);
  scrollAndFocus(selector);
  return app.querySelector<HTMLElement>(selector);
}

/** 開啟工班職安卡面板；第一次開啟時建立 group 並補一列空白職稱。 */
export function openSafetyCardPanel(groupKey: string, returnToPreview = false): boolean {
  if (cannotEdit()) return false;
  const group = appState.daily.ensureSafetyCardGroup(groupKey);
  if (!group) return false;
  if (!group.safetyRoles.length) appState.daily.addSafetyRole(group.id);
  appState.safetyCardPanel = { groupKey, returnToPreview };
  notifyReact();
  return true;
}

export function closeSafetyCardPanel(): void {
  if (appState.safetyCardPanel?.returnToPreview) appState.safetyCardReopenPreview = true;
  appState.safetyCardPanel = null;
  notifyReact();
}

export async function finishTrade(id: string): Promise<void> {
  if (cannotEdit() || appState.entryComposing || !appState.daily.trade(id)) return;
  capturePendingWork();
  const issues = appState.daily.complete(id);
  try {
    await appState.daily.flush();
    persistEntryDraft();
  } catch (error) {
    appState.daily.expandedId = id;
    showEntrySaveError(error);
    return;
  }
  await renderApp();
  if (issues.length) {
    await notifyAction('尚未完成：\n' + issues.join('\n'));
    if (appState.daily.trade(id)) app.querySelector<HTMLInputElement>(tradeFieldSelector(id))?.focus();
    return;
  }
  void commitInputMemories(false).catch(showEntrySaveError);
}

export async function saveMaterial(): Promise<void> {
  const editor = appState.materialEditor;
  if (cannotEdit() || !editor) return;
  const errors = materialValidation(editor.value);
  if (errors.length) {
    editor.errors = errors;
    await renderApp();
    app.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return;
  }
  try {
    // Reuse the draft UUID if persistence fails and the user retries.
    const id = editor.originalId ?? editor.id.replace(/^draft:/, '');
    const entry = { ...editor.value, id };
    await appState.daily.flush((draft) => applyMaterialEntry(draft, entry));
    if (editor === appState.materialEditor) appState.materialEditor = null;
    await renderApp();
    void commitInputMemories().catch(showEntrySaveError);
  } catch (error) { await notifyAction(error instanceof Error ? error.message : '儲存進料失敗，已保留草稿。'); }
}

export async function saveContact(): Promise<void> {
  const editor = appState.contactEditor;
  if (cannotEdit() || !editor || appState.entryComposing || appState.contactSearchComposing) return;
  if (editor.taskDetails?.trim() && !editor.taskQuery.trim()) {
    await notifyAction('請輸入數量／規格所屬的工作內容，再完成這筆。');
    app.querySelector<HTMLInputElement>('#contact-task')?.focus();
    return;
  }
  appendPendingContactTask();
  applyContactPlannedDate(editor);
  const contact = contactForReport(editor.value);
  const { tradeNameSnapshot, vendorNameSnapshot, items } = contact;
  const error = !tradeNameSnapshot ? '請選擇工種。'
    : !vendorNameSnapshot ? '請選擇廠商。'
    : !items.length ? '請至少加入一個施工項目。'
    : new Set(items.map((item) => normalizeName(item.content))).size !== items.length ? '同一筆聯絡事項不可重複施工項目。' : '';
  if (error) {
    editor.errors = [error];
    appState.activeContactSearch = null;
    await renderApp();
    app.querySelector<HTMLInputElement>(!tradeNameSnapshot ? '#contact-trade' : !vendorNameSnapshot ? '#contact-vendor' : '#contact-task')?.focus();
    return;
  }
  try {
    app.inert = true;
    appState.lastContactDate = editor.plannedDate ?? '';
    await appState.daily.flush((draft) => applyContactEntry(draft, { ...contact, id: editor.originalId ?? editor.id }));
    appState.activeContactSearch = null;
    appState.contactEditor = null;
    persistEntryDraft();
    await renderApp();
    void commitInputMemories(false).catch(showEntrySaveError);
  } catch (error) { await notifyAction(error instanceof Error ? error.message : '儲存聯絡事項失敗，已保留草稿。'); }
  finally { app.inert = false; }
}

async function copyText(output: string, feedback: string): Promise<void> {
  await navigator.clipboard.writeText(output);
  appState.dailyCopyFeedback = feedback;
  notifyReact();
  window.setTimeout(() => {
    if (appState.dailyCopyFeedback === feedback) { appState.dailyCopyFeedback = ''; notifyReact(); }
  }, 2400);
}

export async function copyDaily(): Promise<void> {
  if (switching()) return;
  if (appState.contactEditor) { await notifyAction('請先完成或取消聯絡草稿。'); return; }
  await copyText(formatDailyReport(appState.daily.report), '已複製完整日報。');
}

export async function copySafetyCard(): Promise<void> {
  if (switching()) return;
  const report = appState.daily.report;
  const output = formatSafetyCardReport(report);
  if (!output || safetyCardGroupIssues(report).length) return;
  await copyText(output, '已複製職安卡。');
}

export async function finalizeDaily(): Promise<void> {
  if (cannotEdit() || appState.finalizeInFlight) return;
  if (appState.contactEditor) { await notifyAction('請先完成或取消聯絡草稿，再定稿。'); return; }
  appState.finalizeInFlight = true;
  try {
    capturePendingWork(); await appState.daily.flush();
    const issues = validateDailyForFinalization(appState.daily.report);
    if (issues.length) { await notifyAction('尚未完成：\n' + issues.join('\n')); return; }
    const epoch = appState.activeSyncEpoch;
    const submitted = structuredClone(appState.daily.report);
    const finalized = await finalizeDailyReport(submitted, formatDailyReport(submitted));
    if (epoch !== appState.activeSyncEpoch) return;
    try {
      await navigator.clipboard.writeText(finalized.outputText);
      if (epoch !== appState.activeSyncEpoch) return;
      appState.dailyCopyFeedback = finalized.created ? '已在本機定稿並複製；草稿已保留。' : '內容未變，已再次複製。';
    } catch {
      if (epoch !== appState.activeSyncEpoch) return;
      appState.dailyCopyFeedback = '本機已定稿，但剪貼簿未允許寫入；請再按「複製」。';
    }
    appState.dailyCopyFeedback += ' 記憶與草稿同步於背景處理，定稿快照保存在此裝置。';
    void commitInputMemories(false, submitted).then(scheduleBackgroundSync).catch((error) => {
      if (epoch !== appState.activeSyncEpoch) return;
      appState.dailyCopyFeedback = '本機定稿已保留；記憶更新待重試：' + (error instanceof Error ? error.message : '保存失敗');
      updateDailySaveStatus();
    });
  } catch (error) { await notifyAction(error instanceof Error ? error.message : '定稿失敗，原草稿已保留。'); }
  finally { appState.finalizeInFlight = false; await renderApp(); }
}
