"""Shows what Dhan's option feed accepts today: a few requests with their answers. No orders, no secrets printed."""
import os
import time
from datetime import date, timedelta

import requests

H = {"access-token": os.environ["DHAN_ACCESS_TOKEN"].strip(), "client-id": os.environ["DHAN_CLIENT_ID"].strip(), "Content-Type": "application/json"}
F = ["open", "high", "low", "close", "iv", "volume", "strike", "oi"]
ONE = timedelta(days=1)


def ask(name, **k):
    b = dict(exchangeSegment="NSE_FNO", interval="1", securityId=13, instrument="OPTIDX", expiryFlag="WEEK", expiryCode=1, strike="ATM", drvOptionType="CALL", requiredData=F)
    b.update(k)
    time.sleep(1)
    r = requests.post("https://api.dhan.co/v2/charts/rollingoption", json=b, headers=H, timeout=90)
    t = []
    if r.status_code == 200:
        d = (r.json().get("data") or {}); t = ((d.get("ce") or d.get("pe") or {}).get("timestamp")) or []
    days = sorted({str(date.fromtimestamp(x + 19800 - time.localtime(x).tm_gmtoff)) for x in t})
    print(f"{name:34} {b['fromDate']} {b['toDate']} HTTP {r.status_code} rows {len(t)} days {days[:3]}{'...' if len(days) > 3 else ''} {'' if r.ok else r.text[:160]}", flush=True)


for a, b in (("2026-12-28", "2026-12-29"), ("2026-12-01", "2026-12-02"), ("2026-12-01", "2026-12-01"), ("2026-12-03", "2026-12-04"), ("2026-12-15", "2026-12-16"), ("2026-12-30", "2026-12-31"), ("2026-12-31", "2026-12-31"), ("2026-11-10", "2026-11-11"), ("2026-06-10", "2026-06-11"), ("2026-02-10", "2026-02-11"), ("2026-12-01", "2026-12-03"), ("2026-12-01", "2026-12-28")): ask("NIFTY week ATM", fromDate=a, toDate=b)
for s in ("ATM+3", "ATM+4", "ATM+5", "ATM-5", "ATM+10"): ask(f"NIFTY week {s}", fromDate="2026-12-15", toDate="2026-12-16", strike=s)
for iv in ("5", "15"): ask(f"NIFTY {iv}-minute", fromDate="2026-12-15", toDate="2026-12-16", interval=iv); ask(f"NIFTY {iv}-minute long", fromDate="2026-12-01", toDate="2026-12-28", interval=iv)
for n, k in (("BANKNIFTY month", dict(securityId=25, expiryFlag="MONTH")), ("SENSEX week", dict(securityId=51, exchangeSegment="BSE_FNO")), ("RELIANCE month", dict(securityId=2885, instrument="OPTSTK", expiryFlag="MONTH"))):
    for a, b in (("2026-12-15", "2026-12-16"), ("2026-12-28", "2026-12-29"), ("2026-07-14", "2026-07-15")): ask(n, fromDate=a, toDate=b, **k)
ask("RELIANCE month +1", fromDate="2026-12-15", toDate="2026-12-16", securityId=2885, instrument="OPTSTK", expiryFlag="MONTH", strike="ATM+1")
