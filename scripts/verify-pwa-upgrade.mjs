// Probes production updates on a loopback Pages-style URL with a disposable Chromium profile.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { build } from 'vite';

const base = '/daily-report-web/';
const draft = 'PWA 更新離線回歸用特殊事項';
const marker = 'meta[name="daily-update-test-version"]';
const mode = process.argv[2] ?? 'both';
assert.ok(['both', 'first', 'warm'].includes(mode), 'Usage: node scripts/verify-pwa-upgrade.mjs [first|warm|both]');
Object.assign(process.env, { BASE_PATH: base, VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '' });
const tempRoot = await realpath(tmpdir());
const cache = await mkdtemp(join(tempRoot, 'daily-pwa-upgrade-'));
assert.ok(cache.startsWith(join(tempRoot,'daily-pwa-upgrade-')));
const dirs = [join(cache, 'old'), join(cache, 'new')];
const MIME = {
  html: 'text/html', js: 'application/javascript', css: 'text/css', svg: 'image/svg+xml',
  webmanifest: 'application/manifest+json', woff2: 'font/woff2', png: 'image/png',
};
let release = 0, server, browser;
try {
  for (let stage = 0; stage < 2; stage++) {
    const buildDir = dirs[stage];
    await build({
      logLevel: 'error', build: { outDir: buildDir, emptyOutDir: true },
      plugins: [{
        name: 'pwa-upgrade-fixture',
        transformIndexHtml(html) {
          return html.replace('<head>', `<head><meta name="daily-update-test-version" content="${stage + 1}">`);
        },
      }],
    });
  }
  const sw = file => readFile(join(file, 'service-worker.js'), 'utf8');
  assert.notEqual(await sw(dirs[0]), await sw(dirs[1]), 'Workbox precache should include distinct HTML revisions');
  const stats = { oldOnlineLoads: 0, newOnlineLoads: 0, oldWorkerRequests: 0, newWorkerRequests: 0 };
  const badRequests = [];
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const rel = path === base ? 'index.html' : path.startsWith(base) ? path.slice(base.length) : '';
    const target = resolve(dirs[release], rel);
    if (!rel || !target.startsWith(dirs[release] + sep)) { res.writeHead(404).end(); return; }
    try {
      const data = await readFile(target);
      if (path === base) stats[release ? 'newOnlineLoads' : 'oldOnlineLoads']++;
      if (rel === 'service-worker.js') stats[release ? 'newWorkerRequests' : 'oldWorkerRequests']++;
      const ext = rel.split('.').at(-1);
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
    } catch (error) {
      badRequests.push({ path, code: error.code });
      res.writeHead(404).end();
    }
  });
  await new Promise((ok, no) => { server.on('error', no); server.listen(0, '127.0.0.1', ok); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = origin + base + '#daily';
  browser = await chromium.launch({
    executablePath: process.env.DAILY_CHROMIUM_PATH || undefined,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const results = [];
  for (const warm of [false, true].filter(warm => mode === 'both' || mode === (warm ? 'warm' : 'first'))) {
    release = 0;
    const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Taipei', locale: 'zh-TW' });
    try {
      const page = await context.newPage();
      const unexpected = [];
      page.on('pageerror', error => unexpected.push(error.message));
      page.on('request', req => {
        const dest = new URL(req.url());
        if (['http:', 'https:'].includes(dest.protocol) && dest.origin !== origin) unexpected.push('external request ' + dest.origin);
      });
      await page.goto(url);
      await expect(page.locator(marker)).toHaveAttribute('content', '1');
      const firstDocument = await page.evaluate(() => performance.timeOrigin);
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
      if (warm) {
        await page.reload();
        await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
      }
      await expect(page.locator(marker)).toHaveAttribute('content', '1');
      const start = await page.evaluate(() => performance.timeOrigin);
      assert.equal(firstDocument === start, !warm, 'First install must not itself reload the document');
      await page.getByRole('button', { name: '新增特殊事項', exact: true }).first().click();
      await page.getByRole('textbox', { name: '特殊事項內容' }).fill(draft);
      await page.locator('[data-daily-action="toggle-special"]').click();
      await expect(page.locator('[data-special]')).toContainText(draft);
      release = 1;
      await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
      const update = page.getByRole('button', { name: '立即更新', exact: true });
      await expect(update).toBeVisible({ timeout: 15_000 });
      await page.waitForFunction(async () => (await navigator.serviceWorker.ready).waiting?.state === 'installed');
      assert.equal(await page.evaluate(() => performance.timeOrigin), start, 'Do not reload before user accepts');
      await context.setOffline(true);
      await update.click();
      await expect(page.locator(marker)).toHaveAttribute('content', '2', { timeout: 12_000 });
      await expect(page.getByText('已更新至新版', { exact: true })).toBeVisible();
      await expect(page.locator('[data-special]')).toContainText(draft);
      assert.notEqual(await page.evaluate(() => performance.timeOrigin), start);
      // Toggle a route first loaded offline; immediately trigger another update check
      // after reconnecting, with no new release and no spurious prompt or reload.
      await page.getByRole('link', { name: '設定', exact: true }).first().click();
      await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeVisible();
      const updatedDocument = await page.evaluate(() => performance.timeOrigin);
      await context.setOffline(false);
      await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
      await expect(update).toHaveCount(0);
      assert.equal(await page.evaluate(() => performance.timeOrigin), updatedDocument);
      assert.deepEqual(unexpected, []);
      results.push({ warm, appliedWhileOffline: true, draftRetained: true, noExtraReload: true });
    } finally { await context.close(); }
  }
  assert.deepEqual(badRequests, []);
  console.log(JSON.stringify({ browser: browser.version(), base, cases: results, stats }, null, 2));
} finally {
  await browser?.close();
  if (server) await new Promise((ok, no) => server.close(error => error ? no(error) : ok()));
  // Only remove the exact temp directory created above, never a followed link.
  if (await realpath(cache) === cache) await rm(cache, { recursive: true, force: true });
}
