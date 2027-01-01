/* Strategy rules, trade simulation, charges, limits and statistics. No page code here. */
(function (root) {
'use strict';
const FX = root.FX, { abs, max, min, floor, sqrt } = Math;
FX.OPS = { '>': 'is above', '<': 'is below', xup: 'crosses above', xdn: 'crosses below', rise: 'is rising for (candles)', fall: 'is falling for (candles)', near: 'is within % of', yes: 'is present', no: 'is not present' };
const FLIP = { '>': '<', '<': '>', xup: 'xdn', xdn: 'xup', rise: 'fall', fall: 'rise' };
const INF = FX.IND;

FX.newStrategy = () => ({
  name: 'My strategy', tf: 5, syms: ['NIFTY'], from: '', to: '', side: 'both', mirror: true, join: 'all', edge: true, long: [], short: [],
  t1: '09:20', t2: '14:45', exitAt: '15:15', hold: 'intraday', days: [1, 2, 3, 4, 5], expiry: 'all',
  inst: 'stock', steps: 0, lots: 1, qmode: 'capital', qty: 1, capital: 100000, minDays: 0, estimate: true, model: false,
  sl: { type: 'pct', v: .5, n: 14 }, tg: { type: 'pct', v: 1, n: 14 }, trail: { type: 'none', start: .5, v: .5, n: 14 }, be: 0, maxBars: 0, opp: true, exitRule: [],
  psl: 0, ptg: 0, ptrail: 0, pstart: 0,
  perSym: 3, perDay: 0, maxOpen: 0, lossStop: 0, dayLoss: 0, dayGain: 0, gap: 0,
  slip: 0, charges: true, ch: { ...FX.CHARGES }, rate: 6.5,
});

/* ---------- turning CE rules round for PE ---------- */
const swapOut = (d, out) => { for (const [a, b] of d.w || []) { if (out === a) return b; if (out === b) return a; } return out; };
FX.mirror = c => {
  if (c.f) return { ...c, neg: !c.neg };
  const r = JSON.parse(JSON.stringify(c)), d = INF[c.l.id], R = c.r && c.r.id ? INF[c.r.id] : null; if (!d) return r;
  r.l.out = swapOut(d, c.l.out); if (R) r.r.out = swapOut(R, c.r.out);
  if (c.l.sym === 'INDIAVIX') return JSON.parse(JSON.stringify(c));                            // fear index: the same rule for both sides
  if (d.k === 'same' && !(d.lv) || d.same && d.same[c.l.out]) return r;                    // ADX > 25, volume, CPR width, +DI > -DI: only the names change
  r.op = FLIP[c.op] || c.op;
  if (c.r && !c.r.id && c.op !== 'rise' && c.op !== 'fall' && c.op !== 'near') { const mid = d.lv && d.lv[c.l.out] !== undefined ? d.lv[c.l.out] : d.k === 'osc' ? d.c : null; if (mid !== null) r.r.num = +(2 * mid - c.r.num).toFixed(6); }
  return r;
};
FX.shortRules = s => s.mirror ? s.long.map(FX.mirror) : s.short;

/* ---------- data of one run ----------
 ctx.get(name) -> {c: base candles, base: minutes, opt: OptBook or null, meta}; missing names give null */
class View {
  constructor(ctx, sym, tf, notes) { this.ctx = ctx; this.sym = sym; this.tf = tf; this.notes = notes; this.memo = ctx.memo || (ctx.memo = new Map()); this.b = this.bars(sym, tf); }
  bars(sym, tf) { const k = sym + '|' + tf; let b = this.memo.get(k); if (!b) { const d = this.ctx.get(sym); if (!d) return null; b = FX.resample(d.c, d.base, tf); this.memo.set(k, b); } return b; }
  name(o) { if (!o.sym) return this.sym; if (o.sym !== 'SECTOR') return o.sym; const m = this.ctx.get(this.sym).meta, s = (this.ctx.sectorIndex || {})[m.sector]; if (s && this.ctx.get(s)) { if (s.startsWith('AVG_')) this.notes.add('Sector rules use the average of the sector\'s F&O stocks where the official sector index is not downloaded yet'); return s; } this.notes.add(`The sector index of ${m.sector} is not downloaded yet, so NIFTY was used in its place`); return 'NIFTY'; }
  series(o) {
    const sym = this.name(o), tf = o.tf || this.tf, k = [sym, tf, o.id, JSON.stringify(o.p || {})].join('|'), d = this.ctx.get(sym);
    if (!d) throw Error(`No data for ${sym}`); if (tf < d.base) throw Error(`${sym} has only ${d.base}-minute data. Choose ${d.base}m or higher, or run the Dhan download for 1m and 3m`);
    if (INF[o.id].needs === 'opt' && !d.opt) throw Error(`${sym} has no real option data yet, so a rule on option data cannot run`);
    const b = this.bars(sym, tf); let r = this.memo.get(k); if (!r) { r = FX.calc(o.id, b, o.p, { opt: d.opt }); this.memo.set(k, r); }
    const x = r[o.out || INF[o.id].o[0][0]], sh = o.sh || 0; if (!x) throw Error(`${INF[o.id].n}: unknown line ${o.out}`);
    if (sym === this.sym && tf === this.tf) { if (!sh) return x; const q = new Float64Array(x.length).fill(NaN); for (let i = sh; i < x.length; i++) q[i] = x[i - sh]; return q; }
    /* other timeframe or symbol: only candles that had already closed */
    const B = this.b, q = new Float64Array(B.n).fill(NaN); let j = -1; for (let i = 0; i < B.n; i++) { while (j + 1 < b.n && b.e[j + 1] <= B.e[i]) j++; if (j - sh >= 0 && B.d[i] - b.d[j] < 12) q[i] = x[j - sh]; } return q;
  }
  rule(c) {
    if (c.f) return FX.evalRule(this, c);
    const n = this.b.n, a = this.series(c.l), r = new Uint8Array(n), op = c.op;
    if (op === 'yes' || op === 'no') { for (let i = 0; i < n; i++) r[i] = a[i] === a[i] && (a[i] > 0) === (op === 'yes') ? 1 : 0; return r; }
    if (op === 'rise' || op === 'fall') { const k = max(1, Math.round((c.r && c.r.num) || 1)); for (let i = k; i < n; i++) { let ok = 1; for (let j = 0; j < k && ok; j++) if (!(op === 'rise' ? a[i - j] > a[i - j - 1] : a[i - j] < a[i - j - 1])) ok = 0; r[i] = ok; } return r; }
    const R = c.r && c.r.id ? this.series(c.r) : null, m = c.r && c.r.x ? c.r.x : 1, v = c.r ? +c.r.num : 0, y = R ? i => R[i] * m : () => v;
    for (let i = 0; i < n; i++) { const p = a[i], q = y(i);
      if (op === '>') r[i] = p > q ? 1 : 0; else if (op === '<') r[i] = p < q ? 1 : 0; else if (op === 'near') r[i] = abs(p - q) <= abs(q) * (c.pct || .1) / 100 ? 1 : 0;
      else if (i) { const P = a[i - 1], Q = y(i - 1); r[i] = op === 'xup' ? (P <= Q && p > q ? 1 : 0) : (P >= Q && p < q ? 1 : 0); } }
    return r;
  }
  all(rules, join) { const n = this.b.n, on = rules.filter(c => !c.off); if (!on.length) return new Uint8Array(n); const L = on.map(c => this.rule(c)), r = new Uint8Array(n); for (let i = 0; i < n; i++) { let k = 0; for (const x of L) k += x[i]; r[i] = join === 'any' ? +(k > 0) : +(k === L.length); } return r; }
}
FX.View = View;

/* ---------- charges (India, since 1 April 2026; every rate can be changed in the page) ---------- */
FX.CHARGES = { brokerage: 20, brokPct: .03, sttOpt: .15, sttEq: .025, exOpt: .03553, exEq: .00307, sebi: .0001, stampOpt: .003, stampEq: .003, gst: 18 };
FX.charge = (c, kind, buy, sell) => {
  const o = kind === 'option', t = buy + sell, one = v => o ? c.brokerage : min(c.brokerage, v * c.brokPct / 100), brokerage = one(buy) + one(sell), stt = sell * (o ? c.sttOpt : c.sttEq) / 100, exchange = t * (o ? c.exOpt : c.exEq) / 100, sebi = t * c.sebi / 100, stamp = buy * (o ? c.stampOpt : c.stampEq) / 100, gst = (brokerage + exchange + sebi) * c.gst / 100;
  return { brokerage, stt, exchange, sebi, stamp, gst, total: brokerage + stt + exchange + sebi + stamp + gst };
};

const mins = s => { const [h, m] = String(s).split(':'); return +h * 60 + +m; };
const strikeStep = p => p < 50 ? 1 : p < 100 ? 2.5 : p < 250 ? 5 : p < 500 ? 5 : p < 1000 ? 10 : p < 2500 ? 20 : p < 5000 ? 50 : p < 15000 ? 100 : p < 30000 ? 50 : 100;

/* Estimates count time in market minutes (252 days x 375), not calendar days: otherwise a premium hardly decays while the market is open and every estimate looks too good. */
FX.tradeYears = (t, expD) => { const d = FX.dayOf(t); let n = 0; for (let x = d + 1; x <= expD; x++) { const w = new Date(x * 864e5).getUTCDay(); if (w && w < 6) n++; } return max(0, n * 375 + 930 - max(555, FX.minOf(t))) / 94500; };

/* ---------- one symbol ---------- */
FX.run = (ctx, sym, s) => {
  const notes = new Set(), out = { sym, trades: [], skipped: {}, notes: [], log: [] }; let cs = null; const miss = k => { if (out.log.length < 3000) out.log.push([cs[0], cs[1], k]); }, skip = k => { out.skipped[k] = (out.skipped[k] || 0) + 1; miss(k); }, D = ctx.get(sym);
  if (!D) { out.error = 'No data'; return out; }
  if (s.tf < D.base) { out.error = `Only ${D.base}-minute data so far. 1m and 3m need the Dhan download`; return out; }
  const option = s.inst === 'option', book = option ? D.opt : null;
  if (option && !book && !s.model) { out.error = 'No real option prices downloaded yet'; return out; }
  let V, L, S, X; const exitInd = [s.sl, s.tg, s.trail].map(x => x && x.type === 'ind' ? x : null);
  try {
    V = new View(ctx, sym, s.tf, notes); const z = s.side !== 'short', y = s.side !== 'long';
    L = z ? V.all(s.long, s.join) : new Uint8Array(V.b.n); S = y ? V.all(FX.shortRules(s), s.join) : new Uint8Array(V.b.n);
    X = exitInd.map(x => x ? [V.series(x.op), V.series({ ...x.op, out: swapOut(INF[x.op.id], x.op.out) })] : null);
    if (s.exitRule && s.exitRule.length) { const on = s.exitRule.filter(c => !c.off); if (on.length) X.rule = [V.all(on, 'any'), V.all(on.map(FX.mirror), 'any')]; }
  } catch (e) { out.error = e.message; return out; }
  const b = V.b, c = D.c, n = b.n, intr = s.hold === 'intraday', T1 = mins(s.t1), T2 = mins(s.t2), TX = mins(s.exitAt), from = s.from ? FX.dayNo(s.from) : -1, to = s.to ? FX.dayNo(s.to) : 1e9;
  const need = new Map(), ATR = k => { if (!need.has(k)) need.set(k, FX.atr(b, k)); return need.get(k); }, hv = option && s.model && !book ? FX.calc('hv', V.bars(sym, 1440), { n: 20 }).v : null, dly = hv ? V.bars(sym, 1440) : null;
  /* the stock's own sector at entry: change from yesterday's close, on candles that had already closed */
  const sName = D.meta.type === 'stock' ? (ctx.sectorIndex || {})[D.meta.sector] : null, sD = sName ? ctx.get(sName) : null; let sChg = null, oChg = null;
  if (sD && sD.base <= s.tf) { sChg = V.series({ id: 'chg', out: 'day', sym: sName }); oChg = V.series({ id: 'chg', out: 'day' }); }
  const edge = (A, i) => A[i] && (!s.edge || !i || !A[i - 1]), exp = ctx.expiry[D.meta.type === 'index' && (sym === 'NIFTY' || sym === 'SENSEX') ? sym : 'MONTH'] || [], expSet = new Set((book ? book.exp : exp.map(FX.dayNo)));
  let day = -1, cnt = 0, losses = 0, free = 0, dj = 0;

  for (let i = 1; i < n - 1; i++) {
    const e = i + 1, d = b.d[e]; if (d !== day) { day = d; cnt = 0; losses = 0; }
    const up = edge(L, i), dn = edge(S, i); if (!up && !dn) continue; if (d < from || d > to) continue; cs = [b.e[i], up && dn ? 'CE+PE' : up ? 'CE' : 'PE']; if (i < free) { miss('A trade was already open'); continue; } if (up && dn) { skip('CE and PE signal on the same candle'); continue; }
    if (b.tf < 1440 && b.d[i] !== d) { miss('Last candle of the day'); continue; }
    const a0 = b.a[e], te = c.t[a0], m = FX.minOf(te); if (b.tf < 1440 && (m < T1 || m > T2) || intr && m >= TX) { miss('Outside your entry time'); continue; }
    const wd = new Date(d * 864e5).getUTCDay(); if (s.days.length < 5 && !s.days.includes(wd)) { miss('Weekday switched off'); continue; }   // all five days ticked: special weekend sessions count too
     if (s.expiry === 'only' && !expSet.has(d) || s.expiry === 'skip' && expSet.has(d)) { miss('Expiry day setting'); continue; }
    if (s.perSym && cnt >= s.perSym) { miss('Trades per symbol limit reached'); continue; } if (s.lossStop && losses >= s.lossStop) { miss('Stopped after losses that day'); continue; }
    const q = up ? 1 : -1, en = c.o[a0], at = (x, k) => X[k] ? X[k][q > 0 ? 0 : 1][x] : NaN, dist = (z, k, sl) => z.type === 'pct' ? en * z.v / 100 : z.type === 'pts' ? z.v : z.type === 'atr' ? ATR(z.n || 14)[i] * z.v : z.type === 'bar' ? q * (en - (q > 0 ? b.l[i] : b.h[i])) + en * (z.v || 0) / 100 : z.type === 'ind' ? (sl ? q * (en - at(i, k)) : q * (at(i, k) - en)) : z.type === 'rr' ? sl0 * z.v : NaN;
    let sl0 = dist(s.sl, 0, 1); if (s.sl.type !== 'none' && !(sl0 > 0)) { skip('Stop-loss level was on the wrong side'); continue; }
    const tg0 = dist(s.tg, 1, 0); if (s.tg.type !== 'none' && !(tg0 > 0)) { skip('Target level was on the wrong side or not ready'); continue; }
    let sl = s.sl.type === 'none' ? NaN : en - q * sl0; const tg = s.tg.type === 'none' ? NaN : en + q * tg0;

    /* option side */
    const side = q > 0 ? 'CE' : 'PE'; let ivE, K, lot = D.meta.lot || 0, P0, Q, est = '', g0, expD;
    if (option) {
      if (!lot) { skip('Lot size not known yet'); continue; }
      if (book) {
        expD = book.expiry(te); if (s.minDays && expD - d < s.minDays) { skip('Too close to expiry'); continue; }
        K = book.strike(te, side, s.steps); if (!(K > 0)) { skip('No option price at entry'); continue; }
        let w = null, k = 0; for (; k < 5 && !w; k++) w = book.bar(te + k, side, K); if (!w || !(w.c > 0)) { skip('No option price at entry'); continue; }
        P0 = w.c; g0 = book.greeks(te, side, K, P0, w.i); g0.ivd = w.i; const r = book.ratio(te); if (r !== 1) lot = Math.round(lot / r);
      } else {
        expD = exp.map(FX.dayNo).find(x => x >= d); while (dj + 1 < dly.n && dly.d[dj + 1] < d) dj++; const v = hv[dj] / 100; if (!expD || !(v > 0)) { skip('Not enough history to estimate'); continue; }
        if (s.minDays && expD - d < s.minDays) { skip('Too close to expiry'); continue; }
        const st = sym === 'NIFTY' ? 50 : sym === 'BANKNIFTY' || sym === 'SENSEX' ? 100 : sym === 'FINNIFTY' ? 50 : sym === 'MIDCPNIFTY' ? 25 : strikeStep(en); K = Math.round(en / st) * st - q * s.steps * st; const T = FX.tradeYears(te, expD); g0 = { iv: v * 100, ...FX.bs(en, K, T, v, s.rate / 100, q) }; P0 = g0.p; est = 'M'; if (!(P0 > .05)) { skip('Estimated premium is zero'); continue; }
      }
      Q = lot * (s.qmode === 'capital' ? floor(s.capital / (P0 * lot)) : s.lots); if (!(Q >= 1)) { skip('Capital too small for 1 lot'); continue; }
    } else { Q = s.qmode === 'capital' ? floor(s.capital / en) : s.qmode === 'lots' ? lot * s.lots : s.qty; if (!(Q >= 1)) { skip('Capital too small for 1 share'); continue; } }
    const prem = (t, at) => { /* premium of the bought strike at minute t */
      if (!option) return null; if (!book) { const S0 = at || c.c[idx(t)], T = FX.tradeYears(t + 1, expD); return { c: FX.bs(S0, K, T, g0.iv / 100, s.rate / 100, q).p, m: 1 }; }
      const w = book.last(t, side, K, 10); if (w && w.c > 0) return w; if (!s.estimate) return null; const S0 = at ? at * book.ratio(te) : book.spot(t); if (ivE === undefined) { ivE = FX.iv(P0, book.spot(te), K, FX.tradeYears(te, expD), s.rate / 100, q); if (ivE !== ivE) ivE = (g0.iv > 0 ? g0.iv : 15) / 100; } return S0 > 0 ? { c: FX.bs(S0, K, FX.tradeYears(t + 1, expD), ivE, s.rate / 100, q).p, m: 1 } : null; };
    let cur = a0; const idx = t => cur;

    /* walk through the smallest candles we have */
    let both = false; const moves = []; let why = '', xp = 0, tx = 0, best = en, armed = false, j = e, pb = P0, xprem = null, be = false, hi = en, lo = en; const last = c.t.length - 1, useP = option && (s.psl || s.ptg || s.ptrail);
    for (let k = a0; k <= last; k++) {
      cur = k; const t = c.t[k], mk = FX.minOf(t), dk = FX.dayOf(t); if (mk < 555 || mk >= 930) continue;
      if (intr && dk !== d) { const z = k - 1; cur = z; why = 'Day end'; xp = c.c[z]; tx = c.t[z]; break; }
      if (option && dk > expD) { const z = k - 1; cur = z; why = 'Expiry'; xp = c.c[z]; tx = c.t[z]; break; }
      if (intr && mk >= TX && k > a0) { why = 'Time'; xp = c.o[k]; tx = t; break; }
      const H = c.h[k], W = c.l[k], O = c.o[k], first = k === a0;
      const hitS = sl === sl && (q > 0 ? W <= sl : H >= sl), hitT = tg === tg && (q > 0 ? H >= tg : W <= tg);
      if (hitS) { both = hitT; xp = first ? sl : q > 0 ? min(O, sl) : max(O, sl); why = armed ? 'Trailing stop' : be ? 'Stop at cost' : 'Stop-loss'; tx = t; hi = max(hi, H); lo = min(lo, W); break; }   // both in one candle: the stop counts
      if (hitT) { xp = first ? tg : q > 0 ? max(O, tg) : min(O, tg); why = 'Target'; tx = t; hi = max(hi, H); lo = min(lo, W); break; }
      hi = max(hi, H); lo = min(lo, W);
      if (useP && k > a0) { const r0 = D.base; for (let z = 0; z < r0 && !why; z++) { const w = prem(t + z); if (!w || w.m && book && !s.estimate) continue; const ph = w.age ? w.c : w.h || w.c, pl = w.age ? w.c : w.l || w.c, x1 = s.psl ? P0 * (1 - s.psl / 100) : 0, x2 = s.ptrail && pb >= P0 * (1 + s.pstart / 100) ? pb * (1 - s.ptrail / 100) : 0, st = max(x1, x2);
          if (st && pl <= st) { why = x2 > x1 ? 'Premium trailing stop' : 'Premium stop-loss'; xprem = { ...w, c: min(st, w.o || st) }; } else if (s.ptg && ph >= P0 * (1 + s.ptg / 100)) { why = 'Premium target'; xprem = { ...w, c: max(P0 * (1 + s.ptg / 100), w.o || 0) }; } else pb = max(pb, ph); if (why) { xp = c.c[k]; tx = t + z; } } if (why) break; }
      best = q > 0 ? max(best, H) : min(best, W);
      if (j < n && k === b.b[j]) { /* a strategy candle closed: move the stop, check exit signals */
        const gain = q * (best / en - 1) * 100;
        if (s.be && !be && gain >= s.be) { be = true; if (!(q * (sl - en) >= 0)) { sl = en; moves.push([b.e[j], sl]); } }
        if (s.trail.type !== 'none' && gain >= (s.trail.start || 0)) { const nsl = s.trail.type === 'pct' ? best * (1 - q * s.trail.v / 100) : s.trail.type === 'atr' ? best - q * s.trail.v * ATR(s.trail.n || 14)[j] : at(j, 2); if (nsl === nsl && !(q * (sl - nsl) >= 0) && q * (c.c[k] - nsl) > 0) { sl = nsl; armed = true; moves.push([b.e[j], sl]); } }
        const o = q > 0 ? S : L, xr = X.rule && X.rule[q > 0 ? 0 : 1][j], wb = s.maxBars && j - e + 1 >= s.maxBars;
        if ((s.opp && o[j] || xr || wb) && k < last && (!intr || FX.dayOf(c.t[k + 1]) === d)) { cur = k + 1; if (!(option && FX.dayOf(c.t[k + 1]) > expD)) { why = xr ? 'Exit rule' : wb ? 'Candle limit' : 'Opposite signal'; xp = c.o[k + 1]; tx = c.t[k + 1]; break; } }
        j++;
      }
      if (k === last) { why = 'Data end'; xp = c.c[k]; tx = t; }
    }
    if (!why) continue;
    while (j < n - 1 && b.b[j] < cur) j++; free = j; if (s.gap) free = j + s.gap; cnt++;

    /* money */
    let buy, sell, P1 = 0; const T = { sym, side, q, both, moves, sec: D.meta.sector, sName, sChg: sChg && sChg[i] === sChg[i] ? sChg[i] : null, oChg: oChg ? oChg[i] : null, te, tx, en, xp, why, Q, sl: s.sl.type === 'none' ? null : en - q * sl0, tg: tg === tg ? tg : null, pct: q * (xp / en - 1) * 100, mfe: q > 0 ? (hi / en - 1) * 100 : (1 - lo / en) * 100, mae: q > 0 ? (lo / en - 1) * 100 : (1 - hi / en) * 100 };
    if (option) {
      const w = xprem || prem(why === 'Day end' || why === 'Expiry' || why === 'Data end' || D.base > 1 && /Target|top/.test(why) ? tx + D.base - 1 : tx, xp); if (!w) { skip('No option price at exit'); continue; } P1 = w.c; if (w.m) est = est || 'E';
      buy = P0 * (1 + s.slip / 100) * Q; sell = P1 * (1 - s.slip / 100) * Q; const hrs = (tx - te) / 1440, dS = (xp - en) * (book ? book.ratio(te) : 1), v1 = book && !w.m ? book.greeks(tx, side, K, P1, w.i).iv : g0.iv;
      Object.assign(T, { K, lot, P0, P1, est, exp: expD, iv: g0.iv, iv1: v1, delta: g0.delta, gamma: g0.gamma, theta: g0.theta, vega: g0.vega, gD: g0.delta * dS * Q, gG: .5 * g0.gamma * dS * dS * Q, gT: g0.theta * hrs * Q, gV: v1 === v1 ? g0.vega * (v1 - g0.iv) * Q : 0 });
    } else { buy = (q > 0 ? en * (1 + s.slip / 100) : xp * (1 + s.slip / 100)) * Q; sell = (q > 0 ? xp * (1 - s.slip / 100) : en * (1 - s.slip / 100)) * Q; }
    T.gross = sell - buy; T.fee = s.charges ? FX.charge(s.ch, s.inst, buy, sell) : { total: 0 }; T.net = T.gross - T.fee.total; T.cost = option ? P0 * Q : en * Q; if (T.net < 0) losses++; out.trades.push(T);
  }
  out.notes = [...notes]; return out;
};

/* ---------- limits over all symbols together, in time order ---------- */
FX.limits = (T, s) => {
  T.sort((a, b) => a.te - b.te || (a.sym < b.sym ? -1 : 1)); if (!s.perDay && !s.maxOpen && !s.dayLoss && !s.dayGain) return { T, cut: 0, X: [] };
  const R = [], X = []; let day = -1, n = 0, open = [], done = 0;
  for (const t of T) { const d = FX.dayOf(t.te); if (d !== day) { day = d; n = 0; done = 0; open = open.filter(x => x.tx > t.te); }
    for (const x of open) if (x.tx <= t.te && FX.dayOf(x.tx) === d) done += x.net; open = open.filter(x => x.tx > t.te);
    if (s.perDay && n >= s.perDay || s.maxOpen && open.length >= s.maxOpen || s.dayLoss && done <= -s.dayLoss || s.dayGain && done >= s.dayGain) { X.push([t.te, t.side, s.perDay && n >= s.perDay ? 'Trades per day limit reached' : s.maxOpen && open.length >= s.maxOpen ? 'Too many open trades' : 'Day loss or profit limit reached', t.sym]); continue; } R.push(t); open.push(t); n++; }
  return { T: R, cut: T.length - R.length, X };
};

/* ---------- results ---------- */
FX.stats = (T, cap) => {
  const r = { n: T.length, win: 0, loss: 0, gp: 0, gl: 0, net: 0, gross: 0, fee: 0, fees: {}, best: null, worst: null, dd: 0, ddPct: 0, streakL: 0, streakW: 0, est: 0, mins: 0 }, D = new Map(); let sl = 0, sw = 0;
  const X = [...T].sort((a, b) => a.tx - b.tx), eq = []; let e = 0, pk = 0, pkT = null;
  for (const t of X) { r.net += t.net; r.gross += t.gross; r.fee += t.fee.total; for (const k in t.fee) r.fees[k] = (r.fees[k] || 0) + t.fee[k]; if (t.net > 0) { r.win++; r.gp += t.net; sw++; sl = 0; } else { r.loss++; r.gl -= t.net; sl++; sw = 0; } r.streakL = max(r.streakL, sl); r.streakW = max(r.streakW, sw);
    if (!r.best || t.net > r.best.net) r.best = t; if (!r.worst || t.net < r.worst.net) r.worst = t; if (t.est) r.est++; r.mins += t.tx - t.te; e += t.net; if (e > pk) { pk = e; pkT = t.tx; } if (pk - e > r.dd) { r.dd = pk - e; r.ddFrom = pkT || X[0].te; r.ddTo = t.tx; } eq.push([t.tx, e, e - pk]); const d = FX.dayOf(t.tx), q = D.get(d) || { net: 0, n: 0, w: 0, fee: 0 }; q.net += t.net; q.n++; q.w += t.net > 0; q.fee += t.fee.total; D.set(d, q); }
  r.eq = eq; r.days = D; r.winPct = r.n ? 100 * r.win / r.n : 0; r.pf = r.gl ? r.gp / r.gl : r.gp ? Infinity : 0; r.avgW = r.win ? r.gp / r.win : 0; r.avgL = r.loss ? r.gl / r.loss : 0; r.exp = r.n ? r.net / r.n : 0; r.rr = r.avgL ? r.avgW / r.avgL : 0; r.ddPct = cap ? 100 * r.dd / cap : 0; r.hold = r.n ? r.mins / r.n : 0;
  const v = [...D.values()].map(q => q.net), m = v.reduce((a, x) => a + x, 0) / (v.length || 1), sd = sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length || 1)); r.sharpe = sd ? m / sd * sqrt(252) : 0; r.green = v.filter(x => x > 0).length; r.red = v.filter(x => x < 0).length; r.ret = cap ? 100 * r.net / cap : 0; r.recov = r.dd ? r.net / r.dd : 0; return r;
};

