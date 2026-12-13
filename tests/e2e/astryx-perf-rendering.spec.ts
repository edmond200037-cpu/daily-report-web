import { expect, test } from '@playwright/test';

const stateModule = '/src/app/state.ts';
const domainModule = '/src/domain/daily.ts';
const storeModule = '/src/app/react-store.ts';

test('長日報列摘要：工種重複與已連接進料對原地資料變更保持即時', async ({ page }) => {
  await page.goto('/#daily');
  await expect(page.getByRole('button', { name: '新增施工紀錄', exact: true })).toBeVisible();
  await page.evaluate(async ([statePath, domainPath, storePath]) => {
    const { appState } = await import(/* @vite-ignore */ statePath);
    const { createTrade, createMaterialEntry } = await import(/* @vite-ignore */ domainPath);
    const { notifyReact } = await import(/* @vite-ignore */ storePath);
    const first = createTrade('鋼筋', '甲廠商', 0);
    const second = createTrade('鋼筋', '甲廠商', 1);
    appState.daily.report.tradeSections = [
      first, second, ...Array.from({ length: 36 }, (_, i) => createTrade('測試工種' + i, '測試廠商' + i, i + 2)),
    ];
    appState.daily.report.standaloneMaterialEntries = [{
      ...createMaterialEntry(0), itemName: '連接驗證鋼筋', entryType: 'independent', connectedTradeSectionId: first.id,
    }];
    notifyReact();
  }, [stateModule, domainModule, storeModule]);
  const rows = page.locator('[data-trade]');
  await expect(rows).toHaveCount(38);
  await expect(rows.filter({ hasText: '可能重複' })).toHaveCount(2);
  await expect(page.locator('[data-material]')).toContainText('已連接：鋼筋｜甲廠商');

  await page.evaluate(async ([statePath, storePath]) => {
    const { appState } = await import(/* @vite-ignore */ statePath);
    const { notifyReact } = await import(/* @vite-ignore */ storePath);
    appState.daily.report.tradeSections[1].vendorNameSnapshot = '乙廠商';
    appState.daily.report.standaloneMaterialEntries[0].connectedTradeSectionId = appState.daily.report.tradeSections[1].id;
    notifyReact();
  }, [stateModule, storeModule]);
  await expect(rows.filter({ hasText: '可能重複' })).toHaveCount(0);
  await expect(page.locator('[data-material]')).toContainText('已連接：鋼筋｜乙廠商');
});

test('唯讀預覽展開時才顯示工項，同列可收起、切換列不保留前筆', async ({ page }) => {
  await page.goto('/#daily');
  await expect(page.getByRole('button', { name: '新增施工紀錄', exact: true })).toBeVisible();
  await page.evaluate(async ([statePath, domainPath, storePath]) => {
    const { appState } = await import(/* @vite-ignore */ statePath);
    const { createTrade, createWorkItem } = await import(/* @vite-ignore */ domainPath);
    const { notifyReact } = await import(/* @vite-ignore */ storePath);
    appState.accountActiveSiteId = 'viewer-test-not-a-real-site';
    appState.accountActiveSiteRole = 'viewer';
    appState.daily.report.tradeSections = [
      { ...createTrade('鋼筋', '甲廠商', 0), workerCount: '3', workItems: [{ ...createWorkItem(0), taskTextSnapshot: '綁紮柱筋' }] },
      { ...createTrade('模板', '乙廠商', 1), workerCount: '2', workItems: [{ ...createWorkItem(0), taskTextSnapshot: '拆除側模' }] },
    ];
    notifyReact();
  }, [stateModule, domainModule, storeModule]);
  const first = page.getByRole('button', { name: '鋼筋｜甲廠商', exact: true });
  const second = page.getByRole('button', { name: '模板｜乙廠商', exact: true });
  const details = page.locator('[data-daily-section="trade"] pre');
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toHaveCount(0);
  await first.click();
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  await expect(details).toHaveText('鋼筋：甲廠商3工-綁紮柱筋。');
  await second.click();
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toHaveText('模板：乙廠商2工-拆除側模。');
  await second.click();
  await expect(details).toHaveCount(0);
});
