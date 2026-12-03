import json, re, requests
H = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)", "Accept": "*/*"}
CSV = {"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}
R = {}


def g(url, **kw):
    return requests.get(url, headers={**H, **kw.pop("headers", {})}, timeout=90, **kw)


def t(name, url, n=3000, **kw):
    try:
        r = g(url, **kw)
        R[name] = {"status": r.status_code, "len": len(r.content), "body": r.text[:n]}
    except Exception as e:
        R[name] = {"error": repr(e)[:300]}


try:
    r = g("https://api.imf.org/external/sdmx/2.1/dataflow")
    R["imf_urns"] = sorted(set(re.findall(r'Dataflow=([^:"]+):([^(\"]+)\(', r.text)))
except Exception as e:
    R["imf_urns"] = repr(e)

B = "https://api.imf.org/external/sdmx/2.1/data/"
P = "ARG+BRA+CHL+URY+COL+ESP+ITA+THA+JPN+USA+DEU+MEX+PER"
t("weo", B + f"IMF.RES,WEO/{P}.NGDPD+GGXWDG_NGDP+GGXCNL_NGDP+LUR+PCPIPCH.A?startPeriod=2025&endPeriod=2026", n=4000, headers=CSV)
t("weo_all", B + "IMF.RES,WEO/ARG..A?startPeriod=2026&endPeriod=2026", n=30000, headers=CSV)
t("cpi", B + f"IMF.STA,CPI/{P}....M?lastNObservations=1", n=30000, headers=CSV)
t("ls", B + "IMF.STA,LS/ARG+CHL+JPN...?lastNObservations=1", n=20000, headers=CSV)
t("mfsir", B + "IMF.STA,MFS_IR/ARG+URY+THA..M?lastNObservations=1", n=15000, headers=CSV)
t("ilo", f"https://sdmx.ilo.org/rest/data/ILO,DF_UNE_DEAP_SEX_AGE_RT/{P}..UNE_DEAP_RT.SEX_T.AGE_YTHADULT_YGE15?lastNObservations=1&format=csv", n=8000)
json.dump(R, open("probe/out.json", "w"), ensure_ascii=False, indent=1)
