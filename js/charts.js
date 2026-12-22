// Small SVG charts. Colours come from CSS custom properties (--series-1..3, --grid, --muted) so the
// light and dark themes each use their own validated steps. Every mark has a <title> for hover,
// and every chart sits next to a table or list with the same numbers.
import { escapeHtml } from './util.js';

const W = 420;
const H = 210;
const PAD = { l: 46, r: 10, t: 12, b: 28 };

/** A maximum whose quarter is a round number, so the four grid steps read 0, 10, 20, 30, 40. */
function niceMax(value) {
  if (!(value > 0)) return 10;
  const quarter = value / 4;
  const exp = 10 ** Math.floor(Math.log10(quarter));
  const n = quarter / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * exp * 4;
}

function axis(max, fmt) {
  let out = '';
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4;
    const y = PAD.t + (H - PAD.t - PAD.b) * (1 - i / 4);
    out += `<line class="grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y}" y2="${y}"/>`;
    out += `<text class="axis" x="${PAD.l - 8}" y="${y + 4}" text-anchor="end">${escapeHtml(fmt(v))}</text>`;
  }
  return out;
}

/** Vertical bars, one series. data: [{ label, value, title }]. */
export function barChart(data, { format = String, ariaLabel = 'Bar chart' } = {}) {
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const slot = plotW / Math.max(data.length, 1);
  const barW = Math.min(44, slot * 0.6);
  let out = axis(max, format);
  data.forEach((d, i) => {
    const h = max ? (d.value / max) * plotH : 0;
    const x = PAD.l + slot * i + (slot - barW) / 2;
    const y = PAD.t + plotH - h;
    const r = Math.min(4, h / 2, barW / 2);
    // Rounded top, square base anchored to the baseline.
    const path = h > 0
      ? `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${y + h} Z`
      : '';
    out += `<g class="mark"><rect class="hit" x="${PAD.l + slot * i}" y="${PAD.t}" width="${slot}" height="${plotH}"/>`;
    if (path) out += `<path class="bar" d="${path}"/>`;
    out += `<title>${escapeHtml(d.title ?? `${d.label}: ${format(d.value)}`)}</title></g>`;
    out += `<text class="axis" x="${x + barW / 2}" y="${H - 10}" text-anchor="middle">${escapeHtml(d.label)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(ariaLabel)}">${out}</svg>`;
}

/**
 * Lines over a shared date axis. series: [{ name, className, points: [{ x: 'YYYY-MM-DD', y }] }].
 * Series with a single point are drawn as a marker only.
 */
export function lineChart(series, { format = String, ariaLabel = 'Line chart', formatX = String } = {}) {
  const xs = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort();
  if (!xs.length) return '';
  const values = series.flatMap((s) => s.points.map((p) => p.y));
  const max = niceMax(Math.max(...values) * 1.05);
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const xi = new Map(xs.map((x, i) => [x, i]));
  const px = (x) => PAD.l + (xs.length === 1 ? plotW / 2 : (xi.get(x) * plotW) / (xs.length - 1));
  const py = (y) => PAD.t + plotH * (1 - y / max);
  let out = axis(max, format);
  const step = Math.ceil(xs.length / 6);
  xs.forEach((x, i) => {
    if (i % step === 0 || i === xs.length - 1) {
      out += `<text class="axis" x="${px(x)}" y="${H - 10}" text-anchor="middle">${escapeHtml(formatX(x))}</text>`;
    }
  });
  for (const s of series) {
    const pts = [...s.points].sort((a, b) => a.x.localeCompare(b.x));
    if (pts.length > 1) {
      out += `<polyline class="line ${s.className}" points="${pts.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')}"/>`;
    }
    for (const p of pts) {
      out += `<g class="mark"><circle class="hit" cx="${px(p.x)}" cy="${py(p.y)}" r="12"/><circle class="dot ${s.className}" cx="${px(p.x)}" cy="${py(p.y)}" r="4"/><title>${escapeHtml(`${s.name}, ${formatX(p.x)}: ${format(p.y)}`)}</title></g>`;
    }
  }
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(ariaLabel)}">${out}</svg>`;
}
