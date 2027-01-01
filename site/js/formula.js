/* Rule formulas and the strategy prompt.
   Formula example:  bars_since(cross_up(supertrend(10,3).dir, 0)) == 1 and low > mid[1]
   PE side: every formula is read upside down by itself (high <-> low, RSI 60 <-> 40, R1 <-> S1), so "PE: opposite" is enough. */
(function (root) {
'use strict';
const FX = root.FX, IND = FX.IND, { abs, max, min } = Math;
const ALIAS = { supertrend: 'st', bollinger: 'bb', keltner: 'kc', donchian: 'dc', volume_avg: 'vol', stochastic: 'stoch', stochrsi: 'srsi', camarilla: 'cam', williams: 'wpr', ichimoku: 'ichi', option: 'opt', pattern: 'pat', opening_range: 'orb', linreg: 'lsma', day_sofar: 'today' };
const PX = { open: 1, high: 1, low: 1, close: 1, hl2: 1, hlc3: 1 }, PER = { day: 'Day', week: 'Week', month: 'Month', d: 'Day', w: 'Week', m: 'Month', daily: 'Day', weekly: 'Week', monthly: 'Month' }, TF = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '60m': 60, day: 1440, daily: 1440, d: 1440, week: 10080 };
const ONE = { volume: 1, green: 1, red: 1, body: 1, range: 1, mid: 1, upper_wick: 1, lower_wick: 1, candle_of_day: 1, time: 1, weekday: 1, true: 1, false: 1, day_open: 1, prev_high: 1, prev_low: 1, prev_close: 1, atm_iv: 1, expiry_day: 1 };
const FN = { cross_up: 2, cross_down: 2, bars_since: 1, value_when: [2, 3], highest: 2, lowest: 2, max: 2, min: 2, abs: 1, rising: 2, falling: 2, pct: 2, count: 2, tf: 2, on: 2, avg: 2 };

/* ---------- reading ---------- */
function lex(s) { const T = [], re = /\s*(?:(\d+(?:\.\d+)?)(\s*%)?|(\d+[mh]\b)|([A-Za-z_][\w&]*)|(>=|<=|==|!=|&&|\|\||[-+*/()<>,.[\]=!]))/y; let p = 0; s = s.trim(); while (p < s.length) { re.lastIndex = p; let m; const q = /\s*(\d+[mh])\b/y; q.lastIndex = p; if ((m = q.exec(s))) { T.push({ k: 'id', v: m[1].toLowerCase(), p }); p = q.lastIndex; continue; } m = re.exec(s); if (!m) throw Error(`I cannot read "${s.slice(p, p + 12).trim()}"`); if (m[1]) T.push({ k: 'num', v: +m[1] * (m[2] ? .01 : 1), p }); else if (m[4]) T.push({ k: 'id', v: m[4], p }); else T.push({ k: m[5] === '&&' ? 'and' : m[5] === '||' ? 'or' : m[5], p }); p = re.lastIndex; } for (const t of T) if (t.k === 'id' && /^(and|or|not)$/i.test(t.v)) t.k = t.v.toLowerCase(); T.push({ k: 'end' }); return T; }
FX.parse = src => {
  const T = lex(src); let i = 0; const at = k => T[i].k === k, eat = k => { if (!at(k)) throw Error(T[i].k === 'end' ? `The rule stops too early, "${k}" is missing` : `"${k}" expected near "${src.slice(T[i].p, T[i].p + 15)}"`); return T[i++]; };
  const bin = (next, ops) => () => { let a = next(); while (ops.includes(T[i].k)) { const op = T[i++].k; a = { t: 'bin', op: op === '=' ? '==' : op, a, b: next() }; } return a; };
  const prim = () => {
    let a; if (at('num')) a = { t: 'num', v: T[i++].v }; else if (at('(')) { i++; a = or(); eat(')'); } else if (at('-')) { i++; a = { t: 'neg', a: prim() }; return a; }
    else if (at('id')) { const raw = T[i++].v, n = raw.toLowerCase(), args = []; let call = false; if (at('(')) { call = true; i++; while (!at(')')) { if (n === 'on' && !args.length || at('id') && (PER[T[i].v.toLowerCase()] || n === 'tf' && !args.length)) args.push({ t: 'word', v: T[i++].v }); else args.push(or()); if (!at(')')) eat(','); } i++; }
      let out = null; if (at('.')) { i++; out = eat('id').v.toLowerCase(); }
      const id = ALIAS[n] || n;
      if (FN[n] && call) { const w = [].concat(FN[n]); if (!w.includes(args.length)) throw Error(`${n}() needs ${w.join(' or ')} values`); a = { t: 'fn', n, args }; }
      else if (PX[n] && !call) a = { t: 'px', out: n }; else if (ONE[n] && !call) a = { t: 'one', n };
      else if (IND[id]) { const d = IND[id], p = {}; const P = id === 'vol' || id === 'bb' ? d.p : d.p; args.forEach((x, j) => { const q = P.filter(z => z[0] !== 'src')[j]; if (!q) throw Error(`${n}() takes fewer values`); if (x.t === 'num') p[q[0]] = x.v; else if (x.t === 'word') p[q[0]] = PER[x.v.toLowerCase()]; else throw Error(`${n}() needs plain numbers`); }); const o = out === null ? d.o[0][0] : (d.o.find(z => z[0].toLowerCase() === out) || [])[0]; if (!o) throw Error(`${n} has no ".${out}". Use: ${d.o.map(z => z[0]).join(', ')}`); a = { t: 'ind', id, p, out: o }; }
      else throw Error(`"${raw}" is not known here`); }
    else throw Error(T[i].k === 'end' ? 'The rule stops too early' : `Something is missing near "${src.slice(T[i].p, T[i].p + 15)}"`);
    while (at('[')) { i++; const k = eat('num').v; eat(']'); a = { t: 'back', k: Math.round(k), a }; } return a;
  };
  const mul = bin(prim, ['*', '/']), add = bin(mul, ['+', '-']), cmp = bin(add, ['>', '<', '>=', '<=', '==', '!=', '=']), not = () => { if (at('not') || at('!')) { i++; return { t: 'not', a: not() }; } return cmp(); }, and = bin(not, ['and']), or = bin(and, ['or']);
  const r = or(); if (!at('end')) throw Error(`Extra words near "${src.slice(T[i].p, T[i].p + 15)}"`); return r;
};

/* ---------- calculating. m = 1: mirrored (price -> -price, RSI -> 100 - RSI, R1 -> S1 ...), m = 2: names swapped only ---------- */
const swap = (d, o) => { for (const [a, b] of d.w || []) { if (o === a) return b; if (o === b) return a; } return o; };
function ev(V, x, m) {
  const n = V.b.n, b = V.b, each = f => { const r = new Float64Array(n); for (let i = 0; i < n; i++) r[i] = f(i); return r; }, get = v => typeof v === 'number' ? () => v : i => v[i];
  if (x.t === 'num') return x.v; if (x.t === 'word') throw Error(`"${x.v}" cannot stand alone`);
  if (x.t === 'neg') { const a = get(ev(V, x.a, m)); return each(i => -a(i)); }
  if (x.t === 'px') { const s = V.series({ id: 'px', out: m ? swap(IND.px, x.out) : x.out }); return m === 1 ? each(i => -s[i]) : s; }
  if (x.t === 'ind') { const d = IND[x.id], lv = d.lv && d.lv[x.out] !== undefined, s = V.series({ id: x.id, p: x.p, out: m ? swap(d, x.out) : x.out }); if (!m || m === 2 && !lv && d.k !== 'osc' || V.sym === 'INDIAVIX') return s; if (d.same && d.same[x.out]) return s; if (lv) return each(i => 2 * d.lv[x.out] - s[i]); if (d.k === 'osc') return each(i => 2 * d.c - s[i]); return d.k === 'price' ? each(i => -s[i]) : s; }
  if (x.t === 'one') { const nm = m ? { green: 'red', red: 'green', upper_wick: 'lower_wick', lower_wick: 'upper_wick', prev_high: 'prev_low', prev_low: 'prev_high' }[x.n] || x.n : x.n, g = m === 1 ? -1 : 1;
    switch (nm) { case 'volume': return b.v; case 'green': return each(i => +(b.c[i] > b.o[i])); case 'red': return each(i => +(b.c[i] < b.o[i])); case 'body': return each(i => abs(b.c[i] - b.o[i])); case 'range': return each(i => b.h[i] - b.l[i]); case 'mid': return each(i => g * (b.h[i] + b.l[i]) / 2); case 'upper_wick': return each(i => b.h[i] - max(b.o[i], b.c[i])); case 'lower_wick': return each(i => min(b.o[i], b.c[i]) - b.l[i]);
      case 'candle_of_day': { let d, k = 0; return each(i => { if (b.d[i] !== d) { d = b.d[i]; k = 0; } return ++k; }); } case 'time': return each(i => { const q = FX.minOf(b.e[i]); return Math.floor(q / 60) * 100 + q % 60; }); case 'weekday': return each(i => new Date(b.d[i] * 864e5).getUTCDay()); case 'true': return 1; case 'false': return 0; case 'day_open': { const s = V.series({ id: 'today', out: 'o' }); return each(i => g * s[i]); } case 'atm_iv': return V.series({ id: 'opt', out: 'iv' });
      case 'prev_high': case 'prev_low': case 'prev_close': { const s = V.series({ id: 'prev', p: { r: 'Day' }, out: nm[5] }); return each(i => g * s[i]); } case 'expiry_day': { const e = new Set((V.ctx.expiry[V.sym] || V.ctx.expiry.MONTH || []).map(FX.dayNo)); return each(i => +e.has(b.d[i])); } } }
  if (x.t === 'back') { const a = ev(V, x.a, m); if (typeof a === 'number') return a; return each(i => i >= x.k ? a[i - x.k] : NaN); }
  if (x.t === 'not') { const a = get(ev(V, x.a, m)); return each(i => +!(a(i) > 0 || a(i) < 0)); }
  if (x.t === 'bin') { const a = get(ev(V, x.a, m)), c = get(ev(V, x.b, m)), f = { '+': (p, q) => p + q, '-': (p, q) => p - q, '*': (p, q) => p * q, '/': (p, q) => q ? p / q : NaN, '>': (p, q) => +(p > q), '<': (p, q) => +(p < q), '>=': (p, q) => +(p >= q), '<=': (p, q) => +(p <= q), '==': (p, q) => +(abs(p - q) < 1e-9), '!=': (p, q) => +(abs(p - q) >= 1e-9), and: (p, q) => +(!!p && p === p && !!q && q === q), or: (p, q) => +(!!p && p === p || !!q && q === q) }[x.op]; return each(i => f(a(i), c(i))); }
  const A = x.args, N = j => { if (A[j].t !== 'num') throw Error(`${x.n}() needs a plain number`); return max(1, Math.round(A[j].v)); };
  switch (x.n) {
    case 'cross_up': case 'cross_down': { const a = get(ev(V, A[0], m)), c = get(ev(V, A[1], m)), u = x.n === 'cross_up'; return each(i => !i ? 0 : u ? +(a(i - 1) <= c(i - 1) && a(i) > c(i)) : +(a(i - 1) >= c(i - 1) && a(i) < c(i))); }
    case 'bars_since': { const a = get(ev(V, A[0], m)); let k = NaN; return each(i => (k = a(i) > 0 ? 0 : k + 1)); }
    case 'value_when': { const a = get(ev(V, A[0], m)), c = get(ev(V, A[1], m)), k = A[2] ? A[2].v : 0, q = []; return each(i => { if (a(i) > 0) q.push(c(i)); return q.length > k ? q[q.length - 1 - k] : NaN; }); }
    case 'highest': case 'lowest': { const a = get(ev(V, A[0], m)), k = N(1), h = x.n === 'highest'; return each(i => { if (i < k - 1) return NaN; let r = a(i); for (let j = 1; j < k; j++) r = h ? max(r, a(i - j)) : min(r, a(i - j)); return r; }); }
    case 'avg': case 'count': { const a = get(ev(V, A[0], m)), k = N(1), c = x.n === 'count'; return each(i => { if (i < k - 1) return NaN; let r = 0; for (let j = 0; j < k; j++) r += c ? +(a(i - j) > 0) : a(i - j); return c ? r : r / k; }); }
    case 'rising': case 'falling': { const a = get(ev(V, A[0], m)), k = N(1), u = x.n === 'rising'; return each(i => { if (i < k) return 0; for (let j = 0; j < k; j++) if (!(u ? a(i - j) > a(i - j - 1) : a(i - j) < a(i - j - 1))) return 0; return 1; }); }
    case 'max': case 'min': { const a = get(ev(V, A[0], m)), c = get(ev(V, A[1], m)); return each(i => x.n === 'max' ? max(a(i), c(i)) : min(a(i), c(i))); } case 'abs': { const a = get(ev(V, A[0], m)); return each(i => abs(a(i))); }
    case 'pct': { const a = get(ev(V, A[0], m ? 2 : 0)), c = get(ev(V, A[1], m ? 2 : 0)), g = m === 1 ? -1 : 1; return each(i => g * (a(i) / c(i) - 1) * 100); }
    case 'tf': case 'on': { let sym = V.sym, t = V.tf; if (x.n === 'tf') { const w = A[0]; t = w.t === 'num' ? w.v : TF[String(w.v).toLowerCase()]; if (![1, 3, 5, 15, 30, 60, 1440, 10080].includes(t)) throw Error('tf() knows 1m, 3m, 5m, 15m, 30m, 1h, day and week'); } else { sym = V.name({ sym: A[0].v.toUpperCase() }); }
      const D = V.ctx.get(sym); if (!D) throw Error(`No data for ${sym}`); if (t < D.base) throw Error(`${sym} has only ${D.base}-minute data so far`); const W = sym === V.sym && t === V.tf ? V : new FX.View(V.ctx, sym, t, V.notes), a = ev(W, A[1], m); if (typeof a === 'number' || W === V) return a; const q = new Float64Array(n).fill(NaN); let j = -1; for (let i = 0; i < n; i++) { while (j + 1 < W.b.n && W.b.e[j + 1] <= b.e[i]) j++; if (j >= 0 && b.d[i] - W.b.d[j] < 12) q[i] = a[j]; } return q; }
  }
  throw Error('Unknown part in the rule');
}
FX.evalRule = (V, c) => { const a = ev(V, FX.parse(c.f), c.neg ? 1 : 0), r = new Uint8Array(V.b.n); for (let i = 0; i < r.length; i++) { const v = typeof a === 'number' ? a : a[i]; r[i] = v > 0 || v < 0 ? 1 : 0; } return r; };
/* what one rule looked like on one closed candle: [{text, ok, a, b}] */
FX.explain = (V, c, i) => {
  const at = v => typeof v === 'number' ? v : v[i], ok = !!V.rule(c)[i]; if (c.off) return null;
  if (c.f) { const x = FX.parse(c.f), m = c.neg ? 1 : 0; if (x.t === 'bin' && ['>', '<', '>=', '<=', '==', '!='].includes(x.op)) return { ok, a: at(ev(V, x.a, m)), b: at(ev(V, x.b, m)), neg: m }; if (x.t === 'fn' && /^cross/.test(x.n)) return { ok, a: at(ev(V, x.args[0], m)), b: at(ev(V, x.args[1], m)), neg: m }; return { ok }; }
  return { ok, a: V.series(c.l)[i], b: c.r && c.r.id ? V.series(c.r)[i] * (c.r.x || 1) : ['yes', 'no', 'rise', 'fall'].includes(c.op) ? undefined : c.r.num };
};
/* other symbols and option data a formula needs */
FX.needs = (f, sym) => { const S = new Set(), O = new Set(); const go = (x, s) => { if (!x || typeof x !== 'object') return; if (x.t === 'fn' && x.n === 'on') { const k = x.args[0].v.toUpperCase(); S.add(k); go(x.args[1], k); return; } if (x.t === 'ind' && IND[x.id].needs === 'opt' || x.t === 'one' && x.n === 'atm_iv') O.add(s); for (const k of ['a', 'b']) go(x[k], s); (x.args || []).forEach(y => go(y, s)); }; try { go(FX.parse(f), sym); } catch (e) { } return { S, O }; };
/* plain numbers inside a formula, for the automatic settings */
FX.fnums = f => { const R = []; f.replace(/(?<![\w.\[])(\d+(?:\.\d+)?)(%?)(?![\w.\]])/g, (q, a, p, i) => { if (+a > 0 && !/(?:==|!=|time\s*[<>]=?|weekday\s*[<>=]+)\s*$/.test(f.slice(0, i))) R.push({ i, len: a.length, v: +a }); return q; }); return R; };

/* a readable name for one number of a formula: "Supertrend ATR length", or the piece of the rule around it */
FX.fname = (f, z) => { let d = 0, k = 0; for (let i = z.i - 1; i >= 0; i--) { const c = f[i]; if (c === ')') d++; else if (c === '(') { if (!d) { const m = /([a-z_]+)$/i.exec(f.slice(0, i)), id = m && (ALIAS[m[1].toLowerCase()] || m[1].toLowerCase()); if (id && IND[id]) { const q = IND[id].p.filter(p => p[0] !== 'src')[k]; return `${IND[id].n} ${q ? q[1].toLowerCase() : ''}`; } if (m && FN[m[1].toLowerCase()]) return `Number ${z.v} in ${m[1]}()`; break; } d--; } else if (c === ',' && !d) k++; } return `Number ${z.v} in "${f.slice(Math.max(0, z.i - 22), z.i + z.len + 6).trim()}"`; };

/* ---------- strategy prompt: one setting per line ---------- */
FX.isPrompt = t => /^\s*(?:CE|PE|BUY RULE|SELL RULE)\s*:/im.test(t) && /^\s*(?:STOPLOSS|TARGET|TIMEFRAME|SYMBOLS|NAME)\s*:/im.test(t);
const clock = v => { const m = /(\d{1,2})[:.](\d{2})/.exec(v); return m ? m[1].padStart(2, '0') + ':' + m[2] : null; };
function exitOf(v, tg) { v = v.trim(); let m; if (/^(none|no|off)$/i.test(v)) return { type: 'none', v: 0, n: 14 }; if ((m = /^1\s*:\s*(\d+(?:\.\d+)?)$/.exec(v)) && tg) return { type: 'rr', v: +m[1], n: 14 }; if ((m = /^(\d+(?:\.\d+)?)\s*%$/.exec(v))) return { type: 'pct', v: +m[1], n: 14 }; if ((m = /^(\d+(?:\.\d+)?)\s*(?:points?|pts?)$/i.exec(v))) return { type: 'pts', v: +m[1], n: 14 }; if ((m = /^(\d+(?:\.\d+)?)\s*(?:x|\*)?\s*atr(?:\s*\(?\s*(\d+)\s*\)?)?$/i.exec(v))) return { type: 'atr', v: +m[1], n: m[2] ? +m[2] : 14 }; if (!tg && (m = /^(?:signal )?candle(?:\s*\+?\s*(\d+(?:\.\d+)?)\s*%)?$/i.exec(v))) return { type: 'bar', v: m[1] ? +m[1] : 0, n: 14 }; const a = FX.parse(v); if (a.t === 'ind' || a.t === 'px') return { type: 'ind', v: 0, n: 14, op: a.t === 'px' ? { id: 'px', out: a.out, p: {} } : { id: a.id, out: a.out, p: a.p } }; throw Error('not understood'); }
FX.readPrompt = (text, symbols, groups) => {
  const s = FX.newStrategy(), got = [], not = []; s.long = []; s.short = []; s.sl = { type: 'none', v: 0, n: 14 }; s.tg = { type: 'none', v: 0, n: 14 }; s.exitRule = []; let hasPE = false, syms = false; const num = v => { const m = /-?\d[\d,]*(?:\.\d+)?/.exec(v); if (!m) throw Error('a number is missing'); return +m[0].replace(/,/g, ''); };
  const H = {
    name: v => s.name = v, timeframe: v => { const t = TF[v.toLowerCase().replace(/\s*(minutes?|mins?)$/, 'm').replace(/\s/g, '')] || num(v); if (![1, 3, 5, 15, 30, 60, 1440].includes(t)) throw Error('use 1m, 3m, 5m, 15m, 30m, 1h or day'); s.tf = t; },
    symbols: v => { const L = []; for (const q of v.split(',').map(x => x.trim()).filter(Boolean)) { const g = Object.keys(groups).find(k => k.toLowerCase() === q.toLowerCase().replace(/\s+stocks$/, '') || k.toLowerCase() === q.toLowerCase()); if (g) L.push(...groups[g]); else if (symbols.includes(q.toUpperCase().replace(/\s/g, ''))) L.push(q.toUpperCase().replace(/\s/g, '')); else not.push(`Symbol not available: ${q}`); } if (!L.length) throw Error('no symbol was found'); s.syms = [...new Set(L)]; syms = true; },
    ce: v => { FX.parse(v); s.long.push({ f: v }); }, pe: v => { hasPE = true; if (/^(opposite|mirror|same but opposite)$/i.test(v)) { s.mirror = true; s.side = 'both'; } else if (/^(none|no|off)$/i.test(v)) { s.side = 'long'; } else { FX.parse(v); s.mirror = false; s.short.push({ f: v }); } }, exit: v => { FX.parse(v); s.exitRule.push({ f: v }); },
    match: v => s.join = /any/i.test(v) ? 'any' : 'all', stoploss: v => s.sl = exitOf(v), target: v => s.tg = exitOf(v, 1),
    trail: v => { let a = 0; v = v.replace(/\s*after\s*(\d+(?:\.\d+)?)\s*%/i, (q, x) => { a = +x; return ''; }); s.trail = { ...exitOf(v), start: a }; }, 'move stop to cost after': v => s.be = num(v), 'premium stoploss': v => { s.psl = num(v); s.inst = 'option'; }, 'premium target': v => { s.ptg = num(v); s.inst = 'option'; }, 'premium trail': v => { const q = /(\d+(?:\.\d+)?)\s*%?(?:\s*after\s*(\d+(?:\.\d+)?))?/.exec(v); s.ptrail = +q[1]; s.pstart = q[2] ? +q[2] : 0; s.inst = 'option'; },
    trade: v => { const o = /option|atm|itm|otm/i.test(v); s.inst = o ? 'option' : 'stock'; const m = /(itm|otm)\s*-?\s*(\d)?|(\d)\s*(itm|otm)/i.exec(v); s.steps = m ? (/itm/i.test(m[1] || m[4]) ? 1 : -1) * +(m[2] || m[3] || 1) : 0; if (o) s.qmode = 'lots'; }, lots: v => { s.qmode = 'lots'; s.lots = num(v); }, capital: v => { s.qmode = 'capital'; s.capital = num(v); }, quantity: v => { s.qmode = 'qty'; s.qty = num(v); },
    entry: v => { const m = v.split(/\s*(?:to|-|until)\s*/); s.t1 = clock(m[0]) || s.t1; s.t2 = clock(m[1] || '') || s.t2; }, 'exit time': v => { const t = clock(v); if (!t) throw Error('write a time like 15:15'); s.exitAt = t; }, hold: v => s.hold = /pos|swing|over/i.test(v) ? 'positional' : 'intraday', days: v => { const D = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], L = D.map((d, i) => v.toLowerCase().includes(d) ? i : -1).filter(i => i >= 0); s.days = /all/i.test(v) || !L.length ? [1, 2, 3, 4, 5] : L; }, 'expiry day': v => s.expiry = /only/i.test(v) ? 'only' : /skip|no/i.test(v) ? 'skip' : 'all',
    'max trades per symbol': v => s.perSym = num(v), 'max trades per day': v => s.perDay = num(v), 'max open trades': v => s.maxOpen = num(v), 'stop after losses': v => s.lossStop = num(v), 'day loss limit': v => s.dayLoss = num(v), 'day profit limit': v => s.dayGain = num(v), 'wait candles after trade': v => s.gap = num(v), 'max candles in trade': v => s.maxBars = num(v), 'opposite signal exit': v => s.opp = /yes|on/i.test(v), 'signal only when new': v => s.edge = /yes|on/i.test(v), slippage: v => s.slip = num(v), charges: v => s.charges = !/off|no/i.test(v), from: v => s.from = v.trim(), to: v => s.to = v.trim(),
  };
  const AL = { 'stop loss': 'stoploss', sl: 'stoploss', tf: 'timeframe', symbol: 'symbols', buy: 'ce', 'buy rule': 'ce', 'sell rule': 'pe', sell: 'pe', 'trailing stop': 'trail', 'exit rule': 'exit', instrument: 'trade', 'entry time': 'entry' };
  for (let line of text.split('\n')) { line = line.replace(/^[\s>*`-]+|[`*\s]+$/g, '').replace(/[“”]/g, '"').replace(/[–—−]/g, '-'); if (!line || /^(#|\/\/|STRATEGY PROMPT)/i.test(line)) continue; const m = /^([A-Za-z ]+?)\s*:\s*(.+)$/.exec(line), k = m && m[1].toLowerCase().trim(), f = m && (H[k] || H[AL[k]]); if (!f) { not.push(line); continue; } try { f(m[2].trim()); got.push(line); } catch (e) { not.push(`${line}   (${e.message})`); } }
  if (!hasPE) { s.mirror = true; s.side = 'both'; } if (!s.long.length && s.short.length) s.side = 'short'; if (!s.long.length && !s.short.length) not.push('No CE or PE rule was found'); return { s, got, not, keep: { syms: !syms } };
};
const P = { Day: 'day', Week: 'week', Month: 'month' }, nameOf = { st: 'supertrend' };
FX.opF = o => { const d = IND[o.id]; let t; if (o.id === 'px') t = o.out || 'close'; else { const a = d.p.filter(p => p[0] !== 'src').map(p => { const v = (o.p || {})[p[0]] ?? p[2]; return P[v] || v; }); while (a.length > 1 && (o.p || {})[d.p.filter(p => p[0] !== 'src')[a.length - 1][0]] === undefined) a.pop(); t = (nameOf[o.id] || o.id) + (a.length && !a.some(x => typeof x === 'string' && !Object.values(P).includes(x)) ? `(${a.join(',')})` : a.length && typeof a[0] === 'number' ? `(${a.filter(x => typeof x === 'number').join(',')})` : '') + (o.out && o.out !== d.o[0][0] ? '.' + o.out : ''); } if (o.sh) t += `[${o.sh}]`; if (o.tf) t = `tf(${o.tf === 1440 ? 'day' : o.tf === 60 ? '1h' : o.tf + 'm'}, ${t})`; if (o.sym) t = `on(${o.sym}, ${t})`; return t; };
FX.toF = c => { if (c.f) return c.f; const a = FX.opF(c.l), r = c.r && c.r.id ? (c.r.x && c.r.x !== 1 ? c.r.x + ' * ' : '') + FX.opF(c.r) : c.r ? String(c.r.num) : ''; return { '>': `${a} > ${r}`, '<': `${a} < ${r}`, xup: `cross_up(${a}, ${r})`, xdn: `cross_down(${a}, ${r})`, rise: `rising(${a}, ${r || 1})`, fall: `falling(${a}, ${r || 1})`, yes: `${a} > 0`, no: `not ${a} > 0`, near: `abs(pct(${a}, ${r})) <= ${c.pct || .1}` }[c.op]; };
FX.writePrompt = (s, groups) => {
  const X = (e, t) => e.type === 'none' ? 'none' : e.type === 'pct' ? e.v + '%' : e.type === 'pts' ? e.v + ' points' : e.type === 'atr' ? `${e.v} x ATR(${e.n || 14})` : e.type === 'bar' ? `candle + ${e.v || 0}%` : e.type === 'rr' ? '1:' + e.v : FX.opF(e.op), g = Object.keys(groups).find(k => groups[k].length === s.syms.length && groups[k].length > 1 && groups[k].every(x => s.syms.includes(x))), L = [];
  L.push('NAME: ' + s.name, 'SYMBOLS: ' + (g || s.syms.join(', ')), 'TIMEFRAME: ' + (s.tf === 1440 ? 'day' : s.tf === 60 ? '1h' : s.tf + 'm')); const on = c => !c.off; if (s.side !== 'short') s.long.filter(on).forEach(c => L.push('CE: ' + FX.toF(c))); if (s.side === 'long') L.push('PE: none'); else if (s.mirror && s.side === 'both') L.push('PE: opposite'); else (s.mirror ? s.long.map(FX.mirror).filter(c => !c.neg) : s.short).filter(on).forEach(c => L.push('PE: ' + FX.toF(c))); if (s.join === 'any') L.push('MATCH: any');
  L.push('STOPLOSS: ' + X(s.sl), 'TARGET: ' + X(s.tg)); if (s.trail.type !== 'none') L.push('TRAIL: ' + X(s.trail) + (s.trail.start ? ` after ${s.trail.start}%` : '')); if (s.be) L.push(`MOVE STOP TO COST AFTER: ${s.be}%`); (s.exitRule || []).filter(on).forEach(c => L.push('EXIT: ' + FX.toF(c)));
  if (s.inst === 'option') { L.push('TRADE: option ' + (s.steps ? (s.steps > 0 ? 'ITM' : 'OTM') + abs(s.steps) : 'ATM')); if (s.psl) L.push(`PREMIUM STOPLOSS: ${s.psl}%`); if (s.ptg) L.push(`PREMIUM TARGET: ${s.ptg}%`); if (s.ptrail) L.push(`PREMIUM TRAIL: ${s.ptrail}% after ${s.pstart}%`); } else L.push('TRADE: stock');
  L.push(s.qmode === 'lots' ? 'LOTS: ' + s.lots : s.qmode === 'qty' ? 'QUANTITY: ' + s.qty : 'CAPITAL: ' + s.capital, `ENTRY: ${s.t1} to ${s.t2}`, 'EXIT TIME: ' + s.exitAt, 'HOLD: ' + s.hold); if (s.days.length < 5) L.push('DAYS: ' + s.days.map(d => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')); if (s.expiry !== 'all') L.push('EXPIRY DAY: ' + s.expiry);
  for (const [k, t] of [['perSym', 'MAX TRADES PER SYMBOL'], ['perDay', 'MAX TRADES PER DAY'], ['maxOpen', 'MAX OPEN TRADES'], ['lossStop', 'STOP AFTER LOSSES'], ['dayLoss', 'DAY LOSS LIMIT'], ['dayGain', 'DAY PROFIT LIMIT'], ['gap', 'WAIT CANDLES AFTER TRADE'], ['maxBars', 'MAX CANDLES IN TRADE'], ['slip', 'SLIPPAGE']]) if (s[k]) L.push(`${t}: ${s[k]}`); L.push('OPPOSITE SIGNAL EXIT: ' + (s.opp ? 'yes' : 'no'), 'SIGNAL ONLY WHEN NEW: ' + (s.edge ? 'yes' : 'no')); if (!s.charges) L.push('CHARGES: off'); if (s.from) L.push('FROM: ' + s.from); if (s.to) L.push('TO: ' + s.to); return L.join('\n');
};

/* ---------- first candle / second candle / 50% sentences ---------- */
const ORD = { first: 1, '1st': 1, one: 1, second: 2, '2nd': 2, next: 2, two: 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5, flip: 1, reversal: 1, reversed: 1, signal: 1, trigger: 1 };
FX.sequence = (t, clause) => {
  const src = t; t = ' ' + t.replace(/\b(first|second|third|fourth|fifth|next|1st|2nd|3rd|4th|5th|flip|reversal|signal|trigger)\s+(?:supertrend\s+)?(?:candles?|bars?)(?:'?s)?\b(?!\s*of (?:the )?day)|\b(?:candle|bar)\s*(?:no\.?\s*)?([1-5]|one|two)\b(?:'s)?/g, (q, a, b) => `«${ORD[a] || ORD[b] || +b}»`) + ' '; const firstDay = /(?:first|1st|opening)\s+(?:candle|bar)(?:\s*of (?:the )?day)?|9[:.]15 candle/; if (!/«\d»/.test(t)) return null;
  const say = [], F = []; let m, ev = null, dir = '';
  t = t.replace(/\b(?:enter|entry|buy|take(?: the)? (?:entry|trade)|take)\s*(?:(?:on|in|at|from|after)\s*)?(?:the\s*)?(?:open of\s*)?(?:the\s*)?«(\d)»(?:\s*open)?/g, ' ');
  if ((m = /\bsuper\s*trend\b\s*(?:\(?\s*(\d+)\s*[,\/ ]\s*(\d+(?:\.\d+)?)\s*\)?)?/.exec(t))) { const st = `supertrend(${m[1] || 10},${m[2] || 3}).dir`; ev = `cross_up(${st}, 0)`; dir = `${st} > 0`; say.push(`First candle = the candle where Supertrend (${m[1] || 10}, ${m[2] || 3}) turns`); t = t.replace(/\b(?:once|when|if|after|as soon as)?\s*(?:the\s*)?super\s*trend\b\s*(?:\(?\s*\d+\s*[,\/ ]\s*\d+(?:\.\d+)?\s*\)?)?\s*(?:is |gets? |has |was )?(?:just )?(?:revers\w*|flip\w*|chang\w*|turn\w*)?\s*(?:to |into )?(?:buy|sell|green|red|bullish|bearish)?/g, ' '); }
  else { for (const q of t.split(/[,;.]|\bthen\b|\bafter\b/)) { if (/«/.test(q)) continue; const c = clause(q); if (c && (c[0].op === 'xup' || c[0].op === 'xdn')) { ev = FX.toF(c[0]); say.push('First candle = the candle of ' + FX.say(c[0])); t = t.replace(q, ' '); break; } } }
  const any = /\b(?:any|every)\b/.test(t) || !ev; let N = 1; const C = [], ref = (x, k) => N === k ? x : `${x}[${N - k}]`;
  const re = /«(\d)»\s*(?:(low|high|close|body)\b)?\s*((?:(?:is|are|should|must|does|do|did|has|have|can|will|would)(?=\b|n't)\s*)?(?:(?:not|never|n't|don't|doesn't|dont|doesnt|didn't|didnt|without|shouldn't|mustn't|cannot|can't)\s*)?(?:be\s*)?(?:fully |even )?(?:(?:come|comes|came|touch|touches|touching|reach|reaches|go|goes|going|retrace|retraces|break|breaks|breaking|cross|crosses|fall|falls|drop|drops|pull back|pulls back|close|closes|closing|closed|stay|stays|hold|holds|remain|remains|be|is)\b)?)\s*(above|over|below|under|inside|back|up|down|to|into|beyond|till|until|upto)?\s*(?:back\s*)?(?:to\s*|into\s*|till\s*|upto\s*)?(?:the\s*|its\s*)?(?:(\d+(?:\.\d+)?)\s*(?:%|percent|percentage)|(half|middle|mid|mid point|midpoint|center|centre)|(high|low|open|close|top|bottom|body))?\s*(?:level|point|mark|line|area)?\s*(?:of|from|in)?\s*(?:the\s*)?(?:«(\d)»\s*(high|low|open|close|middle|mid|half)?)?/;
  t = t.replace(/«(\d)»\s*(?:is |should be |must be )?(?:a )?(green|red|bullish|bearish)\b/g, (q, k, c) => { C.push({ k: +k, col: /green|bull/.test(c) ? 'green' : 'red' }); return ' ; '; }).replace(/«(\d)»\s*volume\s*(?:is )?(?:above|more than|higher than|greater than)\s*(?:the )?(?:volume of )?«(\d)»(?:\s*volume)?/g, (q, k, j) => { C.push({ k: +k, j: +j, vol: 1 }); return ' ; '; });
  while ((m = re.exec(t))) { const k = +m[1], verb = m[3] || '', neg = /\bnot?\b|n't|never|dont|doesnt|didnt|without|cannot/.test(verb), j = m[8] ? +m[8] : k > 1 ? k - 1 : 0, lev = m[5] ? +m[5] : m[6] || /mid|half/.test(m[9] || '') ? 50 : null, pt = m[7] || (/high|low|open|close/.test(m[9] || '') ? m[9] : null); if (!j || lev === null && !pt) { t = t.slice(0, m.index) + ' ' + t.slice(m.index + 3); continue; } C.push({ k, j, neg, cl: /clos/.test(verb) || m[2] === 'close', dirn: m[4] || '', lev, pt, brk: /break|cross/.test(verb), stay: /stay|hold|remain/.test(verb) }); t = t.slice(0, m.index) + ' ; ' + t.slice(m.index + m[0].length); }
  if (!C.length) return null; N = Math.max(...C.map(c => c.k)); const nm = k => ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth'][k] + ' candle';
  for (const c of C) { if (c.col) { F.push(ref(c.col, c.k)); say.push(`${nm(c.k)} is ${c.col}`); continue; } if (c.vol) { F.push(`${ref('volume', c.k)} > ${ref('volume', c.j)}`); say.push(`${nm(c.k)} volume is above the ${nm(c.j).toLowerCase()} volume`); continue; }
    const top = !(c.cl && !c.neg) , body = /\bbody\b/.test(src), hi = body ? `max(${ref('open', c.j)}, ${ref('close', c.j)})` : ref('high', c.j), lo = body ? `min(${ref('open', c.j)}, ${ref('close', c.j)})` : ref('low', c.j); const L = c.lev !== null ? (c.lev === 50 && !body ? ref('mid', c.j) : top ? `${hi} - ${c.lev}% * (${hi} - ${lo})` : `${lo} + ${c.lev}% * (${hi} - ${lo})`) : ref({ top: 'high', bottom: 'low', body: 'close' }[c.pt] || c.pt, c.j), T2 = c.lev !== null ? `${c.lev}% of the ${nm(c.j).toLowerCase()}` : `the ${nm(c.j).toLowerCase()} ${c.pt}`;
    const dn = /below|under|down/.test(c.dirn), up = /above|over|up|beyond/.test(c.dirn) || c.brk && !dn && /high|top/.test(c.pt || ''); let f, w;
    if (c.cl) { const above = dn ? c.neg : !c.neg; f = `${ref('close', c.k)} ${above ? '>' : '<'} ${L}`; w = `closes ${above ? 'above' : 'below'} ${T2}`; } else if (c.stay || c.neg && !up) { f = dn && c.stay ? `${ref('high', c.k)} < ${L}` : `${ref('low', c.k)} > ${L}`; w = dn && c.stay ? `stays below ${T2}` : `stays above ${T2} (never touches it)`; } else if (c.neg) { f = `${ref('high', c.k)} <= ${L}`; w = `does not go above ${T2}`; } else if (up) { f = `${ref('high', c.k)} > ${L}`; w = `goes above ${T2}`; } else { f = `${ref('low', c.k)} <= ${L}`; w = `comes down to ${T2}`; }
    F.push(f); say.push(`${nm(c.k)} ${w}`); }
  if (ev && !any) F.unshift(N === 1 ? ev : `bars_since(${ev}) == ${N - 1}`); else if (dir) { F.unshift(dir); say[0] = `Any ${N} candles in a row while Supertrend stays in the same direction`; }
  say.push(`Entry at the open of candle ${N + 1}`); return { rules: F.map(f => ({ f })), say, rest: t.replace(/«\d»/g, ' ') };
};
if (typeof module !== 'undefined') module.exports = FX;
})(typeof self !== 'undefined' ? self : globalThis);
globalThis.FX.GUIDE = `STRATEGY PROMPT GUIDE for the Backtest Lab page.
Turn my idea into this format. Answer with only the prompt in one code block. One setting per line, "NAME: value".

NAME: short name
SYMBOLS: NIFTY, RELIANCE   (or a group: Indices, Sector indices, All F&O stocks, Auto, IT, Pharma, FMCG, Metals, Energy, Realty, Private Banks, PSU Banks, Financials ...)
TIMEFRAME: 1m, 3m, 5m, 15m, 30m, 1h or day
CE: one rule per line; every CE line must be true on the same closed candle; entry is at the open of the next candle
PE: opposite        (or PE rules line by line, or none)
STOPLOSS: 0.4%      (or 30 points, 1.5 x ATR(14), candle, candle + 0.05%, supertrend(10,3), none)
TARGET: 0.8%        (or 60 points, 3 x ATR(14), 1:2, vwap, none)
Optional lines:
TRAIL: 0.3% after 0.5%   (or 2 x ATR(14), supertrend(10,3), ema(9))
MOVE STOP TO COST AFTER: 0.4%
EXIT: rule for closing a CE trade (PE uses the opposite)
TRADE: stock | option ATM | option ITM1 | option OTM1
PREMIUM STOPLOSS: 20%   PREMIUM TARGET: 40%   PREMIUM TRAIL: 15% after 20%   (each on its own line)
LOTS: 1 | CAPITAL: 100000 | QUANTITY: 1
ENTRY: 09:20 to 14:45 | EXIT TIME: 15:15 | HOLD: intraday or positional
DAYS: Mon, Tue | EXPIRY DAY: all, skip or only
MAX TRADES PER SYMBOL: 3 | MAX TRADES PER DAY: 5 | MAX OPEN TRADES: 2 | STOP AFTER LOSSES: 2
DAY LOSS LIMIT: 2000 | DAY PROFIT LIMIT: 5000 | WAIT CANDLES AFTER TRADE: 3 | MAX CANDLES IN TRADE: 12
OPPOSITE SIGNAL EXIT: yes or no | SIGNAL ONLY WHEN NEW: yes or no | SLIPPAGE: 0.05 | CHARGES: on | FROM: 2026-01-01 | TO: 2026-06-30
(the lines joined with | above must be written on separate lines)

RULE LANGUAGE
Candle: open high low close hl2 hlc3 mid body range upper_wick lower_wick volume green red candle_of_day time (930 = 9:30) weekday day_open prev_high prev_low prev_close expiry_day atm_iv
Older candles: close[1] is one candle before, high[2] two before. mid = middle of the candle with wicks.
Compare and join: > < >= <= == != and or not + - * / ( ) 50%
Functions: cross_up(a,b) cross_down(a,b) bars_since(rule) value_when(rule, x) highest(x,n) lowest(x,n) avg(x,n) count(rule,n) rising(x,n) falling(x,n) pct(a,b) = % difference, max(a,b) min(a,b) abs(x)
Other timeframe: tf(15m, ema(20)) tf(day, rsi(14)). Other symbol: on(NIFTY, close > vwap), on(SECTOR, close > ema(20)), on(INDIAVIX, close)
Indicators (first line is the default, others with a dot):
${Object.entries(globalThis.FX.IND).filter(([k]) => k !== 'px').map(([k, d]) => `${({ st: 'supertrend' })[k] || k}(${d.p.filter(p => p[0] !== 'src').map(p => typeof p[2] === 'number' ? p[2] : p[2].toLowerCase()).filter((x, i, a) => !(typeof x === 'string' && i && typeof a[0] === 'number')).join(',')})${d.o.length > 1 ? ' .' + d.o.map(o => o[0]).join(' .') : ''}`).join('\n')}
supertrend(10,3).dir is +1 when up and -1 when down.
Write CE rules only from the buy side. "opposite" turns high to low, R1 to S1 and RSI 60 to 40 by itself. For a % distance use pct(a,b), not close * 1.01.
"First candle, second candle": first candle = the event candle. When the second candle closes, bars_since(event) == 1, and [1] is the first candle.

EXAMPLE (Supertrend flips, second candle never touches 50% of the first candle)
NAME: Supertrend 50% rule
SYMBOLS: NIFTY, BANKNIFTY
TIMEFRAME: 5m
CE: bars_since(cross_up(supertrend(10,3).dir, 0)) == 1
CE: low > mid[1]
PE: opposite
STOPLOSS: 0.4%
TARGET: 0.8%
TRADE: stock
ENTRY: 09:20 to 14:45
EXIT TIME: 15:15
OPPOSITE SIGNAL EXIT: no`;
