"""Datos de mercado para la web de Gestión de Inversiones (gestion/).

Escribe data/gestion/mercado.json con, para cada ticker (en dólares, cotización de EE.UU.):
  - precio de cierre, variación del día, fecha
  - media de 200 ruedas y distancia % del precio a esa media (dato de referencia, nunca gatillo)
  - máximo y mínimo de 52 semanas
  - para los activos que NO están en la Cartera: P/E LTM, P/E NTM y EV/EBITDA de Yahoo y próxima fecha de balance
    (los de la Cartera se toman de data/cartera/datos.json, que ya tiene el control con TIKR).

Tickers: los de data/cartera/activos.json (acción de EE.UU., ADR o subyacente del CEDEAR) más los de
data/gestion/tickers.json (lista de seguimiento). No maneja cantidades ni datos cifrados.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
ACTIVOS = ROOT / "data" / "cartera" / "activos.json"
TICKERS = ROOT / "data" / "gestion" / "tickers.json"
OUT = ROOT / "data" / "gestion" / "mercado.json"
TZ = dt.timezone(dt.timedelta(hours=-3))


def yahoo(t: str) -> str:
    """Ticker de la web → símbolo de Yahoo."""
    return t.replace(".", "-") if t.count(".") == 1 and not t.endswith(".BA") and not t.endswith(".TO") else t


def num(x, n=2):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return round(x, n) if math.isfinite(x) else None


def main():
    import yfinance as yf

    act = json.loads(ACTIVOS.read_text(encoding="utf-8"))
    cartera = set()
    for a in act["activos"]:
        if a["tipo"] in ("Acción argentina", "Acción EEUU", "CEDEAR"):
            f = "SPY" if a.get("indice") else a.get("fund")
            if f:
                cartera.add(f.replace("-", "."))
    extra = set()
    if TICKERS.exists():
        extra = {t.strip().upper() for t in json.loads(TICKERS.read_text(encoding="utf-8")).get("tickers", []) if t.strip()}
    todos = sorted(cartera | extra)
    sym = {t: yahoo(t) for t in todos}
    out = {"actualizado": dt.datetime.now(TZ).strftime("%Y-%m-%dT%H:%M-03:00"), "fuente": "Yahoo Finance", "tickers": {}, "avisos": []}

    inicio = (dt.date.today() - dt.timedelta(days=430)).isoformat()
    df = yf.download(sorted(set(sym.values())), start=inicio, interval="1d", auto_adjust=False, progress=False, threads=True, group_by="column")
    cl = df["Close"]
    for t in todos:
        s = sym[t]
        if s not in cl:
            out["avisos"].append(f"{t}: sin historia en Yahoo ({s})")
            continue
        serie = cl[s].dropna()
        if len(serie) < 2:
            out["avisos"].append(f"{t}: historia insuficiente")
            continue
        p = float(serie.iloc[-1])
        r = {"precio": num(p), "fecha": serie.index[-1].date().isoformat(), "var_dia": num((p / float(serie.iloc[-2]) - 1) * 100)}
        if len(serie) >= 200:
            ma = float(serie.iloc[-200:].mean())
            r["ma200"] = num(ma)
            r["dist_ma200"] = num((p / ma - 1) * 100, 1)
        u = serie.iloc[-252:]
        r["max52"], r["min52"] = num(u.max()), num(u.min())
        out["tickers"][t] = r

    # Ratios de Yahoo solo para los que no están en la Cartera
    for t in sorted(extra - cartera):
        if t not in out["tickers"]:
            continue
        try:
            info = yf.Ticker(sym[t]).info or {}
        except Exception as e:  # noqa: BLE001
            out["avisos"].append(f"{t}: ratios no disponibles ({e})")
            continue
        r = out["tickers"][t]
        r["pe_ltm"] = num(info.get("trailingPE"))
        r["pe_ntm"] = num(info.get("forwardPE"))
        r["ev_ebitda"] = num(info.get("enterpriseToEbitda"))
        r["pvl"] = num(info.get("priceToBook"))
        r["nombre"] = info.get("shortName") or info.get("longName")
        r["moneda"] = info.get("currency")
        ts = info.get("earningsTimestamp") or info.get("earningsTimestampStart")
        if ts:
            r["prox_balance"] = dt.datetime.fromtimestamp(int(ts), TZ).date().isoformat()
        r["ratios_fuente"] = "Yahoo"

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"mercado.json: {len(out['tickers'])} tickers, {len(out['avisos'])} avisos")


if __name__ == "__main__":
    main()