/* ---------- ready-made strategies ---------- */
const px = { id: 'px', out: 'close' }, O = (id, out, p, x) => ({ id, out, p: p || {}, ...x }), R = (l, op, r) => ({ l, op, r: typeof r === 'number' ? { num: r } : r });
FX.PRESETS = [
  ['EMA 9/21 crossover', { tf: 5, long: [R(O('ema', 'v', { n: 9 }), 'xup', O('ema', 'v', { n: 21 }))] }],
  ['EMA 9/21 + RSI 60 + ADX 25', { tf: 5, long: [R(O('ema', 'v', { n: 9 }), 'xup', O('ema', 'v', { n: 21 })), R(O('rsi', 'v', { n: 14 }), '>', 60), R(O('adx', 'adx', { n: 14 }), '>', 25)] }],
  ['EMA 9 + VWAP', { tf: 5, long: [R(px, '>', O('vwap', 'v')), R(px, 'xup', O('ema', 'v', { n: 9 }))] }],
  ['EMA 10/20 pullback', { tf: 5, long: [R(O('ema', 'v', { n: 10 }), '>', O('ema', 'v', { n: 20 })), R(O('px', 'low'), '<', O('ema', 'v', { n: 10 })), R(px, '>', O('ema', 'v', { n: 10 })), R(O('pat', 'green'), 'yes')], sl: { type: 'bar', v: .05 }, tg: { type: 'rr', v: 2 } }],
  ['Supertrend flip', { tf: 5, long: [R(O('st', 'dir', { n: 10, m: 3 }), 'xup', 0)], sl: { type: 'ind', op: O('st', 'v', { n: 10, m: 3 }) }, tg: { type: 'rr', v: 2 } }],
  ['Supertrend + EMA 200', { tf: 5, long: [R(O('st', 'dir', { n: 10, m: 3 }), 'xup', 0), R(px, '>', O('ema', 'v', { n: 200 }))] }],
  ['Opening range 15 min breakout', { tf: 5, long: [R(px, 'xup', O('orb', 'h', { m: 15 }))], sl: { type: 'ind', op: O('orb', 'l', { m: 15 }) }, tg: { type: 'rr', v: 1.5 }, perSym: 1 }],
  ['Opening range 30 min + volume', { tf: 5, long: [R(px, 'xup', O('orb', 'h', { m: 30 })), R(O('vol', 'rel', { n: 20 }), '>', 1.5)], perSym: 1 }],
  ['CPR top breakout', { tf: 5, long: [R(px, 'xup', O('cpr', 'tc', { r: 'Day' }))] }],
  ['Narrow CPR + R1 breakout', { tf: 5, long: [R(O('cpr', 'w', { r: 'Day' }), '<', .25), R(px, 'xup', O('cpr', 'r1', { r: 'Day' }))] }],
  ['Weekly + daily CPR same side', { tf: 15, long: [R(px, '>', O('cpr', 'tc', { r: 'Week' })), R(px, 'xup', O('cpr', 'tc', { r: 'Day' })), R(O('ema', 'v', { n: 9 }), '>', O('ema', 'v', { n: 21 }))] }],
  ['S1 bounce (mean reversion)', { tf: 5, long: [R(O('px', 'low'), '<', O('cpr', 's1', { r: 'Day' })), R(px, '>', O('cpr', 's1', { r: 'Day' })), R(O('rsi', 'v', { n: 14 }), '<', 40)] }],
  ['Previous day high breakout', { tf: 5, long: [R(px, 'xup', O('prev', 'h', { r: 'Day' }))] }],
  ['Camarilla H4 breakout', { tf: 5, long: [R(px, 'xup', O('cam', 'h4', { r: 'Day' }))] }],
  ['RSI 60 breakout', { tf: 5, long: [R(O('rsi', 'v', { n: 14 }), 'xup', 60)] }],
  ['RSI oversold bounce', { tf: 5, long: [R(O('rsi', 'v', { n: 14 }), 'xup', 30)] }],
  ['MACD crossover above VWAP', { tf: 5, long: [R(O('macd', 'm'), 'xup', O('macd', 's')), R(px, '>', O('vwap', 'v'))] }],
  ['Bollinger breakout', { tf: 5, long: [R(px, 'xup', O('bb', 'up')), R(O('vol', 'rel'), '>', 1.2)] }],
  ['Bollinger bounce', { tf: 5, long: [R(px, 'xup', O('bb', 'dn'))], tg: { type: 'ind', op: O('bb', 'mid') } }],
  ['Donchian 20 breakout', { tf: 15, long: [R(px, 'xup', O('dc', 'up', { n: 20 }, { sh: 1 }))] }],
  ['Bullish / bearish engulfing at VWAP', { tf: 15, long: [R(O('pat', 'bullEng'), 'yes'), R(px, '>', O('vwap', 'v'))], sl: { type: 'bar', v: .05 }, tg: { type: 'rr', v: 2 } }],
  ['Inside bar breakout', { tf: 15, long: [R(O('pat', 'inside', {}, { sh: 1 }), 'yes'), R(px, '>', O('px', 'high', {}, { sh: 1 }))], sl: { type: 'bar', v: 0 }, tg: { type: 'rr', v: 2 } }],
  ['15m trend + 5m EMA cross', { tf: 5, long: [R(O('ema', 'v', { n: 9 }, { tf: 15 }), '>', O('ema', 'v', { n: 21 }, { tf: 15 })), R(O('ema', 'v', { n: 9 }), 'xup', O('ema', 'v', { n: 21 }))] }],
  ['Sector index + stock EMA cross', { tf: 5, long: [R({ id: 'px', out: 'close', sym: 'SECTOR' }, '>', O('vwap', 'v', {}, { sym: 'SECTOR' })), R(O('ema', 'v', { n: 9 }), 'xup', O('ema', 'v', { n: 21 })), R(px, '>', O('vwap', 'v'))] }],
].map(([name, s]) => ({ name, s }));
FX.fill = x => { const d = FX.newStrategy(), r = { ...d, ...JSON.parse(JSON.stringify(x || {})) }; for (const k of ['sl', 'tg', 'trail', 'ch']) r[k] = { ...d[k], ...(x && x[k]) }; return r; };

