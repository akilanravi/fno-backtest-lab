"""Independent check: the same indicators and the Supertrend 50% strategy written again in plain Python, compared with the page's engine (run through node).
python tests/check_engine.py   (needs numpy, node)"""
import json, subprocess, sys
from pathlib import Path
import numpy as np
R = Path(__file__).resolve().parent.parent; sys.path.insert(0, str(R / "downloader")); import codec
DATA = R / ("site/data" if (R / "site/data/c").exists() else "seed"); SYMS = ["NIFTY", "RELIANCE", "SBIN"]
JS = r"""
globalThis.self=globalThis;const R=process.argv[1];for(const f of['core','engine','formula','text'])require(R+'/site/js/'+f+'.js');const fs=require('fs');(async()=>{const D=process.argv[2],M=JSON.parse(fs.readFileSync(D+'/manifest.json')),O={};for(const s of JSON.parse(process.argv[3])){const meta=M.symbols.find(x=>x.s===s),c=await FX.decode(fs.readFileSync(D+'/c/'+s+'.bin'));const ctx={get:n=>n===s?{c,base:meta.base,meta}:null,expiry:M.expiry,sectorIndex:{}},b=FX.resample(c,meta.base,5);const g=(i,p,o)=>Array.from(FX.calc(i,b,p)[o],x=>x===x?x:null);
const pr=FX.readPrompt(`CE: bars_since(cross_up(supertrend(10,3).dir, 0)) == 1\nCE: low > mid[1]\nPE: opposite\nSTOPLOSS: 0.4%\nTARGET: 0.8%\nTIMEFRAME: 5m\nENTRY: 09:20 to 14:45\nEXIT TIME: 15:15\nOPPOSITE SIGNAL EXIT: no\nCAPITAL: 100000`,[s],{});
O[s]={ind:{ema:g('ema',{n:21},'v'),rsi:g('rsi',{n:14},'v'),atr:g('atr',{n:14},'v'),adx:g('adx',{n:14},'adx'),dir:g('st',{n:10,m:3},'dir'),vwap:g('vwap',{},'v'),tc:g('cpr',{r:'Day'},'tc'),s1w:g('cpr',{r:'Week'},'s1'),bb:g('bb',{n:20,m:2},'up')},t:FX.run(ctx,s,pr.s).trades.map(t=>[t.te,t.tx,t.q,t.en,t.xp,t.why,t.Q,t.net])}}console.log(JSON.stringify(O))})()"""
out = json.loads(subprocess.run(["node", "-e", JS, str(R), str(DATA), json.dumps(SYMS)], capture_output=True, text=True, check=True).stdout)

def rma(x, n):
    r = np.full(len(x), np.nan); s = int(np.argmax(~np.isnan(x))); r[s + n - 1] = np.mean(x[s:s + n])
    for i in range(s + n, len(x)): r[i] = (r[i - 1] * (n - 1) + x[i]) / n
    return r
