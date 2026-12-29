#!/usr/bin/env python3
"""
Actualizador del Tablero de Mercados.

Junta cotizaciones de fuentes públicas y escribe data/data.json, que lee la página.
Cada indicador se procesa por separado: si una fuente falla, se conserva el último
dato bueno (marcado como "desactualizado") y el resto sigue funcionando.

Fuentes:
  - Yahoo Finance (vía yfinance): metales, energía, granos de Chicago, índices, monedas.
  - dolarapi.com: dólar oficial, MEP, CCL y mayorista al momento.
  - argentinadatos.com: historia de dólares, riesgo país, plazos fijos, inflación.
  - Bolsa de Comercio de Rosario (Cámara Arbitral): precios de pizarra.
  - Banco Central de la República Dominicana: EMBI de Brasil y Chile (JP Morgan).
  - Banco Central de Brasil (Selic) y Banco Central de Chile vía mindicador.cl (TPM).
  - data/manual.json: respaldo manual para riesgo Brasil y Chile y Selic (solo si falla la fuente).
"""
from __future__ import annotations

import datetime as dt
import json
import math
import pathlib
import re
import statistics
import time
import traceback

import requests

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
OUT_FILE = DATA_DIR / "data.json"
HIST_FILE = DATA_DIR / "historial.json"
MANUAL_FILE = DATA_DIR / "manual.json"

TZ_AR = dt.timezone(dt.timedelta(hours=-3))
HEADERS = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)"}

# Factores para pasar granos de Chicago (centavos de dólar por bushel) a US$ por tonelada.
BUSHEL_TO_TN = {"soja": 36.7437, "trigo": 36.7437, "maiz": 39.3680}

# Posibles códigos del índice IPSA en Yahoo (cambió de administrador a MSCI en octubre de 2026).
IPSA_CODIGOS = ["^IPSA", "^SPIPSA", "^SPIPSA.SN", "^MSCIIPSA", "IPSA.SN"]

# id: (ticker de Yahoo, nombre, unidad, decimales, factor de conversión)
YAHOO = {
    "cobre": ("HG=F", "Cobre", "US$/lb", 3, 1.0),
    "oro": ("GC=F", "Oro", "US$/oz", 1, 1.0),
    "plata": ("SI=F", "Plata", "US$/oz", 2, 1.0),
    "brent": ("BZ=F", "Petróleo Brent", "US$/barril", 2, 1.0),
    "wti": ("CL=F", "Petróleo WTI", "US$/barril", 2, 1.0),
    "soja": ("ZS=F", "Soja (Chicago)", "US$/tn", 1, BUSHEL_TO_TN["soja"] / 100),
    "maiz": ("ZC=F", "Maíz (Chicago)", "US$/tn", 1, BUSHEL_TO_TN["maiz"] / 100),
    "trigo": ("ZW=F", "Trigo (Chicago)", "US$/tn", 1, BUSHEL_TO_TN["trigo"] / 100),
    "spx": ("^GSPC", "S&P 500", "puntos", 2, 1.0),
    "nasdaq": ("^IXIC", "Nasdaq Composite", "puntos", 2, 1.0),
    "dji": ("^DJI", "Dow Jones", "puntos", 2, 1.0),
    "merval": ("^MERV", "Merval (histórico S&P)", "puntos", 0, 1.0),
    "bovespa": ("^BVSP", "Ibovespa", "puntos", 0, 1.0),
    "ipsa": ("ECH", "Chile: ETF ECH (en US$)", "US$", 2, 1.0),
    "vix": ("^VIX", "VIX", "puntos", 2, 1.0),
    "dxy": ("DX-Y.NYB", "Índice dólar (DXY)", "puntos", 2, 1.0),
    "ust10": ("^TNX", "Bono EE.UU. 10 años", "% anual", 2, 1.0),
    "usdbrl": ("BRL=X", "Real brasileño", "R$ por US$", 4, 1.0),
    "usdclp": ("CLP=X", "Peso chileno", "CLP por US$", 2, 1.0),
    "eurusd": ("EURUSD=X", "Euro", "US$ por €", 4, 1.0),
}


# ----------------------------------------------------------------- utilidades
def now_ar() -> dt.datetime:
    return dt.datetime.now(TZ_AR)


def get_json(url: str, timeout: int = 25):
    r = requests.get(url, headers=HEADERS, timeout=timeout)
    r.raise_for_status()
    return r.json()


