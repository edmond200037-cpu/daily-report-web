import { test, expect } from '@playwright/test';
import { DailyUI, closeDailySettings, openDailySettings } from './helpers/daily-ui';
import { Metrics } from './helpers/metrics';
import { datesFor, shiftISO } from './helpers/report-date';
import { formatDate } from '../../src/format/date-format';

const dates = datesFor(process.env.DAILY_E2E_DATE!);

test('職安卡預覽可展開填寫，勾選工項獨立複製並保存', async ({ page, context }, info) => {
  const ui = new DailyUI(page, new Metrics(page, info));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.setFixedTime(new Date(dates.fixedTime));
  await page.goto('/#daily');
  await page.getByRole('combobox', { name: '工地名稱' }).fill('測試工地');
  await page.getByRole('option', { name: '測試工地', exact: true }).click();
  await ui.action('add-trade').click();
  await ui.chooseTrade('模板');
  await page.locator('[data-daily-field="vendorNameSnapshot"]').fill('甲廠商');
  await page.locator('[data-daily-field="workerCount"]').fill('3');
  const work = page.getByRole('combobox', { name: '搜尋或輸入下一個工項' });
  for (const task of ['組模', '拆模']) {
    await work.fill(task);
    await work.press('Enter');
    await expect(page.locator('[data-inline-work]').last()).toHaveValue(task);
  }
  const holders = page.getByLabel('職安卡取得人數');
  await expect(holders).toBeHidden();
  await ui.action('finish-entry').click();
  await ui.action('toggle-preview').click();
  await page.getByRole('button', { name: '填寫', exact: true }).click();
  await expect(holders).toBeFocused();
  await holders.fill('2');
  const assemble = page.getByRole('button', { name: '組模', exact: true });
  const disassemble = page.getByRole('button', { name: '拆模', exact: true });
  await expect(assemble).toHaveAttribute('aria-pressed', 'true');
  await disassemble.click();
  await assemble.click();
  await ui.action('finish-entry').click();
  await ui.action('toggle-preview').click();
  const clipboard = () => page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r', ''));
  await ui.action('copy-safety-card').click();
  await expect.poll(clipboard).toBe(`測試工地:${dates.reportText}\n職安卡:\n\n模板工班:\n拆模(3工-2工已取得、1工未取得)。`);
  await ui.action('copy').click();
  await expect.poll(clipboard).toContain('組模');
  expect(await clipboard()).toContain('拆模');
  expect(await clipboard()).not.toContain('職安卡');
  await page.reload();
  await page.locator('[data-trade]').click();
  await page.getByRole('button', { name: /職安卡 2\/3/ }).click();
  await expect(holders).toHaveValue('2');
  await expect(assemble).toHaveAttribute('aria-pressed', 'false');
  await expect(disassemble).toHaveAttribute('aria-pressed', 'true');
});

test('離線換日到期前帶入聯絡、到期轉施工，重載後保留一筆', async ({ page, context }, info) => {
  const ui = new DailyUI(page, new Metrics(page, info));
  await page.clock.setFixedTime(new Date(dates.fixedTime));
  await page.goto('/#daily');
  await ui.action('add-contact').click();
  await ui.chooseTrade('油漆');
  await page.getByRole('combobox', { name: '聯絡廠商' }).fill('乙廠商');
  const due = shiftISO(dates.reportISO, 3);
  await page.getByLabel('聯絡預定日期', { exact: true }).fill(due);
  await page.getByRole('combobox', { name: '聯絡工項' }).fill('天花板補漆');
  await ui.action('contact-add-task').click();
  await ui.action('save-contact').click();
  const contacts = page.locator('[data-contact-card]');
  const trades = page.locator('[data-trade]');
  await expect(contacts).toHaveCount(1);

  await context.setOffline(true);
  for (const date of [shiftISO(dates.reportISO, 1), shiftISO(dates.reportISO, 2), due]) {
    await page.clock.setFixedTime(new Date(datesFor(date).fixedTime));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    // Wait for the new day and its save, so the next switch cannot pass on the old screen.
    await expect(page.locator('.daily-context')).toContainText(formatDate(date));
    await expect(page.locator('[data-save-status]')).toHaveAttribute('data-state', 'saved');
    await expect(contacts).toHaveCount(date === due ? 0 : 1);
    await expect(trades).toHaveCount(date === due ? 1 : 0);
  }
  await expect(trades).toContainText('天花板補漆');
  await expect(page.getByRole('status').filter({ hasText: '加入今日預定的聯絡事項' })).toBeVisible();

  // The Vite E2E origin has no service worker. Reload only after restoring the local connection.
  await context.setOffline(false);
  await page.reload();
  await expect(trades).toHaveCount(1);
  await expect(trades).toContainText('天花板補漆');
  await expect(contacts).toHaveCount(0);
});

test('到期提示：當天已有日報只提示，按加入後一筆，重載仍一筆', async ({ page }, info) => {
  const ui = new DailyUI(page, new Metrics(page, info));
  const due = dates.reportISO;
  await page.clock.setFixedTime(new Date(dates.fixedTime));
  await page.goto('/#daily');
  await page.getByRole('combobox', { name: '工地名稱' }).fill('測試工地');
  await page.getByRole('option', { name: '測試工地', exact: true }).click();
  const header = page.locator('.daily-context');
  const saved = page.locator('[data-save-status]');
  await expect(saved).toHaveAttribute('data-state', 'saved');
  const openDate = async (date: string) => {
    const settings = await openDailySettings(page);
    await settings.getByLabel('日報日期', { exact: true }).fill(date);
    await expect(header).toContainText(formatDate(date));
    await closeDailySettings(settings);
  };

  await openDate(shiftISO(due, -1));
  await ui.action('add-contact').click();
  await ui.chooseTrade('油漆');
  await page.getByRole('combobox', { name: '聯絡廠商' }).fill('乙廠商');
  await page.getByLabel('聯絡預定日期', { exact: true }).fill(due);
  await page.getByRole('combobox', { name: '聯絡工項' }).fill('天花板補漆');
  await ui.action('contact-add-task').click();
  await ui.action('save-contact').click();
  await expect(page.locator('[data-contact-card]')).toHaveCount(1);
  await expect(saved).toHaveAttribute('data-state', 'saved');

  await openDate(due);
  const add = page.getByRole('button', { name: /加入施工紀錄/ });
  const trades = page.locator('[data-trade]');
  await expect(add).toHaveCount(1);
  await expect(trades).toHaveCount(0);
  await expect(page.locator('[data-contact-card]')).toHaveCount(0);
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await add.click();
  await expect(trades).toHaveCount(1);
  await expect(trades).toContainText('天花板補漆');
  await expect(add).toHaveCount(0);
  await expect(saved).toHaveAttribute('data-state', 'saved');

  await page.reload();
  await expect(header).toContainText(formatDate(due));
  await expect(trades).toHaveCount(1);
  await expect(trades).toContainText('天花板補漆');
  await expect(add).toHaveCount(0);
});
