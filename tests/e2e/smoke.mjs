#!/usr/bin/env node
// End-to-end smoke test in a real headless browser, served under the GitHub Pages sub-path.
// Covers the acceptance flow: add purchases, compare with a reference, refresh, export, clear, import.
// No dependencies: talks to Chrome/Edge over the DevTools protocol with Node's built-in WebSocket.
//
// Run: node tests/e2e/smoke.mjs            (finds Chrome or Edge; or set CHROME_PATH)
//      SCREENSHOT_DIR=some/dir node tests/e2e/smoke.mjs   (also saves screenshots)
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../scripts/serve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = '/grocery-price-tracker/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error('No Chrome or Edge found; set CHROME_PATH.');
  return found;
}

async function launch() {
  const profile = await mkdtemp(path.join(tmpdir(), 'sgpt-e2e-'));
  const proc = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--no-sandbox', 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const port = (await readFile(portFile, 'utf8')).split('\n')[0];
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  return { proc, profile, wsUrl: target.webSocketDebuggerUrl };
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message}`)); else resolve(msg.result);
    } else if (msg.method) listeners.forEach((l) => l(msg));
  });
  return new Promise((resolve) => ws.addEventListener('open', () => resolve({
    send: (method, params = {}) => new Promise((res, rej) => { const n = ++id; pending.set(n, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: n, method, params })); }),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  })));
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`);
}

