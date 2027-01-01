/* Data format, candle building, indicators, option prices and Greeks. Used by the page, by the background workers and by the tests. */
(function (root) {
'use strict';
const FX = root.FX = root.FX || {};
const nan = n => new Float64Array(n).fill(NaN), { abs, max, min, sqrt, exp, log, PI, floor, round } = Math;

/* ---------- files ---------- */
const PRICE = { o: 1, h: 1, l: 1, c: 1, i: 1, k: 1 };
async function gunzip(buf) { return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
function planes(u, p, n) { const r = new Int32Array(n), a = p, b = p + n, c = p + 2 * n, d = p + 3 * n; for (let i = 0; i < n; i++) r[i] = u[a + i] | u[b + i] << 8 | u[c + i] << 16 | u[d + i] << 24; return r; }
function block(u, p, n, cols) {
  const r = {}; [...cols].forEach((c, j) => r[c] = planes(u, p + j * 4 * n, n));
  const x = {}; for (const c of cols) x[c] = new Float64Array(n);
  let pc = 0, pt = 0; const run = [...cols].filter(c => !'tohlcv'.includes(c)).map(c => [x[c], r[c], PRICE[c] ? 100 : 1]), acc = run.map(() => 0);
  for (let i = 0; i < n; i++) {
    const o = pc + r.o[i], c = o + r.c[i]; pc = c; pt += r.t[i]; x.t[i] = pt;
    x.o[i] = o / 100; x.c[i] = c / 100; x.h[i] = ((o > c ? o : c) + r.h[i]) / 100; x.l[i] = ((o < c ? o : c) - r.l[i]) / 100; x.v[i] = r.v[i];
    for (let j = 0; j < run.length; j++) { acc[j] += run[j][1][i]; run[j][0][i] = acc[j] / run[j][2]; }
  }
  return x;
}
FX.decode = async buf => {
  const u = await gunzip(buf), n = new DataView(u.buffer).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(u.subarray(4, 4 + n))); let p = 4 + n;
  if (!head.series) { const d = block(u, p, head.n, head.cols); d.head = head; return d; }
  return head.series.map(s => { const d = block(u, p, s.n, head.cols); p += 4 * s.n * head.cols.length; d.key = s.k; d.days = s.days; return d; });
};

/* ---------- time: t = minutes since 1970 UTC ---------- */
const dayOf = FX.dayOf = t => floor((t + 330) / 1440), minOf = FX.minOf = t => (t + 330) % 1440;
FX.iso = d => new Date(d * 864e5).toISOString().slice(0, 10);
FX.dayNo = s => round(Date.parse(s + 'T00:00:00Z') / 864e5);
FX.hhmm = m => String(floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
FX.stamp = t => FX.iso(dayOf(t)) + ' ' + FX.hhmm(minOf(t));
const weekOf = d => floor((d + 3) / 7), monthOf = d => { const x = new Date(d * 864e5); return x.getUTCFullYear() * 12 + x.getUTCMonth(); };

/* bars: t start, e end (minutes), o h l c v, d day number, a/b first and last index in the base candles */
FX.resample = (src, baseTf, tf) => {
  const n = src.t.length, G = { t: [], e: [], o: [], h: [], l: [], c: [], v: [], d: [], a: [], b: [] }; let key = -1, j = -1;
  for (let i = 0; i < n; i++) {
    const d = dayOf(src.t[i]), m = minOf(src.t[i]); if (m < 555 || m >= 930) continue;
    const k = tf >= 10080 ? weekOf(d) : tf >= 1440 ? d : d * 400 + floor((m - 555) / tf);
    if (k !== key) {
      key = k; j++; const s = tf >= 1440 ? src.t[i] : d * 1440 - 330 + 555 + floor((m - 555) / tf) * tf;
      G.t.push(s); G.e.push(tf >= 1440 ? 0 : min(s + tf, d * 1440 - 330 + 930)); G.o.push(src.o[i]); G.h.push(src.h[i]); G.l.push(src.l[i]); G.c.push(src.c[i]); G.v.push(src.v[i]); G.d.push(d); G.a.push(i); G.b.push(i);
    } else { if (src.h[i] > G.h[j]) G.h[j] = src.h[i]; if (src.l[i] < G.l[j]) G.l[j] = src.l[i]; G.c[j] = src.c[i]; G.v[j] += src.v[i]; G.b[j] = i; }
    if (tf >= 1440) { G.e[j] = d * 1440 - 330 + 930; G.d[j] = d; }
  }
  const r = { tf, n: j + 1 }; for (const k in G) r[k] = Float64Array.from(G[k]); return r;
};

/* ---------- building blocks ---------- */
const src = (b, s) => { if (!s || s === 'close') return b.c; if (s === 'open') return b.o; if (s === 'high') return b.h; if (s === 'low') return b.l; if (s === 'volume') return b.v;
  const r = nan(b.n); for (let i = 0; i < b.n; i++) r[i] = s === 'hl2' ? (b.h[i] + b.l[i]) / 2 : s === 'ohlc4' ? (b.o[i] + b.h[i] + b.l[i] + b.c[i]) / 4 : (b.h[i] + b.l[i] + b.c[i]) / 3; return r; };
const start = x => { let i = 0; while (i < x.length && x[i] !== x[i]) i++; return i; };
function sma(x, n) { const r = nan(x.length), s = start(x); let a = 0; for (let i = s; i < x.length; i++) { a += x[i]; if (i - s >= n) a -= x[i - n]; if (i - s >= n - 1) r[i] = a / n; } return r; }
function smooth(x, n, k) { const r = nan(x.length), s = start(x); let a = 0, p; for (let i = s; i < x.length; i++) { if (i - s < n) { a += x[i]; if (i - s === n - 1) r[i] = p = a / n; } else r[i] = p = p + k * (x[i] - p); } return r; }
const ema = (x, n) => smooth(x, n, 2 / (n + 1)), rma = (x, n) => smooth(x, n, 1 / n);
function wma(x, n) { const r = nan(x.length), s = start(x), q = n * (n + 1) / 2; for (let i = s + n - 1; i < x.length; i++) { let a = 0; for (let j = 0; j < n; j++) a += x[i - j] * (n - j); r[i] = a / q; } return r; }
function stdev(x, n) { const r = nan(x.length), m = sma(x, n); for (let i = start(x) + n - 1; i < x.length; i++) { let a = 0; for (let j = 0; j < n; j++) a += (x[i - j] - m[i]) ** 2; r[i] = sqrt(a / n); } return r; }
function roll(x, n, hi) { const r = nan(x.length), s = start(x), q = []; let h = 0; for (let i = s; i < x.length; i++) { while (q.length > h && (hi ? x[q[q.length - 1]] <= x[i] : x[q[q.length - 1]] >= x[i])) q.pop(); q.push(i); if (q[h] <= i - n) h++; if (i - s >= n - 1) r[i] = x[q[h]]; } return r; }
const map = (n, f) => { const r = nan(n); for (let i = 0; i < n; i++) r[i] = f(i); return r; };
const MA = { SMA: sma, EMA: ema, WMA: wma, RMA: rma }, ma = (x, n, t) => (MA[t] || ema)(x, n);
const tr = b => map(b.n, i => i ? max(b.h[i] - b.l[i], abs(b.h[i] - b.c[i - 1]), abs(b.l[i] - b.c[i - 1])) : b.h[i] - b.l[i]);
const atr = FX.atr = (b, n) => rma(tr(b), n);
function rsi(x, n) { const g = nan(x.length), l = nan(x.length), s = start(x); for (let i = s + 1; i < x.length; i++) { const d = x[i] - x[i - 1]; g[i] = max(d, 0); l[i] = max(-d, 0); } const a = rma(g, n), b = rma(l, n); return map(x.length, i => b[i] === 0 ? (a[i] === 0 ? 50 : 100) : 100 - 100 / (1 + a[i] / b[i])); }
function sumN(x, n) { const r = sma(x, n); for (let i = 0; i < r.length; i++) r[i] *= n; return r; }
/* previous period's high, low, close for D / W / M; the first (possibly cut) period is never used */
function periods(b, per) {
  const id = per === 'W' ? weekOf : per === 'M' ? monthOf : d => d, P = [], of = new Int32Array(b.n); let k = null, p;
  for (let i = 0; i < b.n; i++) { const q = id(b.d[i]); if (q !== k) { k = q; p = { h: -Infinity, l: Infinity, c: 0, o: b.o[i] }; P.push(p); } p.h = max(p.h, b.h[i]); p.l = min(p.l, b.l[i]); p.c = b.c[i]; of[i] = P.length - 1; }
  return { P, of };
}
function levels(b, per, f, names) { const { P, of } = periods(b, per), L = P.map((_, k) => k >= 2 ? f(P[k - 1], k >= 3 ? P[k - 2] : null) : null), r = {}; for (const n of names) r[n] = nan(b.n); for (let i = 0; i < b.n; i++) { const q = L[of[i]]; if (q) for (const n of names) r[n][i] = q[n]; } return r; }
const cprOf = p => { const P = (p.h + p.l + p.c) / 3, B = (p.h + p.l) / 2, T = 2 * P - B; return { P, tc: max(B, T), bc: min(B, T) }; };

/* ---------- indicator list ----------
 n name, g group, pane 0 = on the candles / 1 = own pane, p params [key, label, default, min, max, step | options], o outputs [key, label, colour, style]
 k: how a rule is turned round for the opposite side: price (flip), osc (flip, level mirrored about c), same (unchanged), swap (outputs swapped)
 w: pairs of outputs that swap */
const S = ['src', 'Source', 'close', ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume']], N = (d, l = 'Length') => ['n', l, d, 1, 500, 1], M = d => ['ma', 'Average type', d, ['SMA', 'EMA', 'WMA', 'RMA']];
const C = ['#2f6df6', '#e8710a', '#8e44d6', '#12907a', '#d63384', '#7a7f87', '#b58900', '#c0392b'], line = (n, c = C[0]) => [['v', n, c]];
const I = FX.IND = {
  px: { n: 'Price', g: 'Price', pane: 0, hide: 1, k: 'price', p: [], o: [['close', 'Close'], ['open', 'Open'], ['high', 'High'], ['low', 'Low'], ['hl2', 'Middle (H+L)/2'], ['hlc3', 'Typical (H+L+C)/3']], w: [['high', 'low']], f: b => ({ close: b.c, open: b.o, high: b.h, low: b.l, hl2: src(b, 'hl2'), hlc3: src(b, 'hlc3') }) },
  chg: { n: 'Change %', g: 'Price', pane: 1, k: 'osc', c: 0, p: [], o: [['day', 'From yesterday close %', C[0]], ['open', 'From today open %', C[1]], ['gap', 'Opening gap %', C[2]], ['bar', 'This candle %', C[3]]], f: b => { const { P, of } = periods(b, 'D'), q = f => map(b.n, i => of[i] ? f(i, P[of[i] - 1], P[of[i]]) : NaN); return { day: q((i, y) => (b.c[i] / y.c - 1) * 100), open: q((i, y, t) => (b.c[i] / t.o - 1) * 100), gap: q((i, y, t) => (t.o / y.c - 1) * 100), bar: map(b.n, i => (b.c[i] / b.o[i] - 1) * 100) }; } },
  ema: { n: 'EMA', g: 'Averages', pane: 0, k: 'price', p: [N(9), S], o: line('EMA'), f: (b, p) => ({ v: ema(src(b, p.src), p.n) }) },
  sma: { n: 'SMA', g: 'Averages', pane: 0, k: 'price', p: [N(20), S], o: line('SMA', C[1]), f: (b, p) => ({ v: sma(src(b, p.src), p.n) }) },
  wma: { n: 'WMA', g: 'Averages', pane: 0, k: 'price', p: [N(20), S], o: line('WMA', C[2]), f: (b, p) => ({ v: wma(src(b, p.src), p.n) }) },
  rma: { n: 'RMA (Wilder)', g: 'Averages', pane: 0, k: 'price', p: [N(14), S], o: line('RMA', C[3]), f: (b, p) => ({ v: rma(src(b, p.src), p.n) }) },
  hma: { n: 'Hull MA', g: 'Averages', pane: 0, k: 'price', p: [N(21), S], o: line('HMA', C[4]), f: (b, p) => { const x = src(b, p.src), a = wma(x, max(1, floor(p.n / 2))), c = wma(x, p.n); return { v: wma(map(b.n, i => 2 * a[i] - c[i]), max(1, round(sqrt(p.n)))) }; } },
  dema: { n: 'DEMA', g: 'Averages', pane: 0, k: 'price', p: [N(20), S], o: line('DEMA', C[5]), f: (b, p) => { const a = ema(src(b, p.src), p.n), c = ema(a, p.n); return { v: map(b.n, i => 2 * a[i] - c[i]) }; } },
  tema: { n: 'TEMA', g: 'Averages', pane: 0, k: 'price', p: [N(20), S], o: line('TEMA', C[6]), f: (b, p) => { const a = ema(src(b, p.src), p.n), c = ema(a, p.n), d = ema(c, p.n); return { v: map(b.n, i => 3 * a[i] - 3 * c[i] + d[i]) }; } },
  vwma: { n: 'VWMA', g: 'Averages', pane: 0, k: 'price', p: [N(20)], o: line('VWMA', C[7]), f: (b, p) => { const a = sma(map(b.n, i => b.c[i] * b.v[i]), p.n), v = sma(b.v, p.n); return { v: map(b.n, i => a[i] / v[i]) }; } },
  kama: { n: 'KAMA (adaptive)', g: 'Averages', pane: 0, k: 'price', p: [N(10), ['f', 'Fast', 2, 1, 50, 1], ['s', 'Slow', 30, 2, 200, 1]], o: line('KAMA', C[3]), f: (b, p) => { const r = nan(b.n); let k; for (let i = p.n; i < b.n; i++) { let v = 0; for (let j = 0; j < p.n; j++) v += abs(b.c[i - j] - b.c[i - j - 1]); const e = v ? abs(b.c[i] - b.c[i - p.n]) / v : 0, s = (e * (2 / (p.f + 1) - 2 / (p.s + 1)) + 2 / (p.s + 1)) ** 2; k = k === undefined ? b.c[i] : k + s * (b.c[i] - k); r[i] = k; } return { v: r }; } },
  lsma: { n: 'Linear regression', g: 'Averages', pane: 0, k: 'price', p: [N(25)], o: line('LinReg', C[0]), f: (b, p) => { const r = nan(b.n), n = p.n, sx = n * (n - 1) / 2, sxx = (n - 1) * n * (2 * n - 1) / 6; if (n > 1) for (let i = n - 1; i < b.n; i++) { let y = 0, xy = 0; for (let j = 0; j < n; j++) { const q = b.c[i - n + 1 + j]; y += q; xy += q * j; } const m = (n * xy - sx * y) / (n * sxx - sx * sx); r[i] = (y - m * sx) / n + m * (n - 1); } return { v: r }; } },
  vwap: { n: 'VWAP with bands', g: 'Averages', pane: 0, k: 'price', p: [['r', 'Starts again every', 'Day', ['Day', 'Week', 'Month']], ['m', 'Band width (σ)', 1, .1, 5, .1]], o: [['v', 'VWAP', C[2]], ['up', 'Upper band', C[5], 'dot'], ['dn', 'Lower band', C[5], 'dot']], w: [['up', 'dn']], f: (b, p) => { const id = p.r === 'Week' ? weekOf : p.r === 'Month' ? monthOf : d => d, v = nan(b.n), u = nan(b.n), d = nan(b.n); let k, a, w, q, flat = true; for (let i = 0; i < b.n && flat; i++) if (b.v[i] > 0) flat = false; for (let i = 0; i < b.n; i++) { const z = id(b.d[i]); if (z !== k) { k = z; a = w = q = 0; } const t = (b.h[i] + b.l[i] + b.c[i]) / 3, y = flat ? 1 : b.v[i]; a += t * y; w += y; q += t * t * y; if (w) { v[i] = a / w; const s = sqrt(max(0, q / w - v[i] ** 2)) * p.m; u[i] = v[i] + s; d[i] = v[i] - s; } } return { v, up: u, dn: d }; } },
  st: { n: 'Supertrend', g: 'Trend', pane: 0, k: 'price', p: [N(10, 'ATR length'), ['m', 'Multiplier', 3, .1, 20, .1]], o: [['v', 'Supertrend', C[3]], ['dir', 'Direction (+1 up, −1 down)', null]], lv: { dir: 0 }, f: (b, p) => { const a = atr(b, p.n), v = nan(b.n), dir = nan(b.n); let U, L, D = 1; for (let i = 0; i < b.n; i++) { if (a[i] !== a[i]) continue; const m = (b.h[i] + b.l[i]) / 2, u = m + p.m * a[i], l = m - p.m * a[i]; if (U === undefined) { U = u; L = l; D = b.c[i] >= m ? 1 : -1; } else { const c = b.c[i - 1]; const pU = U, pL = L; L = l > pL || c < pL ? l : pL; U = u < pU || c > pU ? u : pU; D = D > 0 ? (b.c[i] < L ? -1 : 1) : (b.c[i] > U ? 1 : -1); } dir[i] = D; v[i] = D > 0 ? L : U; } return { v, dir }; } },
  psar: { n: 'Parabolic SAR', g: 'Trend', pane: 0, k: 'price', p: [['s', 'Start', .02, .001, .5, .001], ['i', 'Step', .02, .001, .5, .001], ['m', 'Maximum', .2, .01, 1, .01]], o: [['v', 'SAR', C[0], 'points']], f: (b, p) => { const r = nan(b.n); if (b.n < 2) return { v: r }; let up = b.c[1] >= b.c[0], s = up ? b.l[0] : b.h[0], e = up ? b.h[1] : b.l[1], a = p.s; for (let i = 1; i < b.n; i++) { if (i > 1) { s += a * (e - s); s = up ? min(s, b.l[i - 1], b.l[i - 2]) : max(s, b.h[i - 1], b.h[i - 2]); } if (up ? b.l[i] < s : b.h[i] > s) { s = e; up = !up; e = up ? b.h[i] : b.l[i]; a = p.s; } else if (up ? b.h[i] > e : b.l[i] < e) { e = up ? b.h[i] : b.l[i]; a = min(p.m, a + p.i); } r[i] = s; } return { v: r }; } },
  chand: { n: 'Chandelier exit', g: 'Trend', pane: 0, k: 'price', p: [N(22), ['m', 'ATR ×', 3, .1, 20, .1]], o: [['lg', 'For buys', C[3]], ['sh', 'For sells', C[7]]], w: [['lg', 'sh']], f: (b, p) => { const a = atr(b, p.n), h = roll(b.h, p.n, 1), l = roll(b.l, p.n); return { lg: map(b.n, i => h[i] - p.m * a[i]), sh: map(b.n, i => l[i] + p.m * a[i]) }; } },
  ichi: { n: 'Ichimoku', g: 'Trend', pane: 0, k: 'price', p: [['t', 'Conversion', 9, 1, 200, 1], ['k', 'Base', 26, 1, 200, 1], ['s', 'Span B', 52, 1, 400, 1]], o: [['ten', 'Conversion line', C[0]], ['kij', 'Base line', C[7]], ['a', 'Span A', C[3]], ['b', 'Span B', C[1]]], f: (b, p) => { const m = n => { const h = roll(b.h, n, 1), l = roll(b.l, n); return map(b.n, i => (h[i] + l[i]) / 2); }, t = m(p.t), k = m(p.k), s = m(p.s), d = p.k - 1; return { ten: t, kij: k, a: map(b.n, i => i >= d ? (t[i - d] + k[i - d]) / 2 : NaN), b: map(b.n, i => i >= d ? s[i - d] : NaN) }; } },
  adx: { n: 'ADX / DI', g: 'Trend', pane: 1, k: 'same', p: [N(14)], o: [['adx', 'ADX', C[2]], ['pdi', '+DI', C[3]], ['mdi', '−DI', C[7]]], w: [['pdi', 'mdi']], f: (b, p) => { const u = nan(b.n), d = nan(b.n); for (let i = 1; i < b.n; i++) { const x = b.h[i] - b.h[i - 1], y = b.l[i - 1] - b.l[i]; u[i] = x > y && x > 0 ? x : 0; d[i] = y > x && y > 0 ? y : 0; } const t = tr(b); t[0] = NaN; const a = rma(t, p.n), U = rma(u, p.n), D = rma(d, p.n), P = map(b.n, i => a[i] ? 100 * U[i] / a[i] : NaN), Q = map(b.n, i => a[i] ? 100 * D[i] / a[i] : NaN); return { pdi: P, mdi: Q, adx: rma(map(b.n, i => P[i] + Q[i] === 0 ? 0 : 100 * abs(P[i] - Q[i]) / (P[i] + Q[i])), p.n) }; } },
  aroon: { n: 'Aroon', g: 'Trend', pane: 1, k: 'same', p: [N(14)], o: [['up', 'Aroon up', C[3]], ['dn', 'Aroon down', C[7]]], w: [['up', 'dn']], f: (b, p) => { const u = nan(b.n), d = nan(b.n); for (let i = p.n; i < b.n; i++) { let h = i, l = i; let H = -Infinity, L = Infinity; for (let j = i - p.n; j <= i; j++) { if (b.h[j] >= H) { H = b.h[j]; h = j; } if (b.l[j] <= L) { L = b.l[j]; l = j; } } u[i] = 100 * (p.n - i + h) / p.n; d[i] = 100 * (p.n - i + l) / p.n; } return { up: u, dn: d }; } },
  vortex: { n: 'Vortex', g: 'Trend', pane: 1, k: 'same', p: [N(14)], o: [['p', 'VI+', C[3]], ['m', 'VI−', C[7]]], w: [['p', 'm']], f: (b, p) => { const t = sumN(tr(b), p.n), u = nan(b.n), d = nan(b.n); for (let i = 1; i < b.n; i++) { u[i] = abs(b.h[i] - b.l[i - 1]); d[i] = abs(b.l[i] - b.h[i - 1]); } const U = sumN(u, p.n), D = sumN(d, p.n); return { p: map(b.n, i => U[i] / t[i]), m: map(b.n, i => D[i] / t[i]) }; } },
  chop: { n: 'Choppiness index', g: 'Trend', pane: 1, k: 'same', p: [N(14)], o: line('Choppiness', C[2]), f: (b, p) => { const t = sumN(tr(b), p.n), h = roll(b.h, p.n, 1), l = roll(b.l, p.n); return { v: map(b.n, i => 100 * Math.log10(t[i] / (h[i] - l[i])) / Math.log10(p.n)) }; } },
  rsi: { n: 'RSI', g: 'Momentum', pane: 1, k: 'osc', c: 50, p: [N(14), S, ['s', 'Average length', 14, 1, 100, 1]], o: [['v', 'RSI', C[2]], ['ma', 'RSI average', C[6]]], h: [30, 50, 70], f: (b, p) => { const v = rsi(src(b, p.src), p.n); return { v, ma: sma(v, p.s) }; } },
  macd: { n: 'MACD', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [['f', 'Fast', 12, 1, 200, 1], ['s', 'Slow', 26, 2, 400, 1], ['g', 'Signal', 9, 1, 100, 1]], o: [['m', 'MACD', C[0]], ['s', 'Signal', C[1]], ['h', 'Histogram', C[3], 'hist']], f: (b, p) => { const a = ema(b.c, p.f), c = ema(b.c, p.s), m = map(b.n, i => a[i] - c[i]), s = ema(m, p.g); return { m, s, h: map(b.n, i => m[i] - s[i]) }; } },
  stoch: { n: 'Stochastic', g: 'Momentum', pane: 1, k: 'osc', c: 50, p: [N(14, '%K length'), ['k', '%K smoothing', 3, 1, 50, 1], ['d', '%D length', 3, 1, 50, 1]], o: [['k', '%K', C[0]], ['d', '%D', C[1]]], h: [20, 80], f: (b, p) => { const h = roll(b.h, p.n, 1), l = roll(b.l, p.n), k = sma(map(b.n, i => h[i] === l[i] ? 50 : 100 * (b.c[i] - l[i]) / (h[i] - l[i])), p.k); return { k, d: sma(k, p.d) }; } },
  srsi: { n: 'Stochastic RSI', g: 'Momentum', pane: 1, k: 'osc', c: 50, p: [['r', 'RSI length', 14, 1, 200, 1], N(14, 'Stoch length'), ['k', '%K smoothing', 3, 1, 50, 1], ['d', '%D length', 3, 1, 50, 1]], o: [['k', '%K', C[0]], ['d', '%D', C[1]]], h: [20, 80], f: (b, p) => { const r = rsi(b.c, p.r), h = roll(r, p.n, 1), l = roll(r, p.n), k = sma(map(b.n, i => h[i] === l[i] ? 50 : 100 * (r[i] - l[i]) / (h[i] - l[i])), p.k); return { k, d: sma(k, p.d) }; } },
  cci: { n: 'CCI', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [N(20)], o: line('CCI', C[4]), h: [-100, 100], f: (b, p) => { const t = src(b, 'hlc3'), m = sma(t, p.n); return { v: map(b.n, i => { if (m[i] !== m[i]) return NaN; let d = 0; for (let j = 0; j < p.n; j++) d += abs(t[i - j] - m[i]); return d ? (t[i] - m[i]) / (.015 * d / p.n) : 0; }) }; } },
  wpr: { n: 'Williams %R', g: 'Momentum', pane: 1, k: 'osc', c: -50, p: [N(14)], o: line('%R', C[2]), h: [-80, -20], f: (b, p) => { const h = roll(b.h, p.n, 1), l = roll(b.l, p.n); return { v: map(b.n, i => h[i] === l[i] ? -50 : -100 * (h[i] - b.c[i]) / (h[i] - l[i])) }; } },
  roc: { n: 'Rate of change %', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [N(9), S], o: line('ROC'), h: [0], f: (b, p) => { const x = src(b, p.src); return { v: map(b.n, i => i >= p.n ? (x[i] / x[i - p.n] - 1) * 100 : NaN) }; } },
  mom: { n: 'Momentum', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [N(10)], o: line('Momentum'), h: [0], f: (b, p) => ({ v: map(b.n, i => i >= p.n ? b.c[i] - b.c[i - p.n] : NaN) }) },
  trix: { n: 'TRIX', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [N(18)], o: line('TRIX'), h: [0], f: (b, p) => { const e = ema(ema(ema(map(b.n, i => log(b.c[i])), p.n), p.n), p.n); return { v: map(b.n, i => i ? 1e4 * (e[i] - e[i - 1]) : NaN) }; } },
  tsi: { n: 'True strength index', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [['l', 'Long', 25, 1, 200, 1], ['s', 'Short', 13, 1, 100, 1], ['g', 'Signal', 13, 1, 100, 1]], o: [['v', 'TSI', C[0]], ['s', 'Signal', C[1]]], f: (b, p) => { const d = map(b.n, i => i ? b.c[i] - b.c[i - 1] : NaN), a = ema(ema(d, p.l), p.s), c = ema(ema(map(b.n, i => abs(d[i])), p.l), p.s), v = map(b.n, i => c[i] ? 100 * a[i] / c[i] : 0 / 0); return { v, s: ema(v, p.g) }; } },
  ao: { n: 'Awesome oscillator', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [['f', 'Fast', 5, 1, 100, 1], ['s', 'Slow', 34, 2, 200, 1]], o: [['v', 'AO', C[3], 'hist']], f: (b, p) => { const x = src(b, 'hl2'), a = sma(x, p.f), c = sma(x, p.s); return { v: map(b.n, i => a[i] - c[i]) }; } },
  uo: { n: 'Ultimate oscillator', g: 'Momentum', pane: 1, k: 'osc', c: 50, p: [['a', 'Fast', 7, 1, 100, 1], ['b', 'Middle', 14, 1, 100, 1], ['c', 'Slow', 28, 1, 200, 1]], o: line('UO', C[7]), h: [30, 70], f: (b, p) => { const bp = map(b.n, i => i ? b.c[i] - min(b.l[i], b.c[i - 1]) : NaN), t = map(b.n, i => i ? max(b.h[i], b.c[i - 1]) - min(b.l[i], b.c[i - 1]) : NaN), q = n => { const x = sumN(bp, n), y = sumN(t, n); return map(b.n, i => x[i] / y[i]); }, A = q(p.a), B = q(p.b), D = q(p.c); return { v: map(b.n, i => 100 * (4 * A[i] + 2 * B[i] + D[i]) / 7) }; } },
  fisher: { n: 'Fisher transform', g: 'Momentum', pane: 1, k: 'osc', c: 0, p: [N(9)], o: [['v', 'Fisher', C[0]], ['t', 'Trigger', C[1]]], f: (b, p) => { const x = src(b, 'hl2'), h = roll(x, p.n, 1), l = roll(x, p.n), v = nan(b.n), t = nan(b.n); let y = 0, f = 0; for (let i = p.n - 1; i < b.n; i++) { const q = h[i] === l[i] ? 0 : (x[i] - l[i]) / (h[i] - l[i]) - .5; y = .66 * q + .67 * y; y = max(-.999, min(.999, y)); const g = .5 * log((1 + y) / (1 - y)) + .5 * f; t[i] = f; v[i] = f = g; } return { v, t }; } },
  bb: { n: 'Bollinger bands', g: 'Volatility', pane: 0, k: 'price', p: [N(20), ['m', 'σ ×', 2, .1, 10, .1], M('SMA')], o: [['up', 'Upper band', C[0]], ['mid', 'Middle', C[1]], ['dn', 'Lower band', C[0]]], w: [['up', 'dn']], f: (b, p) => { const m = ma(b.c, p.n, p.ma), s = stdev(b.c, p.n); return { mid: m, up: map(b.n, i => m[i] + p.m * s[i]), dn: map(b.n, i => m[i] - p.m * s[i]) }; } },
  bbw: { n: 'Bollinger width / %B', g: 'Volatility', pane: 1, k: 'same', p: [N(20), ['m', 'σ ×', 2, .1, 10, .1]], o: [['w', 'Width %', C[0]], ['b', '%B', C[1]]], f: (b, p) => { const m = sma(b.c, p.n), s = stdev(b.c, p.n); return { w: map(b.n, i => 200 * p.m * s[i] / m[i]), b: map(b.n, i => s[i] ? (b.c[i] - m[i] + p.m * s[i]) / (2 * p.m * s[i]) : .5) }; } },
  kc: { n: 'Keltner channel', g: 'Volatility', pane: 0, k: 'price', p: [N(20), ['m', 'ATR ×', 2, .1, 10, .1], ['a', 'ATR length', 10, 1, 200, 1]], o: [['up', 'Upper', C[2]], ['mid', 'Middle', C[5]], ['dn', 'Lower', C[2]]], w: [['up', 'dn']], f: (b, p) => { const m = ema(b.c, p.n), a = atr(b, p.a); return { mid: m, up: map(b.n, i => m[i] + p.m * a[i]), dn: map(b.n, i => m[i] - p.m * a[i]) }; } },
  dc: { n: 'Donchian channel', g: 'Volatility', pane: 0, k: 'price', p: [N(20)], o: [['up', 'Highest high', C[3]], ['mid', 'Middle', C[5]], ['dn', 'Lowest low', C[7]]], w: [['up', 'dn']], f: (b, p) => { const u = roll(b.h, p.n, 1), d = roll(b.l, p.n); return { up: u, dn: d, mid: map(b.n, i => (u[i] + d[i]) / 2) }; } },
  atr: { n: 'ATR', g: 'Volatility', pane: 1, k: 'same', p: [N(14)], o: [['v', 'ATR', C[7]], ['p', 'ATR % of price', C[1]]], f: (b, p) => { const v = atr(b, p.n); return { v, p: map(b.n, i => 100 * v[i] / b.c[i]) }; } },
  hv: { n: 'Historical volatility %', g: 'Volatility', pane: 1, k: 'same', p: [N(20)], o: line('HV'), f: (b, p) => { const r = map(b.n, i => i ? log(b.c[i] / b.c[i - 1]) : NaN), s = stdev(r, p.n), y = b.tf >= 1440 ? 252 : 252 * 375 / b.tf; return { v: map(b.n, i => 100 * s[i] * sqrt(y * p.n / (p.n - 1 || 1))) }; } },
  vol: { n: 'Volume', g: 'Volume', pane: 1, k: 'same', p: [N(20, 'Average length')], o: [['v', 'Volume', C[5], 'hist'], ['ma', 'Average volume', C[1]], ['rel', 'Volume ÷ average', null]], f: (b, p) => { const m = sma(b.v, p.n); return { v: b.v, ma: m, rel: map(b.n, i => m[i] ? b.v[i] / m[i] : NaN) }; } },
  obv: { n: 'OBV', g: 'Volume', pane: 1, k: 'price', p: [N(20, 'Average length')], o: [['v', 'OBV', C[0]], ['ma', 'Average', C[1]]], f: (b, p) => { const v = nan(b.n); let a = 0; for (let i = 0; i < b.n; i++) { if (i) a += Math.sign(b.c[i] - b.c[i - 1]) * b.v[i]; v[i] = a; } return { v, ma: sma(v, p.n) }; } },
  mfi: { n: 'Money flow index', g: 'Volume', pane: 1, k: 'osc', c: 50, p: [N(14)], o: line('MFI', C[3]), h: [20, 80], f: (b, p) => { const t = src(b, 'hlc3'), u = nan(b.n), d = nan(b.n); for (let i = 1; i < b.n; i++) { const m = t[i] * b.v[i]; u[i] = t[i] > t[i - 1] ? m : 0; d[i] = t[i] < t[i - 1] ? m : 0; } const U = sumN(u, p.n), D = sumN(d, p.n); return { v: map(b.n, i => U[i] + D[i] === 0 ? 50 : 100 * U[i] / (U[i] + D[i])) }; } },
  cmf: { n: 'Chaikin money flow', g: 'Volume', pane: 1, k: 'osc', c: 0, p: [N(20)], o: line('CMF', C[3]), h: [0], f: (b, p) => { const m = sumN(map(b.n, i => b.h[i] === b.l[i] ? 0 : b.v[i] * (2 * b.c[i] - b.h[i] - b.l[i]) / (b.h[i] - b.l[i])), p.n), v = sumN(b.v, p.n); return { v: map(b.n, i => v[i] ? m[i] / v[i] : 0) }; } },
  adl: { n: 'Accumulation / distribution', g: 'Volume', pane: 1, k: 'price', p: [N(20, 'Average length')], o: [['v', 'A/D', C[0]], ['ma', 'Average', C[1]]], f: (b, p) => { const v = nan(b.n); let a = 0; for (let i = 0; i < b.n; i++) { if (b.h[i] !== b.l[i]) a += b.v[i] * (2 * b.c[i] - b.h[i] - b.l[i]) / (b.h[i] - b.l[i]); v[i] = a; } return { v, ma: sma(v, p.n) }; } },
  fi: { n: 'Force index', g: 'Volume', pane: 1, k: 'osc', c: 0, p: [N(13)], o: line('Force', C[7]), h: [0], f: (b, p) => ({ v: ema(map(b.n, i => i ? (b.c[i] - b.c[i - 1]) * b.v[i] : NaN), p.n) }) },
  cpr: { n: 'CPR + pivots', g: 'Levels', pane: 0, k: 'price', p: [['r', 'Made from the last', 'Day', ['Day', 'Week', 'Month']]], o: [['tc', 'CPR top', C[0], 'step'], ['P', 'Pivot', C[2], 'step'], ['bc', 'CPR bottom', C[0], 'step'], ['r1', 'R1', C[7], 'step'], ['r2', 'R2', C[7], 'step'], ['r3', 'R3', C[7], 'step'], ['r4', 'R4', C[7], 'step'], ['s1', 'S1', C[3], 'step'], ['s2', 'S2', C[3], 'step'], ['s3', 'S3', C[3], 'step'], ['s4', 'S4', C[3], 'step'], ['w', 'CPR width %', null], ['ptc', 'Previous CPR top', null], ['pbc', 'Previous CPR bottom', null]], w: [['tc', 'bc'], ['r1', 's1'], ['r2', 's2'], ['r3', 's3'], ['r4', 's4'], ['ptc', 'pbc']], same: { w: 1 }, f: (b, p) => levels(b, p.r[0], (q, y) => { const a = cprOf(q), R = q.h - q.l, z = y ? cprOf(y) : { tc: NaN, bc: NaN }, P = a.P; return { ...a, r1: 2 * P - q.l, s1: 2 * P - q.h, r2: P + R, s2: P - R, r3: q.h + 2 * (P - q.l), s3: q.l - 2 * (q.h - P), r4: q.h + 3 * (P - q.l), s4: q.l - 3 * (q.h - P), w: 100 * (a.tc - a.bc) / P, ptc: z.tc, pbc: z.bc }; }, ['tc', 'P', 'bc', 'r1', 'r2', 'r3', 'r4', 's1', 's2', 's3', 's4', 'w', 'ptc', 'pbc']) },
  cam: { n: 'Camarilla levels', g: 'Levels', pane: 0, k: 'price', p: [['r', 'Made from the last', 'Day', ['Day', 'Week', 'Month']]], o: ['h3', 'h4', 'h5', 'l3', 'l4', 'l5'].map(k => [k, k.toUpperCase(), k[0] === 'h' ? C[7] : C[3], 'step']), w: [['h3', 'l3'], ['h4', 'l4'], ['h5', 'l5']], f: (b, p) => levels(b, p.r[0], q => { const R = q.h - q.l, c = q.c; return { h3: c + R * 1.1 / 4, h4: c + R * 1.1 / 2, h5: q.h / q.l * c, l3: c - R * 1.1 / 4, l4: c - R * 1.1 / 2, l5: 2 * c - q.h / q.l * c }; }, ['h3', 'h4', 'h5', 'l3', 'l4', 'l5']) },
  fib: { n: 'Fibonacci pivots', g: 'Levels', pane: 0, k: 'price', p: [['r', 'Made from the last', 'Day', ['Day', 'Week', 'Month']]], o: [['P', 'Pivot', C[2], 'step'], ['r1', 'R1', C[7], 'step'], ['r2', 'R2', C[7], 'step'], ['r3', 'R3', C[7], 'step'], ['s1', 'S1', C[3], 'step'], ['s2', 'S2', C[3], 'step'], ['s3', 'S3', C[3], 'step']], w: [['r1', 's1'], ['r2', 's2'], ['r3', 's3']], f: (b, p) => levels(b, p.r[0], q => { const P = (q.h + q.l + q.c) / 3, R = q.h - q.l; return { P, r1: P + .382 * R, r2: P + .618 * R, r3: P + R, s1: P - .382 * R, s2: P - .618 * R, s3: P - R }; }, ['P', 'r1', 'r2', 'r3', 's1', 's2', 's3']) },
  prev: { n: 'Previous high / low / close', g: 'Levels', pane: 0, k: 'price', p: [['r', 'Of the last', 'Day', ['Day', 'Week', 'Month']]], o: [['h', 'Previous high', C[7], 'step'], ['l', 'Previous low', C[3], 'step'], ['c', 'Previous close', C[5], 'step']], w: [['h', 'l']], f: (b, p) => levels(b, p.r[0], q => ({ h: q.h, l: q.l, c: q.c }), ['h', 'l', 'c']) },
  orb: { n: 'Opening range', g: 'Levels', pane: 0, k: 'price', p: [['m', 'First minutes', 15, 1, 180, 1]], o: [['h', 'Range high', C[7], 'step'], ['l', 'Range low', C[3], 'step'], ['w', 'Range width %', null]], w: [['h', 'l']], same: { w: 1 }, f: (b, p) => { const H = nan(b.n), L = nan(b.n), W = nan(b.n); let d, h, l; for (let i = 0; i < b.n; i++) { if (b.d[i] !== d) { d = b.d[i]; h = -Infinity; l = Infinity; } const m = minOf(b.t[i]) - 555; if (m < p.m) { h = max(h, b.h[i]); l = min(l, b.l[i]); } if (b.tf < 1440 && m + b.tf >= p.m) { H[i] = h; L[i] = l; W[i] = 100 * (h - l) / l; } } return { h: H, l: L, w: W }; } },
  today: { n: 'Day high / low so far', g: 'Levels', pane: 0, k: 'price', p: [], o: [['h', 'High before this candle', C[7], 'step'], ['l', 'Low before this candle', C[3], 'step'], ['o', 'Day open', C[5], 'step']], w: [['h', 'l']], f: b => { const H = nan(b.n), L = nan(b.n), O = nan(b.n); let d, h, l, o; for (let i = 0; i < b.n; i++) { if (b.d[i] !== d) { d = b.d[i]; h = l = NaN; o = b.o[i]; } H[i] = h; L[i] = l; O[i] = o; h = h === h ? max(h, b.h[i]) : b.h[i]; l = l === l ? min(l, b.l[i]) : b.l[i]; } return { h: H, l: L, o: O }; } },
  swing: { n: 'Swing high / low', g: 'Levels', pane: 0, k: 'price', p: [['k', 'Candles each side', 3, 1, 30, 1]], o: [['h', 'Last swing high', C[7], 'step'], ['l', 'Last swing low', C[3], 'step']], w: [['h', 'l']], f: (b, p) => { const H = nan(b.n), L = nan(b.n); let h = NaN, l = NaN; for (let i = 0; i < b.n; i++) { const c = i - p.k; if (c >= p.k) { let a = true, z = true; for (let j = c - p.k; j <= i; j++) if (j !== c) { if (b.h[j] >= b.h[c]) a = false; if (b.l[j] <= b.l[c]) z = false; } if (a) h = b.h[c]; if (z) l = b.l[c]; } H[i] = h; L[i] = l; } return { h: H, l: L }; } },
  pat: { n: 'Candle patterns', g: 'Candles', pane: 1, hide: 1, k: 'same', yes: 1, p: [], o: [['green', 'Green candle'], ['red', 'Red candle'], ['bullEng', 'Bullish engulfing'], ['bearEng', 'Bearish engulfing'], ['hammer', 'Hammer'], ['star', 'Shooting star'], ['morning', 'Morning star'], ['evening', 'Evening star'], ['pierce', 'Piercing line'], ['dark', 'Dark cloud cover'], ['soldiers', 'Three green candles rising'], ['crows', 'Three red candles falling'], ['bullMar', 'Strong green candle (body 80%+)'], ['bearMar', 'Strong red candle (body 80%+)'], ['doji', 'Doji'], ['inside', 'Inside bar'], ['outside', 'Outside bar'], ['nr7', 'Narrowest of 7 candles']], w: [['green', 'red'], ['bullEng', 'bearEng'], ['hammer', 'star'], ['morning', 'evening'], ['pierce', 'dark'], ['soldiers', 'crows'], ['bullMar', 'bearMar']], f: b => {
    const r = {}, { o, h, l, c } = b; for (const k of I.pat.o) r[k[0]] = new Float64Array(b.n);
    for (let i = 0; i < b.n; i++) { const B = abs(c[i] - o[i]), R = h[i] - l[i] || 1e-9, u = h[i] - max(o[i], c[i]), d = min(o[i], c[i]) - l[i], G = c[i] > o[i], D = c[i] < o[i];
      r.green[i] = +G; r.red[i] = +D; r.doji[i] = +(B <= .1 * R); r.hammer[i] = +(d >= 2 * B && u <= .3 * max(B, R * .1) + 1e-9 && B > 0 && d >= .6 * R); r.star[i] = +(u >= 2 * B && d <= .3 * max(B, R * .1) + 1e-9 && B > 0 && u >= .6 * R); r.bullMar[i] = +(G && B >= .8 * R); r.bearMar[i] = +(D && B >= .8 * R);
      if (i) { const q = i - 1, pG = c[q] > o[q], pD = c[q] < o[q], pm = (o[q] + c[q]) / 2; r.bullEng[i] = +(G && pD && o[i] <= c[q] && c[i] > o[q]); r.bearEng[i] = +(D && pG && o[i] >= c[q] && c[i] < o[q]); r.pierce[i] = +(G && pD && o[i] <= c[q] && c[i] > pm && c[i] < o[q]); r.dark[i] = +(D && pG && o[i] >= c[q] && c[i] < pm && c[i] > o[q]); r.inside[i] = +(h[i] < h[q] && l[i] > l[q]); r.outside[i] = +(h[i] > h[q] && l[i] < l[q]); }
      if (i > 1) { const q = i - 1, z = i - 2, A = abs(c[z] - o[z]), m = (o[z] + c[z]) / 2, s = abs(c[q] - o[q]) <= .4 * A; r.morning[i] = +(c[z] < o[z] && A > 0 && s && G && c[i] > m); r.evening[i] = +(c[z] > o[z] && A > 0 && s && D && c[i] < m); r.soldiers[i] = +(G && c[q] > o[q] && c[z] > o[z] && c[i] > c[q] && c[q] > c[z]); r.crows[i] = +(D && c[q] < o[q] && c[z] < o[z] && c[i] < c[q] && c[q] < c[z]); }
      if (i > 5) { let n = true; for (let j = 1; j < 7; j++) if (h[i - j] - l[i - j] <= h[i] - l[i]) n = false; r.nr7[i] = +n; } }
    return r; } },
  body: { n: 'Candle body / wicks %', g: 'Candles', pane: 1, hide: 1, k: 'same', p: [], o: [['b', 'Body % of candle'], ['u', 'Upper wick %'], ['d', 'Lower wick %'], ['r', 'Candle size % of price']], w: [['u', 'd']], f: b => { const R = i => b.h[i] - b.l[i] || 1e-9; return { b: map(b.n, i => 100 * abs(b.c[i] - b.o[i]) / R(i)), u: map(b.n, i => 100 * (b.h[i] - max(b.o[i], b.c[i])) / R(i)), d: map(b.n, i => 100 * (min(b.o[i], b.c[i]) - b.l[i]) / R(i)), r: map(b.n, i => 100 * (b.h[i] - b.l[i]) / b.c[i]) }; } },
  opt: { n: 'Option data (ATM)', g: 'Options', pane: 1, k: 'same', needs: 'opt', p: [], o: [['ce', 'CE premium', C[3]], ['pe', 'PE premium', C[7]], ['str', 'Straddle premium', C[0]], ['iv', 'ATM IV % (average)', C[2]], ['ivc', 'CE IV %', C[3]], ['ivp', 'PE IV %', C[7]], ['oic', 'CE open interest (stored strikes)', C[3]], ['oip', 'PE open interest (stored strikes)', C[7]], ['pcr', 'PCR (stored strikes)', C[1]], ['dc', 'CE delta', null], ['dp', 'PE delta', null], ['gm', 'Gamma', null], ['th', 'CE theta per day', null], ['vg', 'Vega', null]], w: [['ce', 'pe'], ['ivc', 'ivp'], ['oic', 'oip'], ['dc', 'dp']], f: (b, p, x) => x.opt ? x.opt.onBars(b) : {} },
};
FX.defaults = id => Object.fromEntries(I[id].p.map(p => [p[0], p[2]]));
FX.calc = (id, b, p, x) => I[id].f(b, { ...FX.defaults(id), ...p }, x || {});

/* ---------- Black-Scholes ---------- */
const ncdf = x => { const t = 1 / (1 + .2316419 * abs(x)), d = .3989422804014327 * exp(-x * x / 2), p = d * t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x > 0 ? 1 - p : p; }, npdf = x => .3989422804014327 * exp(-x * x / 2);
/* S spot, K strike, T years, v volatility (0.15), r rate, cp +1 call / -1 put. theta per calendar day, vega per 1% IV */
FX.bs = (S, K, T, v, r, cp) => {
  if (T <= 0 || v <= 0) { const p = max(0, cp * (S - K)); return { p, delta: p > 0 ? cp : 0, gamma: 0, theta: 0, vega: 0 }; }
  const q = sqrt(T), a = (log(S / K) + (r + v * v / 2) * T) / (v * q), b = a - v * q, D = exp(-r * T), n = npdf(a);
  return { p: cp * (S * ncdf(cp * a) - K * D * ncdf(cp * b)), delta: cp * ncdf(cp * a), gamma: n / (S * v * q), theta: (-S * n * v / (2 * q) - cp * r * K * D * ncdf(cp * b)) / 365, vega: S * n * q / 100 };
};
FX.iv = (price, S, K, T, r, cp) => { if (!(price > 0) || T <= 0 || price <= max(0, cp * (S - K * exp(-r * T))) + .01) return NaN; let a = .005, b = 5; if (FX.bs(S, K, T, b, r, cp).p < price) return NaN; for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (FX.bs(S, K, T, m, r, cp).p > price) b = m; else a = m; } return (a + b) / 2; };

/* ---------- option book of one symbol ----------
 Real minute prices per strike. Dhan's feed follows the ATM strike, so the price of ONE strike is put together from all stored series. */
FX.OptBook = class {
  constructor(files, spot, baseTf, expiries, rate) {
    this.S = {}; this.keys = []; this.exp = expiries.map(FX.dayNo); this.r = rate; let a = Infinity, z = -Infinity;
    for (const f of files) for (const s of f) if (s.t.length) { a = min(a, dayOf(s.t[0])); z = max(z, dayOf(s.t[s.t.length - 1])); }
    this.a = a; this.size = z >= a ? (z - a + 1) * 375 : 0; this.empty = !this.size; if (this.empty) return;
    for (const f of files) for (const s of f) { if (!s.t.length) continue; let g = this.S[s.key]; if (!g) { g = this.S[s.key] = {}; for (const c of 'ohlcvqik') g[c] = new Float32Array(this.size).fill(NaN); this.keys.push(s.key); } for (let i = 0; i < s.t.length; i++) { const x = this.at(s.t[i]); for (const c of 'ohlcvqik') g[c][x] = s[c][i]; } }
    const num = k => +(k.split('|')[0].slice(3) || 0); this.keys.sort((p, q) => abs(num(p)) - abs(num(q)));
    this.side = { CE: this.keys.filter(k => k.endsWith('CE')).map(k => this.S[k]), PE: this.keys.filter(k => k.endsWith('PE')).map(k => this.S[k]) };
    this.spotA = new Float32Array(this.size).fill(NaN); for (let i = 0; i < spot.t.length; i++) { const x = this.at(spot.t[i]); if (x >= 0 && x < this.size) for (let j = 0; j < baseTf && x + j < this.size; j++) this.spotA[x + j] = spot.c[i]; }
    /* candles are adjusted for later splits, strikes are not: bring the spot to the strike's scale, one ratio per day */
    this.k = new Map(); const A = this.S['ATM|CE'] || this.side.CE[0] || this.side.PE[0];
    for (let d = 0; d < this.size / 375; d++) { const q = []; for (let i = d * 375; i < (d + 1) * 375; i += 15) { const v = A.k[i] / this.spotA[i]; if (v === v) q.push(v); } q.sort((x, y) => x - y); const m = q[q.length >> 1]; this.k.set(d, m && abs(m - 1) > .12 ? m : 1); }
  }
  at(t) { return (dayOf(t) - this.a) * 375 + minOf(t) - 555; }
  ratio(t) { return this.k.get(floor(this.at(t) / 375)) || 1; }
  spot(t) { const x = this.at(t); return x >= 0 && x < this.size ? this.spotA[x] * (this.k.get(floor(x / 375)) || 1) : NaN; }
  expiry(t) { const d = dayOf(t); return this.exp.find(x => x >= d); }
  years(t) { const e = this.expiry(t); return e ? max(0, e * 1440 - 330 + 930 - t) / 525600 : NaN; }
  /* the strike at `steps` from the money at minute t; itm > 0 = in the money */
  strike(t, side, itm) { const n = side === 'CE' ? -itm : itm, s = this.S[(n ? 'ATM' + (n > 0 ? '+' : '') + n : 'ATM') + '|' + side]; if (!s) return NaN; const x = this.at(t); for (let j = 0; j < 5; j++) if (s.k[x + j] > 0 && x + j < this.size) return s.k[x + j]; return NaN; }
  /* candle of one strike at one minute -> {o,h,l,c,v,q,i} or null */
  bar(t, side, K) { const x = this.at(t); if (x < 0 || x >= this.size) return null; for (const s of this.side[side]) if (abs(s.k[x] - K) < .01) return { o: s.o[x], h: s.h[x], l: s.l[x], c: s.c[x], v: s.v[x], q: s.q[x], i: s.i[x] }; return null; }
  /* last known price within `back` minutes, same day */
  last(t, side, K, back) { const m = minOf(t) - 555; for (let j = 0; j <= min(back, m); j++) { const b = this.bar(t - j, side, K); if (b) return { ...b, age: j }; } return null; }
  greeks(t, side, K, price, ivHint) { const S = this.spot(t), T = this.years(t + 1), cp = side === 'CE' ? 1 : -1; let v = FX.iv(price, S, K, T, this.r, cp); if (v !== v) v = ivHint > 0 ? ivHint / 100 : NaN; if (v !== v) return { iv: NaN, delta: NaN, gamma: NaN, theta: NaN, vega: NaN }; return { iv: v * 100, ...FX.bs(S, K, T, v, this.r, cp) }; }
  onBars(b) {
    const r = {}; for (const o of I.opt.o) r[o[0]] = nan(b.n); if (this.empty) return r; const A = this.S['ATM|CE'], B = this.S['ATM|PE']; if (!A || !B) return r;
    for (let i = 0; i < b.n; i++) { let x = this.at(b.e[i] - 1); if (x < 0 || x >= this.size) continue; for (let j = 0; j < 4 && !(A.c[x] > 0 && B.c[x] > 0); j++) x--; if (!(A.c[x] > 0 && B.c[x] > 0)) continue;
      const t = b.e[i] - 1, c = A.c[x], p = B.c[x]; r.ce[i] = c; r.pe[i] = p; r.str[i] = c + p; r.ivc[i] = A.i[x]; r.ivp[i] = B.i[x]; r.iv[i] = (A.i[x] + B.i[x]) / 2; let q = 0, z = 0; for (const s of this.side.CE) q += s.q[x] || 0; for (const s of this.side.PE) z += s.q[x] || 0; r.oic[i] = q; r.oip[i] = z; r.pcr[i] = q ? z / q : NaN;
      const S = this.spot(t), T = this.years(t); if (S > 0 && T > 0) { const v = A.i[x] / 100 || .15, w = B.i[x] / 100 || v, g = FX.bs(S, A.k[x], T, v, this.r, 1); r.dc[i] = g.delta; r.gm[i] = g.gamma; r.th[i] = g.theta; r.vg[i] = g.vega; r.dp[i] = FX.bs(S, B.k[x], T, w, this.r, -1).delta; } }
    return r;
  }
};
if (typeof module !== 'undefined') module.exports = FX;
})(typeof self !== 'undefined' ? self : globalThis);