def five(d):
    k = ((d["t"] + 330) // 5); u, a = np.unique(k, return_index=True); b = np.append(a[1:], len(k)) - 1
    return dict(t=u * 5 - 330, o=d["o"][a], h=np.maximum.reduceat(d["h"], a), l=np.minimum.reduceat(d["l"], a), c=d["c"][b], v=np.add.reduceat(d["v"], a).astype(float), a=a, b=b)
bad = 0
def same(name, a, b, tol=1e-6):
    global bad
    a = np.array([np.nan if x is None else x for x in a], float); ok = np.isnan(a) == np.isnan(b); e = np.nanmax(np.abs(a - b) / np.maximum(1, np.abs(b))); good = ok.all() and e < tol; bad += not good; print(f"  {name:8} {'same' if good else 'DIFFERENT'} (largest gap {e:.1e})")
for s in SYMS:
    _, d = codec.load_candles(DATA / "c" / f"{s}.bin"); B = five(d); o, h, l, c, v = (B[x] for x in "ohlcv"); n = len(c); day = (B["t"] + 330) // 1440; print(s, n, "candles"); I = out[s]["ind"]
    tr = np.array([h[0] - l[0]] + [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, n)])
    e = np.full(n, np.nan); e[20] = c[:21].mean()
    for i in range(21, n): e[i] = c[i] * 2 / 22 + e[i - 1] * 20 / 22
    same("EMA 21", I["ema"], e); dc = np.diff(c, prepend=np.nan); g, z = rma(np.where(np.isnan(dc), np.nan, np.maximum(dc, 0)), 14), rma(np.where(np.isnan(dc), np.nan, np.maximum(-dc, 0)), 14); same("RSI 14", I["rsi"], 100 * g / (g + z)); same("ATR 14", I["atr"], rma(tr, 14))
    up, dn = np.diff(h, prepend=np.nan), -np.diff(l, prepend=np.nan); pd_, md = np.where((up > dn) & (up > 0), up, 0.), np.where((dn > up) & (dn > 0), dn, 0.); pd_[0] = md[0] = np.nan; t2 = tr.copy(); t2[0] = np.nan; A = rma(t2, 14); P, Q = 100 * rma(pd_, 14) / A, 100 * rma(md, 14) / A; same("ADX 14", I["adx"], rma(100 * abs(P - Q) / (P + Q), 14))
    a = rma(tr, 10); D = np.full(n, np.nan); U = L = None; q = 1
    for i in range(9, n):
        m = (h[i] + l[i]) / 2; u, w = m + 3 * a[i], m - 3 * a[i]
        if U is None: U, L, q = u, w, 1 if c[i] >= m else -1
        else:
            pu, pl = U, L; L = w if w > pl or c[i - 1] < pl else pl; U = u if u < pu or c[i - 1] > pu else pu; q = (-1 if c[i] < L else 1) if q > 0 else (1 if c[i] > U else -1)
        D[i] = q
    same("Supertr.", I["dir"], D); tp = (h + l + c) / 3; W = np.full(n, np.nan)
    for x in np.unique(day): k = day == x; W[k] = np.cumsum(tp[k] * v[k]) / np.cumsum(v[k])
    same("VWAP", I["vwap"], W)
    for nm, per in (("tc", day), ("s1w", (day + 3) // 7)):
        u = np.unique(per); r = np.full(n, np.nan)
        for j in range(2, len(u)):
            k = per == u[j - 1]; H, Lo, C = h[k].max(), l[k].min(), c[k][-1]; pv = (H + Lo + C) / 3; bc = (H + Lo) / 2; r[per == u[j]] = max(bc, 2 * pv - bc) if nm == "tc" else 2 * pv - H
        same("CPR top" if nm == "tc" else "Week S1", I[nm], r)
    sd = np.array([np.nan] * 19 + [c[i - 19:i + 1].std() for i in range(19, n)]); ma = np.array([np.nan] * 19 + [c[i - 19:i + 1].mean() for i in range(19, n)]); same("BB upper", I["bb"], ma + 2 * sd)
    # the strategy, trade by trade, written again from its description
    T = []; free = 0; cnt = {}; m0 = d["t"]; f = lambda x: (x + 330) % 1440
    for i in range(12, n - 1):
        if i < free or day[i + 1] != day[i]: continue
        for side in (1, -1):
            if not (D[i - 1] == side and D[i - 2] == -side): continue
            mid = (h[i - 1] + l[i - 1]) / 2
            if (side > 0 and not l[i] > mid) or (side < 0 and not h[i] < mid): continue
            # a new setup only: not already true one candle earlier (cannot be, a flip lasts one candle)
            te = B["t"][i + 1]; k = B["a"][i + 1]
            if not 560 <= f(m0[k]) <= 885 or cnt.get(day[i], 0) >= 3: continue
            en = d["o"][k]; sl, tg = en * (1 - side * .004), en * (1 + side * .008); j = k
            while True:
                if (m0[j] + 330) // 1440 != day[i]: j -= 1; xp, why = d["c"][j], "Day end"; break
                if f(m0[j]) >= 915 and j > k: xp, why = d["o"][j], "Time"; break
                H, Lo, Op = d["h"][j], d["l"][j], d["o"][j]
                if (Lo <= sl) if side > 0 else (H >= sl): xp, why = (sl if j == k else min(Op, sl) if side > 0 else max(Op, sl)), "Stop-loss"; break
                if (H >= tg) if side > 0 else (Lo <= tg): xp, why = (tg if j == k else max(Op, tg) if side > 0 else min(Op, tg)), "Target"; break
                j += 1
                if j >= len(m0): j -= 1; xp, why = d["c"][j], "Data end"; break
            qty = int(100000 // en); buy, sell = (en, xp) if side > 0 else (xp, en); buy, sell = buy * qty, sell * qty; br = min(20, buy * .0003) + min(20, sell * .0003); ex = (buy + sell) * .0000307; se = (buy + sell) * 1e-6
            T.append([int(m0[k]), int(m0[j]), side, en, xp, why, qty, sell - buy - (br + sell * .00025 + ex + se + buy * .00003 + .18 * (br + ex + se))]); cnt[day[i]] = cnt.get(day[i], 0) + 1; free = int(np.searchsorted(B["b"], j)); break
    J = out[s]["t"]; eq = len(T) == len(J) and all(x[:3] == y[:3] and x[5:7] == y[5:7] and abs(x[3] - y[3]) < 1e-6 and abs(x[4] - y[4]) < 1e-6 and abs(x[7] - y[7]) < .01 for x, y in zip(T, J)); bad += not eq; print(f"  trades   {'same' if eq else 'DIFFERENT'}: {len(T)} in Python, {len(J)} in the page, net {sum(x[7] for x in T):.2f} / {sum(x[7] for x in J):.2f}")
    if not eq:
        for x, y in zip(T, J):
            if x[:3] != y[:3] or x[5] != y[5] or abs(x[7] - y[7]) > .01: print("   ", x, "\n   ", y); break
print("ALL SAME" if not bad else f"{bad} DIFFERENCES"); sys.exit(bool(bad))
