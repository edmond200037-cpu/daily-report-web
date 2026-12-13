// Measure a production build through the Pages subpath; no credentials or service worker.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const { values: args } = parseArgs({ options: {
  build: { type: 'string', default: 'dist' }, label: { type: 'string', default: 'local' },
  samples: { type: 'string', default: '9' }, cpu: { type: 'string', default: '4' },
  channel: { type: 'string', default: 'chrome' }, out: { type: 'string' },
  'compare-build': { type: 'string' }, 'compare-label': { type: 'string', default: 'compare' },
  'compare-stored': { type: 'boolean', default: false },
  profile: { type: 'boolean', default: false },
} });
const samples = Number(args.samples);
const cpu = Number(args.cpu);
assert(Number.isInteger(samples) && samples >= 1 && samples <= 30);
assert(Number.isFinite(cpu) && cpu >= 1 && cpu <= 16);
assert(!args['compare-stored'] || args['compare-build'], '--compare-stored requires --compare-build');
assert(!args.profile || args.out, '--profile requires --out to save raw CDP samples');
const prefix = '/daily-report-web/';
const cta = '[data-daily-action="add-trade"]';
const task = '實測鋼筋綁紮';
const seedTrade = '效能測試既有工種';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

async function serveProduction(directory) {
  const build = resolve(directory);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (!url.pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
      const relative = decodeURIComponent(url.pathname.slice(prefix.length)) || 'index.html';
      const file = resolve(build, relative);
      if (!file.startsWith(build.endsWith(sep) ? build : build + sep)) { response.writeHead(403).end(); return; }
      const info = await stat(file);
      if (!info.isFile()) { response.writeHead(404).end(); return; }
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Content-Length': info.size });
      createReadStream(file).pipe(response);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', accept);
  });
  return { url: 'http://127.0.0.1:' + server.address().port + prefix, server };
}
const contextOptions = {
  viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2, hasTouch: true,
  locale: 'zh-TW', timezoneId: 'Asia/Taipei', serviceWorkers: 'block',
};

async function installStartupMarkers(page) {
  await page.addInitScript(({ cta, task, profile }) => {
    const trace = window.dailyStartupTrace = { opens: [], transactions: [], ready: null, addClick: null, workInput: null, preview: null, longTasks: [] };
    if (profile && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) trace.longTasks.push({ start: entry.startTime, duration: entry.duration });
      });
      observer.observe({ type: 'longtask', buffered: true });
    }
    document.addEventListener('click', (event) => {
      if (trace.addClick === null && event.target instanceof Element && event.target.closest(cta)) trace.addClick = performance.now();
    }, true);
    document.addEventListener('input', (event) => {
      if (trace.workInput === null && event.target instanceof HTMLInputElement && event.target.value === task) trace.workInput = performance.now();
    }, true);
    const dbOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      const entry = { start: performance.now(), end: null, upgrade: false };
      trace.opens.push(entry);
      const req = dbOpen.apply(this, args);
      req.addEventListener('upgradeneeded', () => { entry.upgrade = true; }, { once: true });
      for (const event of ['success', 'error']) req.addEventListener(event, () => { entry.end = performance.now(); }, { once: true });
      return req;
    };
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      const entry = { start: performance.now(), end: null, stores: [...tx.objectStoreNames], mode: tx.mode };
      trace.transactions.push(entry);
      for (const event of ['complete', 'abort']) tx.addEventListener(event, () => { entry.end = performance.now(); }, { once: true });
      return tx;
    };
    const observer = new MutationObserver(() => {
      if (trace.ready === null) {
        const button = document.querySelector(cta);
        if (button && !button.disabled && button.getAttribute('aria-disabled') !== 'true' && !button.closest('[inert]') && button.getClientRects().length) trace.ready = performance.now();
      }
      if (trace.workInput !== null && trace.preview === null && document.querySelector('[data-entry-preview] pre')?.textContent.includes(task)) {
        trace.preview = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled', 'inert', 'hidden'], characterData: true });
  }, { cta, task, profile: args.profile });
}

