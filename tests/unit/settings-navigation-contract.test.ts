import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { settingsMarkup, appState, settingsState } from './helpers/react-settings';
import { SettingsHome, MasterSettings, MemoryReview, BackupSettings, HomeVisibilitySettings } from '../../src/app/react-settings';

describe('React 設定導覽契約', () => {
  it('首頁以 List 提供主檔分組', () => { const html = settingsMarkup(SettingsHome); expect(html).toContain('astryx-list'); expect(html).not.toContain('astryx-card'); expect(html).toContain('主檔'); });
  it('首頁提供本機狀態及共編入口', () => { const html = settingsMarkup(SettingsHome); expect(html).toContain('本機模式'); expect(html).toContain('href="#settings/account"'); });
  it('每個主檔有獨立路由', () => { const html = settingsMarkup(SettingsHome); for (const key of ['sites', 'trade-tasks', 'locations', 'materials', 'templates']) expect(html).toContain('href="#settings/daily/' + key + '"'); });
  it('首頁顯示為獨立分頁入口，位於主檔之前', () => { const html = settingsMarkup(SettingsHome); expect(html).toContain('href="#settings/home"'); expect(html).not.toContain('data-settings-home-visibility'); expect(html.indexOf('首頁顯示')).toBeLessThan(html.indexOf('主檔')); });
  it('首頁顯示分頁提供四個開關，順序同首頁', () => { const html = settingsMarkup(HomeVisibilitySettings); const at = ['施工日報', '職安卡', '水位', '定稿複製'].map((text) => html.indexOf(text, html.indexOf('data-settings-home-visibility'))); expect(at.every((n) => n > 0)).toBe(true); expect([...at].sort((a, b) => a - b)).toEqual(at); });
  it('首頁不重複全站日報導覽', () => { expect(settingsMarkup(SettingsHome)).not.toContain('返回日報'); });
  it('首頁不記錄水位返回來源', () => { expect(settingsMarkup(SettingsHome)).not.toContain('返回水位'); });
  it('材料類型主頁搜尋兼新增且不另開新增 Sheet', () => { const html = settingsMarkup(MasterSettings, () => { settingsState.activeSection = 'materials'; }); expect(html).toContain('搜尋或新增材料類型'); expect(html).not.toContain('aria-label="新增材料類型"'); expect(html).not.toContain('data-settings-form="add"'); });
  it('材料詳細 Sheet 保留四種欄位與管理入口', () => { const html = settingsMarkup(MasterSettings, () => { settingsState.activeSection = 'materials'; appState.materialTypes = [{ id: 'm', name: '鋼筋' }] as never; }); for (const text of ['品名', '規格', '供應商', '單位', '改名', '刪除類型']) expect(html).toContain(text); expect(html).toContain('aria-label="鋼筋"'); });
  it('位置可帶樓層', () => { const html = settingsMarkup(MasterSettings, () => { settingsState.activeSection = 'locations'; settingsState.adding = true; }); for (const text of ['起始樓層', '結束樓層', '位置']) expect(html).toContain(text); });
  it('備份使用檔案選擇與下載', () => { const html = settingsMarkup(BackupSettings); expect(html).toContain('下載記憶備份'); expect(html).toContain('type="file"'); expect(html).toContain('data-memory-backup-import="true"'); });
  it('水位井位由設定直達', () => { expect(settingsMarkup(SettingsHome)).toContain('href="#settings/water"'); });
  it('子頁返回鈕只在殼頂部列，內文不重複', () => { expect(settingsMarkup(MasterSettings)).not.toContain('返回設定'); expect(readFileSync(new URL('../../src/app/react-shell.tsx', import.meta.url), 'utf8')).toContain("label: '← 設定'"); });
  it('審核入口即使空清單仍可使用', () => { const html = settingsMarkup(MemoryReview); expect(html).toContain('目前沒有待審核的記憶'); expect(settingsMarkup(SettingsHome)).toContain('href="#settings/memory"'); });
});
