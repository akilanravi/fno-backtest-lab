"""Runs the real downloader against a small imitation of Dhan (same answers, same limits, some refusals), then checks files, real-premium trades and resuming.
python tests/check_download.py   (needs numpy, requests, node)"""
import json, math, os, subprocess, sys, tempfile, threading, time
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import numpy as np
R = Path(__file__).resolve().parent.parent; sys.path.insert(0, str(R / "downloader")); import codec
IST = timezone(timedelta(hours=5, minutes=30)); END = date.today(); LOG = []; N = [0]; DEAD = [False]
def spot(base, t): return base * (1 + .01 * math.sin(t / 700) + .004 * math.sin(t / 37))                       # smooth and known in advance
def minutes(a, b):
    d = a
    while d <= b:
        if d.weekday() < 5:
            z = int(datetime(d.year, d.month, d.day, 9, 15, tzinfo=IST).timestamp()); yield from range(z, z + 375 * 60, 60)
        d += timedelta(days=1)
BASE = {"13": (25000, 50), "2885": (1400, 10), "29": (40000, 100)}
def premium(S, K, cp): return max(0, cp * (S - K)) + 60 * S / 25000 * math.exp(-((S - K) / (S * .01)) ** 2)
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body): b = body if isinstance(body, bytes) else json.dumps(body).encode(); self.send_response(code); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        x = (END + timedelta(days=12)).isoformat(); rows = ["SEM_EXM_EXCH_ID,SEM_SMST_SECURITY_ID,SEM_INSTRUMENT_NAME,SEM_TRADING_SYMBOL,SEM_LOT_UNITS,SEM_CUSTOM_SYMBOL,SEM_EXPIRY_DATE,SEM_SERIES,SM_SYMBOL_NAME", "NSE,13,INDEX,NIFTY,1,Nifty 50,,,NIFTY", "NSE,29,INDEX,NIFTY IT,1,Nifty IT,,,NIFTY IT", "NSE,2885,EQUITY,RELIANCE,1,Reliance,,EQ,RELIANCE", f"NSE,1,OPTIDX,NIFTY-Jan2027-25000-CE,65,,{x} 14:30:00,,NIFTY", f"NSE,2,OPTSTK,RELIANCE-Jan2027-1400-CE,500,,{x} 14:30:00,,RELIANCE", f"BSE,3,OPTSTK,RELIANCE-Jan2027-1400-CE,77,,{(END + timedelta(days=5)).isoformat()} 14:30:00,,RELIANCE"]; self.send(200, "\n".join(rows).encode())
    def do_POST(self):
        q = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); N[0] += 1; LOG.append((self.path, q))
        if DEAD[0]: return self.send(401, {"errorCode": "DH-901", "errorMessage": "Invalid token"})
        if N[0] % 17 == 0: return self.send(429, {"errorCode": "DH-904", "errorMessage": "Too many requests"})
        if N[0] % 23 == 0: return self.send(500, {})
        if str(q["securityId"]) not in BASE: return self.send(400, {"errorCode": "DH-907", "errorMessage": "no data"})
        a, b = (date.fromisoformat(q[k][:10]) for k in ("fromDate", "toDate")); b = min(b, END)
        if self.path.endswith("intraday"):
            if (b - a).days > 90: return self.send(400, {"errorCode": "DH-905", "errorMessage": "range too long"})
            T = list(minutes(a, b)); B = BASE[q["securityId"]][0]; c = [round(spot(B, t / 60), 2) for t in T]; o = [c[0]] + c[:-1] if c else []
            return self.send(200, dict(timestamp=T, open=o, high=[max(x, y) + 1 for x, y in zip(o, c)], low=[min(x, y) - 1 for x, y in zip(o, c)], close=c, volume=[100] * len(T)))
        if (b - a).days > 1: return self.send(400, {"errorCode": "DH-905", "errorMessage": "Invalid date range"})
        B, st = BASE[str(q["securityId"])]; n = int(q["strike"][3:] or 0); cp = 1 if q["drvOptionType"] == "CALL" else -1; side = "ce" if cp > 0 else "pe"; T = list(minutes(a, b)); S = [spot(B, t / 60) for t in T]; K = [round(x / st) * st + n * st for x in S]; c = [round(premium(x, k, cp), 2) for x, k in zip(S, K)]
        self.send(200, {"data": {side: dict(timestamp=T, open=c, high=[x + .5 for x in c], low=[max(.05, x - .5) for x in c], close=c, volume=[10] * len(T), oi=[1000] * len(T), iv=[12.5] * len(T), strike=K)}})
