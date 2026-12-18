import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { put, list } from '../../src/data/db.js';
import { exportMemories } from '../../src/data/daily-repository';
import { DEFAULT_HOME_VISIBILITY, effectiveHomeVisibility, loadHomeVisibility, saveHomeVisibility } from '../../src/today/home-visibility';

const persist = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../../src/data/memory-partition', () => ({ persistActiveMemoryPartition: async () => { persist.calls += 1; return true; } }));
beforeEach(() => { persist.calls = 0; vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => vi.unstubAllGlobals());

describe('首頁顯示設定', () => {
  it('沒有列時回傳預設全開', async () => { expect(await loadHomeVisibility()).toEqual(DEFAULT_HOME_VISIBILITY); });
  it('儲存後可讀回並觸發分區保存', async () => {
    await saveHomeVisibility({ daily: true, safetyCard: false, water: false, finalize: true });
    expect(await loadHomeVisibility()).toEqual({ daily: true, safetyCard: false, water: false, finalize: true });
    expect(persist.calls).toBe(1);
  });
  it('欄位缺漏或型別錯誤用預設補，原列不被刪除', async () => {
    await put('app_settings', { id: 'home-visibility', water: false, daily: 'no', extra: 1 });
    expect(await loadHomeVisibility()).toEqual({ ...DEFAULT_HOME_VISIBILITY, water: false });
    expect((await list('app_settings')).find((row: { id: string }) => row.id === 'home-visibility')).toMatchObject({ extra: 1, daily: 'no' });
  });
  it('記憶備份匯出帶上 home-visibility', async () => {
    await saveHomeVisibility({ daily: false, safetyCard: true, water: true, finalize: true });
    const backup = await exportMemories();
    expect(backup.data.app_settings).toContainEqual({ id: 'home-visibility', daily: false, safetyCard: true, water: true, finalize: true });
  });
  it('日報關閉時職安卡與定稿視為關閉', () => {
    expect(effectiveHomeVisibility({ daily: false, safetyCard: true, water: true, finalize: true })).toEqual({ daily: false, safetyCard: false, water: true, finalize: false });
    expect(effectiveHomeVisibility(DEFAULT_HOME_VISIBILITY)).toEqual(DEFAULT_HOME_VISIBILITY);
  });
});
