// Checks that matter for GitHub Pages: valid data, relative paths only, offline cache list complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { validateDataDir } from '../scripts/validate-data.mjs';
import { ROOT } from './helpers.mjs';

const read = (f) => readFile(path.join(ROOT, f), 'utf8');

test('all published data files are valid', async () => {
  assert.deepEqual(await validateDataDir(path.join(ROOT, 'data')), []);
});

test('published market data contains no sample or demo prices', async () => {
  for (const f of ['data/apmc-prices.json', 'data/retail-prices.json', 'data/egg-wholesale-prices.json']) {
    const data = JSON.parse(await read(f));
    for (const r of data.records) assert.ok(!/sample|demo|fake|test/i.test(JSON.stringify(r)), `${f} has a sample-looking record`);
  }
});

test('the page only uses relative paths, so it works under /grocery-price-tracker/', async () => {
  const files = ['index.html', 'manifest.webmanifest', 'sw.js', 'js/app.js'];
  for (const f of files) {
    const text = await read(f);
    const absolute = [...text.matchAll(/(?:src|href)=["'](\/[^/"'][^"']*)["']|fetch(?:Json)?\(\s*['"](\/[^'"]*)['"]|register\(\s*['"](\/[^'"]*)['"]|"(?:src|start_url|scope)":\s*"(\/[^"]*)"/g)];
    assert.deepEqual(absolute.map((m) => m[0]), [], `${f} has root-relative paths`);
  }
});

test('every file the service worker caches exists, and every app module is cached', async () => {
  const sw = await read('sw.js');
  const list = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  for (const f of list.filter((x) => x !== './')) await access(path.join(ROOT, f));
  const imports = new Set();
  for (const f of list.filter((x) => x.endsWith('.js') && x.startsWith('js/'))) {
    for (const m of (await read(f)).matchAll(/from '\.\/([^']+)'/g)) imports.add(`js/${m[1]}`);
  }
  assert.deepEqual([...imports].filter((i) => !list.includes(i)), []);
});

test('no personal data files are published', async () => {
  const ignore = await read('.gitignore');
  assert.match(ignore, /grocery-backup-\*\.json/);
});
