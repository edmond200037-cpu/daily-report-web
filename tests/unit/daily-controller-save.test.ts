import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DailyController } from '../../src/daily/daily-controller';
import { createDailyDraft, createTrade, createWorkItem } from '../../src/domain/daily';
import { saveDailyDraft } from '../../src/data/daily-repository';
import { DailyEditConflict } from '../../src/daily/input-workflow';

vi.mock('../../src/data/daily-repository', () => ({ saveDailyDraft: vi.fn() }));
beforeEach(() => { vi.stubGlobal('window', { clearTimeout, setTimeout, dispatchEvent: vi.fn() }); vi.mocked(saveDailyDraft).mockReset(); });
afterEach(() => vi.unstubAllGlobals());

describe('日報保存期間的編輯', () => {
  it('已載入的草稿導覽不保存，初次空草稿仍可明確 flush 保存', async () => {
    vi.mocked(saveDailyDraft).mockImplementation(async (report) => structuredClone(report));
    const state = vi.fn();
    const loaded = new DailyController(createDailyDraft(), state, true);
    loaded.update(() => undefined); loaded.switchTab('special'); await loaded.flush();
    expect(loaded.hasPendingSave).toBe(false);
    expect(saveDailyDraft).not.toHaveBeenCalled(); expect(state).not.toHaveBeenCalled();
    const fresh = new DailyController(); await fresh.flush(); await fresh.flush();
    expect(saveDailyDraft).toHaveBeenCalledTimes(1);
  });

  it('輸入不等 debounce，立即排入保存並合併同輪連續輸入', async () => {
    vi.mocked(saveDailyDraft).mockImplementation(async (report) => structuredClone(report));
    const controller = new DailyController();
    for (let i = 0; i < 100; i++) controller.update(() => { controller.report.siteNameSnapshot = `工地${i}`; });
    await Promise.resolve();
    expect(saveDailyDraft).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveDailyDraft).mock.calls[0][0].siteNameSnapshot).toBe('工地99');
    await controller.flush();
    expect(saveDailyDraft).toHaveBeenCalledTimes(1);
  });

  it('已保存內容反覆 flush 與純 UI 頁籤切換不寫入或更新保存狀態', async () => {
    vi.mocked(saveDailyDraft).mockImplementation(async (report) => structuredClone(report));
    const state = vi.fn(); const controller = new DailyController(undefined, state);
    await controller.flush(); state.mockClear();
    const stamp = controller.report.updatedAt;
    controller.switchTab('contacts');
    for (let i = 0; i < 50; i++) await controller.flush();
    expect(saveDailyDraft).toHaveBeenCalledTimes(1);
    expect(state).not.toHaveBeenCalled();
    expect(controller.report.updatedAt).toBe(stamp);
  });

  it('保存失敗保留編輯與待保存狀態，重試成功才清除', async () => {
    vi.mocked(saveDailyDraft).mockRejectedValueOnce(new Error('配額不足'));
    const controller = new DailyController();
    controller.update(() => { controller.report.siteNameSnapshot = '保留內容'; });
    await expect(controller.flush()).rejects.toThrow('配額不足');
    expect(controller.report.siteNameSnapshot).toBe('保留內容');
    expect(controller.hasPendingSave).toBe(true);
    vi.mocked(saveDailyDraft).mockImplementation(async (report) => structuredClone(report));
    await controller.flush();
    expect(controller.hasPendingSave).toBe(false);
  });

  it('保存中繼續輸入只序列化保存最新內容，不提早宣告已保存', async () => {
    let release!: () => void;
    vi.mocked(saveDailyDraft).mockImplementationOnce(async (report) => { await new Promise<void>((resolve) => { release = resolve; }); return structuredClone(report); });
    vi.mocked(saveDailyDraft).mockImplementation(async (report) => structuredClone(report));
    const state = vi.fn(); const controller = new DailyController(undefined, state);
    controller.update(() => { controller.report.siteNameSnapshot = '第一版'; });
    await Promise.resolve();
    expect(controller.hasPendingSave).toBe(true);
    for (let i = 0; i < 100; i++) controller.update(() => { controller.report.siteNameSnapshot = `後續${i}`; });
    const pending = controller.flush(); release(); await pending;
    expect(saveDailyDraft).toHaveBeenCalledTimes(2);
    expect(vi.mocked(saveDailyDraft).mock.calls[1][0].siteNameSnapshot).toBe('後續99');
    expect(state.mock.calls.filter(([value]) => value === 'saved')).toHaveLength(1);
    expect(controller.hasPendingSave).toBe(false);
  });

  it('衝突顯示專用保存狀態，重試前仍保留編輯與原 baseline', async () => {
    const report = createDailyDraft(null, '原工地', '2026-09-30');
    const onState = vi.fn(); const controller = new DailyController(report, onState);
    controller.report.siteNameSnapshot = '本分頁';
    vi.mocked(saveDailyDraft).mockRejectedValueOnce(new DailyEditConflict([]));
    await expect(controller.flush()).rejects.toThrow('編輯衝突');
    expect(onState).toHaveBeenLastCalledWith('conflict');
    expect(controller.report.siteNameSnapshot).toBe('本分頁');
    vi.mocked(saveDailyDraft).mockImplementationOnce(async (submitted) => structuredClone(submitted));
    await controller.flush();
    expect(vi.mocked(saveDailyDraft).mock.calls[1][1]?.siteNameSnapshot).toBe('原工地');
    expect(onState).toHaveBeenLastCalledWith('saved');
  });
  it('保存返回時保留後續文字，並保留 repository 合併的遠端人數', async () => {
    const report = createDailyDraft(null, '測試', '2026-09-30');
    const trade = createTrade('水電', '甲公司', 0); trade.workerCount = '2';
    const work = createWorkItem(0); work.taskTextSnapshot = '配管';
    trade.workItems.push(work); report.tradeSections.push(trade);
    const controller = new DailyController(report);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(saveDailyDraft).mockImplementationOnce(async (submitted) => {
      await gate; const result = structuredClone(submitted); result.tradeSections[0].workerCount = '5'; return result;
    });
    const saving = controller.flush(); await Promise.resolve();
    controller.report.tradeSections[0].workItems[0].taskTextSnapshot = '配管與測試';
    release(); await saving;
    expect(controller.report.tradeSections[0].workerCount).toBe('5');
    expect(controller.report.tradeSections[0].workItems[0].taskTextSnapshot).toBe('配管與測試');
    vi.mocked(saveDailyDraft).mockImplementationOnce(async (submitted) => structuredClone(submitted));
    await controller.flush();
    const [submitted, baseline] = vi.mocked(saveDailyDraft).mock.calls[1];
    expect(submitted.tradeSections[0].workItems[0].taskTextSnapshot).toBe('配管與測試');
    expect(baseline?.tradeSections[0].workItems[0].taskTextSnapshot).toBe('配管');
    expect(baseline?.tradeSections[0].workerCount).toBe('5');
  });
});

it('編輯器提交失敗後，放棄輸入不會在下次自動保存時寫回', async () => {
  const controller = new DailyController();
  vi.mocked(saveDailyDraft).mockRejectedValueOnce(new Error('交易失敗')).mockImplementation(async (draft) => structuredClone(draft));
  await expect(controller.flush((draft) => { draft.siteNameSnapshot = '待提交'; })).rejects.toThrow('交易失敗');
  expect(controller.report.siteNameSnapshot).toBe('');
  await controller.flush();
  expect(vi.mocked(saveDailyDraft).mock.calls[1][0].siteNameSnapshot).toBe('');
});
