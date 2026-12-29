#!/usr/bin/env python3
"""
Confianza de países: junta datos de mercado y macro de 13 países y escribe data/paises/actual.json.

Dos velocidades:
  - Mercado (cada corrida, junto con el resto del tablero): monedas, índices bursátiles, riesgo país (EMBI),
    bonos a 10 años, DXY, VIX, oro, Brent y soja.
  - Macro (una vez por día; se guarda en data/paises/macro.json): FMI (Perspectivas de la Economía Mundial,
    precios al consumidor, posición de inversión internacional), OIT (desempleo), Banco Mundial, BIS (tasas de
    política monetaria) y BCRA (reservas y TAMAR).

Cada fuente se procesa por separado: si una falla, se conserva el último dato bueno y se anota el aviso.
Uso:  python scripts/update_paises.py            (mercado; la parte macro se renueva sola si tiene más de 20 horas)
      python scripts/update_paises.py --macro    (fuerza la parte macro)
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import math
import pathlib
import re
import statistics
import sys
import time

import requests

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIR = ROOT / "data" / "paises"
OUT = DIR / "actual.json"
MACRO = DIR / "macro.json"
HIST = DIR / "historial.json"
MANUAL = DIR / "manual.json"
DATA_TABLERO = ROOT / "data" / "data.json"
HIST_TABLERO = ROOT / "data" / "historial.json"

TZ_AR = dt.timezone(dt.timedelta(hours=-3))
UA = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)"}
SDMX_CSV = {**UA, "Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}
IMF = "https://api.imf.org/external/sdmx/2.1/data/"

# ----------------------------------------------------------------------------- países
# grupo: LatAm / Desarrollados / Asia. principal: los 9 que pidió seguir; el resto son de referencia.
# moneda_reserva: emite (o comparte) una moneda de reserva; para ellos las reservas no miden liquidez externa.
PAISES = [
    {"id": "AR", "iso3": "ARG", "nombre": "Argentina", "grupo": "LatAm", "principal": True, "moneda": "ARS", "fx": "ARS=X",
     "bis": "AR", "embi": "Argentina",
     "indice": {"tipo": "merval", "nombre": "Merval (MSCI)", "moneda": "local"}},
    {"id": "BR", "iso3": "BRA", "nombre": "Brasil", "grupo": "LatAm", "principal": True, "moneda": "BRL", "fx": "BRL=X",
     "bis": "BR", "embi": "Brasil", "bono": "BR10Y-BR",
     "indice": {"ticker": "^BVSP", "nombre": "Ibovespa", "moneda": "local"}},
    {"id": "CL", "iso3": "CHL", "nombre": "Chile", "grupo": "LatAm", "principal": True, "moneda": "CLP", "fx": "CLP=X",
     "bis": "CL", "embi": "Chile", "bono": "CL10Y-CL",
     "indice": {"ticker": "ECH", "nombre": "MSCI Chile (ETF ECH)", "moneda": "usd",
                "nota": "Yahoo no publica el IPSA nuevo (MSCI desde oct-2026): se usa el ETF de Chile en dólares; en pesos es aproximado."}},
    {"id": "UY", "iso3": "URY", "nombre": "Uruguay", "grupo": "LatAm", "principal": True, "moneda": "UYU", "fx": "UYU=X",
     "bis": "UY", "embi": "Uruguay", "indice": None},
    {"id": "CO", "iso3": "COL", "nombre": "Colombia", "grupo": "LatAm", "principal": True, "moneda": "COP", "fx": "COP=X",
     "bis": "CO", "embi": "Colombia",
     "indice": {"ticker": "ICOLCAP.CL", "nombre": "MSCI COLCAP (ETF iShares)", "moneda": "local",
                "nota": "ETF que replica el MSCI COLCAP en la Bolsa de Colombia (el índice no está en Yahoo)."}},
    {"id": "MX", "iso3": "MEX", "nombre": "México", "grupo": "LatAm", "principal": False, "moneda": "MXN", "fx": "MXN=X",
     "bis": "MX", "embi": "México", "bono": "MX10Y-MX",
     "indice": {"ticker": "^MXX", "nombre": "S&P/BMV IPC", "moneda": "local"}},
    {"id": "PE", "iso3": "PER", "nombre": "Perú", "grupo": "LatAm", "principal": False, "moneda": "PEN", "fx": "PEN=X",
     "bis": "PE", "embi": "Perú",
     "indice": {"ticker": "EPU", "nombre": "MSCI Perú (ETF EPU)", "moneda": "usd",
                "nota": "Yahoo no publica el S&P/BVL: se usa el ETF de Perú en dólares; en soles es aproximado."}},
    {"id": "ES", "iso3": "ESP", "nombre": "España", "grupo": "Desarrollados", "principal": True, "moneda": "EUR", "fx": "EURUSD=X",
     "fx_inv": True, "bis": "XM", "bono": "ES10Y-ES", "spread_vs": "DE", "moneda_reserva": True,
     "indice": {"ticker": "^IBEX", "nombre": "IBEX 35", "moneda": "local"}},
    {"id": "IT", "iso3": "ITA", "nombre": "Italia", "grupo": "Desarrollados", "principal": True, "moneda": "EUR", "fx": "EURUSD=X",
     "fx_inv": True, "bis": "XM", "bono": "IT10Y-IT", "spread_vs": "DE", "moneda_reserva": True,
     "indice": {"ticker": "FTSEMIB.MI", "nombre": "FTSE MIB", "moneda": "local"}},
    {"id": "JP", "iso3": "JPN", "nombre": "Japón", "grupo": "Desarrollados", "principal": True, "moneda": "JPY", "fx": "JPY=X",
     "bis": "JP", "bono": "JP10Y-JP", "spread_vs": "US",
     "indice": {"ticker": "^N225", "nombre": "Nikkei 225", "moneda": "local"}},
    {"id": "TH", "iso3": "THA", "nombre": "Tailandia", "grupo": "Asia", "principal": True, "moneda": "THB", "fx": "THB=X",
     "bis": "TH", "bono": "TH10Y-TH", "spread_vs": "US",
     "indice": {"ticker": "THD", "nombre": "MSCI Tailandia (ETF THD)", "moneda": "usd",
                "nota": "Yahoo no tiene el historial del SET: se usa el ETF de Tailandia en dólares; en bahts es aproximado."}},
    {"id": "US", "iso3": "USA", "nombre": "EE.UU.", "grupo": "Desarrollados", "principal": False, "moneda": "USD", "fx": None,
     "bis": "US", "bono": "US10Y", "moneda_reserva": True,
     "indice": {"ticker": "^GSPC", "nombre": "S&P 500", "moneda": "local"}},
    {"id": "DE", "iso3": "DEU", "nombre": "Alemania", "grupo": "Desarrollados", "principal": False, "moneda": "EUR", "fx": "EURUSD=X",
     "fx_inv": True, "bis": "XM", "bono": "DE10Y-DE", "spread_vs": "US", "moneda_reserva": True,
     "indice": {"ticker": "^GDAXI", "nombre": "DAX", "moneda": "local"}},
]
POR_ID = {p["id"]: p for p in PAISES}
GRUPOS = {
    "LatAm": ["AR", "BR", "CL", "UY", "CO", "MX", "PE"],
    "Desarrollados": ["ES", "IT", "JP", "US", "DE"],
    "Emergentes": ["AR", "BR", "CL", "UY", "CO", "MX", "PE", "TH"],
    "Todos": [p["id"] for p in PAISES],
}
REFERENCIAS = {
    "dxy": ("DX-Y.NYB", "Índice dólar (DXY)", "puntos", 2),
    "vix": ("^VIX", "VIX (volatilidad S&P 500)", "puntos", 2),
    "ust10": ("^TNX", "Bono EE.UU. 10 años", "% anual", 3),
    "oro": ("GC=F", "Oro", "US$/oz", 1),
    "brent": ("BZ=F", "Petróleo Brent", "US$/barril", 2),
    "soja": ("ZS=F", "Soja (Chicago)", "US$/tn", 1),
}
SOJA_FACTOR = 36.7437 / 100  # centavos por bushel -> US$ por tonelada
MERVAL_EMPALME = ("2026-10-16", 100000.0)
MERVAL_SP_ULTIMO = 2848945.25  # último cierre del S&P Merval (16/10/2026)
EMBI_EXTRA = {"latam": ("LATINO", "EMBI América Latina"), "em": ("Global", "EMBI Global (emergentes)")}
# EMBI Global Diversified de JP Morgan por país: archivo diario del Banco Central de la República Dominicana
BCRD_EMBI = "https://cdn.bancentral.gov.do/documents/entorno-internacional/documents/Serie_Historica_Spread_del_EMBI.xlsx"
BCRD_PAGINA = "https://www.bancentral.gov.do/a/d/2585-entorno-internacional"
CNBC_BONOS = ["US10Y", "DE10Y-DE", "JP10Y-JP", "IT10Y-IT", "ES10Y-ES", "BR10Y-BR", "MX10Y-MX", "CL10Y-CL", "TH10Y-TH"]

# Escala de calificaciones (S&P/Fitch y Moody's) -> número (AAA = 21 ... D = 0)
ESCALA_SP = ["D", "SD", "C", "CC", "CCC-", "CCC", "CCC+", "B-", "B", "B+", "BB-", "BB", "BB+", "BBB-", "BBB", "BBB+", "A-", "A", "A+", "AA-", "AA", "AA+", "AAA"]
ESCALA_MO = ["C", "Ca", "Caa3", "Caa2", "Caa1", "B3", "B2", "B1", "Ba3", "Ba2", "Ba1", "Baa3", "Baa2", "Baa1", "A3", "A2", "A1", "Aa3", "Aa2", "Aa1", "Aaa"]


def nota_num(agencia: str, nota: str | None):
    if not nota:
        return None
    nota = nota.strip()
    if agencia == "moodys":
        return ESCALA_MO.index(nota) + 0 if nota in ESCALA_MO else None
    if nota in ESCALA_SP:
        i = ESCALA_SP.index(nota)
        return max(0, i - 2)  # D y SD = 0, C = 0 ... para alinear con Moody's (Aaa = 20, AAA = 20)
    return None


# ----------------------------------------------------------------------------- utilidades
def ahora() -> dt.datetime:
    return dt.datetime.now(TZ_AR)


def cargar(path: pathlib.Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def guardar(path: pathlib.Path, obj, indent=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(obj, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":"))
    path.write_text(txt + "\n", encoding="utf-8")


def num(x):
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def rnd(x, d=2):
    return None if x is None else round(x, d)


def get(url, headers=None, timeout=60, intentos=2):
    ultimo = None
    for i in range(intentos):
        try:
            r = requests.get(url, headers=headers or UA, timeout=timeout)
            if r.status_code == 429:
                time.sleep(8)
                continue
            r.raise_for_status()
            return r
        except Exception as e:  # reintento corto
            ultimo = e
            time.sleep(3 * (i + 1))
    raise ultimo or RuntimeError("sin respuesta")


def sdmx(url):
    r = get(url, headers=SDMX_CSV, timeout=120)
    return list(csv.DictReader(io.StringIO(r.text)))


def periodo_fecha(p: str) -> str:
    """'2026-M10' -> '2026-10-31'; '2026-Q2' -> '2026-06-30'; '2025' -> '2025-12-31'."""
    p = p.strip()
    m = re.match(r"(\d{4})-?M(\d{2})$", p) or re.match(r"(\d{4})-(\d{2})$", p)
    if m:
        y, mo = int(m.group(1)), int(m.group(2))
        fin = (dt.date(y + (mo == 12), mo % 12 + 1, 1) - dt.timedelta(days=1))
        return fin.isoformat()
    m = re.match(r"(\d{4})-?Q(\d)$", p)
    if m:
        y, q = int(m.group(1)), int(m.group(2))
        mo = q * 3
        return (dt.date(y + (mo == 12), mo % 12 + 1, 1) - dt.timedelta(days=1)).isoformat()
    if re.match(r"^\d{4}$", p):
        return f"{p}-12-31"
    return p[:10]


# ----------------------------------------------------------------------------- variaciones de una serie
def base_en(pts, fecha_lim: str):
    """Último valor con fecha <= fecha_lim."""
    v = None
    for d, x in pts:
        if d <= fecha_lim:
            v = x
        else:
            break
    return v


def variaciones(pts: list[tuple[str, float]], dec=2, actual=None, fecha_actual=None) -> dict:
    """pts ordenados por fecha. Devuelve valor y variaciones % de día, semana, mes, desde enero y 12 meses."""
    pts = [(d, v) for d, v in pts if v is not None]
    if actual is not None and fecha_actual:
        pts = [(d, v) for d, v in pts if d < fecha_actual] + [(fecha_actual, actual)]
    if not pts:
        return {}
    d0, v0 = pts[-1]
    f = dt.date.fromisoformat(d0)
    prev = pts[-2][1] if len(pts) > 1 else None

    def var(b):
        return round((v0 / b - 1) * 100, 2) if b else None

    out = {
        "valor": rnd(v0, dec), "fecha": d0,
        "d": var(prev),
        "s": var(base_en(pts, (f - dt.timedelta(days=7)).isoformat())),
        "m": var(base_en(pts, (f - dt.timedelta(days=30)).isoformat())),
        "ytd": var(base_en(pts, f"{f.year - 1}-12-31")),
        "a12": var(base_en(pts, (f - dt.timedelta(days=365)).isoformat())),
    }
    # Serie semanal del último año (para los gráficos chicos)
    desde = (f - dt.timedelta(days=371)).isoformat()
    sem, ult = [], None
    for d, v in pts:
        if d < desde:
            continue
        k = dt.date.fromisoformat(d).isocalendar()[:2]
        if k != ult:
            sem.append([d, rnd(v, dec)])
            ult = k
        else:
            sem[-1] = [d, rnd(v, dec)]
    out["serie"] = sem
    return out


def volatilidad(pts, n=63):
    vals = [v for _, v in pts if v][-(n + 1):]
    if len(vals) < 20:
        return None
    rets = [math.log(b / a) for a, b in zip(vals, vals[1:]) if a and b]
    return round(statistics.pstdev(rets) * math.sqrt(252) * 100, 1) if len(rets) > 10 else None


# ============================================================================= MACRO (una vez por día)
def macro_weo(avisos):
    inds = ["NGDPD", "NGDP_RPCH", "NGDPDPC", "PCPIPCH", "PCPIEPCH", "LUR", "GGXWDG_NGDP", "GGXCNL_NGDP",
            "GGXONLB_NGDP", "BCA_NGDPD", "LP"]
    y = ahora().year
    url = IMF + f"IMF.RES,WEO/{'+'.join(p['iso3'] for p in PAISES)}.{'+'.join(inds)}.A?startPeriod={y - 3}&endPeriod={y + 1}"
    rows = sdmx(url)
    out = {}
    for r in rows:
        iso = r.get("COUNTRY")
        v = num(r.get("OBS_VALUE"))
        if v is None:
            continue
        o = out.setdefault(iso, {"_ultimo_real": {}})
        o.setdefault(r["INDICATOR"], {})[r["TIME_PERIOD"][:4]] = v
        if r.get("LATEST_ACTUAL_ANNUAL_DATA"):
            o["_ultimo_real"][r["INDICATOR"]] = r["LATEST_ACTUAL_ANNUAL_DATA"][:4]
        if r.get("PUBLICATION_DATE"):
            o["_publicado"] = r["PUBLICATION_DATE"][:10]
    if not out:
        raise ValueError("el FMI no devolvió datos del WEO")
    return out


def macro_cpi(avisos):
    """Índice de precios mensual del FMI (CPI). Calcula mensual, interanual y acumulada del año."""
    y = ahora().year
    isos = "+".join(p["iso3"] for p in PAISES)
    rows = []
    for tipo in ("CPI", "HICP"):
        try:
            rows += [r | {"_tipo": tipo} for r in sdmx(IMF + f"IMF.STA,CPI/{isos}.{tipo}._T.IX.M?startPeriod={y - 2}-10")]
        except Exception as e:
            avisos.append(f"Inflación FMI ({tipo}): {e}")
    series: dict[str, dict[str, dict[str, float]]] = {}
    for r in rows:
        v = num(r.get("OBS_VALUE"))
        if v is None:
            continue
        m = re.match(r"(\d{4})-M(\d{2})", r["TIME_PERIOD"])
        if not m:
            continue
        series.setdefault(r["COUNTRY"], {}).setdefault(r["_tipo"], {})[f"{m.group(1)}-{m.group(2)}"] = v
    out = {}
    for iso, por_tipo in series.items():
        s = por_tipo.get("CPI") or por_tipo.get("HICP")
        tipo = "CPI" if por_tipo.get("CPI") else "HICP"
        # Si el índice nacional está atrasado y el armonizado está más al día, se usa el armonizado
        if por_tipo.get("HICP") and por_tipo.get("CPI") and max(por_tipo["HICP"]) > max(por_tipo["CPI"]):
            s, tipo = por_tipo["HICP"], "HICP"
        meses = sorted(s)
        # Meses sin dato entre dos meses con dato: se completan con el promedio geométrico (EE.UU. no publicó oct-2025)
        for a, b in zip(meses, meses[1:]):
            ya, ma = int(a[:4]), int(a[5:])
            sig = f"{ya + (ma == 12)}-{ma % 12 + 1:02d}"
            if sig != b and sig not in s:
                yb, mb = int(b[:4]), int(b[5:])
                if (yb * 12 + mb) - (ya * 12 + ma) == 2:
                    s[sig] = math.sqrt(s[a] * s[b])
        meses = sorted(s)
        u = meses[-1]
        yy, mm = int(u[:4]), int(u[5:])
        ant = f"{yy if mm > 1 else yy - 1}-{(mm - 2) % 12 + 1:02d}"
        hace12 = f"{yy - 1}-{mm:02d}"
        dic = f"{yy - 1}-12"
        out[iso] = {
            "mes": u, "tipo": tipo,
            "mensual": rnd((s[u] / s[ant] - 1) * 100, 2) if ant in s else None,
            "interanual": rnd((s[u] / s[hace12] - 1) * 100, 1) if hace12 in s else None,
            "acum_anio": rnd((s[u] / s[dic] - 1) * 100, 1) if dic in s else None,
            "serie": [[k, rnd((s[k] / s[f"{int(k[:4]) - 1}{k[4:]}"] - 1) * 100, 1)] for k in meses
                      if f"{int(k[:4]) - 1}{k[4:]}" in s][-24:],
        }
    if not out:
        raise ValueError("sin datos de inflación del FMI")
    return out


def macro_desempleo(avisos):
    """Tasa de desocupación de la OIT (la medición más reciente de cada país: mensual, trimestral o anual)."""
    isos = "+".join(p["iso3"] for p in PAISES)
    rows = sdmx(f"https://sdmx.ilo.org/rest/data/ILO,DF_UNE_DEAP_SEX_AGE_RT/{isos}..UNE_DEAP_RT.SEX_T.AGE_YTHADULT_YGE15"
                f"?startPeriod={ahora().year - 2}&format=csv")
    out = {}
    for r in rows:
        v = num(r.get("OBS_VALUE"))
        if v is None:
            continue
        f = periodo_fecha(r["TIME_PERIOD"])
        iso = r["REF_AREA"]
        frec = r.get("FREQ")
        prev = out.get(iso)
        rango = {"M": 0, "Q": 1, "A": 2}.get(frec, 3)
        if prev is None or f > prev["fecha"] or (f == prev["fecha"] and rango < prev["_r"]):
            out[iso] = {"valor": rnd(v, 1), "fecha": f, "periodo": r["TIME_PERIOD"], "frecuencia": frec, "_r": rango,
                        "fuente": (r.get("SOURCE") or "")[:80]}
    for o in out.values():
        o.pop("_r", None)
    if not out:
        raise ValueError("sin datos de desempleo de la OIT")
    return out


def macro_reservas(avisos):
    """Activos de reserva trimestrales (FMI, posición de inversión internacional)."""
    isos = "+".join(p["iso3"] for p in PAISES)
    rows = sdmx(IMF + f"IMF.STA,IIP/{isos}.A_P.R.USD.Q?startPeriod={ahora().year - 2}-Q1")
    out = {}
    for r in rows:
        v = num(r.get("OBS_VALUE"))
        if v is None:
            continue
        f = periodo_fecha(r["TIME_PERIOD"])
        iso = r["COUNTRY"]
        if iso not in out or f > out[iso]["fecha"]:
            out[iso] = {"valor": v, "fecha": f, "periodo": r["TIME_PERIOD"]}
    if not out:
        raise ValueError("sin datos de reservas del FMI")
    return out


def macro_banco_mundial(avisos):
    inds = {"FI.RES.TOTL.CD": "reservas", "DT.DOD.DSTC.IR.ZS": "deuda_cp_reservas", "SL.EMP.TOTL.SP.ZS": "tasa_empleo",
            "DT.DOD.DECT.CD": "deuda_externa"}
    paises = ";".join(p["iso3"] for p in PAISES)
    out = {}
    for cod, clave in inds.items():
        try:
            r = get(f"https://api.worldbank.org/v2/country/{paises}/indicator/{cod}?format=json&mrnev=1&per_page=200", timeout=150, intentos=3)
            data = r.json()
            for x in (data[1] if len(data) > 1 and data[1] else []):
                v = num(x.get("value"))
                if v is None:
                    continue
                out.setdefault(x["countryiso3code"], {})[clave] = {"valor": v, "anio": x["date"]}
        except Exception as e:
            avisos.append(f"Banco Mundial {cod}: {e}")
    return out


def macro_bis(avisos):
    codigos = sorted({p["bis"] for p in PAISES if p.get("bis")})
    rows = sdmx(f"https://stats.bis.org/api/v1/data/WS_CBPOL/D.{'+'.join(codigos)}?lastNObservations=1&format=csv")
    out = {}
    for r in rows:
        v = num(r.get("OBS_VALUE"))
        if v is None:
            continue
        out[r["REF_AREA"]] = {"valor": v, "fecha": r["TIME_PERIOD"][:10]}
    if not out:
        raise ValueError("el BIS no devolvió tasas")
    # Uruguay no está en el BIS: tasa del mercado de dinero (call interbancario, sigue a la TPM del BCU) del FMI
    try:
        rows = sdmx(IMF + f"IMF.STA,MFS_IR/URY.MMRT_RT_PT_A_PT.M?startPeriod={ahora().year - 1}-01")
        pts = sorted((r["TIME_PERIOD"], num(r.get("OBS_VALUE"))) for r in rows if num(r.get("OBS_VALUE")) is not None)
        if pts:
            out["UY"] = {"valor": pts[-1][1], "fecha": periodo_fecha(pts[-1][0]), "mensual": True}
    except Exception as e:
        avisos.append(f"Tasa Uruguay (FMI): {e}")
    return out


def bcra_serie(idv: int, dias=400):
    hasta = ahora().date()
    desde = hasta - dt.timedelta(days=dias)
    r = get(f"https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/{idv}?desde={desde}&hasta={hasta}&limit=3000", timeout=60)
    j = r.json()
    res = j.get("results")
    det = []
    if isinstance(res, list):
        for x in res:
            if isinstance(x, dict) and "detalle" in x:
                det += x["detalle"]
            elif isinstance(x, dict) and "fecha" in x:
                det.append(x)
    elif isinstance(res, dict):
        det = res.get("detalle", [])
    pts = sorted((x["fecha"][:10], num(x.get("valor"))) for x in det if x.get("fecha"))
    pts = [(d, v) for d, v in pts if v is not None]
    if not pts:
        raise ValueError(f"BCRA {idv}: sin datos")
    return pts


def macro_bcra(avisos):
    out = {}
    try:
        res = bcra_serie(1)
        out["reservas"] = {"valor": res[-1][1] * 1e6, "fecha": res[-1][0],
                           "serie": [[d, round(v)] for d, v in res][-260:]}
    except Exception as e:
        avisos.append(f"BCRA reservas: {e}")
    try:
        t = bcra_serie(44, 60)
        out["tamar"] = {"valor": t[-1][1], "fecha": t[-1][0]}
    except Exception as e:
        avisos.append(f"BCRA TAMAR: {e}")
    return out


def bases_dolares_ar(avisos):
    """Historia de los dólares argentinos (argentinadatos.com) para las variaciones de semana, mes, año y 12 meses."""
    out = {}
    for casa in ["oficial", "mayorista", "bolsa", "contadoconliqui", "blue", "tarjeta"]:
        try:
            r = get(f"https://api.argentinadatos.com/v1/cotizaciones/dolares/{casa}", timeout=60)
            pts = sorted((x["fecha"][:10], num(x.get("venta"))) for x in r.json() if x.get("fecha"))
            desde = (ahora().date() - dt.timedelta(days=400)).isoformat()
            out[casa] = [[d, v] for d, v in pts if d >= desde and v]
        except Exception as e:
            avisos.append(f"Historia dólar {casa}: {e}")
    # Control del MEP: un MEP más de 2% por encima del CCL de la misma fecha es un error de la fuente
    # (pasó del 24 al 26/12/2026: $1.928,8 con el CCL en $1.751) y se descarta. Misma regla que el Tablero.
    if out.get("bolsa") and out.get("contadoconliqui"):
        ccl = dict(out["contadoconliqui"])
        malos = [d for d, v in out["bolsa"] if ccl.get(d) and v > ccl[d] * 1.02]
        if malos:
            out["bolsa"] = [[d, v] for d, v in out["bolsa"] if d not in set(malos)]
            avisos.append(f"Historia dólar MEP: se descartó el dato de {', '.join(malos)} (más de 2% por encima del CCL)")
    return out


def riesgo_ar_hist(avisos):
    """Historia diaria del riesgo país argentino (EMBI de JP Morgan, vía argentinadatos.com)."""
    r = get("https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais", timeout=60)
    desde = (ahora().date() - dt.timedelta(days=400)).isoformat()
    pts = sorted((x["fecha"][:10], num(x.get("valor"))) for x in r.json() if x.get("fecha"))
    return [[d, v] for d, v in pts if d >= desde and v]


def actualizar_macro(macro: dict, avisos: list):
    pasos = [("riesgo_ar", riesgo_ar_hist), ("weo", macro_weo), ("inflacion", macro_cpi), ("desempleo", macro_desempleo), ("reservas", macro_reservas),
             ("bm", macro_banco_mundial), ("tasas", macro_bis), ("bcra", macro_bcra), ("dolares_ar", bases_dolares_ar)]
    for clave, fn in pasos:
        try:
            nuevo = fn(avisos)
            if nuevo:
                macro[clave] = nuevo
                macro.setdefault("_fechas", {})[clave] = ahora().isoformat(timespec="minutes")
        except Exception as e:
            avisos.append(f"Macro {clave}: {e} (se conserva el dato anterior)")
    macro["actualizado"] = ahora().isoformat(timespec="minutes")
    return macro


# ============================================================================= MERCADO (cada corrida)
def yahoo(avisos):
    import yfinance as yf

    tks = {p["fx"] for p in PAISES if p.get("fx")} | {p["indice"]["ticker"] for p in PAISES if p.get("indice") and p["indice"].get("ticker")}
    tks |= {t for t, *_ in REFERENCIAS.values()} | {"^MERV"}
    tks = sorted(tks)
    df = None
    for i in range(3):
        try:
            df = yf.download(tks, period="14mo", interval="1d", group_by="ticker", auto_adjust=False, progress=False, threads=False)
            if df is not None and not df.empty:
                break
        except Exception as e:
            avisos.append(f"Yahoo intento {i + 1}: {e}")
        time.sleep(8 * (i + 1))
    out = {}
    if df is None or df.empty:
        avisos.append("Yahoo Finance no respondió.")
        return out
    for t in tks:
        try:
            c = df[t]["Close"].dropna()
            pts = [(i.strftime("%Y-%m-%d"), float(v)) for i, v in c.items() if i.weekday() < 5]
            if pts:
                out[t] = pts
        except Exception:
            avisos.append(f"Yahoo {t}: sin datos")
    return out


def merval_serie(yh: dict):
    """Misma empalme que el tablero: ^MERV de Yahoo reescalado + cierres del MSCI Merval guardados de Rava."""
    fecha_emp, base = MERVAL_EMPALME
    # Yahoo ya no devuelve la historia del S&P Merval: se usa la copia guardada de Rava (cierres hasta el 16/10/2026)
    viejos = dict(cargar(DIR / "merval_sp.json", {}).get("cierres", {}))
    viejos.update(dict(yh.get("^MERV", [])))
    viejos.setdefault(fecha_emp, MERVAL_SP_ULTIMO)
    k = base / viejos[fecha_emp]
    serie = {d: v * k for d, v in viejos.items() if d <= fecha_emp}
    serie.update(cargar(HIST_TABLERO, {}).get("merval_msci", {}))
    return sorted(serie.items())


def cnbc_bonos(avisos):
    url = ("https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=" + "|".join(CNBC_BONOS)
           + "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1")
    out = {}
    try:
        j = get(url, timeout=30).json()
        for q in j["FormattedQuoteResult"]["FormattedQuote"]:
            v = num(str(q.get("last", "")).replace("%", ""))
            if v is None:
                continue
            out[q["symbol"]] = {"valor": v, "anterior": num(str(q.get("previous_day_closing", "")).replace("%", "")),
                                "fecha": (q.get("last_time") or "")[:10]}
    except Exception as e:
        avisos.append(f"Bonos 10 años (CNBC): {e}")
    return out


MESES_BCRP = {"Ene": 1, "Feb": 2, "Mar": 3, "Abr": 4, "May": 5, "Jun": 6, "Jul": 7, "Ago": 8, "Set": 9, "Sep": 9, "Oct": 10, "Nov": 11, "Dic": 12}


def bcrd_embi(desde: str | None = None):
    """EMBI Global Diversified por país (puntos básicos), del archivo diario del BCRD. Devuelve {columna: [(fecha, pb)]}."""
    import pandas as pd

    # El CDN del BCRD a veces entrega una copia vieja: se pide con un parámetro distinto cada vez
    r = get(f"{BCRD_EMBI}?v={int(time.time())}", timeout=120, intentos=3)
    df = pd.read_excel(io.BytesIO(r.content), sheet_name=0, header=None)
    fila = next(i for i in range(10) if str(df.iat[i, 0]).strip().lower() == "fecha")
    cols = {j: str(df.iat[fila, j]).strip() for j in range(1, df.shape[1]) if str(df.iat[fila, j]).strip() not in ("nan", "")}
    out = {c: [] for c in cols.values()}
    for i in range(fila + 1, df.shape[0]):
        f = df.iat[i, 0]
        try:
            f = pd.Timestamp(f).date().isoformat()
        except Exception:
            continue
        if desde and f < desde:
            continue
        for j, c in cols.items():
            v = num(df.iat[i, j])
            if v is not None:
                out[c].append((f, round(v * 100, 1)))  # el archivo viene en puntos porcentuales
    if not out.get("Brasil"):
        raise ValueError("el archivo del BCRD no trae las columnas esperadas")
    return out


def despike(pts, u=0.02, final=True):
    """Saca saltos de un día que se revierten al siguiente (Yahoo mezcla cotizaciones de distintas fuentes en algunas monedas)."""
    pts = [(d, v) for d, v in pts if v]
    out = []
    for i, (d, v) in enumerate(pts):
        if out and i + 1 < len(pts):
            a, b = out[-1][1], pts[i + 1][1]
            if abs(v / a - 1) > u and abs(b / a - 1) < u / 2:
                continue
        out.append((d, v))
    if final and len(out) > 2 and abs(out[-1][1] / out[-2][1] - 1) > 1.5 * u:
        out = out[:-1]
    return out


def fx_oficiales(avisos):
    """Tipos de cambio oficiales (moneda local por dólar): son más limpios que los de Yahoo para América Latina."""
    hoy = ahora().date()
    desde = hoy - dt.timedelta(days=430)
    out = {}
    try:  # Real: PTAX del Banco Central de Brasil
        url = ("https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/"
               "CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)"
               f"?@dataInicial='{desde:%m-%d-%Y}'&@dataFinalCotacao='{hoy:%m-%d-%Y}'&$format=json&$select=cotacaoVenda,dataHoraCotacao")
        rows = get(url, timeout=40).json()["value"]
        out["BRL"] = {"pts": sorted({r["dataHoraCotacao"][:10]: float(r["cotacaoVenda"]) for r in rows}.items()), "fuente": "Banco Central de Brasil (PTAX)"}
    except Exception as e:
        avisos.append(f"Real (PTAX): {e}")
    try:  # Peso chileno: dólar observado
        serie = {}
        for anio in sorted({desde.year, hoy.year}):
            for x in get(f"https://mindicador.cl/api/dolar/{anio}", timeout=60, intentos=3).json().get("serie", []):
                serie[x["fecha"][:10]] = float(x["valor"])
        out["CLP"] = {"pts": sorted(serie.items()), "fuente": "Banco Central de Chile (dólar observado)"}
    except Exception as e:
        avisos.append(f"Peso chileno (mindicador): {e}")
    for base_url in ("https://api.frankfurter.dev/v1", "https://api.frankfurter.app"):  # BCE: euro, yen, baht, peso mexicano
        try:
            j = get(f"{base_url}/{desde:%Y-%m-%d}..?base=USD&symbols=EUR,JPY,THB,MXN", timeout=40).json()
            for cur in ("EUR", "JPY", "THB", "MXN"):
                out[cur] = {"pts": sorted((f, float(v[cur])) for f, v in j["rates"].items() if cur in v), "fuente": "Banco Central Europeo (referencia diaria)"}
            break
        except Exception as e:
            avisos.append(f"Monedas BCE ({base_url}): {e}")
    try:  # Peso colombiano: TRM (Superintendencia Financiera, datos.gov.co)
        j = get(f"https://www.datos.gov.co/resource/32sa-8pi3.json?$where=vigenciadesde>='{desde}T00:00:00'&$order=vigenciadesde&$limit=2000", timeout=60).json()
        out["COP"] = {"pts": sorted((x["vigenciadesde"][:10], float(x["valor"])) for x in j if x.get("valor")), "fuente": "TRM (Superintendencia Financiera de Colombia)"}
    except Exception as e:
        avisos.append(f"Peso colombiano (TRM): {e}")
    try:  # Sol: tipo de cambio interbancario venta (BCRP)
        j = get(f"https://estadisticas.bcrp.gob.pe/estadisticas/series/api/PD04640PD/json/{desde}/{hoy}", timeout=60).json()
        pts = []
        for per in j.get("periods", []):
            m = re.match(r"(\d{2})\.(\w{3})\.(\d{2})", per["name"])
            x = num(per["values"][0])
            if m and x:
                pts.append((dt.date(2000 + int(m.group(3)), MESES_BCRP[m.group(2)[:3].capitalize()], int(m.group(1))).isoformat(), x))
        if pts:
            out["PEN"] = {"pts": sorted(pts), "fuente": "Banco Central de Reserva del Perú (interbancario)"}
    except Exception as e:
        avisos.append(f"Sol (BCRP): {e}")
    return out


# ============================================================================= armado
def ultimo_anio_weo(w: dict, ind: str, anio: int):
    s = (w or {}).get(ind, {})
    return s.get(str(anio))


def armar(macro: dict, yh: dict, bonos: dict, embi: dict, avisos: list) -> dict:
    hoy = ahora().date()
    anio = hoy.year
    tab = cargar(DATA_TABLERO, {}).get("items", {})
    manual = cargar(MANUAL, {})
    hist = cargar(HIST, {"bonos": {}})

    # Historial propio de bonos a 10 años (CNBC solo da el valor del día)
    for sym, b in bonos.items():
        if b.get("fecha"):
            hist.setdefault("bonos", {}).setdefault(sym, {})[b["fecha"]] = b["valor"]
            if b.get("anterior") is not None:
                f_ant = (dt.date.fromisoformat(b["fecha"]) - dt.timedelta(days=1))
                while f_ant.weekday() >= 5:
                    f_ant -= dt.timedelta(days=1)
                hist["bonos"][sym].setdefault(f_ant.isoformat(), b["anterior"])
    for sym in hist.get("bonos", {}):
        hist["bonos"][sym] = dict(sorted(hist["bonos"][sym].items())[-800:])
    guardar(HIST, hist, indent=None)

    def bono(sym):
        s = sorted(hist.get("bonos", {}).get(sym, {}).items())
        if not s:
            return None
        d, v = s[-1]
        out = {"valor": rnd(v, 3), "fecha": d, "simbolo": sym}
        prev = s[-2][1] if len(s) > 1 else None
        out["d_pb"] = rnd((v - prev) * 100, 0) if prev is not None else None
        ini = base_en(s, f"{dt.date.fromisoformat(d).year - 1}-12-31")
        out["ytd_pb"] = rnd((v - ini) * 100, 0) if ini is not None else None
        return out

    weo = macro.get("weo", {})
    cpi = macro.get("inflacion", {})
    des = macro.get("desempleo", {})
    iip = macro.get("reservas", {})
    bm = macro.get("bm", {})
    tasas = macro.get("tasas", {})
    bcra = macro.get("bcra", {})
    calif = manual.get("calificaciones", {})

    # Moneda local por dólar: fuente oficial cuando hay; Yahoo (sin saltos raros) como respaldo y para el dato del día
    oficiales = macro.get("fx", {})
    monedas = {}
    for p in PAISES:
        if not p.get("fx"):
            continue
        yh_pts = yh.get(p["fx"], [])
        if p.get("fx_inv"):
            yh_pts = [(d, 1 / v) for d, v in yh_pts if v]
        yh_pts = despike(yh_pts)
        of = oficiales.get(p["moneda"]) or {}
        if p["id"] == "AR":
            may = dict(macro.get("dolares_ar", {}).get("mayorista", []))
            if tab.get("mayorista", {}).get("valor"):
                may[tab["mayorista"]["fecha"]] = tab["mayorista"]["valor"]
            monedas["AR"] = (sorted(may.items()), "Dólar mayorista (BCRA, vía argentinadatos y dolarapi)") if may else (yh_pts, "Yahoo Finance")
        elif of.get("pts"):
            serie = dict(of["pts"])
            fuente = of["fuente"]
            # Si Yahoo tiene un día más nuevo que la fuente oficial (y un valor coherente), se suma como dato del día
            ult = serie[max(serie)]
            if yh_pts and yh_pts[-1][0] > max(serie) and abs(yh_pts[-1][1] / ult - 1) < 0.015:
                serie[yh_pts[-1][0]] = yh_pts[-1][1]
                fuente += " + Yahoo (dato del día)"
            monedas[p["id"]] = (sorted(serie.items()), fuente)
        elif yh_pts:
            monedas[p["id"]] = (yh_pts, "Yahoo Finance")

    paises = []
    for p in PAISES:
        iso = p["iso3"]
        w = weo.get(iso, {})
        x = {k: p.get(k) for k in ("id", "iso3", "nombre", "grupo", "principal", "moneda")}
        x["moneda_reserva"] = bool(p.get("moneda_reserva"))
        avis_p = []

        # ---------------- moneda
        fx = None
        fx_pts, fx_fuente = monedas.get(p["id"], ([], None))
        if fx_pts:
            fx = variaciones(fx_pts, 4 if p["moneda"] in ("EUR",) else 2)
            fx["vol3m"] = volatilidad(fx_pts)
            fx["unidad"] = f"{p['moneda']} por US$"
            fx["fuente"] = fx_fuente
        x["fx"] = fx
        if p["id"] == "AR":
            dol = {}
            casas = {"oficial": ("oficial", "Oficial (BNA)"), "mayorista": ("mayorista", "Mayorista"), "mep": ("bolsa", "MEP"),
                     "ccl": ("contadoconliqui", "CCL"), "blue": ("blue", "Blue"), "tarjeta": ("tarjeta", "Tarjeta")}
            hist_ar = macro.get("dolares_ar", {})
            for clave, (casa, nombre) in casas.items():
                actual = (tab.get(clave) or {}).get("valor")
                f_act = (tab.get(clave) or {}).get("fecha")
                pts = [(d, v) for d, v in hist_ar.get(casa, [])]
                if not pts and actual is None:
                    continue
                v = variaciones(pts, 2, actual, f_act) if pts else {"valor": actual, "fecha": f_act}
                v["nombre"] = nombre
                dol[clave] = v
            ofi = (dol.get("oficial") or {}).get("valor") or (dol.get("mayorista") or {}).get("valor")
            for k in ("mep", "ccl", "blue"):
                if dol.get(k) and ofi:
                    dol[k]["brecha"] = rnd((dol[k]["valor"] / ofi - 1) * 100, 1)
            x["dolares"] = dol
            if dol.get("mayorista") and fx:
                fx["valor_mayorista_bcra"] = dol["mayorista"]["valor"]

        # ---------------- índice bursátil (moneda local y en dólares)
        ind = p.get("indice")
        x["indice"] = None
        if ind:
            if ind.get("tipo") == "merval":
                loc = merval_serie(yh)
                hist_ar = macro.get("dolares_ar", {})
                ccl = dict(hist_ar.get("contadoconliqui", []))
                if tab.get("ccl", {}).get("valor"):
                    ccl[tab["ccl"]["fecha"]] = tab["ccl"]["valor"]
                usd = [(d, v / ccl[d]) for d, v in loc if ccl.get(d)]
                act = tab.get("merval", {})
                il = variaciones(loc, 0, act.get("valor"), act.get("fecha")) if loc else {}
                iu = variaciones(usd, 2, (tab.get("merval_usd") or {}).get("valor"), (tab.get("merval_usd") or {}).get("fecha")) if usd else {}
                x["indice"] = {"nombre": ind["nombre"], "local": il, "usd": iu, "fuente": "Rava (MSCI Merval) + Yahoo; en US$ al CCL"}
            else:
                pts = yh.get(ind["ticker"], [])
                fxp = dict(monedas.get(p["id"], ([], None))[0])
                if pts:
                    if ind["moneda"] == "local":
                        loc = pts
                        if p["id"] == "US":
                            usd = pts
                        else:
                            usd = [(d, v / fxp[d]) for d, v in pts if fxp.get(d)]
                    else:  # el instrumento ya cotiza en dólares
                        usd = pts
                        loc = [(d, v * fxp[d]) for d, v in pts if fxp.get(d)]
                    x["indice"] = {"nombre": ind["nombre"], "ticker": ind["ticker"], "base": ind["moneda"],
                                   "local": variaciones(loc, 2), "usd": variaciones(usd, 2),
                                   "nota": ind.get("nota"), "fuente": "Yahoo Finance"}
                else:
                    avis_p.append(f"Índice {ind['nombre']}: sin datos de Yahoo")

        # ---------------- riesgo país / spread
        r = None
        if p.get("embi"):
            pts = embi.get(p["embi"], [])
            if p["id"] == "AR":
                serie_ar = {d: v for d, v in macro.get("riesgo_ar", [])}
                serie_ar.update(cargar(HIST_TABLERO, {}).get("riesgo_ar", {}))
                pts = sorted(serie_ar.items()) or pts
            if p["id"] == "AR" and tab.get("riesgo_ar", {}).get("valor"):
                act = tab["riesgo_ar"]
                v = variaciones(pts, 0, act["valor"], act["fecha"]) if pts else {"valor": act["valor"], "fecha": act["fecha"]}
                fuente = "EMBI JP Morgan (Rava y argentinadatos.com)"
            elif pts:
                v = variaciones(pts, 0)
                fuente = "EMBI Global Diversified de JP Morgan, vía Banco Central de la República Dominicana"
            else:
                v = None
            if v:
                ini = base_en(sorted(pts + [(v["fecha"], v["valor"])]), f"{dt.date.fromisoformat(v['fecha']).year - 1}-12-31")
                r = {"tipo": "EMBI", "valor": v["valor"], "fecha": v["fecha"], "d_pb": None, "ytd_pb": rnd(v["valor"] - ini, 0) if ini else None,
                     "serie": v.get("serie"), "fuente": fuente}
                if len(pts) > 1:
                    prev = [q for q in pts if q[0] < v["fecha"]]
                    r["d_pb"] = rnd(v["valor"] - prev[-1][1], 0) if prev else None
                if (hoy - dt.date.fromisoformat(v["fecha"])).days > 10:
                    r["viejo"] = True
                    r["d_pb"] = None
                    avis_p.append(f"Riesgo país: último dato publicado del {v['fecha']}")
        elif p["id"] == "UY":
            m = manual.get("riesgo_uy") or {}
            if m.get("valor") is not None:
                r = {"tipo": m.get("tipo", "UBI"), "valor": m["valor"], "fecha": m.get("fecha"), "fuente": m.get("fuente", "Carga manual")}
        elif p["id"] == "US":
            r = {"tipo": "Referencia", "valor": 0, "fecha": None, "fuente": "Base de comparación: el bono del Tesoro"}
        x["bono10"] = bono(p["bono"]) if p.get("bono") else None
        if p.get("spread_vs") and x["bono10"]:
            ref = bono(POR_ID[p["spread_vs"]]["bono"])
            if ref:
                sp = (x["bono10"]["valor"] - ref["valor"]) * 100
                r = {"tipo": f"Spread 10 años vs {'Bund alemán' if p['spread_vs'] == 'DE' else 'Tesoro EE.UU.'}",
                     "valor": rnd(sp, 0), "fecha": x["bono10"]["fecha"], "fuente": "CNBC (bonos a 10 años), cálculo propio",
                     "moneda_local": p["spread_vs"] == "US"}
        # Para el puntaje solo cuentan los spreads de crédito comparables: EMBI (en dólares), España e Italia contra
        # el Bund (misma moneda) y el dato manual de Uruguay. Los spreads contra el Tesoro en moneda local son informativos.
        if r and r.get("valor") is not None and (r["tipo"] in ("EMBI", "UBI") or "Bund" in r["tipo"]):
            r["valor_score"] = max(0.0, r["valor"])
        x["riesgo"] = r

        # ---------------- tasa de referencia
        if p["id"] == "AR" and bcra.get("tamar"):
            x["tasa"] = {**bcra["tamar"], "nombre": "TAMAR bancos privados (TNA)",
                         "fuente": "BCRA", "nota": "Desde julio de 2025 el BCRA no fija una tasa de política: se toma la TAMAR."}
        elif tasas.get(p.get("bis")):
            t = tasas[p["bis"]]
            if p["id"] == "UY":
                x["tasa"] = {**t, "nombre": "Tasa interbancaria a 1 día (sigue a la TPM)", "fuente": "FMI (estadísticas monetarias, mensual)"}
            else:
                x["tasa"] = {**t, "nombre": "Tasa de política monetaria" + (" (BCE, depósito)" if p.get("bis") == "XM" else ""),
                             "fuente": "BIS (Banco de Pagos Internacionales)"}
        else:
            x["tasa"] = None

        # ---------------- inflación
        c = cpi.get(iso)
        if p["id"] == "AR" and tab.get("inflacion", {}).get("valor") is not None:
            ti = tab["inflacion"]
            if not c or ti.get("fecha", "")[:7] >= c.get("mes", ""):
                c = {**(c or {}), "mes": ti["fecha"][:7], "mensual": ti["valor"], "interanual": ti.get("interanual"), "tipo": "INDEC"}
        x["inflacion"] = ({**c, "fuente": "FMI (índice de precios nacional)" if c.get("tipo") == "CPI" else ("INDEC" if c.get("tipo") == "INDEC" else "FMI (índice armonizado de Eurostat)")}
                          if c else None)
        if not x["inflacion"] and ultimo_anio_weo(w, "PCPIPCH", anio) is not None:
            x["inflacion"] = {"interanual": rnd(ultimo_anio_weo(w, "PCPIEPCH", anio) or ultimo_anio_weo(w, "PCPIPCH", anio), 1),
                              "mes": f"{anio}e", "fuente": "FMI WEO (proyección)"}
        if x["tasa"] and x["inflacion"] and x["inflacion"].get("interanual") is not None:
            x["tasa_real"] = rnd(x["tasa"]["valor"] - x["inflacion"]["interanual"], 1)
        else:
            x["tasa_real"] = None

        # ---------------- desempleo y empleo
        x["desempleo"] = des.get(iso)
        if not x["desempleo"] and ultimo_anio_weo(w, "LUR", anio - 1) is not None:
            x["desempleo"] = {"valor": rnd(ultimo_anio_weo(w, "LUR", anio - 1), 1), "fecha": f"{anio - 1}-12-31", "periodo": str(anio - 1), "fuente": "FMI WEO"}
        x["tasa_empleo"] = (bm.get(iso) or {}).get("tasa_empleo")

        # ---------------- reservas
        res = None
        if p["id"] == "AR" and bcra.get("reservas"):
            res = {**{k: bcra["reservas"][k] for k in ("valor", "fecha")}, "fuente": "BCRA (diario)",
                   "serie": bcra["reservas"].get("serie", [])[-260:]}
        elif iso in iip:
            res = {"valor": iip[iso]["valor"], "fecha": iip[iso]["fecha"], "periodo": iip[iso]["periodo"],
                   "fuente": "FMI, posición de inversión internacional (trimestral)"}
        elif (bm.get(iso) or {}).get("reservas"):
            b = bm[iso]["reservas"]
            res = {"valor": b["valor"], "fecha": f"{b['anio']}-12-31", "periodo": b["anio"], "fuente": "Banco Mundial (anual)"}
        x["reservas"] = res

        # ---------------- macro anual del FMI (WEO)
        filas = {}
        for k in ("NGDPD", "NGDP_RPCH", "NGDPDPC", "PCPIPCH", "PCPIEPCH", "LUR", "GGXWDG_NGDP", "GGXCNL_NGDP", "GGXONLB_NGDP", "BCA_NGDPD", "LP"):
            filas[k] = {a: rnd(w.get(k, {}).get(str(a)), 2) for a in range(anio - 2, anio + 2)}
        x["weo"] = {"datos": filas, "ultimo_real": w.get("_ultimo_real", {}), "publicado": w.get("_publicado")}
        pbi = ultimo_anio_weo(w, "NGDPD", anio)
        x["pbi_usd"] = pbi
        x["crecimiento"] = rnd(ultimo_anio_weo(w, "NGDP_RPCH", anio), 1)
        x["deuda_pbi"] = rnd(ultimo_anio_weo(w, "GGXWDG_NGDP", anio), 1)
        x["res_fiscal"] = rnd(ultimo_anio_weo(w, "GGXCNL_NGDP", anio), 1)
        x["res_primario"] = rnd(ultimo_anio_weo(w, "GGXONLB_NGDP", anio), 1)
        x["cta_cte"] = rnd(ultimo_anio_weo(w, "BCA_NGDPD", anio), 1)
        x["reservas_pbi"] = rnd(res["valor"] / pbi * 100, 1) if res and pbi else None
        dcp = (bm.get(iso) or {}).get("deuda_cp_reservas")
        x["deuda_cp_reservas"] = {"valor": rnd(dcp["valor"], 0), "anio": dcp["anio"]} if dcp else None
        de = (bm.get(iso) or {}).get("deuda_externa")
        x["deuda_externa"] = {"valor": de["valor"], "anio": de["anio"]} if de else None

        # ---------------- calificación
        cal = calif.get(p["id"]) or {}
        nums = [n for n in (nota_num("sp", cal.get("sp")), nota_num("moodys", cal.get("moodys")), nota_num("fitch", cal.get("fitch"))) if n is not None]
        x["calificacion"] = {**cal, "num": rnd(statistics.fmean(nums), 1) if nums else None}
        # Enlaces a la fuente de cada dato (para entrar a ver el dato original)
        iso2 = {"AR": "AR", "BR": "BR", "CL": "CL", "UY": "UY", "CO": "CO", "MX": "MX", "PE": "PE", "ES": "ES", "IT": "IT", "JP": "JP", "TH": "TH", "US": "US", "DE": "DE"}[p["id"]]
        BCRA_PV = "https://www.bcra.gob.ar/PublicacionesEstadisticas/Principales_variables.asp"
        fx_url = {"AR": "https://www.bcra.gob.ar/PublicacionesEstadisticas/Tipos_de_cambios.asp",
                  "BRL": "https://www.bcb.gov.br/estabilidadefinanceira/historicocotacoes",
                  "CLP": "https://si3.bcentral.cl/Indicadoressiete/secure/Indicadoresdiarios.aspx",
                  "COP": "https://www.datos.gov.co/Econom-a-y-Finanzas/Tasa-de-Cambio-Representativa-del-Mercado-Historic/32sa-8pi3",
                  "PEN": "https://estadisticas.bcrp.gob.pe/estadisticas/series/diarias/resultados/PD04640PD/html",
                  "BCE": "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html"}
        if p["id"] == "AR":
            u_fx = fx_url["AR"]
        elif x["fx"] and "Europeo" in (x["fx"].get("fuente") or ""):
            u_fx = fx_url["BCE"]
        elif x["fx"] and "Yahoo" == (x["fx"].get("fuente") or "")[:5]:
            u_fx = f"https://finance.yahoo.com/quote/{p['fx']}"
        else:
            u_fx = fx_url.get(p["moneda"])
        r_ = x["riesgo"] or {}
        if p["id"] == "AR":
            u_r = "https://www.rava.com/cotizaciones/historico/riesgo-pais/hoy/"
        elif r_.get("tipo") == "EMBI":
            u_r = BCRD_PAGINA
        elif p.get("bono"):
            u_r = f"https://www.cnbc.com/quotes/{p['bono']}"
        else:
            u_r = None
        indc = p.get("indice") or {}
        x["fuentes"] = {
            "riesgo": u_r,
            "bono": f"https://www.cnbc.com/quotes/{p['bono']}" if p.get("bono") else None,
            "tasa": BCRA_PV if p["id"] == "AR" else ("https://data.imf.org/en/datasets/IMF.STA:MFS_IR" if p["id"] == "UY" else f"https://data.bis.org/topics/CBPOL/BIS%2CWS_CBPOL%2C1.0/D.{p['bis']}"),
            "inflacion": "https://www.indec.gob.ar/indec/web/Nivel4-Tema-3-5-31" if p["id"] == "AR" else "https://data.imf.org/en/datasets/IMF.STA:CPI",
            "desempleo": "https://ilostat.ilo.org/data/country-profiles/",
            "reservas": BCRA_PV if p["id"] == "AR" else "https://data.imf.org/en/datasets/IMF.STA:IIP",
            "weo": f"https://www.imf.org/external/datamapper/profile/{iso}",
            "fx": u_fx,
            "indice": "https://www.rava.com/perfil/MERVAL" if indc.get("tipo") == "merval" else (f"https://finance.yahoo.com/quote/{indc['ticker']}" if indc.get("ticker") else None),
            "calificacion": f"https://tradingeconomics.com/{SLUG_TE[p['id']]}/rating",
            "deuda_cp_reservas": f"https://data.worldbank.org/indicator/DT.DOD.DSTC.IR.ZS?locations={iso2}",
            "tasa_empleo": f"https://data.worldbank.org/indicator/SL.EMP.TOTL.SP.ZS?locations={iso2}",
            "deuda_externa": f"https://data.worldbank.org/indicator/DT.DOD.DECT.CD?locations={iso2}",
            "dolares": "https://argentinadatos.com/" if p["id"] == "AR" else None,
        }
        x["avisos"] = avis_p
        paises.append(x)

    # =================== indicadores, semáforos, puntajes y ranking
    defs = indicadores_def()
    for x in paises:
        x["ind"] = {}
        for k, d in defs.items():
            v = d["get"](x)
            if d.get("excluir") and d["excluir"](x):
                v = None
            x["ind"][k] = {"valor": v, "sem": semaforo(v, d) if v is not None else None}
    for k, d in defs.items():
        if not d.get("bloque"):
            continue
        vals = [(x["id"], x["ind"][k]["valor"]) for x in paises if x["ind"][k]["valor"] is not None]
        if len(vals) < 3:
            continue
        clave = d.get("orden", lambda v: v)
        orden = sorted(vals, key=lambda t: clave(t[1]), reverse=d["mejor"] == "alto")
        n = len(orden)
        # Empates: mismo puntaje
        for x in paises:
            v = x["ind"][k]["valor"]
            if v is None:
                continue
            peores = sum(1 for _, w2 in vals if (clave(w2) < clave(v) if d["mejor"] == "alto" else clave(w2) > clave(v)))
            x["ind"][k]["puntaje"] = round(100 * peores / (n - 1), 0)
    for x in paises:
        bloques = {}
        for b, peso in PESOS.items():
            ps = [x["ind"][k]["puntaje"] for k, d in defs.items() if d.get("bloque") == b and x["ind"][k].get("puntaje") is not None]
            bloques[b] = {"puntaje": round(statistics.fmean(ps), 0) if ps else None, "peso": peso, "n": len(ps)}
        x["bloques"] = bloques
        validos = [(v["puntaje"], v["peso"]) for v in bloques.values() if v["puntaje"] is not None]
        tot_peso = sum(pw for _, pw in validos)
        x["puntaje"] = round(sum(s * pw for s, pw in validos) / tot_peso, 0) if tot_peso >= 50 else None
    ranking = sorted([x for x in paises if x["puntaje"] is not None], key=lambda x: -x["puntaje"])
    for i, x in enumerate(ranking, 1):
        x["ranking"] = i

    medianas = {}
    for g, ids in GRUPOS.items():
        medianas[g] = {}
        for k in defs:
            vals = [x["ind"][k]["valor"] for x in paises if x["id"] in ids and x["ind"][k]["valor"] is not None]
            medianas[g][k] = rnd(statistics.median(vals), 2) if vals else None

    # Medianas de variaciones de mercado (índices en US$ y monedas)
    for g, ids in GRUPOS.items():
        for per in ("d", "s", "m", "ytd", "a12"):
            vi = [((x.get("indice") or {}).get("usd") or {}).get(per) for x in paises if x["id"] in ids]
            vf = [((x.get("fx") or {}) or {}).get(per) for x in paises if x["id"] in ids and x.get("fx")]
            vi = [v for v in vi if v is not None]
            vf = [v for v in vf if v is not None]
            medianas[g][f"indice_usd_{per}"] = rnd(statistics.median(vi), 2) if vi else None
            medianas[g][f"fx_{per}"] = rnd(statistics.median(vf), 2) if vf else None

    refs = {}
    for k, (t, nombre, unidad, dec) in REFERENCIAS.items():
        pts = yh.get(t, [])
        if k == "soja":
            pts = [(d, v * SOJA_FACTOR) for d, v in pts]
        if pts:
            refs[k] = {"nombre": nombre, "unidad": unidad, **variaciones(pts, dec), "url": f"https://finance.yahoo.com/quote/{t}"}
            if k == "ust10":  # en tasas importa la diferencia en puntos básicos, no el % de cambio
                f0 = dt.date.fromisoformat(pts[-1][0])
                ini = base_en(pts, f"{f0.year - 1}-12-31")
                refs[k]["d_pb"] = rnd((pts[-1][1] - pts[-2][1]) * 100, 0) if len(pts) > 1 else None
                refs[k]["ytd_pb"] = rnd((pts[-1][1] - ini) * 100, 0) if ini is not None else None
    for k, (cod, nombre) in EMBI_EXTRA.items():
        if embi.get(cod):
            refs["embi_" + k] = {"nombre": nombre, "unidad": "pb", **variaciones(embi[cod], 0),
                                 "url": BCRD_PAGINA}
            if (hoy - dt.date.fromisoformat(refs["embi_" + k]["fecha"])).days > 10:
                refs["embi_" + k]["viejo"] = True

    return {
        "actualizado": ahora().isoformat(timespec="minutes"),
        "macro_actualizado": macro.get("actualizado"),
        "macro_fechas": macro.get("_fechas", {}),
        "weo_publicado": next((x["weo"].get("publicado") for x in paises if x["weo"].get("publicado")), None),
        "referencias": refs,
        "paises": paises,
        "grupos": GRUPOS,
        "medianas": medianas,
        "indicadores": {k: {kk: vv for kk, vv in d.items() if kk not in ("get", "excluir", "orden")} for k, d in defs.items()},
        "pesos": PESOS,
        "calificaciones_verificadas": manual.get("calificaciones_verificadas"),
        "avisos": avisos,
    }


PESOS = {"liquidez": 30, "solvencia": 25, "fiscal": 25, "mercado": 20}


def semaforo(v, d):
    """0 verde, 1 amarillo, 2 naranja, 3 rojo según los umbrales del indicador."""
    if d.get("orden"):
        v = d["orden"](v)
    u = d["umbrales"]
    if d["mejor"] == "alto":
        return 0 if v >= u[0] else 1 if v >= u[1] else 2 if v >= u[2] else 3
    return 0 if v <= u[0] else 1 if v <= u[1] else 2 if v <= u[2] else 3


def indicadores_def():
    def g(*ruta):
        def f(x):
            o = x
            for r in ruta:
                if o is None:
                    return None
                o = o.get(r) if isinstance(o, dict) else None
            return o
        return f

    reserva = lambda x: x["moneda_reserva"]  # noqa: E731
    return {
        # ---- liquidez externa
        "reservas_pbi": {"nombre": "Reservas / PBI", "unidad": "%", "bloque": "liquidez", "mejor": "alto", "umbrales": [20, 10, 5],
                         "get": g("reservas_pbi"), "excluir": reserva,
                         "texto": "Reservas internacionales brutas sobre el PBI del año en dólares. No aplica a quien emite una moneda de reserva (dólar, euro)."},
        "deuda_cp_reservas": {"nombre": "Deuda externa de corto plazo / reservas", "unidad": "%", "bloque": "liquidez", "mejor": "bajo",
                              "umbrales": [50, 100, 150], "get": g("deuda_cp_reservas", "valor"), "excluir": reserva,
                              "texto": "Deuda externa que vence en menos de un año sobre reservas (Banco Mundial, anual; solo emergentes). Por encima de 100% las reservas no alcanzan para cubrirla (regla de Guidotti-Greenspan)."},
        "cta_cte": {"nombre": "Cuenta corriente / PBI", "unidad": "%", "bloque": "liquidez", "mejor": "alto", "umbrales": [0, -2, -4],
                    "get": g("cta_cte"), "texto": "Saldo de cuenta corriente del año (FMI). Negativo: el país necesita financiamiento externo."},
        # ---- solvencia
        "deuda_pbi": {"nombre": "Deuda pública / PBI", "unidad": "%", "bloque": "solvencia", "mejor": "bajo", "umbrales": [60, 90, 120],
                      "get": g("deuda_pbi"), "texto": "Deuda bruta del gobierno general sobre PBI (FMI). En Japón casi toda es en yenes y en manos locales: pesa menos de lo que parece."},
        "calificacion": {"nombre": "Calificación (promedio)", "unidad": "", "bloque": "solvencia", "mejor": "alto", "umbrales": [14, 11, 8],
                         "get": g("calificacion", "num"),
                         "texto": "Promedio de S&P, Moody's y Fitch en escala numérica (AAA = 20; BBB- = 11, último escalón de grado de inversión; B- = 5)."},
        # ---- fiscal y monetario
        "res_fiscal": {"nombre": "Resultado fiscal / PBI", "unidad": "%", "bloque": "fiscal", "mejor": "alto", "umbrales": [-1, -3, -5],
                       "get": g("res_fiscal"), "texto": "Resultado financiero (después de intereses) del gobierno general del año (FMI)."},
        "inflacion": {"nombre": "Inflación interanual", "unidad": "%", "bloque": "fiscal", "mejor": "bajo", "umbrales": [4, 8, 20],
                      "get": g("inflacion", "interanual"), "orden": lambda v: abs(v - 2) + 2 if v < 0 else v,
                      "texto": "Variación de precios al consumidor de los últimos 12 meses."},
        "tasa_real": {"nombre": "Tasa real", "unidad": "pp", "bloque": "fiscal", "mejor": "bajo", "umbrales": [2, 4, 8],
                      "get": g("tasa_real"), "orden": lambda v: abs(v - 2),
                      "texto": "Tasa de referencia menos inflación interanual. Lo sano es una tasa real positiva y moderada (~2 puntos): muy negativa licúa ahorros, muy alta muestra tensión."},
        # ---- mercado
        "riesgo": {"nombre": "Riesgo país / spread", "unidad": "pb", "bloque": "mercado", "mejor": "bajo", "umbrales": [200, 400, 700],
                   "get": g("riesgo", "valor_score"),
                   "texto": "EMBI de JP Morgan para América Latina. España e Italia: diferencia de su bono a 10 años contra el alemán (misma moneda). Japón, Tailandia y Alemania: diferencia contra el Tesoro de EE.UU. solo informativa (bonos en distinta moneda, no mide riesgo de crédito): no entra al puntaje."},
        "vol_fx": {"nombre": "Volatilidad de la moneda (3 meses)", "unidad": "%", "bloque": "mercado", "mejor": "bajo", "umbrales": [8, 12, 20],
                   "get": g("fx", "vol3m"), "texto": "Desvío anualizado de las variaciones diarias contra el dólar de los últimos 3 meses."},
        "indice_usd": {"nombre": "Bolsa en US$, 12 meses", "unidad": "%", "bloque": "mercado", "mejor": "alto", "umbrales": [10, 0, -10],
                       "get": g("indice", "usd", "a12"), "texto": "Variación del índice bursátil medido en dólares en los últimos 12 meses."},
        # ---- informativos (con semáforo, fuera del ranking)
        "desempleo": {"nombre": "Desempleo", "unidad": "%", "mejor": "bajo", "umbrales": [5, 8, 12], "get": g("desempleo", "valor"),
                      "texto": "Tasa de desocupación más reciente (OIT). Las metodologías difieren entre países."},
        "crecimiento": {"nombre": "Crecimiento del PBI", "unidad": "%", "mejor": "alto", "umbrales": [3, 1.5, 0], "get": g("crecimiento"),
                        "texto": "Variación real del PBI del año (FMI)."},
        "res_primario": {"nombre": "Resultado primario / PBI", "unidad": "%", "mejor": "alto", "umbrales": [1, 0, -2], "get": g("res_primario"),
                         "texto": "Resultado antes de intereses (FMI)."},
    }


# ============================================================================= HISTORIA LARGA (gráficos de 1 mes a 10 años)
SERIES = DIR / "series.json"
SLUG_TE = {"AR": "argentina", "BR": "brazil", "CL": "chile", "UY": "uruguay", "CO": "colombia", "MX": "mexico", "PE": "peru",
           "ES": "spain", "IT": "italy", "JP": "japan", "TH": "thailand", "US": "united-states", "DE": "germany"}


def comprimir(pts, hoy: dt.date):
    """Diario los últimos 200 días, semanal hasta 5 años y mensual hasta 10 años (así el archivo queda liviano)."""
    d200 = (hoy - dt.timedelta(days=200)).isoformat()
    d5 = (hoy - dt.timedelta(days=1830)).isoformat()
    d10 = (hoy - dt.timedelta(days=3700)).isoformat()
    out, ult = [], None
    for d, v in sorted(pts):
        if d < d10 or v is None:
            continue
        clave = d if d >= d200 else (dt.date.fromisoformat(d).isocalendar()[:2] if d >= d5 else d[:7])
        a = abs(v)
        x = round(v, 4) if a < 10 else round(v, 2) if a < 10000 else round(v)
        if clave != ult:
            out.append([d, x])
            ult = clave
        else:
            out[-1] = [d, x]
    return out


def completar_merval_sp(avisos):
    """Completa (una sola vez) los cierres diarios del S&P Merval desde 2016 con las páginas históricas de Rava."""
    arch = DIR / "merval_sp.json"
    datos = cargar(arch, {"cierres": {}})
    c = datos.get("cierres", {})
    if c and min(c) <= "2016-01-15":
        return
    try:
        sys.path.insert(0, str(ROOT / "scripts"))
        import update_data as U  # noqa: E402
    except Exception as e:
        avisos.append(f"Merval histórico: {e}")
        return
    hasta = min(c) if c else "2026-10-17"
    y, m = 2016, 1
    nuevos = 0
    while f"{y}-{m:02d}" < hasta[:7] or (f"{y}-{m:02d}" == hasta[:7] and not c):
        try:
            for d, v in U.rava_cierres(f"https://www.rava.com/cotizaciones/historico/merval/{y}/{m:02d}", 5000, 6000000).items():
                if d <= "2026-10-16":
                    c.setdefault(d, v)
                    nuevos += 1
        except Exception as e:
            avisos.append(f"Merval histórico {y}-{m:02d}: {e}")
        time.sleep(1.2)
        y, m = (y + (m == 12), m % 12 + 1)
    if nuevos:
        datos["cierres"] = dict(sorted(c.items()))
        datos["_nota"] = ("Cierres diarios del S&P Merval desde 2016 hasta el 16/10/2026 (último día del índice), de las páginas "
                          "históricas de Rava. Base del empalme con el MSCI Merval.")
        guardar(arch, datos)


def historia_larga(macro: dict, avisos: list):
    """Arma data/paises/series.json (una vez por día): moneda, bolsa (local y US$), riesgo país y reservas de hasta 10 años."""
    import yfinance as yf

    hoy = ahora().date()
    completar_merval_sp(avisos)
    tks = sorted({p["fx"] for p in PAISES if p.get("fx")} | {p["indice"]["ticker"] for p in PAISES if p.get("indice") and p["indice"].get("ticker")})
    yl = {}
    try:
        df = yf.download(tks, period="10y", interval="1d", group_by="ticker", auto_adjust=False, progress=False, threads=False)
        for t in tks:
            try:
                c = df[t]["Close"].dropna()
                yl[t] = [(i.strftime("%Y-%m-%d"), float(v)) for i, v in c.items() if i.weekday() < 5]
            except Exception:
                pass
    except Exception as e:
        avisos.append(f"Historia Yahoo: {e}")

    def hist_ad(ruta):
        try:
            j = get(f"https://api.argentinadatos.com/v1/{ruta}", timeout=90).json()
            return sorted((x["fecha"][:10], num(x.get("venta", x.get("valor")))) for x in j if x.get("fecha"))
        except Exception as e:
            avisos.append(f"Historia argentinadatos ({ruta}): {e}")
            return []

    may = [(d, v) for d, v in hist_ad("cotizaciones/dolares/mayorista") if v]
    ccl = dict((d, v) for d, v in hist_ad("cotizaciones/dolares/contadoconliqui") if v)
    riesgo_ar = [(d, v) for d, v in hist_ad("finanzas/indices/riesgo-pais") if v]

    embi = {}
    try:
        embi = bcrd_embi((hoy - dt.timedelta(days=3700)).isoformat())
    except Exception as e:
        avisos.append(f"Historia EMBI (BCRD): {e}")

    out = {}
    of = macro.get("fx", {})
    for p in PAISES:
        o = {}
        # moneda local por dólar
        fx = {}
        if p["id"] == "AR":
            fx = dict(may)
        elif p.get("fx"):
            base = yl.get(p["fx"], [])
            if p.get("fx_inv"):
                base = [(d, 1 / v) for d, v in base if v]
            fx = dict(despike(base, final=False))
            fx.update(dict((of.get(p["moneda"]) or {}).get("pts", [])))
        if fx:
            o["fx"] = comprimir(fx.items(), hoy)
        # bolsa
        ind = p.get("indice")
        if ind and ind.get("tipo") == "merval":
            loc = merval_serie({})
            o["idx_local"] = comprimir(loc, hoy)
            o["idx_usd"] = comprimir([(d, v / ccl[d]) for d, v in loc if ccl.get(d)], hoy)
        elif ind and yl.get(ind["ticker"]):
            pts = yl[ind["ticker"]]
            if p["id"] == "US":
                loc = usd = pts
            elif ind["moneda"] == "local":
                loc, usd = pts, [(d, v / fx[d]) for d, v in pts if fx.get(d)]
            else:
                usd, loc = pts, [(d, v * fx[d]) for d, v in pts if fx.get(d)]
            o["idx_local"] = comprimir(loc, hoy)
            o["idx_usd"] = comprimir(usd, hoy)
        # riesgo país
        if p["id"] == "AR":
            r = dict(riesgo_ar)
            r.update(cargar(HIST_TABLERO, {}).get("riesgo_ar", {}))
            o["riesgo"] = comprimir(r.items(), hoy)
        elif p.get("embi") and embi.get(p["embi"]):
            o["riesgo"] = comprimir(embi[p["embi"]], hoy)
        # reservas (Argentina, diario del BCRA)
        if p["id"] == "AR":
            try:
                o["reservas"] = comprimir(bcra_serie(1, 3700), hoy)
            except Exception as e:
                avisos.append(f"Historia reservas BCRA: {e}")
        out[p["id"]] = o
    guardar(SERIES, {"actualizado": ahora().isoformat(timespec="minutes"),
                     "_nota": "Historia para los gráficos de la página Países: diaria los últimos 200 días, semanal hasta 5 años y mensual hasta 10 años.",
                     "paises": out})


def main():
    forzar = "--macro" in sys.argv
    avisos: list[str] = []
    macro = cargar(MACRO, {})
    viejo = True
    if macro.get("actualizado"):
        try:
            viejo = (ahora() - dt.datetime.fromisoformat(macro["actualizado"])).total_seconds() > 20 * 3600
        except Exception:
            viejo = True
    if forzar or viejo:
        avisos_m: list[str] = []
        macro = actualizar_macro(macro, avisos_m)
        macro["avisos"] = avisos_m
        guardar(MACRO, macro)
    if forzar or viejo or not SERIES.exists() or "--historia" in sys.argv:
        av_h: list[str] = []
        try:
            historia_larga(macro, av_h)
        except Exception as e:
            av_h.append(f"Historia de los gráficos: {e}")
        avisos += [f"(historia) {a}" for a in av_h]
    # Monedas oficiales: se renuevan cada 3 horas (publican una vez por día, a distintas horas)
    try:
        f_fx = dt.datetime.fromisoformat(macro.get("_fechas", {}).get("fx", "2000-01-01T00:00-03:00"))
    except Exception:
        f_fx = dt.datetime(2000, 1, 1, tzinfo=TZ_AR)
    if forzar or (ahora() - f_fx).total_seconds() > 3 * 3600:
        av_fx: list[str] = []
        nuevo = fx_oficiales(av_fx)
        if nuevo:
            macro.setdefault("fx", {}).update(nuevo)
            macro.setdefault("_fechas", {})["fx"] = ahora().isoformat(timespec="minutes")
            guardar(MACRO, macro)
        avisos += av_fx
    avisos += [f"(macro) {a}" for a in macro.get("avisos", [])]
    yh = yahoo(avisos)
    bonos = cnbc_bonos(avisos)
    # EMBI por país: el BCRD publica una vez por día; se baja cada 3 horas y se guarda el último año en macro.json
    try:
        f_e = dt.datetime.fromisoformat(macro.get("_fechas", {}).get("embi", "2000-01-01T00:00-03:00"))
    except Exception:
        f_e = dt.datetime(2000, 1, 1, tzinfo=TZ_AR)
    if forzar or (ahora() - f_e).total_seconds() > 3 * 3600 or not macro.get("embi"):
        try:
            desde = (ahora().date() - dt.timedelta(days=420)).isoformat()
            macro["embi"] = {k: [list(x) for x in v] for k, v in bcrd_embi(desde).items()}
            macro.setdefault("_fechas", {})["embi"] = ahora().isoformat(timespec="minutes")
            guardar(MACRO, macro)
        except Exception as e:
            avisos.append(f"EMBI (BCRD): {e} (se usa el último dato guardado)")
    embi = {k: [tuple(x) for x in v] for k, v in macro.get("embi", {}).items()}
    out = armar(macro, yh, bonos, embi, avisos)
    guardar(OUT, out)
    print(f"Países: {len(out['paises'])} · avisos: {len(avisos)}")
    for a in avisos:
        print("  -", a)


if __name__ == "__main__":
    main()
