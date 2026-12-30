import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { settingsMarkup, settingsState } from './helpers/react-settings';
import { SettingsHome, MasterSettings, HomeVisibilitySettings } from '../../src/app/react-settings';

const counts = { trades: 12, locations: 8, materials: 5, templates: 3, water: 0, sites: 2 };
const Home = () => createElement(SettingsHome, { counts });

describe('React 設定版面', () => {
  it('六格依序顯示名稱、真實數量與單位（含零），無卡片', () => {
    const html = settingsMarkup(Home);
    const cells = [['工種・廠商', '12 工種'], ['位置', '8 個'], ['材料', '5 類'], ['特殊事項', '3 則'], ['水位井位', '0 井'], ['工地名稱', '2 個']];
    const at = cells.map(([name, amount]) => html.indexOf(`aria-label="${name}，${amount}"`));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).not.toContain('astryx-card');
    expect(html).not.toContain('astryx-list');
  });
  it('缺值顯示「—」而不是假零', () => { expect(settingsMarkup(SettingsHome)).toContain('aria-label="位置，— 個"'); });
  it('偶爾才用四鍵與版本', () => {
    const html = settingsMarkup(Home);
    const at = ['account', 'debug', 'data', 'home'].map((key) => html.indexOf(`href="#settings/${key}"`));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('偶爾才用');
    expect(html).toMatch(/版本 /);
  });
  it('首頁沒有開關，子頁有四個開關且載入前鎖定', () => {
    expect(settingsMarkup(Home)).not.toContain('role="switch"');
    const html = settingsMarkup(HomeVisibilitySettings);
    expect(html.match(/role="switch"/g)).toHaveLength(4);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(4);
    const at = ['施工日報', '職安卡', '水位', '定稿複製'].map((text) => html.indexOf(`>${text}<`));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('顯示');
  });
  it('行內表單使用元件排版及大型控制', () => { const html = settingsMarkup(MasterSettings, () => { settingsState.adding = true; }); expect(html).toContain('data-settings-form="add"'); expect(html).toContain('data-size="lg"'); expect(html).toContain('name="name"'); });
});
