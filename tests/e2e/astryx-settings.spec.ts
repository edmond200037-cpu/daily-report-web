import { expect, test, type Locator, type Page } from '@playwright/test';
import { readSettledContrast } from './helpers/contrast';
test.use({ hasTouch: true });
const routes = ['settings', 'settings/home', 'settings/memory', 'settings/daily/sites', 'settings/daily/trade-tasks', 'settings/daily/locations', 'settings/daily/materials', 'settings/daily/templates', 'settings/water', 'settings/data', 'settings/account', 'settings/debug'];
const cells = [['daily/trade-tasks', '工種・廠商'], ['daily/locations', '位置'], ['daily/materials', '材料'], ['daily/templates', '特殊事項'], ['water', '水位井位'], ['daily/sites', '工地名稱']];
const keys = ['account', 'debug', 'data', 'home'];
const gridCell = (page: Page, hash: string) => page.locator(`main a[href="#settings/${hash}"]`);
const amount = async (page: Page, hash: string) => Number((await gridCell(page, hash).getAttribute('aria-label'))!.match(/，(\d+) /)![1]);
/** 中心與四邊內縮 3 的點都命中同一個操作，且寬高 ≥44。 */
async function expectHittable(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const result = await target.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const points = [[r.x + r.width / 2, r.y + r.height / 2], [r.x + 3, r.y + r.height / 2], [r.right - 3, r.y + r.height / 2], [r.x + r.width / 2, r.y + 3], [r.x + r.width / 2, r.bottom - 3]];
    return { width: r.width, height: r.height, hits: points.every(([x, y]) => node.contains(document.elementFromPoint(x, y))) };
  });
  expect(result.width).toBeGreaterThanOrEqual(44);
  expect(result.height).toBeGreaterThanOrEqual(44);
  expect(result.hits).toBe(true);
}
/** 除首頁顯示偏好（app_settings 與其分區快取）外所有本機資料的快照。 */
const localData = (page: Page) => page.evaluate(async () => {
  const modulePath = '/src/data/db.js';
  const { openDatabase } = await import(/* @vite-ignore */ modulePath);
  const db: IDBDatabase = await openDatabase();
  const stores = [...db.objectStoreNames].filter((name) => name !== 'app_settings' && name !== 'memory_partitions').sort();
  const rows = await Promise.all(stores.map((name) => new Promise((resolve) => { const req = db.transaction(name).objectStore(name).getAll(); req.onsuccess = () => resolve([name, req.result]); })));
  db.close();
  return JSON.stringify(rows);
});

for (const width of [360, 390, 430]) test(`設定各路由無水平捲動與大型控制 ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  for (const route of routes) {
    await page.goto(`/#${route}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), route).toBe(true);
    const small = await page.locator('main .astryx-button, main .astryx-text-input, main .astryx-selector, main .astryx-typeahead, main a[href], main .astryx-checkbox-label, main [data-home-visibility-row]').evaluateAll((nodes) => nodes.filter((node) => { const target = node.matches("a") ? node.closest(".astryx-list-item") ?? node : node; const rect = target.getBoundingClientRect(); return rect.height > 0 && rect.height < 44; }).map((node) => node.getAttribute('aria-label') || node.textContent));
    expect(small, route).toEqual([]);
    if (route === 'settings') {
      // 實際點整格左上內縮 3 的位置，確認整格都是可點範圍。
      const box = (await gridCell(page, 'daily/locations').boundingBox())!;
      await page.touchscreen.tap(box.x + 3, box.y + 3);
      await expect(page).toHaveURL(/#settings\/daily\/locations$/);
    }
  }
});