def load_json(path: pathlib.Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def clean(x):
    """Número float válido o None."""
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def series_stats(points: list[tuple[str, float]], decimals: int = 2) -> dict:
    """
    points: lista de (fecha 'YYYY-MM-DD', valor) ordenada por fecha.
    Devuelve último valor, variación diaria, medias móviles de 50 y 200 ruedas,
    promedio del año en curso, máximo y mínimo de 52 semanas y una serie corta para el gráfico.
    """
    pts = [(d, clean(v)) for d, v in points]
    pts = [(d, v) for d, v in pts if v is not None]
    if not pts:
        return {}
    vals = [v for _, v in pts]
    last_d, last = pts[-1]
    prev = vals[-2] if len(vals) >= 2 else None
    year = last_d[:4]
    ytd = [v for d, v in pts if d[:4] == year]
    last_year = vals[-252:]

    def rnd(x):
        return None if x is None else round(x, decimals)

    return {
        "valor": rnd(last),
        "anterior": rnd(prev),
        "var_pct": round((last / prev - 1) * 100, 2) if prev else None,
        "mm50": rnd(statistics.fmean(vals[-50:])) if len(vals) >= 50 else None,
        "mm200": rnd(statistics.fmean(vals[-200:])) if len(vals) >= 200 else None,
        "prom_anio": rnd(statistics.fmean(ytd)) if ytd else None,
        "max52": rnd(max(last_year)),
        "min52": rnd(min(last_year)),
        "fecha": last_d,
        "serie": [rnd(v) for v in vals[-120:]],
    }


def item(nombre: str, unidad: str, fuente: str, **extra) -> dict:
    return {"nombre": nombre, "unidad": unidad, "fuente": fuente, **extra}


# ----------------------------------------------------------------- Yahoo Finance
def fetch_yahoo(items: dict, errors: list, previous: dict | None = None):
    import yfinance as yf
    from yahoo_guard import Guardia

    guardia = Guardia(DATA_DIR / "yahoo_ultimos.json")
    # Primera vez: la guardia arranca con la última rueda que ya se mostraba en la página.
    for key, it in (previous or {}).items():
        if key in YAHOO and key not in guardia.datos and it.get("fecha") and it.get("valor") is not None:
            guardia.datos[key] = [[it["fecha"], it["valor"]]]

    tickers = [t for t, *_ in YAHOO.values()] + IPSA_CODIGOS
    df = None
    for attempt in range(3):
        try:
            df = yf.download(
                tickers, period="14mo", interval="1d", group_by="ticker",
                auto_adjust=False, progress=False, threads=False,
            )
            if df is not None and not df.empty:
                break
        except Exception as e:  # rate limit u otro error transitorio
            errors.append(f"Yahoo intento {attempt + 1}: {e}")
        time.sleep(10 * (attempt + 1))
    if df is None or df.empty:
        errors.append("Yahoo Finance no respondió; se conservan los últimos datos.")
        return {}

    raw = {}
    for key, (ticker, nombre, unidad, dec, factor) in YAHOO.items():
        try:
            close = df[ticker]["Close"].dropna()
            # Se descartan las velas de sábado y domingo: futuros y monedas abren el domingo a la
            # noche y esa "vela" falsea la variación del lunes.
            pts = [(idx.strftime("%Y-%m-%d"), float(v) * factor) for idx, v in close.items() if idx.weekday() < 5]
            if not pts:
                raise ValueError("sin datos")
            pts = guardia.completar(key, pts)  # si Yahoo no trajo la última rueda, se repone la guardada
            raw[key] = pts
            st = series_stats(pts, dec)
            it = item(nombre, unidad, "Yahoo Finance (demora ~15 min)", **st)
            if key in BUSHEL_TO_TN:
                it["chicago_cents_bu"] = round(pts[-1][1] / factor, 2)
            items[key] = it
        except Exception as e:
            errors.append(f"{nombre} ({ticker}): {e}")
    # IPSA: si algún código trae datos recientes y en rango, reemplaza al ETF
    hoy = now_ar().date()
    for t in IPSA_CODIGOS:
        try:
            close = df[t]["Close"].dropna()
            pts = [(i.strftime("%Y-%m-%d"), float(v)) for i, v in close.items() if i.weekday() < 5]
            if not pts or not (3000 <= pts[-1][1] <= 30000):
                continue
            if (hoy - dt.date.fromisoformat(pts[-1][0])).days > 6:
                continue
            raw["ipsa"] = pts
            items["ipsa"] = item("IPSA (Chile)", "puntos", f"Yahoo Finance ({t})", **series_stats(pts, 2))
            break
        except Exception:
            continue
    else:
        errors.append("IPSA: Yahoo no tiene el índice actualizado con ningún código conocido; se muestra el ETF ECH (en US$)")
    guardia.guardar()
    if guardia.aviso():
        errors.append(guardia.aviso())
    return raw


# ----------------------------------------------------------------- Dólares (Argentina)
def dia_habil_anterior(fecha: str) -> str:
    d = dt.date.fromisoformat(fecha) - dt.timedelta(days=1)
    while d.weekday() >= 5:
        d -= dt.timedelta(days=1)
    return d.isoformat()


CASAS = {
    "oficial": ("oficial", "Dólar oficial (BNA)"),
    "mep": ("bolsa", "Dólar MEP"),
    "ccl": ("contadoconliqui", "Dólar CCL"),
    "mayorista": ("mayorista", "Dólar mayorista"),
}


def mep_es_valido(mep, ccl) -> bool:
    """
    Control del MEP: en la práctica el MEP cotiza por debajo del CCL (en el último año, entre 1% y 6%
    abajo; nunca arriba). Un MEP más de 2% por encima del CCL de la misma fecha es un error de la fuente
    (pasó del 24 al 27/12/2026: dolarapi informó $1.928,8 con el CCL en $1.751) y no se usa.
    """
    if not mep:
        return False
    if not ccl:
        return True
    return mep <= ccl * 1.02


def fetch_dolares(items: dict, errors: list) -> dict:
    """Devuelve {casa: {fecha: venta}} para usar en otros cálculos."""
    hist_by_casa: dict[str, dict[str, float]] = {}
    actual = {}
    try:
        for d in get_json("https://dolarapi.com/v1/dolares"):
            actual[d.get("casa")] = d
    except Exception as e:
        errors.append(f"dolarapi: {e}")

    # Primera pasada: historia (argentinadatos) + valor del momento (dolarapi) de cada dólar.
    for key, (casa, nombre) in CASAS.items():
        try:
            hist = get_json(f"https://api.argentinadatos.com/v1/cotizaciones/dolares/{casa}")
            by_date = {}
            for h in hist[-420:]:
                v = clean(h.get("venta"))
                if v:
                    # argentinadatos guarda en cada fecha el valor que había a la mañana de ese día,
                    # o sea el cierre del día hábil anterior. Se lo corre a la fecha que corresponde.
                    by_date[dia_habil_anterior(h["fecha"][:10])] = v
            cur = actual.get(casa)
            # El valor del momento se agrega como dato de hoy solo con el mercado abierto (día hábil,
            # desde las 10:30). Antes de eso dolarapi repite el cierre de ayer y la variación daría 0%.
            # Con el mercado cerrado, ese valor es el cierre del último día hábil y se guarda con esa fecha.
            ahora = now_ar()
            if cur and clean(cur.get("venta")):
                if ahora.weekday() < 5 and ahora.strftime("%H:%M") >= "10:30":
                    by_date[ahora.strftime("%Y-%m-%d")] = float(cur["venta"])
                else:
                    d = ahora.date() - dt.timedelta(days=1)
                    while d.weekday() >= 5:
                        d -= dt.timedelta(days=1)
                    by_date[d.strftime("%Y-%m-%d")] = float(cur["venta"])
            hist_by_casa[key] = by_date
        except Exception as e:
            errors.append(f"{nombre}: {e}")

    # Control del MEP contra el CCL de la misma fecha: los valores imposibles se descartan.
    mep_h, ccl_h = hist_by_casa.get("mep"), hist_by_casa.get("ccl") or {}
    if mep_h:
        malos = [d for d, v in mep_h.items() if not mep_es_valido(v, ccl_h.get(d))]
        for d in malos:
            del mep_h[d]
        if malos:
            errors.append(f"Dólar MEP: se descartó el dato de {', '.join(f'{d[8:10]}/{d[5:7]}' for d in sorted(malos))} "
                          "porque la fuente lo informó más de 2% por encima del CCL (error de la fuente)")

    # Segunda pasada: arma los indicadores.
    for key, (casa, nombre) in CASAS.items():
        by_date = hist_by_casa.get(key)
        if not by_date:
            continue
        try:
            cur = actual.get(casa)
            pts = sorted(by_date.items())
            st = series_stats(pts, 2)
            it = item(nombre, "$ por US$", "dolarapi.com / argentinadatos.com", **st)
            ccl_cur = clean((actual.get("contadoconliqui") or {}).get("venta"))
            if cur and not (key == "mep" and not mep_es_valido(clean(cur.get("venta")), ccl_cur)):
                it["compra"] = clean(cur.get("compra"))
                it["actualizado"] = cur.get("fechaActualizacion")
            items[key] = it
        except Exception as e:
            errors.append(f"{nombre}: {e}")

    # Brecha CCL vs oficial
    try:
        o, c = items["oficial"]["valor"], items["ccl"]["valor"]
        common = sorted(set(hist_by_casa["oficial"]) & set(hist_by_casa["ccl"]))
        pts = [(d, (hist_by_casa["ccl"][d] / hist_by_casa["oficial"][d] - 1) * 100) for d in common]
        st = series_stats(pts, 1)
        st["valor"] = round((c / o - 1) * 100, 1)
        items["brecha"] = item("Brecha CCL / oficial", "%", "Cálculo propio", **st)
    except Exception as e:
        errors.append(f"Brecha: {e}")
    return hist_by_casa


def marcar_cambio_contrato(items: dict, raw: dict):
    """
    Cuando Yahoo pasa al contrato siguiente de un futuro, la variación del día compara dos contratos
    distintos. Se detecta por un salto brusco en la diferencia Brent - WTI y se oculta esa variación.
    """
    b, w = dict(raw.get("brent", [])), dict(raw.get("wti", []))
    fechas = sorted(set(b) & set(w))
    if len(fechas) < 2:
        return
    f1, f0 = fechas[-1], fechas[-2]
    salto = (b[f1] - w[f1]) - (b[f0] - w[f0])
    if abs(salto) > 3:
        sosp = "brent" if abs(b[f1] / b[f0] - 1) > abs(w[f1] / w[f0] - 1) else "wti"
        if sosp in items:
            items[sosp]["var_pct"] = None
            items[sosp]["nota"] = "Hoy cambió el contrato de futuros de referencia: la variación del día no es comparable."


def fetch_monedas_oficiales(items: dict, errors: list):
    """
    Reemplaza las monedas de Yahoo por cotizaciones oficiales, una por día:
      - Real: dólar PTAX del Banco Central de Brasil.
      - Peso chileno: dólar observado del Banco Central de Chile (vía mindicador.cl).
      - Euro: tipo de referencia del Banco Central Europeo (vía frankfurter).
    Si alguna falla, queda la de Yahoo.
    """
    hoy = now_ar().date()
    desde = hoy - dt.timedelta(days=430)

    # Real (PTAX)
    try:
        url = ("https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/"
               "CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)"
               f"?@dataInicial='{desde:%m-%d-%Y}'&@dataFinalCotacao='{hoy:%m-%d-%Y}'"
               "&$format=json&$select=cotacaoVenda,dataHoraCotacao")
        rows = get_json(url, timeout=40)["value"]
        pts = sorted({r["dataHoraCotacao"][:10]: float(r["cotacaoVenda"]) for r in rows}.items())
        items["usdbrl"] = item("Real brasileño", "R$ por US$", "Banco Central de Brasil (dólar PTAX)", **series_stats(pts, 4))
    except Exception as e:
        errors.append(f"Real (PTAX): {e}; se usa Yahoo")

    # Peso chileno (dólar observado)
    try:
        serie = {}
        for anio in sorted({desde.year, hoy.year}):
            j = None
            for intento in range(3):  # mindicador a veces tarda en responder
                try:
                    j = get_json(f"https://mindicador.cl/api/dolar/{anio}", timeout=60)
                    break
                except Exception:
                    if intento == 2:
                        raise
                    time.sleep(5)
            for x in j.get("serie", []):
                f = (dt.datetime.fromisoformat(x["fecha"].replace("Z", "+00:00")).astimezone(TZ_AR)).strftime("%Y-%m-%d")
                serie[f] = float(x["valor"])
        pts = sorted(serie.items())
        if not pts:
            raise ValueError("sin datos")
        items["usdclp"] = item("Peso chileno", "CLP por US$", "Banco Central de Chile (dólar observado)", **series_stats(pts, 2))
    except Exception as e:
        errors.append(f"Peso chileno (mindicador): {e}; se usa Yahoo")

    # Euro (BCE)
    for base_url in ("https://api.frankfurter.dev/v1", "https://api.frankfurter.app"):
        try:
            j = get_json(f"{base_url}/{desde:%Y-%m-%d}..?base=EUR&symbols=USD", timeout=40)
            pts = sorted((f, float(v["USD"])) for f, v in j["rates"].items())
            items["eurusd"] = item("Euro", "US$ por €", "Banco Central Europeo (referencia diaria)", **series_stats(pts, 4))
            break
        except Exception as e:
            errors.append(f"Euro ({base_url}): {e}")


def fetch_brl_clp_en_pesos(items: dict, errors: list):
    """Real, peso chileno y euro en pesos argentinos, calculados con el dólar mayorista."""
    may = (items.get("mayorista") or {}).get("valor")
    if not may:
        errors.append("Monedas en pesos: falta el dólar mayorista")
        return
    for key in ("usdbrl", "usdclp", "eurusd"):
        v = (items.get(key) or {}).get("valor")
        if v:
            items[key]["en_pesos"] = round(may * v if key == "eurusd" else may / v, 4)


# ----------------------------------------------------------------- Rava Bursátil
def _fecha_iso(s: str):
    s = s.strip()
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    m = re.match(r"(\d{2})/(\d{2})/(\d{4})", s)
    if m:
        return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    return None


def rava_cierres(url: str, lo: float, hi: float) -> dict:
    """
    Lee la tabla de cotizaciones históricas de Rava y devuelve {fecha ISO: cierre}.
    Usa la columna cuyo encabezado dice "Cierre" (en la fila también están apertura, máximo y mínimo).
    La fila de hoy se toma desde las 11:00 (apertura del mercado) como dato en curso. Antes de esa hora
    Rava la completa repitiendo el cierre de ayer, y se ignora.
    """
    from bs4 import BeautifulSoup

    r = requests.get(url, headers=HEADERS, timeout=30)
    r.raise_for_status()
    soup = BeautifulSoup(r.text, "html.parser")
    hoy = now_ar().strftime("%Y-%m-%d")
    antes_de_abrir = now_ar().weekday() >= 5 or now_ar().strftime("%H:%M") < "11:00"
    out: dict[str, float] = {}
    for table in soup.find_all("table"):
        filas = table.find_all("tr")
        if not filas:
            continue
        enc = [c.get_text(" ", strip=True).lower() for c in filas[0].find_all(["th", "td"])]
        if not any("fecha" in e for e in enc):
            continue
        i_f = next(i for i, e in enumerate(enc) if "fecha" in e)
        i_c = next((i for i, e in enumerate(enc) if "cierre" in e), None)
        if i_c is None:
            # tabla de dos columnas (fecha y valor)
            if len(enc) == 2:
                i_c = 1 - i_f
            else:
                continue
        for fila in filas[1:]:
            celdas = [c.get_text(" ", strip=True) for c in fila.find_all(["th", "td"])]
            if len(celdas) <= max(i_f, i_c):
                continue
            f = _fecha_iso(celdas[i_f])
            v = parse_numero_ar(celdas[i_c])
            if not f or v is None or not (lo <= v <= hi):
                continue
            if f == hoy and antes_de_abrir:
                continue
            out[f] = v
    if not out:
        raise ValueError(f"no se encontró la tabla de cierres en {url} (HTTP {r.status_code}, {len(r.text)} bytes)")
    return out


# ----------------------------------------------------------------- Riesgo, tasas, inflación
def fetch_riesgo_pais(items: dict, errors: list, history: dict):
    """
    argentinadatos.com da la historia, pero publica el dato con un día de atraso.
    El cierre del día se toma de Rava y, si falla, de Ámbito. Se usa siempre la fecha más nueva.
    """
    hoy = now_ar().strftime("%Y-%m-%d")
    # El dato de hoy se vuelve a leer en cada corrida (es el valor en curso hasta el cierre).
    history.get("riesgo_ar", {}).pop(hoy, None)
    serie: dict[str, float] = dict(history.get("riesgo_ar", {}))
    fuentes = []
    try:
        hist = get_json("https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais")
        for h in hist[-600:]:
            serie[h["fecha"][:10]] = float(h["valor"])
        fuentes.append("argentinadatos")
    except Exception as e:
        errors.append(f"Riesgo país (argentinadatos): {e}")
    nuevos = {}
    try:
        nuevos = rava_cierres("https://www.rava.com/cotizaciones/historico/riesgo-pais/hoy/", 100, 5000)
        fuentes.append("Rava")
    except Exception as e:
        errors.append(f"Riesgo país (Rava): {e}")
    if not nuevos:
        try:
            a = get_json("https://mercados.ambito.com//riesgopais/variacion")
            v = parse_numero_ar(str(a.get("ultimo") or a.get("valor") or ""))
            f = _fecha_iso(str(a.get("fecha") or "").replace("-", "/")) or now_ar().strftime("%Y-%m-%d")
            if v and 100 <= v <= 5000 and not (f == hoy and now_ar().strftime("%H:%M") < "11:00"):
                nuevos = {f: v}
                fuentes.append("Ámbito")
        except Exception as e:
            errors.append(f"Riesgo país (Ámbito): {e}")
    # Control de cordura: el dato nuevo no puede alejarse más de 35% del último conocido.
    if serie and nuevos:
        ref_f, ref_v = sorted(serie.items())[-1]
        malos = {f: v for f, v in nuevos.items() if not (0.65 * ref_v <= v <= 1.35 * ref_v)}
        if malos:
            errors.append(f"Riesgo país: descartados valores fuera de rango {malos} (último conocido {ref_v} del {ref_f})")
        nuevos = {f: v for f, v in nuevos.items() if f not in malos}
    serie.update(nuevos)
    for f, v in nuevos.items():
        history.setdefault("riesgo_ar", {})[f] = v
    if not serie:
        raise ValueError("ninguna fuente respondió")
    pts = sorted(serie.items())
    if pts[-1][0] == hoy and now_ar().strftime("%H:%M") < "17:30":
        fuentes.append("dato en curso")
    items["riesgo_ar"] = item("Riesgo país Argentina", "puntos básicos",
                              "EMBI JP Morgan vía " + " + ".join(fuentes), **series_stats(pts, 0))


def fetch_plazo_fijo(items: dict, errors: list, history: dict):
    try:
        bancos = get_json("https://api.argentinadatos.com/v1/finanzas/tasas/plazoFijo")
        bna = next(b for b in bancos if "NACION" in (b.get("entidad") or "").upper()
                   and "ARGENTINA" in (b.get("entidad") or "").upper())
        tna = clean(bna.get("tnaClientes"))
        if tna is None:
            raise ValueError("sin TNA")
        tna = tna * 100 if tna < 1 else tna
        hoy = now_ar().strftime("%Y-%m-%d")
        h = history.setdefault("pf_bna", {})
        h[hoy] = round(tna, 2)
        st = series_stats(sorted(h.items()), 2)
        st["tem"] = round(tna / 12, 2)
        st["tea"] = round(((1 + tna / 100 * 30 / 365) ** (365 / 30) - 1) * 100, 2)
        items["pf_bna"] = item("Plazo fijo BNA 30 días", "% TNA", "argentinadatos.com (BCRA)", **st)
    except Exception as e:
        errors.append(f"Plazo fijo BNA: {e}")


def fetch_inflacion(items: dict, errors: list):
    try:
        m = get_json("https://api.argentinadatos.com/v1/finanzas/indices/inflacion")
        pts = sorted({x["fecha"][:10]: x["valor"] for x in m}.items())
        st = series_stats(pts, 1)
        # Interanual compuesta de los últimos 12 meses
        last12 = [v for _, v in pts[-12:]]
        if len(last12) == 12:
            acc = 1.0
            for v in last12:
                acc *= 1 + v / 100
            st["interanual"] = round((acc - 1) * 100, 1)
        st.pop("mm50", None); st.pop("mm200", None)
        items["inflacion"] = item("Inflación mensual (INDEC)", "% mensual", "argentinadatos.com (INDEC)", **st)
    except Exception as e:
        errors.append(f"Inflación: {e}")


# ----------------------------------------------------------------- Merval (MSCI desde el 19/10/2026)
MERVAL_EMPALME = ("2026-10-16", 100000.0)  # el MSCI Merval arrancó en 100.000 puntos al cierre del 16/10/2026


def fetch_merval(items: dict, raw_yahoo: dict, errors: list, history: dict):
    """
    Yahoo dejó de actualizar el ^MERV cuando S&P dejó el índice (16/10/2026).
    Se arma una sola serie: la histórica de Yahoo reescalada a la base nueva, más los cierres
    del MSCI Merval que publica Rava. Así los promedios y el gráfico siguen siendo comparables.
    """
    fecha_emp, base = MERVAL_EMPALME
    # Limpieza única: la versión anterior guardó aperturas en lugar de cierres.
    if history.get("_merval_v") != 2:
        history["merval_msci"] = {}
        history["_merval_v"] = 2
    viejos = dict(raw_yahoo.get("merval", []))
    ancla = viejos.get(fecha_emp)
    serie: dict[str, float] = {}
    if ancla:
        k = base / ancla
        serie = {d: v * k for d, v in viejos.items() if d <= fecha_emp}
    serie.update({d: v for d, v in history.get("merval_msci", {}).items()})
    try:
        nuevos = rava_cierres("https://www.rava.com/perfil/MERVAL", 50000, 250000)
        nuevos = {d: v for d, v in nuevos.items() if d > fecha_emp}
        serie.update(nuevos)
        history.setdefault("merval_msci", {}).update(nuevos)
    except Exception as e:
        errors.append(f"Merval (Rava): {e}")
    if not serie:
        items.pop("merval", None)
        raise ValueError("sin datos del Merval")
    pts = sorted(serie.items())
    raw_yahoo["merval"] = pts
    items["merval"] = item("Merval", "puntos (MSCI, base 100.000)", "Rava (MSCI Merval) + historia S&P reescalada",
                           **series_stats(pts, 0))


# ----------------------------------------------------------------- Merval en dólares
def merval_usd(items: dict, raw_yahoo: dict, dolares: dict, errors: list):
    try:
        ccl = dolares.get("ccl") or {}
        pts = []
        for d, v in raw_yahoo.get("merval", []):
            c = ccl.get(d)
            if c:
                pts.append((d, v / c))
        if not pts:
            raise ValueError("faltan datos de Merval o CCL")
        st = series_stats(pts, 2)
        # Si el Merval es de hoy, se usa el CCL del momento; si no, el CCL de ese mismo día.
        m = items.get("merval", {})
        if m.get("valor") and m.get("fecha") == items.get("ccl", {}).get("fecha") and items["ccl"].get("valor"):
            st["valor"] = round(m["valor"] / items["ccl"]["valor"], 2)
        items["merval_usd"] = item("Merval en dólares", "puntos US$ (CCL)", "Cálculo propio: Merval / CCL", **st)
    except Exception as e:
        errors.append(f"Merval USD: {e}")


# ----------------------------------------------------------------- Pizarra Rosario
GRANOS_ROSARIO = {"soja": "Soja", "maiz": "Ma[ií]z", "trigo": "Trigo", "girasol": "Girasol", "sorgo": "Sorgo"}
# girasol y sorgo no tienen tarjeta en el tablero: se guardan para la web de previas (existencias)
NOMBRES_GRANO = {"soja": "Soja", "maiz": "Maíz", "trigo": "Trigo", "girasol": "Girasol", "sorgo": "Sorgo"}


def parse_numero_ar(s: str):
    s = s.strip().replace("$", "").replace(" ", "")
    if not s or "S/C" in s.upper():
        return None
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    else:
        s = s.replace(".", "")
    return clean(s)


def fetch_rosario(items: dict, errors: list, history: dict):
    try:
        from bs4 import BeautifulSoup

        r = requests.get("https://www.cac.bcr.com.ar/es/precios-de-pizarra", headers=HEADERS, timeout=30)
        r.raise_for_status()
        text = BeautifulSoup(r.text, "html.parser").get_text(" ", strip=True)
        fecha_m = re.search(r"(\d{2})/(\d{2})/(\d{4})", text)
        fecha = f"{fecha_m.group(3)}-{fecha_m.group(2)}-{fecha_m.group(1)}" if fecha_m else now_ar().strftime("%Y-%m-%d")
        mayorista = (items.get("mayorista") or {}).get("valor")
        encontrados = 0
        for key, patron in GRANOS_ROSARIO.items():
            m = re.search(patron + r"\s*(?:\(.*?\))?\s*\$?\s*([\d\.]+(?:,\d{1,2})?|S/C)", text, re.I)
            precio = parse_numero_ar(m.group(1)) if m else None
            estimado = False
            if precio is None and m:
                # Sin cotización: la Cámara publica un precio estimado "S/C (E) $748.475,00" (girasol y sorgo suelen venir así)
                e = re.search(patron + r"\s*S/C\s*\(E\)\s*\$\s*([\d\.]+(?:,\d{1,2})?)", text, re.I)
                precio = parse_numero_ar(e.group(1)) if e else None
                estimado = precio is not None
            if precio is None:
                continue
            encontrados += 1
            h = history.setdefault(f"rosario_{key}", {})
            h[fecha] = precio
            st = series_stats(sorted(h.items()), 0)
            ros = {"ars_tn": st.get("valor"), "var_pct": st.get("var_pct"), "fecha": fecha,
                   "prom_anio": st.get("prom_anio"), "usd_tn": round(precio / mayorista, 1) if mayorista else None}
            if estimado:
                ros["estimado"] = True
            items.setdefault(key, item(NOMBRES_GRANO.get(key, key), "US$/tn", "—"))["rosario"] = ros
        if not encontrados:
            raise ValueError("no se encontraron precios en la página (¿cambió el formato o no hubo pizarra?)")
    except Exception as e:
        errors.append(f"Pizarra Rosario: {e}")


# ----------------------------------------------------------------- Manuales
PAISES_ACTUAL = DATA_DIR / "paises" / "actual.json"
HORAS_EMBI = 3  # el archivo del BCRD se actualiza una vez por día: se consulta cada 3 horas como mucho


def _paises_actual() -> dict:
    """Datos de la página Países (EMBI del BCRD y tasas del BIS), de respaldo si falla la fuente directa."""
    try:
        return {p["id"]: p for p in load_json(PAISES_ACTUAL, {}).get("paises", [])}
    except Exception:
        return {}


def fetch_riesgo_region(items: dict, errors: list, history: dict):
    """
    Riesgo país de Brasil y Chile: EMBI Global Diversified de JP Morgan, del archivo diario que publica el
    Banco Central de la República Dominicana (la misma fuente que la página Países). Se guarda la historia.
    """
    import update_paises  # mismo lector del archivo del BCRD que usa la página Países

    ult = history.get("_embi_consulta")
    viejo = True
    if ult:
        try:
            viejo = (now_ar() - dt.datetime.fromisoformat(ult)).total_seconds() > HORAS_EMBI * 3600
        except ValueError:
            pass
    if viejo:
        try:
            embi = update_paises.bcrd_embi(desde=(now_ar().date() - dt.timedelta(days=430)).isoformat())
            for key, col in (("riesgo_br", "Brasil"), ("riesgo_cl", "Chile")):
                h = history.setdefault(key, {})
                for f, v in embi.get(col, []):
                    h[f] = v
            history["_embi_consulta"] = now_ar().isoformat(timespec="minutes")
        except Exception as e:
            errors.append(f"EMBI Brasil/Chile (BCRD): {e}")
    paises = _paises_actual()
    for key, iso, nombre in (("riesgo_br", "BR", "Riesgo país Brasil"), ("riesgo_cl", "CL", "Riesgo país Chile")):
        h = history.setdefault(key, {})
        r = (paises.get(iso) or {}).get("riesgo") or {}
        if r.get("valor") is not None and r.get("fecha") and r["fecha"] not in h:
            h[r["fecha"]] = r["valor"]
        lim = (now_ar().date() - dt.timedelta(days=430)).isoformat()
        for f in [f for f in h if f < lim]:
            del h[f]
        if h:
            items[key] = item(nombre, "puntos básicos", "EMBI Global Diversified de JP Morgan, vía Banco Central de la República Dominicana",
                              **series_stats(sorted(h.items()), 0))


def fetch_tasas_region(items: dict, errors: list, history: dict):
    """
    Tasas de política monetaria:
      - Selic meta (Brasil): Banco Central de Brasil, serie 432 del SGS.
      - TPM (Chile): Banco Central de Chile, vía mindicador.cl.
    Si una falla, se usa el último dato del BIS que trae la página Países. Se guarda la historia.
    """
    hoy = now_ar().date()
    desde = hoy - dt.timedelta(days=430)
    try:
        rows = get_json("https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados?formato=json"
                        f"&dataInicial={desde:%d/%m/%Y}&dataFinal={hoy:%d/%m/%Y}", timeout=40)
        h = history.setdefault("selic", {})
        for x in rows:
            d, m, a = x["data"].split("/")
            h[f"{a}-{m}-{d}"] = float(x["valor"])
    except Exception as e:
        errors.append(f"Selic (Banco Central de Brasil): {e}; se usa el BIS")
    try:
        h = history.setdefault("tpm_cl", {})
        for anio in sorted({desde.year, hoy.year}):
            j = None
            for intento in range(3):  # mindicador a veces tarda en responder
                try:
                    j = get_json(f"https://mindicador.cl/api/tpm/{anio}", timeout=60)
                    break
                except Exception:
                    if intento == 2:
                        raise
                    time.sleep(5)
            for x in j.get("serie", []):
                f = (dt.datetime.fromisoformat(x["fecha"].replace("Z", "+00:00")).astimezone(TZ_AR)).strftime("%Y-%m-%d")
                h[f] = float(x["valor"])
    except Exception as e:
        errors.append(f"TPM Chile (mindicador): {e}; se usa el BIS")
    paises = _paises_actual()
    for key, iso, nombre, fuente in (("selic", "BR", "Tasa Selic (Brasil)", "Banco Central de Brasil (Selic meta)"),
                                     ("tpm_cl", "CL", "Tasa de política monetaria (Chile)", "Banco Central de Chile (TPM)")):
        h = history.setdefault(key, {})
        t = (paises.get(iso) or {}).get("tasa") or {}
        if t.get("valor") is not None and t.get("fecha") and (not h or t["fecha"] > max(h)):
            h[t["fecha"]] = t["valor"]
            fuente = "BIS (Banco de Pagos Internacionales)"
        if h:
            # Recorte: se guardan 430 días
            for f in [f for f in h if f < desde.isoformat()]:
                del h[f]
            it = item(nombre, "% anual", fuente, **series_stats(sorted(h.items()), 2))
            it.pop("mm50", None); it.pop("mm200", None)  # en una tasa de política no aportan
            items[key] = it


def apply_manual(items: dict, errors: list):
    """Carga manual (data/manual.json): solo se usa si la fuente automática no trajo el dato."""
    manual = load_json(MANUAL_FILE, {})
    for key, nombre, unidad in (("riesgo_br", "Riesgo país Brasil", "puntos básicos"),
                                ("riesgo_cl", "Riesgo país Chile", "puntos básicos"),
                                ("selic", "Tasa Selic (Brasil)", "% anual")):
        m = manual.get(key) or {}
        if key in items or m.get("valor") is None:
            continue
        items[key] = item(nombre, unidad, "Carga manual (data/manual.json)",
                          valor=clean(m.get("valor")), fecha=m.get("fecha"),
                          nota=m.get("nota"), manual=True)


# ----------------------------------------------------------------- main
def main():
    DATA_DIR.mkdir(exist_ok=True)
    previous = load_json(OUT_FILE, {}).get("items", {})
    history = load_json(HIST_FILE, {})
    items: dict = {}
    errors: list = []

    raw_yahoo = {}
    try:
        raw_yahoo = fetch_yahoo(items, errors, previous) or {}
    except Exception:
        errors.append("Yahoo: " + traceback.format_exc(limit=1))
    dolares = {}
    try:
        dolares = fetch_dolares(items, errors) or {}
    except Exception:
        errors.append("Dólares: " + traceback.format_exc(limit=1))
    try:
        marcar_cambio_contrato(items, raw_yahoo)
    except Exception as e:
        errors.append(f"Control de contratos: {e}")
    try:
        fetch_monedas_oficiales(items, errors)
    except Exception as e:
        errors.append(f"Monedas oficiales: {e}")
    for fn in (fetch_brl_clp_en_pesos, fetch_inflacion):
        try:
            fn(items, errors)
        except Exception:
            errors.append(f"{fn.__name__}: " + traceback.format_exc(limit=1))
    for fn in (fetch_plazo_fijo, fetch_rosario, fetch_riesgo_pais, fetch_riesgo_region, fetch_tasas_region):
        try:
            fn(items, errors, history)
        except Exception:
            errors.append(f"{fn.__name__}: " + traceback.format_exc(limit=1))
    try:
        fetch_merval(items, raw_yahoo, errors, history)
    except Exception as e:
        errors.append(f"Merval: {e}")
    merval_usd(items, raw_yahoo, dolares, errors)
    apply_manual(items, errors)

    # Lo que falló esta vez: se conserva el último dato bueno, marcado como desactualizado.
    for key, old in previous.items():
        if key not in items:
            old = dict(old)
            old["desactualizado"] = True
            items[key] = old
        elif "rosario" in old and "rosario" not in items[key]:
            items[key]["rosario"] = dict(old["rosario"], desactualizado=True)

    out = {
        "actualizado": now_ar().isoformat(timespec="minutes"),
        "items": items,
        "errores": errors,
    }
    OUT_FILE.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    HIST_FILE.write_text(json.dumps(history, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"OK: {len(items)} indicadores, {len(errors)} avisos")
    for e in errors:
        print(" -", e)


if __name__ == "__main__":
    main()
