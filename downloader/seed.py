"""One-time: turns the 5-minute parquet files of FNO-DUAL-STRATEGY-WEB into the page's format, so the page has real candles before the first Dhan download.
python seed.py <folder with symbol_files.json and cache_5m> <output folder>"""
import json
import sys
from pathlib import Path

import pandas as pd

import codec
import download as D

src, out = Path(sys.argv[1]), Path(sys.argv[2])
for name, stem in json.loads((src / "symbol_files.json").read_text()).items():
    f = pd.read_parquet(src / "cache_5m" / f"{stem}_5m.parquet").drop_duplicates("datetime").sort_values("datetime")
    t = (f.datetime.dt.tz_convert("UTC") - pd.Timestamp(0, tz="UTC")) // pd.Timedelta(minutes=1)
    d = {"t": t.to_numpy(), **{k: f[c].to_numpy() for k, c in dict(o="open", h="high", l="low", c="close", v="volume").items()}}
    m = (d["t"] + 330) % 1440
    d = {k: v[(m >= 555) & (m < 930)] for k, v in d.items()}
    codec.save_candles(out / "c" / f"{name}.bin", d, base=5)
D.averages(out)
m = D.manifest(out, {}, {})
print(len(m["symbols"]), "symbols", m["size_mb"], "MB", {k: v[:3] + v[-4:] for k, v in m["expiry"].items()})
