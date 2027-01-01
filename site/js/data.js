/* Loads market files. Used by the page and by the background workers. */
(function (root) {
'use strict';
const FX = root.FX;
FX.Store = class {
  constructor(base, man) { this.base = base; this.man = man; this.meta = new Map(man.symbols.map(s => [s.s, s])); this.c = new Map(); this.o = new Map(); }
  async bytes(path) {
    if (this.man.pack) { /* published copy: several symbols in one file */
      const sym = decodeURIComponent(path.slice(2, -4)), f = this.man.pack[sym]; this.p = this.p || new Map(); if (!this.p.has(f)) this.p.set(f, fetch(this.base + f).then(r => { if (!r.ok) throw Error(`${f}: fetch ${r.status}`); return r.json(); }).catch(e => { this.p.delete(f); throw e; }));
      const t = atob((await this.p.get(f))[sym]), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u.buffer; }
    const r = await fetch(this.base + path + '?v=' + encodeURIComponent(this.man.updated)); if (!r.ok) throw Error(`${path}: ${r.status}`); return r.arrayBuffer();
  }
  candles(s) { if (!this.meta.has(s)) return Promise.resolve(null); if (!this.c.has(s)) this.c.set(s, this.bytes(`c/${encodeURIComponent(s)}.bin`).then(FX.decode).catch(e => { this.c.delete(s); throw e; })); return this.c.get(s); }
  expiries(s) { const e = this.man.expiry || {}; return (s === 'NIFTY' || s === 'SENSEX' ? e[s] : e.MONTH) || []; }
  months(s, from, to) { const o = (this.meta.get(s) || {}).opt; return o ? o.months.filter(m => (!from || m >= from.slice(0, 7)) && (!to || m <= to.slice(0, 7))) : []; }
  book(s, from, to, rate) {
    const M = this.months(s, from, to); if (!M.length) return Promise.resolve(null); const k = s + M[0] + M[M.length - 1] + rate;
    if (!this.o.has(k)) this.o.set(k, (async () => { const spot = await this.candles(s), files = []; for (let i = 0; i < M.length; i += 4) files.push(...await Promise.all(M.slice(i, i + 4).map(m => this.bytes(`o/${encodeURIComponent(s)}/${m}.bin`).then(FX.decode)))); const b = new FX.OptBook(files, spot, this.meta.get(s).base, this.expiries(s), rate / 100); return b.empty ? null : b; })().catch(e => { this.o.delete(k); throw e; }));
    return this.o.get(k);
  }
  /* everything one symbol's run needs -> ctx for FX.run */
  async ctx(sym, s) {
    const names = new Set([sym]), own = (this.man.sectorIndex || {})[(this.meta.get(sym) || {}).sector], optOf = new Set(s.inst === 'option' ? [sym] : []), see = o => { if (!o || !o.id) return; const sec = (this.man.sectorIndex || {})[(this.meta.get(sym) || {}).sector], n = !o.sym ? sym : o.sym === 'SECTOR' ? (this.meta.has(sec) ? sec : 'NIFTY') : o.sym; names.add(n); if (FX.IND[o.id].needs === 'opt') optOf.add(n); };
    for (const c of [...s.long, ...s.short, ...(s.exitRule || [])]) if (!c.off) { if (c.f) { const q = FX.needs(c.f, sym); for (const k of q.S) see({ id: 'px', sym: k }); for (const k of q.O) see({ id: 'opt', sym: k === sym ? '' : k }); } else { see(c.l); see(c.r); } } for (const x of [s.sl, s.tg, s.trail]) if (x.type === 'ind') see(x.op);
    if (own && this.meta.has(own)) names.add(own);
    const D = new Map(); await Promise.all([...names].map(async n => { const c = await this.candles(n); if (!c) return; const m = this.meta.get(n); D.set(n, { c, base: m.base, meta: m, opt: optOf.has(n) ? await this.book(n, s.from, s.to, s.rate) : null }); }));
    return { get: n => D.get(n) || null, sectorIndex: this.man.sectorIndex, expiry: this.man.expiry || {}, memo: new Map() };
  }
  trim(keep) { for (const m of [this.c, this.o]) for (const k of m.keys()) { if (m.size <= keep) break; if (!/^(NIFTY|BANKNIFTY|FINNIFTY|INDIAVIX)/.test(k)) m.delete(k); } }
};
/* one job: a full run of one symbol, or many settings on one symbol */
FX.job = async (store, m) => {
  try {
    if (m.type === 'run') { const ctx = await store.ctx(m.sym, m.s), r = FX.run(ctx, m.sym, m.s); store.trim(5); return r; }
    if (m.type === 'many') { /* many settings on one symbol: only time, net and risk numbers go back */
      let ctx = null, key = ''; const out = [];
      for (const s of m.L) { const k = JSON.stringify([s.inst, s.from, s.to, [...s.long, ...s.short, ...(s.exitRule || [])].map(c => c.f || [c.l.sym, c.l.id === 'opt', c.r && c.r.sym, c.r && c.r.id === 'opt']), [s.sl, s.tg, s.trail].map(x => x.type === 'ind' && x.op && x.op.sym)]); if (!ctx || k !== key) { const memo = ctx && ctx.memo; ctx = await store.ctx(m.sym, s); if (memo) ctx.memo = memo; key = k; } if (ctx.memo.size > 250) ctx.memo.clear();
        const r = FX.run(ctx, m.sym, s), T = r.trades, a = new Float64Array(T.length * 4); T.forEach((t, i) => { a[i * 4] = t.te; a[i * 4 + 1] = t.tx; a[i * 4 + 2] = t.net; a[i * 4 + 3] = t.fee.total; }); out.push({ a, error: r.error, est: T.filter(t => t.est).length }); }
      store.trim(5); return out; }
  } catch (e) {
    return m.type === 'run' ? { sym: m.sym, trades: [], skipped: {}, notes: [], error: e.message } : m.L.map(() => ({ a: new Float64Array(0), error: e.message })) ;
  }
};
})(typeof self !== 'undefined' ? self : globalThis);