async function createStoredExample(browser, url) {
  const context = await browser.newContext(contextOptions);
  try {
    const foreign = [];
    await context.route('**/*', async (route) => {
      if (!route.request().url().startsWith(url)) { foreign.push(route.request().url()); await route.abort(); }
      else await route.continue();
    });
    const page = await context.newPage();
    await page.goto(url + '#daily', { waitUntil: 'domcontentloaded' });
    await page.locator(cta).waitFor();
    await page.evaluate(async (seedTrade) => {
      const db = await new Promise((accept, reject) => {
        const request = indexedDB.open('construction-daily-report');
        request.onsuccess = () => accept(request.result);
        request.onerror = () => reject(request.error);
      });
      const day = (delta) => {
        const at = new Date();
        at.setDate(at.getDate() - delta);
        return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
      };
      const now = Date.now();
      const tx = db.transaction('draft_partitions', 'readwrite');
      const store = tx.objectStore('draft_partitions');
      for (let i = 0; i < 22; i++) {
        const date = day(i);
        const stamp = new Date(now - i * 60_000).toISOString();
        const report = {
          id: 'current', date, siteId: null, siteNameSnapshot: '效能測試虛構工地', activeTab: 'engineering',
          createdAt: stamp, updatedAt: stamp, standaloneMaterialEntries: [], supplies: [], contacts: [], specialItems: [],
          tradeSections: Array.from({ length: i === 0 ? 1 : 15 }, (_, t) => ({
            id: 'fixture-' + i + '-' + t, tradeTypeId: null, tradeNameSnapshot: i === 0 ? seedTrade : '虛構工種-' + t,
            vendorId: null, vendorNameSnapshot: '虛構施工班', workerCount: '3', workItems: i === 0 ? []
              : Array.from({ length: 3 }, (_, w) => ({
                id: 'work-' + i + '-' + t + '-' + w, buildingRaw: 'A', startFloorRaw: '1F', startFloorNormalized: '1',
                endFloorRaw: '', endFloorNormalized: null, locationId: null, locationTextSnapshot: '東側',
                taskId: null, taskTextSnapshot: '虛構施工工項', note: '', sortOrder: w, createdAt: stamp, updatedAt: stamp,
              })),
            materialEntries: [], status: 'complete', sortOrder: t, createdAt: stamp, updatedAt: stamp,
          })),
        };
        store.put({ id: 'local:' + date, userId: null, siteId: null, reportDate: date, updatedAt: stamp, report });
      }
      await new Promise((accept, reject) => { tx.oncomplete = accept; tx.onabort = () => reject(tx.error); });
      db.close();
    }, seedTrade);
    assert.deepEqual(foreign, [], 'build must have local-only configuration');
    return await context.storageState({ indexedDB: true });
  } finally { await context.close(); }
}

