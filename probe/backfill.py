"""Busca el archivo del EMBI por país que publica el Banco Central de la República Dominicana (fuente que usa Datulis)."""
import io
import re
import requests
import pandas as pd

H = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)"}
links = set()
for u in ["https://www.bancentral.gov.do/a/d/2585-entorno-internacional", "https://www.bancentral.gov.do/a/d/2585",
          "https://www.bancentral.gov.do/SectorExterno/HistoricoEMBI"]:
    try:
        r = requests.get(u, headers=H, timeout=60)
        print("PAGINA", u, r.status_code, len(r.text))
        for l in re.findall(r'href="([^"]+)"', r.text):
            if re.search(r"(?i)embi|spread|riesgo", l):
                links.add(l if l.startswith("http") else "https://www.bancentral.gov.do" + l)
        for m in re.finditer(r"(?i)embi", r.text):
            print("   ctx:", re.sub(r"\s+", " ", r.text[max(0, m.start() - 200):m.start() + 200])[:400])
            break
    except Exception as e:
        print("PAGINA", u, "error", e)
cands = list(links) + [
    "https://cdn.bancentral.gov.do/documents/entorno-internacional/documents/Serie_Historica_Spread_del_EMBI.xlsx",
    "https://cdn.bancentral.gov.do/documents/entorno-internacional/documents/serie_historica_spread_del_embi.xlsx",
]
print("LINKS", cands)
for u in cands:
    try:
        r = requests.get(u, headers=H, timeout=90)
        print("ARCHIVO", u, r.status_code, len(r.content), r.headers.get("content-type"))
        if r.status_code == 200 and len(r.content) > 5000 and "html" not in (r.headers.get("content-type") or ""):
            hojas = pd.read_excel(io.BytesIO(r.content), sheet_name=None, header=None)
            for n, df in hojas.items():
                print("  hoja", n, df.shape)
                print(df.head(12).to_string()[:2500])
                print(df.tail(4).to_string()[:1500])
            break
    except Exception as e:
        print("ARCHIVO", u, "error", e)
