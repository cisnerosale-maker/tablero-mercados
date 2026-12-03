"""Busca una fuente diaria del EMBI por país: BCRA (API y archivos del Informe Monetario Diario) y datulis.com."""
import io
import re
import requests
import pandas as pd

H = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)"}
B = "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/"
try:
    j = requests.get("https://api.bcra.gob.ar/estadisticas/v4.0/monetarias", headers=H, timeout=90).json()
    res = j.get("results", [])
    print("API total", len(res))
    for x in res:
        d = x.get("descripcion", "")
        if re.search(r"EMBI|[Rr]iesgo|[Ss]pread|Brasil|Chile|M[eé]xico|Colombia|Uruguay|Per[uú]", d):
            print("API", x.get("idVariable"), d[:120], x.get("ultFechaInformada"), x.get("ultValorInformado"))
except Exception as e:
    print("API error", e)

for f in ["infomondia.xls", "seriese.xls"]:
    try:
        r = requests.get(B + f, headers=H, timeout=120)
        print("ARCHIVO", f, r.status_code, len(r.content))
        if r.status_code != 200:
            continue
        hojas = pd.read_excel(io.BytesIO(r.content), sheet_name=None, header=None)
        print("  hojas", list(hojas)[:40])
        for nombre, df in hojas.items():
            txt = df.astype(str)
            for i, fila in txt.iterrows():
                linea = " | ".join(v for v in fila.tolist() if v not in ("nan", "NaT"))
                if re.search(r"EMBI|[Rr]iesgo [Pp]a[ií]s|Country risk", linea):
                    print("  ", f, nombre, i, linea[:300])
    except Exception as e:
        print("ARCHIVO", f, "error", e)

for u in ["https://datulis.com/monetario-y-financiero/riesgo-pais/brasil", "https://datulis.com/robots.txt"]:
    try:
        r = requests.get(u, headers=H, timeout=60)
        t = r.text
        print("DATULIS", u, r.status_code, len(t))
        print("   apis:", sorted(set(re.findall(r'https?://[^"\'\s<>]*(?:api|json|csv)[^"\'\s<>]*', t)))[:30])
        if "robots" in u:
            print(t[:1500])
        else:
            i = t.find("188")
            print("   texto:", re.sub(r"<[^>]+>", " ", t)[:100] if i < 0 else re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t[max(0, i - 600):i + 400])))
    except Exception as e:
        print("DATULIS", u, "error", e)
