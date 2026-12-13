// Production route/parity smoke test. Run in a throwaway worktree from the repo root.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, expect } from '@playwright/test';
import { build } from 'vite';

const base = '/daily-report-web/';
Object.assign(process.env, { BASE_PATH: base, VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '' });
const types = {
  js: 'application/javascript', css: 'text/css', html: 'text/html', json: 'application/json',
  webmanifest: 'application/manifest+json', svg: 'image/svg+xml', woff2: 'font/woff2',
};
const daily = page => page.getByRole('button', { name: '新增施工紀錄', exact: true });
const water = page => page.getByRole('heading', { name: '水位變化', exact: true });
const settings = page => page.getByRole('heading', { name: '設定', exact: true });
const heading = name => page => page.getByRole('heading', { name, exact: true });
const settled = page => page.waitForLoadState('networkidle');
const navigate = (page, hash) => page.evaluate(hash => { location.hash = hash; }, hash);
const originOf = server => 'http://127.0.0.1:' + server.address().port;
const out = await mkdtemp(join(tmpdir(), 'daily-routes-'));
let server, browser;
try {
  await build({ logLevel: 'error', build: { outDir: out } });
  const assets = new Map();
  for (const name of await readdir(out, { recursive: true, withFileTypes: true })) {
    if (!name.isFile()) continue;
    const filename = join(name.parentPath, name.name);
    const key = filename.slice(out.length + 1).replaceAll('\\', '/');
    const body = await readFile(filename);
    const ext = key.split('.').at(-1);
    assets.set(base + key, { body, gzip: gzipSync(body), type: types[ext] ?? 'application/octet-stream' });
  }
  const served = [];
  const missing = [];
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const asset = assets.get(path === base ? base + 'index.html' : path);
    if (!asset) {
      if (path !== '/favicon.ico') missing.push(path);
      res.writeHead(404).end();
      return;
    }
    const encoded = req.headers['accept-encoding']?.includes('gzip');
    const body = encoded ? asset.gzip : asset.body;
    if (path.endsWith('.js')) served.push({ file: path.slice(base.length), bytes: body.length });
    const cache = path.startsWith(base + 'assets/') ? 'public, max-age=31536000, immutable' : 'no-store';
    res.writeHead(200, {
      'Content-Type': asset.type, 'Content-Length': body.length, Vary: 'Accept-Encoding', 'Cache-Control': cache,
      ...(encoded ? { 'Content-Encoding': 'gzip' } : {}),
    }).end(body);
  });
  await new Promise((resolve, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = originOf(server);
  const url = new URL(base, origin).href;
  browser = await chromium.launch({
    executablePath: process.env.DAILY_CHROMIUM_PATH || undefined,
    // Only the local HTTP test server resolves; no connection to app services.
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const fresh = serviceWorkers => browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'zh-TW', timezoneId: 'Asia/Taipei', serviceWorkers,
  });
  const pageFor = async (context, errors) => {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => {
      const target = new URL(req.url());
      if (['https:', 'http:'].includes(target.protocol) && target.origin !== origin) errors.push('External request: ' + target.origin);
    });
    return page;
  };
  const result = { chromium: browser.version(), base, foregroundWithoutServiceWorker: {} };
  const elapsed = stage => {
    const requests = served.splice(0);
    result.foregroundWithoutServiceWorker[stage] = {
      gzipBytes: requests.reduce((total, req) => total + req.bytes, 0), requests,
    };
  };
  {
    const context = await fresh('block');
    const errors = [];
    const page = await pageFor(context, errors);
    await page.goto(url + '#daily');
    await expect(daily(page)).toBeVisible();
    await settled(page);
    elapsed('daily');
    for (const [label, check, hash] of [['水位變化', water, '#water-level'], ['設定', settings, '#settings']]) {
      await page.getByRole('link', { name: label, exact: true }).first().click();
      await expect(check(page)).toBeVisible();
      assert.equal(new URL(page.url()).hash, hash);
      await settled(page);
      elapsed(hash.slice(1));
    }
    await page.goBack();
    await expect(water(page)).toBeVisible();
    await page.goForward();
    await expect(settings(page)).toBeVisible();
    await settled(page);
    elapsed('backForward');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // A direct deep link on a fresh browser exercises routing before the first shell is ready.
  for (const [hash, check, canonical = hash] of [
    ['', daily, '#daily'], ['#unrecognized-test-route', daily], ['#daily/history', heading('近 7 天日報')],
    ['#water-level/settings', heading('水位井位'), '#settings/water'], ['#settings/water', heading('水位井位')],
    ['#daily/settings', settings, '#settings'], ['#settings/daily/sites', heading('工地')],
    ['#settings/daily/vendors', heading('工種、工項與廠商'), '#settings/daily/trade-tasks'],
    ['#account', heading('共用工地'), '#settings/account'], ['#settings/account', heading('共用工地')],
  ]) {
    const context = await fresh('block');
    const errors = [];
    const page = await pageFor(context, errors);
    await page.goto(url + hash);
    await expect(check(page), hash || 'default route').toBeVisible();
    assert.equal(new URL(page.url()).hash, canonical);
    await expect(page.getByRole('heading', { name: '無法開啟工作內容', exact: true })).toHaveCount(0);
    assert.deepEqual(errors, []);
    await context.close();
  }
  result.deepLinksPassed = 10;

  result.staleWaterNavigation = {};
  for (const [target, ready] of [['#settings', settings], ['#daily/history', heading('近 7 天日報')]]) {
    const context = await fresh('block');
    const errors = [];
    const page = await pageFor(context, errors);
    await page.goto(url + '#daily');
    await expect(daily(page)).toBeVisible();
    await settled(page);
    await navigate(page, '#settings');
    await expect(settings(page)).toBeVisible();
    await navigate(page, '#daily');
    await expect(daily(page)).toBeVisible();
    // The baseline has eagerly loaded water. Delay the first late JavaScript request only if present.
    let release, sawRequest;
    const gate = new Promise(resolve => { release = resolve; });
    const intercepted = new Promise(resolve => { sawRequest = resolve; });
    const waterChunk = /\/assets\/[^/]+\.js$/;
    await page.route(waterChunk, async route => {
      sawRequest();
      await gate;
      await route.continue();
    });
    try {
      await navigate(page, '#water-level');
      const delayed = await Promise.race([intercepted.then(() => true), water(page).waitFor({ timeout: 8000 }).then(() => false)]);
      await navigate(page, target);
      await expect(ready(page)).toBeVisible();
      if (delayed) {
        const loaded = page.waitForResponse(waterChunk);
        release();
        await (await loaded).finished();
        // Let the pending import and render finalizers run after the settings hash changed.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      }
      await expect(ready(page)).toBeVisible();
      await expect(water(page)).toHaveCount(0);
      assert.equal(new URL(page.url()).hash, target);
      result.staleWaterNavigation[target] = delayed;
      await navigate(page, '#daily');
      await expect(daily(page)).toBeVisible();
      assert.deepEqual(errors, []);
    } finally {
      release();
      await context.close();
    }
  }

  {
    const context = await fresh('allow');
    const errors = [];
    const page = await pageFor(context, errors);
    served.length = 0;
    await page.goto(url + '#daily');
    await expect(daily(page)).toBeVisible();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20_000 });
    await settled(page);
    const files = await page.evaluate(async () => {
      const names = (await caches.keys()).filter(name => name.includes('precache'));
      return [...new Set((await Promise.all(names.map(async name => (await (await caches.open(name)).keys())
        .map(request => new URL(request.url).pathname)))).flat().filter(x => x.endsWith('.js')))].sort();
    });
    assert.ok(files.length > 1, 'Workbox precache should contain the application modules');
    assert.ok(files.every(file => assets.has(file)), 'All precached JavaScript belongs to the same build');
    result.serviceWorkerInstall = {
      totalJsNetworkGzipBytes: served.reduce((total, req) => total + req.bytes, 0),
      precacheJsGzipBytes: files.reduce((total, file) => total + assets.get(file).gzip.length, 0),
      precacheJsFiles: files.map(file => file.slice(base.length)),
    };
    await context.setOffline(true);
    // No water/settings page was opened online in this fresh context.
    await page.reload();
    await expect(daily(page)).toBeVisible();
    for (const [hash, check] of [['#water-level', water], ['#settings', settings], ['#daily/history', heading('近 7 天日報')]]) {
      await navigate(page, hash);
      await expect(check(page)).toBeVisible();
    }
    await page.reload();
    await expect(heading('近 7 天日報')(page)).toBeVisible();
    assert.deepEqual(errors, []);
    await context.close();
  }
  result.installedOfflinePassed = true;
  if (process.argv.includes('--expect-lazy')) {
    assert.ok(result.foregroundWithoutServiceWorker['water-level'].gzipBytes > 0, 'Water JavaScript should load on entry');
    assert.ok(result.foregroundWithoutServiceWorker.settings.gzipBytes > 0, 'Settings JavaScript should load on entry');
    assert.deepEqual(result.staleWaterNavigation, { '#settings': true, '#daily/history': true });
  }
  assert.deepEqual(missing, []);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser?.close();
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await rm(out, { recursive: true, force: true });
}
