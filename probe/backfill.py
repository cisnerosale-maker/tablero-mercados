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

# Fuentes alternativas para la historia del S&P Merval
for u in ["https://stooq.com/q/d/l/?s=^mrv&i=d", "https://stooq.com/q/d/l/?s=^merv&i=d", "https://stooq.pl/q/d/l/?s=^mrv&i=d"]:
    try:
        r = requests.get(u, headers={"User-Agent": "Mozilla/5.0 (Tablero de Mercados)"}, timeout=60)
        print("STOOQ", u, r.status_code, len(r.text), r.text[:200].replace("\n", " | "), "...", r.text[-200:].replace("\n", " | "))
        filas = list(csv.DictReader(io.StringIO(r.text)))
        c = {f["Date"]: round(float(f["Close"]), 2) for f in filas if f.get("Date", "") >= "2024-09-01" and f.get("Close")}
        if len(c) > len(out):
            out = c
    except Exception as e:
        print("STOOQ", u, "error", e)
if len(out) > 100:
    json.dump({"_nota": "Cierres del S&P Merval hasta el 16/10/2026, último día del índice. Carga única: base del empalme con el MSCI Merval.",
               "cierres": {d: v for d, v in sorted(out.items()) if d <= "2026-10-16"}}, open("data/paises/merval_sp.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print("guardado", len(out))