async function sample(browser, url, name, storageState) {
  const context = await browser.newContext({ ...contextOptions, storageState });
  const foreign = [];
  const pageErrors = [];
  try {
    const page = await context.newPage();
    page.on('pageerror', (err) => { pageErrors.push(err.message); });
    await context.route('**/*', async (route) => {
      if (!route.request().url().startsWith(url)) { foreign.push(route.request().url()); await route.abort(); }
      else await route.continue();
    });
    await installStartupMarkers(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Performance.enable');
    const prior = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    if (args.profile) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.start');
    }
    const response = await page.goto(url + '#daily', { waitUntil: 'commit' });
    assert.equal(response?.status(), 200);
    const add = page.getByRole('button', { name: '新增施工紀錄', exact: true });
    await add.waitFor();
    const ready = await page.evaluate(() => window.dailyStartupTrace.ready);
    assert(ready !== null, 'no enabled input start marker');
    const startup = await page.evaluate(() => {
      const trace = window.dailyStartupTrace;
      const cutoff = trace.ready;
      const spans = [...trace.opens, ...trace.transactions].filter((x) => x.start < cutoff)
        .map((x) => [x.start, Math.min(cutoff, x.end ?? cutoff)]).sort((a, b) => a[0] - b[0]);
      let union = 0, tail = 0;
      for (const [from, to] of spans) { union += Math.max(0, to - Math.max(tail, from)); tail = Math.max(tail, to); }
      const nav = performance.getEntriesByType('navigation')[0];
      const paints = Object.fromEntries(performance.getEntriesByType('paint').map((entry) => [entry.name, entry.startTime]));
      const js = performance.getEntriesByType('resource').filter((entry) => new URL(entry.name).pathname.endsWith('.js'));
      const opens = trace.opens.filter((entry) => entry.start < cutoff);
      const transactions = trace.transactions.filter((entry) => entry.start < cutoff);
      return {
        readyMs: cutoff, firstContentfulPaintMs: paints['first-contentful-paint'] ?? null,
        responseStartMs: nav.responseStart, dbActiveUnionMs: union, dbOpens: opens.length,
        dbUpgrade: opens.some((entry) => entry.upgrade), dbTransactions: transactions.length,
        dbReadWriteTransactions: transactions.filter((entry) => entry.mode === 'readwrite').length,
        jsResources: js.length, jsDecodedBytes: js.reduce((sum, entry) => sum + entry.decodedBodySize, 0),
        jsFiles: js.map((entry) => ({ file: new URL(entry.name).pathname.split('/').at(-1), bytes: entry.decodedBodySize })),
      };
    });
    const diagnostics = args.profile ? {
      cpuProfile: (await cdp.send('Profiler.stop')).profile,
      ...await page.evaluate(() => ({
        longTasks: window.dailyStartupTrace.longTasks,
        bootstrapMeasures: performance.getEntries().filter((entry) => entry.name.startsWith('phase4:'))
          .map((entry) => ({ name: entry.name, start: entry.startTime, duration: entry.duration })),
      })),
    } : undefined;
    const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    const metric = (key) => key in metrics && key in prior ? Math.round((metrics[key] - prior[key]) * 1000) : null;
    if (name === 'stored-history') {
      await page.locator('[data-trade]').filter({ hasText: seedTrade }).waitFor({ timeout: 6000 }).catch(async (error) => {
        const body = await page.locator('body').innerText();
        throw new Error('Stored fixture did not render: ' + body.slice(0, 900), { cause: error });
      });
    }
    // Verify the shipped UI actually accepts a new work item without committing it.
    await add.click();
    const trade = page.getByRole('combobox', { name: '選擇工種', exact: true });
    await trade.fill('鋼筋工程');
    await page.getByRole('option', { name: '鋼筋工程', exact: true }).click();
    const vendor = page.locator('[data-daily-field="vendorNameSnapshot"]');
    await vendor.fill('虛構承包商');
    const work = page.getByRole('combobox', { name: '搜尋或輸入下一個工項' });
    const initialRows = await page.locator('[data-inline-work]').count();
    await work.fill(task);
    const preview = page.locator('[data-entry-preview] pre').filter({ hasText: task });
    await preview.waitFor();
    const marks = await page.evaluate(() => {
      const { addClick, workInput, preview } = window.dailyStartupTrace;
      return { addClick, workInput, preview };
    });
    assert(marks.addClick !== null && marks.workInput !== null && marks.preview !== null, 'missing first usable preview markers');
    assert(marks.addClick <= marks.workInput && marks.workInput <= marks.preview);
    const previewMs = marks.preview;
    const clickToPreviewMs = marks.preview - marks.addClick;
    const inputToPreviewMs = marks.preview - marks.workInput;
    assert.equal(await work.inputValue(), task);
    assert.equal(await page.locator('[data-inline-work]').count(), initialRows, 'work item must remain uncommitted');
    assert.equal(await work.evaluate((node) => node === document.activeElement), true, 'composer retained focus');
    assert.deepEqual(pageErrors, [], 'no page errors');
    assert.deepEqual(foreign, [], 'no external requests in local build');
    return { ...startup, diagnostics, previewMs, clickToPreviewMs, inputToPreviewMs, scriptMs: metric('ScriptDuration'), taskMs: metric('TaskDuration'), layoutMs: metric('LayoutDuration'), uncommittedValidated: true, storedDraftValidated: name === 'stored-history' };
  } finally { await context.close(); }
}