/* ---------- automatic settings: which numbers may be tried ---------- */
FX.knobs = s => {
  const K = [], add = (path, label, v, L) => K.push({ path, label, v, L: [...new Set(L.map(x => +x.toFixed(4)))].filter(x => x > 0).sort((a, b) => a - b) });
  const op = (o, path, nm) => { if (!o || !o.id) return; const d = INF[o.id]; for (const q of d.p) if (typeof q[2] === 'number') { const v = (o.p && o.p[q[0]]) ?? q[2], f = q[5] < 1; add([...path, 'p', q[0]], `${nm}${d.n} ${q[1].toLowerCase()}`, v, f ? [.6, .8, 1, 1.25, 1.6].map(k => Math.round(v * k / q[5]) * q[5]) : [.6, .8, 1, 1.25, 1.6].map(k => max(q[3], Math.round(v * k)))); } };
  const rules = (L, key) => L.forEach((c, i) => { if (c.off) return; if (c.f) { FX.fnums(c.f).forEach((z, k) => add([key, i, 'f', k], FX.fname(c.f, z), z.v, [.6, .8, 1, 1.25, 1.6].map(q => Number.isInteger(z.v) ? max(1, Math.round(z.v * q)) : z.v * q))); return; } op(c.l, [key, i, 'l'], ''); if (c.r && c.r.id) op(c.r, [key, i, 'r'], ''); else if (c.r && typeof c.r.num === 'number' && c.r.num && !['yes', 'no'].includes(c.op)) { const v = c.r.num, d = INF[c.l.id]; if (v > 0) add([key, i, 'r', 'num'], `${d.n} level`, v, d.k === 'osc' && d.c === 50 ? [v - 10, v - 5, v, v + 5, v + 10] : [.6, .8, 1, 1.25, 1.6].map(k => v * k)); } });
  rules(s.long, 'long'); if (!s.mirror) rules(s.short, 'short');
  for (const [k, l] of [['sl', 'Stop-loss'], ['tg', 'Target']]) if (['pct', 'pts', 'atr', 'rr'].includes(s[k].type)) add([k, 'v'], l + { pct: ' %', pts: ' points', atr: ' × ATR', rr: ' × risk' }[s[k].type], s[k].v, [.5, .75, 1, 1.5, 2, 3].map(x => s[k].v * x));
  if (s.trail.type === 'pct' || s.trail.type === 'atr') add(['trail', 'v'], 'Trailing distance', s.trail.v, [.5, .75, 1, 1.5, 2].map(x => s.trail.v * x));
  if (s.inst === 'option') { if (s.psl) add(['psl'], 'Premium stop-loss %', s.psl, [.5, .75, 1, 1.5, 2].map(x => min(90, s.psl * x))); if (s.ptg) add(['ptg'], 'Premium target %', s.ptg, [.5, .75, 1, 1.5, 2].map(x => s.ptg * x)); }
  return K.filter(k => k.L.length > 1);
};
FX.put = (s, path, v) => { if (path[2] === 'f') { const c = s[path[0]][path[1]], z = FX.fnums(c.f)[path[3]]; if (z) c.f = c.f.slice(0, z.i) + v + c.f.slice(z.i + z.len); return s; } let o = s; for (let i = 0; i < path.length - 1; i++) { if (o[path[i]] === undefined) o[path[i]] = {}; o = o[path[i]]; } o[path[path.length - 1]] = v; return s; };
if (typeof module !== 'undefined') module.exports = FX;
})(typeof self !== 'undefined' ? self : globalThis);
