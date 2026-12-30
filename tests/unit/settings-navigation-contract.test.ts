import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { settingsMarkup, appState, settingsState } from './helpers/react-settings';
import { SettingsHome, MasterSettings, MemoryReview, BackupSettings } from '../../src/app/react-settings';

describe('React 設定導覽契約', () => {
  it('六格與四鍵的所有入口', () => {
    const html = settingsMarkup(SettingsHome);
    for (const hash of ['daily/trade-tasks', 'daily/locations', 'daily/materials', 'daily/templates', 'water', 'daily/sites', 'account', 'debug', 'data', 'home']) expect(html).toContain('href="#settings/' + hash + '"');
    expect(html.match(/href="#settings\/account"/g)).toHaveLength(1);
  });
  it('零筆候選不出現提醒列，有候選才連到審核', () => {
    expect(settingsMarkup(SettingsHome)).not.toContain('href="#settings/memory"');
    const html = settingsMarkup(SettingsHome, () => { appState.memoryCandidates = [{ key: 'sites:1' }, { key: 'sites:2' }] as never; });
    expect(html).toContain('2 筆新詞等你確認');
    expect(html).toContain('href="#settings/memory"');
  });
  it('本機模式顯示待同步 0 筆與登入提示', () => {
    const html = settingsMarkup(SettingsHome);
    for (const text of ['本機模式', '待同步 0 筆', '登入後可共用工地']) expect(html).toContain(text);
    expect(html).not.toContain('未同步');
  });
  it('共用長工地名、待同步與唯讀狀態都看得到', () => {
    const name = '超長工地名稱'.repeat(8);
    const html = settingsMarkup(SettingsHome, () => Object.assign(appState, { accountAuth: { enabled: true, session: null, user: { id: 'u' } }, accountSites: [{ id: 's', name, role: 'viewer' }], accountActiveSiteId: 's', accountActiveSiteRole: 'viewer', accountPendingCount: 3 }));
    for (const text of [name, '待同步 3 筆（未同步）', '唯讀：']) expect(html).toContain(text);
    expect(html).not.toContain('登入後可共用工地');
    Object.assign(appState, { accountActiveSiteId: null, accountActiveSiteRole: null });
  });
  it('每個主檔有獨立路由', () => { const html = settingsMarkup(SettingsHome); for (const key of ['sites', 'trade-tasks', 'locations', 'materials', 'templates']) expect(html).toContain('href="#settings/daily/' + key + '"'); });
  it('審核入口即使空清單仍可直接開啟', () => { expect(settingsMarkup(MemoryReview)).toContain('目前沒有待審核的記憶'); });
  it('首頁不重複全站日報導覽', () => { expect(settingsMarkup(SettingsHome)).not.toContain('返回日報'); });
  it('首頁不記錄水位返回來源', () => { expect(settingsMarkup(SettingsHome)).not.toContain('返回水位'); });
  it('材料類型主頁搜尋兼新增且不另開新增 Sheet', () => { const html = settingsMarkup(MasterSettings, () => { settingsState.activeSection = 'materials'; }); expect(html).toContain('搜尋或新增材料類型'); expect(html).not.toContain('aria-label="新增材料類型"'); expect(html).not.toContain('data-settings-form="add"'); });
  it('材料詳細 Sheet 保留四種欄位與管理入口', () => { const html = settingsMarkup(MasterSettings, () => { settingsState.activeSection = 'materials'; appState.materialTypes = [{ id: 'm', name: '鋼筋' }] as never; }); for (const text of ['品名', '規格', '供應商', '單位', '改名', '刪除類型']) expect(html).toContain(text); expect(html).toContain('aria-label="鋼筋"'); });
  it('位置可帶樓層', () => { const html = settingsMarkup(MasterSettings, () => { settingsState.activeSection = 'locations'; settingsState.adding = true; }); for (const text of ['起始樓層', '結束樓層', '位置']) expect(html).toContain(text); });
  it('備份使用檔案選擇與下載', () => { const html = settingsMarkup(BackupSettings); expect(html).toContain('下載記憶備份'); expect(html).toContain('type="file"'); expect(html).toContain('data-memory-backup-import="true"'); });
  it('水位井位由設定直達', () => { expect(settingsMarkup(SettingsHome)).toContain('href="#settings/water"'); });
  it('子頁返回鈕只在殼頂部列，內文不重複', () => { expect(settingsMarkup(MasterSettings)).not.toContain('返回設定'); expect(readFileSync(new URL('../../src/app/react-shell.tsx', import.meta.url), 'utf8')).toContain("label: '← 設定'"); });
});
