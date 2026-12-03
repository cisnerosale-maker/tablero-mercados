import json, re, requests
H = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)", "Accept": "*/*"}
R = {}


def g(url, **kw):
    return requests.get(url, headers={**H, **kw.pop("headers", {})}, timeout=60, **kw)


def t(name, url, n=3000, **kw):
    try:
        r = g(url, **kw)
        R[name] = {"status": r.status_code, "len": len(r.content), "body": r.text[:n]}
    except Exception as e:
        R[name] = {"error": repr(e)[:300]}


# FMI: API SDMX oficial (api.imf.org)
try:
    r = g("https://api.imf.org/external/sdmx/2.1/dataflow")
    R["imf_names"] = re.findall(r'<str:Dataflow[^>]*?id="([^"]+)"[^>]*>\s*<com:Name[^>]*>([^<]+)', r.text)[:400]
    R["imf_df_sample"] = re.findall(r'<str:Dataflow[^>]*>', r.text)[:3]
except Exception as e:
    R["imf_names"] = repr(e)
for nm in ["WEO", "CPI", "IRFCL", "LS", "QGFS", "ER", "MFS_IR", "IFS"]:
    try:
        r = g(f"https://api.imf.org/external/sdmx/2.1/dataflow/all/{nm}/latest?references=datastructure")
        R["imf_dims_" + nm] = [r.status_code, re.findall(r'<str:Dimension [^>]*id="([^"]+)"', r.text), re.findall(r'<str:Dataflow[^>]*>', r.text)[:1]]
    except Exception as e:
        R["imf_dims_" + nm] = repr(e)

# OIT y OCDE (SDMX oficiales)
t("ilo", "https://sdmx.ilo.org/rest/data/ILO,DF_UNE_DEAP_SEX_AGE_RT/ARG+BRA+CHL+URY+COL+ESP+ITA+THA+JPN+USA+DEU+MEX+PER..SEX_T.AGE_YTHADULT_YGE15?lastNObservations=1&format=csv", n=6000)
t("oecd_cpi", "https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0/ARG+BRA+CHL+COL+ESP+ITA+JPN+USA+DEU+MEX.M.N.CPI.PA._T.N.GY?lastNObservations=1", n=6000, headers={"Accept": "application/vnd.sdmx.data+csv; charset=utf-8"})

# BCRP: listas de series EMBIG (para encontrar Uruguay)
t("bcrp_mens_list", "https://estadisticas.bcrp.gob.pe/estadisticas/series/mensuales/indicadores-de-riesgo-para-paises-emergentes-embig", n=20000)

# CNBC: otros códigos de bonos a 10 años
syms = "COL10Y|CO10YT=RR|PE10YT=RR|UY10YT=RR|CO10Y|PE10Y|UY10Y|GB10Y-GB"
t("cnbc2", f"https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols={syms}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1", n=8000)
t("bcb_ipca", "https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/3?formato=json", n=400)

import yfinance as yf
Y = {}
for x in ["^SET.BK", "^SET", "^SPBLPGPT", "^MERV", "^IPSA"]:
    try:
        h = yf.Ticker(x).history(period="3mo")
        Y[x] = [str(h.index[-1].date()), float(h["Close"].iloc[-1]), len(h)] if len(h) else "vacío"
    except Exception as e:
        Y[x] = repr(e)[:80]
R["yahoo"] = Y
json.dump(R, open("probe/out.json", "w"), ensure_ascii=False, indent=1)
