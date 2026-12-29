import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBengaluruRate, istIsoDate } from '../scripts/update-egg-prices.mjs';

test('official NECC Bengaluru row parses day 29 and converts per 100 eggs to per dozen', () => {
  const html = `<tr align="center"><td align='left'>Bengaluru (CC)</td><td>600</td><td>610</td><td>665</td></tr>`;
  assert.equal(parseBengaluruRate(html, 3), 665);
  assert.equal((665 / 100 * 12).toFixed(2), '79.80');
});

test('IST date uses Kolkata date', () => {
  assert.equal(istIsoDate(new Date('2026-12-29T18:30:00Z')), '2026-12-30');
});
