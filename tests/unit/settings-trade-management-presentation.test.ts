import { describe, expect, it } from 'vitest';
import { settingsMarkup, appState, settingsState } from './helpers/react-settings';
import { MasterSettings } from '../../src/app/react-settings';
import { TradeSettings } from '../../src/app/react-settings-trades';
const render = (query = '', readOnly = false) => settingsMarkup(() => query ? TradeSettings({ query }) : MasterSettings(), () => {
  settingsState.activeSection = 'trade-tasks'; settingsState.selectedTradeTypeId = 't';
  appState.settingsTrades = [{ id: 't', name: '鋼筋' }] as never;
  appState.settingsAllTasks = [{ id: 'task', name: '綁紮', tradeTypeId: 't' }] as never;
  appState.settingsAllVendors = [{ id: 'vendor', name: '甲公司', tradeTypeId: 't' }] as never;
  appState.settingsAllJobTitles = [{ id: 'title', name: '板模工', tradeTypeId: 't' }] as never;
  appState.accountActiveSiteId = readOnly ? 'readonly' : null;
  appState.accountActiveSiteRole = readOnly ? 'viewer' : null;
});
describe('React 工種工項廠商管理', () => {
  it('工種主頁列名稱與數量，使用 Sheet 取代原地展開', () => { const html = render(); expect(html).toContain('1 工項 · 1 廠商 · 1 職稱'); expect(html).toContain('aria-label="鋼筋"'); expect(html).not.toContain('toggle-trade-tasks'); });
  it('工項與廠商各有搜尋新增框，標題為改名入口', () => { const html = render(); for (const text of ['綁紮', '甲公司', '搜尋或新增工項', '搜尋或新增廠商']) expect(html).toContain(text); expect(html).not.toContain('篩選詳細內容'); expect(html).not.toContain('＋新增工項'); });
  it('工種刪除留在 Sheet 並以直接 callback 取代事件委派', () => { const html = render(); expect(html).toContain('刪除工種'); expect(html).not.toContain('data-settings-action="delete-trade"'); expect(html).not.toContain('data-settings-form='); });
  it('搜尋工項與廠商皆平鋪顯示值、工種與欄位', () => { expect(render('綁紮')).toContain('綁紮 · 鋼筋 · 工項'); expect(render('甲公司')).toContain('甲公司 · 鋼筋 · 廠商'); expect(render('板模工')).toContain('板模工 · 鋼筋 · 職稱'); expect(render('鋼筋')).toContain('1 工項 · 1 廠商 · 1 職稱'); });
  it('找不到資料時包含廠商搜尋提示', () => { expect(render('不存在')).toContain('找不到符合的工種、工項或廠商。'); });
  it('搜尋框說明包含三種可搜尋資料並可新增工種', () => { expect(render()).toContain('搜尋或新增工種、工項或廠商'); });
  it('唯讀僅能查看，所有寫入入口都隱藏', () => { const html = render('', true); for (const text of ['新增工種', '＋新增工項', '＋新增廠商', '改名', '刪除工種']) expect(html.includes(text), text).toBe(false); expect(html).toContain('甲公司'); });
  it('UI 渲染不會寫入全域 dirty 或編輯狀態', () => { render(); expect(settingsState.dirty).toBe(false); expect(settingsState.editingId).toBeNull(); expect(settingsState.adding).toBe(false); });
  it('所有主要操作使用大型控制', () => { expect(render()).toContain('data-size="lg"'); expect(render()).not.toContain('settings-trade-swipe'); });
});