const round = (x) => Math.round(x * 10) / 10;
function stats(rows) {
  return Object.fromEntries(Object.keys(rows[0]).filter((key) => rows.some((row) => Number.isFinite(row[key]))).map((key) => {
    const numbers = rows.map((row) => row[key]).filter(Number.isFinite).sort((a, b) => a - b);
    const index = (t) => Math.max(0, Math.ceil(numbers.length * t) - 1);
    const median = (numbers[Math.floor((numbers.length - 1) / 2)] + numbers[Math.ceil((numbers.length - 1) / 2)]) / 2;
    return [key, { min: round(numbers[0]), p50: round(median), p90: round(numbers[index(.9)]), max: round(numbers.at(-1)) }];
  }));
}

let browser;
const servers = [];
try {
  browser = await chromium.launch({ channel: args.channel, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const primary = await serveProduction(args.build);
  servers.push(primary.server);
  const report = {
    label: args.label, browser: browser.version(), platform: process.platform, node: process.version,
    throttleCpu: cpu, viewport: contextOptions.viewport, route: prefix + '#daily',
    profiler: args.profile ? 'Chrome CPU sampling enabled; do not compare these wall times with unprofiled runs' : 'disabled',
    protocol: 'loopback, fresh browser context per visit, no service worker, HTTP cache disabled; timings from navigation start; no real data',
  };
  if (args['compare-build']) {
    assert.notEqual(args.label, args['compare-label'], 'labels must differ');
    const compare = await serveProduction(args['compare-build']);
    servers.push(compare.server);
    const mode = args['compare-stored'] ? 'stored-history' : 'fresh';
    const a = { url: primary.url, label: args.label, storageState: args['compare-stored'] ? await createStoredExample(browser, primary.url) : undefined };
    const b = { url: compare.url, label: args['compare-label'], storageState: args['compare-stored'] ? await createStoredExample(browser, compare.url) : undefined };
    report.fixture = mode;
    report.results = { [a.label]: [], [b.label]: [] };
    for (const item of [a, b]) await sample(browser, item.url, mode, item.storageState);
    for (let index = 0; index < samples; index++) {
      for (const item of index % 2 === 0 ? [a, b] : [b, a]) {
        report.results[item.label].push(await sample(browser, item.url, mode, item.storageState));
      }
    }
  } else {
    const storageState = await createStoredExample(browser, primary.url);
    report.results = { fresh: [], 'stored-history': [] };
    report.storedHistory = { dates: 22, historicalTradeRowsPerDate: 15, historicalWorkRowsPerTrade: 3 };
    await sample(browser, primary.url, 'fresh');
    await sample(browser, primary.url, 'stored-history', storageState);
    for (let index = 0; index < samples; index++) {
      const order = index % 2 === 0 ? ['fresh', 'stored-history'] : ['stored-history', 'fresh'];
      for (const mode of order) report.results[mode].push(await sample(browser, primary.url, mode, mode === 'stored-history' ? storageState : undefined));
    }
  }
  report.statistics = Object.fromEntries(Object.entries(report.results).map(([key, rows]) => [key, stats(rows)]));
  report.startupJsFiles = Object.fromEntries(Object.entries(report.results).map(([key, rows]) => [key, rows[0].jsFiles]));
  const json = JSON.stringify(report, null, 2) + '\n';
  if (args.out) await writeFile(resolve(args.out), json);
  console.log(JSON.stringify({ ...report, results: undefined }, null, 2));
} finally {
  await browser?.close();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}
