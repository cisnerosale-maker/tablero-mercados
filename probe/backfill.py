"""Carga única: cierres del S&P Merval hasta el 16/10/2026 (Yahoo ya no los devuelve con period=...)."""
import json, csv, io, requests
import yfinance as yf

out = {}
for intento in [dict(start="2024-09-01", end="2026-10-18"), dict(period="5y"), dict(period="max")]:
    try:
        h = yf.Ticker("^MERV").history(**intento, auto_adjust=False)
        c = {i.strftime("%Y-%m-%d"): round(float(v), 2) for i, v in h["Close"].dropna().items() if i.weekday() < 5}
        print("intento", intento, len(c), (min(c), max(c)) if c else None)
        if len(c) > len(out):
            out = c
    except Exception as e:
        print("intento", intento, "error", e)
desde = "2024-09-01"
out = {d: v for d, v in sorted(out.items()) if d >= desde}
if len(out) > 100:
    json.dump({"_nota": "Cierres del S&P Merval (Yahoo ^MERV) hasta el 16/10/2026, último día del índice. Carga única: base del empalme con el MSCI Merval.",
               "cierres": out}, open("data/paises/merval_sp.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print("guardado", len(out))

# Tasas de interés del FMI para Uruguay (para encontrar la tasa de política)
r = requests.get("https://api.imf.org/external/sdmx/2.1/data/IMF.STA,MFS_IR/URY..M?startPeriod=2026-01",
                 headers={"User-Agent": "Mozilla/5.0 (Tablero de Mercados)", "Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}, timeout=120)
rows = list(csv.DictReader(io.StringIO(r.text)))
ult = {}
for x in rows:
    ult[x["INDICATOR"]] = (x["TIME_PERIOD"], x["OBS_VALUE"], (x.get("SERIES_NAME") or "")[:120])
for k, v in sorted(ult.items()):
    print("MFS_IR URY", k, v)
