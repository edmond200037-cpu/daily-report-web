// Run from the project root. No account, real draft, external requests or persistent browser profile.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { build, createServer, preview } from 'vite';

Object.assign(process.env, { VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '', BASE_PATH: './' });

function sources() {
  const files = readdirSync('src', { recursive: true }).map(file => file.replaceAll('\\', '/'))
    .filter(file => /\.tsx?$/.test(file) && !/\.d\.ts$|\.(test|spec)\.tsx?$/.test(file))
    .filter(file => !['astryx-themes.ts', 'themes/site-paper/sitePaperTheme.ts'].includes(file))
    .map(file => {
      const code = readFileSync(join('src', file), 'utf8').replaceAll('\r\n', '\n');
      return { file, lines: code.replace(/\n$/, '').split('\n').length, bytes: Buffer.byteLength(code) };
    });
  return {
    lines: files.reduce((total, file) => total + file.lines, 0),
    bytes: files.reduce((total, file) => total + file.bytes, 0),
    largest: files.sort((a, b) => b.lines - a.lines).slice(0, 5),
  };
}

function bundle(outDir) {
  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  const assets = readdirSync(join(outDir, 'assets')).filter(file => /\.(js|css)$/.test(file))
    .map(file => {
      const data = readFileSync(join(outDir, 'assets', file));
      return { file, gzip: gzipSync(data).length };
    });
  const sum = keep => assets.filter(keep).reduce((total, asset) => total + asset.gzip, 0);
  return {
    js: sum(({ file }) => file.endsWith('.js')),
    css: sum(({ file }) => file.endsWith('.css')),
    htmlLinked: sum(({ file }) => html.includes('assets/' + file)),
  };
}

function makeFixture(domain, tradeCount, taskCount) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(new Date());
  const report = domain.createDailyDraft(null, '本機測試', today);
  report.tradeSections = Array.from({ length: tradeCount }, (_, i) => ({
    ...domain.createTrade('鋼筋' + i, '廠商' + i, i, 'trade' + i),
    workerCount: '5', status: 'complete',
    workItems: [0, 1, 2].map(j => ({ ...domain.createWorkItem(j), taskTextSnapshot: '綁紮' + j })),
  }));
  report.standaloneMaterialEntries = report.tradeSections.slice(0, 4).map((trade, i) => ({
    ...domain.createMaterialEntry(i, 'independent'), connectedTradeSectionId: trade.id,
    materialTypeSnapshot: '鋼筋', itemName: '竹節鋼筋', quantity: '5', unit: '噸', supplierNameSnapshot: '供應商',
  }));
  const tasks = Array.from({ length: taskCount }, (_, i) => ({
    id: 'task' + i, tradeTypeId: 'trade' + (i % tradeCount), name: '配管' + i, normalizedName: '配管' + i,
    status: 'confirmed', usageCount: i % 13, finalizedUsageCount: 0, lastUsedAt: null,
    createdAt: report.createdAt, updatedAt: report.updatedAt,
  }));
  return { report, tasks };
}

async function seed({ report, tasks }) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('construction-daily-report');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = db.transaction(['live_report_draft', 'draft_partitions', 'trade_tasks', 'memory_partitions'], 'readwrite');
  tx.objectStore('live_report_draft').put(report);
  tx.objectStore('draft_partitions').put({
    id: 'local:' + report.date, userId: null, siteId: null, reportDate: report.date, report, updatedAt: report.updatedAt,
  });
  tx.objectStore('memory_partitions').delete('local'); // Restore will capture the seeded stores.
  for (const task of tasks) tx.objectStore('trade_tasks').put(task);
  db.close();
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

async function measure(browser, origin, fixture) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Taipei', locale: 'zh-TW', serviceWorkers: 'block',
  });
  const errors = [];
  try {
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push('Unexpected external request');
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/#daily');
    await page.getByRole('button', { name: '新增施工紀錄', exact: true }).waitFor();
    await page.evaluate(seed, fixture);
    await page.reload();
    const rows = page.locator('[data-trade]');
    await rows.nth(fixture.report.tradeSections.length - 1).waitFor();
    assert.equal(await rows.count(), fixture.report.tradeSections.length);
    await rows.first().click();
    const field = page.getByRole('combobox', { name: '搜尋或輸入下一個工項', exact: true });
    await field.fill('配管');
    await page.getByRole('option', { name: /^配管\d+/ }).first().waitFor();
    const preview = page.locator('[data-entry-preview] pre');
    await preview.waitFor();
    assert.match(await preview.textContent(), /竹節鋼筋/);
    // Measure inside Chromium, not the Playwright round trip. This is DOM latency, not paint time.
    await field.evaluate(input => {
      const output = document.querySelector('[data-entry-preview]');
      input.addEventListener('input', () => {
        const start = performance.now();
        const value = input.value;
        window.previewObservation = null;
        const observer = new MutationObserver(() => {
          if (!output.textContent.includes(value)) return;
          observer.disconnect();
          window.previewObservation = { value, ms: performance.now() - start };
        });
        observer.observe(output, { childList: true, subtree: true, characterData: true });
      }, true);
    });
    const samples = [];
    for (let i = 0; i < 60; i++) {
      const text = i % 2 ? '配管1' : '配管2';
      await field.fill(text);
      await preview.filter({ hasText: text }).waitFor();
      await page.getByRole('option', { name: i % 2 ? /^配管1\d+/ : /^配管2\d+/ }).first().waitFor();
      const { value, ms } = await page.evaluate(() => window.previewObservation);
      assert.equal(value, text);
      assert.ok(Number.isFinite(ms));
      if (i >= 10) samples.push(ms);
    }
    assert.ok(await field.evaluate(input => input === document.activeElement && input.selectionStart === input.value.length));
    assert.deepEqual(errors, []);
    samples.sort((a, b) => a - b);
    const percentile = p => Number(samples[Math.ceil(samples.length * p) - 1].toFixed(1));
    return {
      trades: fixture.report.tradeSections.length, tasks: fixture.tasks.length, samples: samples.length,
      p50Ms: percentile(0.5), p95Ms: percentile(0.95),
    };
  } finally {
    await context.close();
  }
}

const outDir = mkdtempSync(join(tmpdir(), 'daily-bench-'));
const result = { node: process.version, source: sources() };
let server, browser, loader;
try {
  const start = performance.now();
  await build({ logLevel: 'error', build: { outDir } });
  result.viteBuildMs = Math.round(performance.now() - start);
  result.assetGzipBytes = bundle(outDir);
  if (!process.argv.includes('--assets-only')) {
    loader = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
    const domain = await loader.ssrLoadModule('/src/domain/daily.ts');
    server = await preview({ configFile: false, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({ executablePath: process.env.DAILY_CHROMIUM_PATH || undefined });
    result.chromium = browser.version();
    result.inputToPreview = [];
    for (const [trades, tasks] of [[3, 24], [48, 720]]) {
      result.inputToPreview.push(await measure(browser, origin, makeFixture(domain, trades, tasks)));
    }
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser?.close();
  await server?.close();
  await loader?.close();
  rmSync(outDir, { recursive: true, force: true });
}