async function main() {
  const server = await startServer({ root: ROOT, port: 0, base: BASE });
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const downloads = await mkdtemp(path.join(tmpdir(), 'sgpt-dl-'));
  const { proc, profile, wsUrl } = await launch();
  const cdp = await connect(wsUrl);
  const errors = [];
  cdp.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url ?? '')) errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
    if (m.method === 'Page.javascriptDialogOpening') cdp.send('Page.handleJavaScriptDialog', { accept: true });
  });
  await Promise.all(['Runtime.enable', 'Page.enable', 'Log.enable', 'DOM.enable'].map((m) => cdp.send(m)));
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });

  const evaluate = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${r.exceptionDetails.exception?.description}`);
    return r.result.value;
  };
  const waitFor = async (expression, label, timeout = 8000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await evaluate(`Boolean(${expression})`).catch(() => false)) return true;
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
  };
  const go = async (hash) => {
    await evaluate(`location.hash = '${hash}'`);
    await waitFor(`document.querySelector('main h1') && location.hash === '${hash.split('?')[0]}' || location.hash.startsWith('${hash}')`, hash);
    await sleep(150);
  };
  const text = () => evaluate('document.querySelector("main").innerText');
  const setField = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const noOverflow = async (label) => {
    const [sw, iw] = await evaluate('[document.documentElement.scrollWidth, window.innerWidth]');
    check(`no horizontal scrolling on ${label} at phone width`, sw <= iw, `${sw} > ${iw}`);
  };
  const screenshot = async (name) => {
    if (!process.env.SCREENSHOT_DIR) return;
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await writeFile(path.join(process.env.SCREENSHOT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
  };

  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Page.navigate', { url: `${url}#dashboard` });
    await waitFor(`document.querySelector('main h1')`, 'app start');
    check('app loads under the GitHub Pages sub-path', (await text()).includes('Start tracking'));
    await noOverflow('empty dashboard');

    // Retail reference prices entered by hand.
    await go('#market');
    for (const [productId, price, unit] of [['VEG001', '35', 'kg'], ['FRU011', '60', 'kg']]) {
      await setField('#retailForm [name=productId]', productId);
      await setField('#retailForm [name=price]', price);
      await setField('#retailForm [name=unit]', unit);
      await setField('#retailForm [name=source]', 'E2E source');
      await click('#retailForm button[type=submit]');
      await sleep(150);
    }
    check('manual retail prices are listed', (await evaluate('document.querySelector("#manualList").innerText')).includes('Tomato: ₹35.00/kg'));
    await noOverflow('market prices');

    // 500 g tomatoes for ₹20 -> ₹40/kg.
    await go('#add');
    await setField('#productSearch', 'tom');
    await waitFor(`document.querySelector('[data-pick="VEG001"]')`, 'tomato in search');
    await click('[data-pick="VEG001"]');
    const refs = await evaluate('document.querySelector("#refPrices").innerText');
    check('choosing a product shows its market prices before anything is typed', refs.includes('Market prices for Tomato') && refs.includes('₹35.00/kg') && (refs.includes('Unavailable') || refs.includes('APMC wholesale')), refs);
    await setField('#quantity', '500');
    await click('input[name=unit][value=g]');
    await setField('#amount', '20');
    const preview = await evaluate('document.querySelector("#preview").innerText');
    check('500 g for ₹20 shows ₹40.00/kg', preview.includes('₹40.00/kg'), preview);
    check('₹40/kg vs ₹35/kg retail shows above retail by ₹5/kg', preview.includes('Above retail reference') && preview.includes('₹5.00/kg more (+14.3%)'), preview);
    const apmcUnavailable = preview.includes('APMC wholesale: Comparison unavailable');
    const apmcAvailable = /APMC wholesale[\s\S]{0,80}₹/.test(preview);
    check('APMC comparison reflects available data', apmcUnavailable || apmcAvailable, preview);
    await noOverflow('add purchase');
    await screenshot('add-purchase-mobile');
    await click('button[name=save]');
    await waitFor(`location.hash === '#dashboard'`, 'back to dashboard');

    // Zero quantity is rejected.
    await go('#add');
    await click('#productSearch');
    await setField('#productSearch', 'onion');
    await click('[data-pick="VEG002"]');
    await setField('#quantity', '0');
    await setField('#amount', '30');
    await click('button[name=save]');
    check('zero quantity is rejected with a message', (await evaluate('document.querySelector("#quantity-error").textContent')) === 'Quantity must be more than zero.');

    // Three pineapples are not compared with a per-kg price.
    await go('#add?product=FRU011');
    await setField('#quantity', '3');
    await click('input[name=unit][value=piece]');
    await setField('#amount', '150');
    const pieces = await evaluate('document.querySelector("#preview").innerText');
    check('3 pieces are not compared against per-kg prices', pieces.includes('Units differ: you bought by piece, the reference is per kg'), pieces);
    await click('button[name=save]');
    await waitFor(`location.hash === '#dashboard'`, 'saved pineapple');

    const dash = await text();
    check('dashboard shows today\'s spending', dash.includes('₹170.00'), dash.slice(0, 300));
    check('dashboard labels the difference as versus retail reference', dash.includes('Not guaranteed money saved'));
    await noOverflow('dashboard');
    await screenshot('dashboard-mobile');

    // Refresh keeps purchases.
    await cdp.send('Page.reload');
    await waitFor(`document.querySelector('main h1')`, 'reload');
    await go('#history');
    check('purchases survive a refresh', (await text()).includes('2 purchase(s) · ₹170.00'));
    await noOverflow('history');

    // Export, clear, import.
    await go('#settings');
    await noOverflow('settings');
    await click('#exportJson');
    let backupFile = null;
    for (let i = 0; i < 50 && !backupFile; i++) {
      backupFile = (await readdir(downloads)).find((f) => f.endsWith('.json'));
      await sleep(100);
    }
    check('backup file downloads', Boolean(backupFile));
    await click('#clearAll');
    await waitFor(`document.querySelector('main h1') && document.querySelector('main').innerText.includes('Start tracking')`, 'cleared');
    check('clearing data empties the app', true);
    await go('#settings');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#importForm input[type=file]' });
    await cdp.send('DOM.setFileInputFiles', { nodeId, files: [path.join(downloads, backupFile)] });
    await click('#importForm button[type=submit]');
    await waitFor(`document.querySelector('#importResult').textContent.includes('Imported')`, 'import');
    check('import reports 2 purchases restored', (await evaluate('document.querySelector("#importResult").textContent')).startsWith('Imported 2 purchase(s); 0 duplicate(s)'));
    await click('#importForm button[type=submit]');
    await waitFor(`document.querySelector('#importResult').textContent.includes('2 duplicate(s)')`, 'second import');
    check('importing the same backup again adds no duplicates', true);
    await go('#history');
    check('history is restored after import', (await text()).includes('2 purchase(s) · ₹170.00'));

    // Product insight and dark mode render without errors.
    await setField('#historyFilters [name=productId]', 'VEG001');
    await sleep(200);
    check('product insight shows average paid', (await text()).includes('Average paid'));
    await screenshot('history-product-mobile');
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await go('#dashboard');
    await screenshot('dashboard-dark-mobile');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await go('#dashboard');
    await screenshot('dashboard-desktop');

    check('no JavaScript errors in the console', errors.length === 0, errors.join(' | '));
  } catch (error) {
    check('flow completed', false, error.message);
    if (errors.length) console.log('Console errors:', errors);
  } finally {
    cdp.close();
    proc.kill();
    server.close();
    await sleep(300);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
    await rm(downloads, { recursive: true, force: true }).catch(() => {});
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