for (const width of [360, 390]) test(`設定首頁格子版面、命中區與入口 ${width}`, async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/#settings');
  await expect(gridCell(page, 'daily/sites')).toHaveAttribute('aria-label', '工地名稱，0 個');
  await expect(gridCell(page, 'memory')).toHaveCount(0);
  // 隔離測試資料：一筆候選工地，讓提醒列出現。
  await page.evaluate(async () => {
    const modulePath = '/src/data/db.js';
    const { openDatabase } = await import(/* @vite-ignore */ modulePath);
    const db: IDBDatabase = await openDatabase();
    await new Promise((resolve) => { const tx = db.transaction('sites', 'readwrite'); tx.objectStore('sites').put({ id: 'e2e-candidate', name: '候選工地', normalizedName: '候選工地', status: 'candidate', usageCount: 1, lastUsedAt: new Date().toISOString() }); tx.oncomplete = resolve; });
    db.close();
  });
  // 換頁再回來即重新讀取，不重整。
  await page.goto('/#today');
  await page.goto('/#settings');
  const reminder = gridCell(page, 'memory');
  await expect(reminder).toContainText('1 筆新詞等你確認');
  // 首屏：版本列在視窗內，文件與內部捲動區都不需垂直捲動。
  const version = page.getByText(/^版本 /);
  const layout = await version.evaluate((node) => {
    const scrollers: string[] = [];
    for (let element = node.parentElement; element; element = element.parentElement) if (/auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight) scrollers.push(element.className);
    return { scrollers, versionBottom: node.getBoundingClientRect().bottom, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight };
  });
  console.log(`settings home ${width}`, JSON.stringify(layout));
  await page.screenshot({ path: info.outputPath(`home-${width}.png`) });
  await page.screenshot({ path: `artifacts/settings-design/e2e-home-${width}.png` });
  expect(layout.scrollWidth).toBeLessThanOrEqual(width);
  expect(layout.versionBottom).toBeLessThanOrEqual(844);
  expect(layout.scrollHeight).toBeLessThanOrEqual(844);
  expect(layout.scrollers).toEqual([]);

  const rects = await Promise.all(cells.map(async ([hash]) => (await gridCell(page, hash).boundingBox())!));
  expect(new Set(rects.map((r) => Math.round(r.x))).size).toBe(2);
  expect(new Set(rects.map((r) => Math.round(r.y))).size).toBe(3);
  expect(new Set(await Promise.all(keys.map(async (key) => Math.round((await gridCell(page, key).boundingBox())!.y)))).size).toBe(1);
  for (const hash of [...cells.map(([hash]) => hash), ...keys, 'memory']) await expectHittable(gridCell(page, hash));
  await expectHittable(page.getByRole('link', { name: '← 今日' }));
  for (const text of [reminder.getByText('1 筆新詞等你確認'), gridCell(page, 'water').getByText('水位井位'), gridCell(page, 'water').getByText('0 井'), gridCell(page, 'home').getByText('首頁顯示'), page.getByText('待同步 0 筆'), version]) {
    expect((await readSettledContrast(text)).ratio).toBeGreaterThanOrEqual(4.5);
  }

  for (const hash of [...cells.map(([hash]) => hash), ...keys, 'memory']) {
    await gridCell(page, hash).click();
    await expect(page).toHaveURL(new RegExp(`#settings/${hash}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const back = page.getByRole('link', { name: '← 設定' });
    await expect(back).toHaveCount(1);
    await back.click();
    await expect(page).toHaveURL(/#settings$/);
  }

  // 模擬（本機測試站沒有帳號）：共用長工地名、唯讀、有待同步。
  await page.evaluate(async () => {
    const [statePath, storePath] = ['/src/app/state.ts', '/src/app/react-store.ts'];
    const { appState } = await import(/* @vite-ignore */ statePath);
    const { notifyReact } = await import(/* @vite-ignore */ storePath);
    Object.assign(appState, { accountAuth: { enabled: true, session: null, user: { id: 'u' } }, accountSites: [{ id: 's', name: '超長工地名稱'.repeat(8), role: 'viewer' }], accountActiveSiteId: 's', accountActiveSiteRole: 'viewer', accountPendingCount: 3 });
    notifyReact();
  });
  await expect(page.getByText('待同步 3 筆（未同步）')).toBeVisible();
  const shared = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight, scrollY }));
  const versionBottom = await version.evaluate((node) => node.getBoundingClientRect().bottom);
  console.log(`settings home shared ${width}`, JSON.stringify({ ...shared, versionBottom }));
  expect(shared.scrollWidth).toBeLessThanOrEqual(width);
  // 390×844 連同提醒、長名、唯讀都要一屏看完；360 允許捲動。
  if (width === 390) {
    expect(shared.scrollHeight).toBeLessThanOrEqual(844);
    expect(versionBottom).toBeLessThanOrEqual(844);
  }
  for (const key of keys) await expectHittable(gridCell(page, key));
  await page.screenshot({ path: `artifacts/settings-design/e2e-home-shared-simulated-${width}.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test('首頁顯示開關：整列一次切換、鍵盤、重整與今日回歸', async ({ page }) => {
  await page.goto('/#today');
  await expect(page.locator('[data-today-row="daily"]')).toBeVisible();
  await page.goto('/#settings/home');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('首頁顯示');
  const toggle = (name: string) => page.getByRole('switch', { name, exact: true });
  const row = (key: string) => page.locator(`[data-home-visibility-row="${key}"]`);
  const names = ['施工日報', '職安卡', '水位', '定稿複製'];
  await expect(toggle('施工日報')).toBeEnabled();
  const before = await localData(page);
  for (const key of ['daily', 'safetyCard', 'water', 'finalize']) await expectHittable(row(key));
  // 列左上角、開關本體、列文字都只切一次。
  const box = (await row('safetyCard').boundingBox())!;
  await page.touchscreen.tap(box.x + 3, box.y + 3);
  await expect(toggle('職安卡')).not.toBeChecked();
  await toggle('職安卡').click();
  await expect(toggle('職安卡')).toBeChecked();
  await page.locator('#home-visibility-safetyCard').click();
  await expect(toggle('職安卡')).not.toBeChecked();
  await page.locator('#home-visibility-daily').click();
  for (const name of ['施工日報', '職安卡', '定稿複製']) await expect(toggle(name)).not.toBeChecked();
  await expect(page.getByText('需先開啟施工日報')).toHaveCount(2);
  await page.locator('#home-visibility-finalize').click({ force: true });
  await expect(page.getByText('需先開啟施工日報')).toHaveCount(2);
  // 鍵盤：Tab 跳過停用列到水位開關，Space 切換。
  await toggle('施工日報').focus();
  await page.keyboard.press('Tab');
  if (!(await toggle('水位').evaluate((node) => node === document.activeElement))) await page.keyboard.press('Tab');
  await expect(toggle('水位')).toBeFocused();
  await page.screenshot({ path: 'artifacts/settings-design/e2e-home-visibility-focus.png', animations: 'disabled' });
  await page.keyboard.press('Space');
  await expect(toggle('水位')).not.toBeChecked();
  await page.reload();
  for (const name of names) await expect(toggle(name)).not.toBeChecked();
  await page.getByRole('link', { name: '← 設定' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#settings$/);
  await page.getByRole('link', { name: '← 今日' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('今日進度');
  for (const key of ['daily', 'safetyCard', 'water', 'finalize']) await expect(page.locator(`[data-today-row="${key}"]`)).toHaveCount(0);
  // 重開日報：職安卡仍關、定稿仍開。
  await page.goto('/#settings/home');
  await toggle('施工日報').click();
  await expect(toggle('施工日報')).toBeChecked();
  await expect(toggle('職安卡')).not.toBeChecked();
  await expect(toggle('定稿複製')).toBeChecked();
  await toggle('職安卡').click();
  await toggle('水位').click();
  for (const name of names) await expect(toggle(name)).toBeChecked();
  expect(await localData(page)).toBe(before);
});

test('設定工地新增編輯刪除與備份下載', async ({ page }) => {
  await page.goto('/#settings');
  await expect(gridCell(page, 'daily/sites')).toHaveAttribute('aria-label', /，\d+ 個$/);
  const sites = await amount(page, 'daily/sites');
  await gridCell(page, 'daily/sites').click();
  await page.getByRole('button', { name: '新增工地', exact: true }).click();
  await page.getByRole('textbox', { name: /^工地名稱/ }).fill('甲工地');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByRole('button', { name: '甲工地', exact: true })).toBeVisible();
  await page.goto('/#settings');
  await expect(gridCell(page, 'daily/sites')).toHaveAttribute('aria-label', `工地名稱，${sites + 1} 個`);
  await gridCell(page, 'daily/sites').click();
  await page.getByRole('button', { name: '甲工地', exact: true }).click();
  await page.getByRole('textbox', { name: /^工地名稱/ }).fill('乙工地');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.getByRole('button', { name: '乙工地', exact: true }).click();
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('此操作將影響設定記憶');
  await page.getByRole('alertdialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /^工地名稱/ })).toHaveValue('乙工地');
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await page.getByRole('button', { name: '確認', exact: true }).click();
  await expect(page.getByRole('button', { name: '乙工地', exact: true })).toHaveCount(0);
  await page.goto('/#settings');
  await expect(gridCell(page, 'daily/sites')).toHaveAttribute('aria-label', `工地名稱，${sites} 個`);
  await page.goto('/#settings/data');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載記憶備份', exact: true }).click();
  expect((await downloaded).suggestedFilename()).toContain('記憶備份');
});
test('井位新增改名與 AlertDialog 刪除', async ({ page }) => {
  await page.goto('/#settings');
  await expect(gridCell(page, 'water')).toHaveAttribute('aria-label', /，\d+ 井$/);
  const wells = await amount(page, 'water');
  await gridCell(page, 'water').click();
  await page.getByRole('button', { name: '新增井位', exact: true }).click();
  await page.getByRole('textbox', { name: /^井位名稱/ }).fill('A井');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByRole('button', { name: '編輯A井', exact: true })).toBeVisible();
  await page.goto('/#settings');
  await expect(gridCell(page, 'water')).toHaveAttribute('aria-label', `水位井位，${wells + 1} 井`);
  await gridCell(page, 'water').click();
  await page.getByRole('button', { name: '編輯A井', exact: true }).click();
  await page.getByRole('textbox', { name: /^井位名稱/ }).fill('B井');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await page.getByRole('button', { name: '編輯B井', exact: true }).click();
  await page.getByRole('button', { name: '刪除井位', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('不會刪除歷史讀值');
  await page.getByRole('button', { name: '確認', exact: true }).click();
  await expect(page.getByRole('button', { name: '編輯B井', exact: true })).toHaveCount(0);
  await page.goto('/#settings');
  await expect(gridCell(page, 'water')).toHaveAttribute('aria-label', `水位井位，${wells} 井`);
});