srv = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start(); U = f"http://127.0.0.1:{srv.server_port}/"
tmp = Path(tempfile.mkdtemp()); cfg = R / "downloader/config.json"
def go(*x):
    t = time.time(); N0 = N[0]; r = subprocess.run([sys.executable, str(R / "downloader/_t.py"), "--data", str(tmp), "--force", *x], capture_output=True, text=True, env={**os.environ, "DHAN_API": U, "DHAN_MASTER": U + "m.csv", "DHAN_ACCESS_TOKEN": "test", "DHAN_CLIENT_ID": "1", "DHAN_PAUSE": ".2", "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1"}); print("\n".join(r.stdout.splitlines()[-7:]), r.stderr[-800:]); print("requests", N[0] - N0, f"{time.time() - t:.0f}s"); return r
(R / "downloader/_t.py").write_text("import download as D\nD.CFG.update(days_back=28, requests_per_second=400, index_steps=3)\nD.main()\n")
try:
    DEAD[0] = True; r = go(); assert r.returncode == 1 and "token" in r.stdout.lower(), "a dead token must be reported"; DEAD[0] = False
    r = go(); assert r.returncode == 0, "run failed"
    m = json.loads((tmp / "manifest.json").read_text()); print([(s["s"], s["type"], s["base"], s["lot"], s["days"], (s.get("opt") or {}).get("days"), len((s.get("opt") or {}).get("series", []))) for s in m["symbols"]])
    by = {s["s"]: s for s in m["symbols"]}; assert by["RELIANCE"]["lot"] == 500 and not any(x == (END + timedelta(days=5)).isoformat() for x in m["expiry"]["MONTH"]), "BSE stock options must be ignored"; assert by["NIFTY"]["lot"] == 65 and len(by["NIFTY"]["opt"]["series"]) == 14 and len(by["RELIANCE"]["opt"]["series"]) == 6 and by["NIFTYIT"]["type"] == "sector"
    _, c = codec.load_candles(tmp / "c/NIFTY.bin"); want = [t // 60 for t in minutes(datetime.fromtimestamp(c["t"][0] * 60, IST).date(), datetime.fromtimestamp(c["t"][-1] * 60, IST).date())]; assert list(c["t"]) == want, "missing candles"; assert by["NIFTY"]["opt"]["days"] == by["NIFTY"]["days"], "missing option days"
    first = N[0]; r = go(); assert N[0] - first < 30, "a second run must only ask for what is missing"
    js = r"""
globalThis.self=globalThis;const R=process.argv[1],D=process.argv[2]+'/',fs=require('fs');for(const f of['core','engine','formula','text','data'])require(R+'/site/js/'+f+'.js');globalThis.fetch=async u=>{const b=fs.readFileSync(decodeURIComponent(u.split('?')[0]));return{ok:true,arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.length)}};
(async()=>{const S=new FX.Store(D,JSON.parse(fs.readFileSync(D+'manifest.json')));for(const sym of['NIFTY','RELIANCE']){const s=FX.readPrompt('CE: cross_up(ema(9), ema(21))\nPE: opposite\nTIMEFRAME: 3m\nSTOPLOSS: 0.3%\nTARGET: 0.6%\nTRADE: option ATM\nLOTS: 1',[sym],{}).s;const r=FX.run(await S.ctx(sym,s),sym,s);const o=FX.readPrompt('CE: cross_up(opt().str, 50)\nCE: atm_iv > 5\nPE: none\nTIMEFRAME: 5m\nSTOPLOSS: 1%\nTARGET: 1%',[sym],{}).s;const q=FX.run(await S.ctx(sym,o),sym,o);console.log(JSON.stringify({sym,err:r.error||q.error,sk:r.skipped,T:r.trades}))}})()"""
    out = subprocess.run(["node", "-e", js, str(R), str(tmp)], capture_output=True, text=True); print(out.stderr[-500:]); worst = 0
    for line in out.stdout.splitlines():
        x = json.loads(line); assert not x.get("err"), x["err"]; B, st = BASE["13" if x["sym"] == "NIFTY" else "2885"]; est = sum(bool(t["est"]) for t in x["T"])
        for t in x["T"]:
            f = lambda m: premium(spot(B, m), t["K"], t["q"]); worst = max(worst, abs(f(t["te"]) - t["P0"]), 0 if t["est"] else min(abs(f(t["tx"] - k) - t["P1"]) for k in range(11)))
            b, s = t["P0"] * t["Q"], t["P1"] * t["Q"]; fee = 40 + s * .0015 + (b + s) * .0003553 + (b + s) * 1e-6 + b * 3e-5; fee += .18 * (40 + (b + s) * .0003553 + (b + s) * 1e-6); assert abs(s - b - fee - t["net"]) < .01, "money is wrong"; assert round(spot(B, t["te"]) / st) * st == t["K"], "not the ATM strike"
        print(x["sym"], len(x["T"]), "option trades,", est, "with an estimated exit, not taken", x["sk"])
    print(f"largest difference between the page's premium and the true premium: {worst:.3f}"); assert worst < .02; print("DOWNLOAD AND REAL PREMIUM CHECK: OK")
finally:
    (R / "downloader/_t.py").unlink()
