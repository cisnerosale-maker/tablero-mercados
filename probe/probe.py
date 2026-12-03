import json, re, requests, csv, io
H = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)", "Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}
B = "https://api.imf.org/external/sdmx/2.1/data/"
R = {}


def rows(url):
    r = requests.get(url, headers=H, timeout=120)
    return r.status_code, list(csv.DictReader(io.StringIO(r.text))) if r.ok else r.text[:300]


try:
    r = requests.get("https://api.imf.org/external/sdmx/2.1/dataflow/all/IIP/latest?references=datastructure", headers={"User-Agent": H["User-Agent"]}, timeout=90)
    R["iip_dims"] = re.findall(r'<str:Dimension [^>]*id="([^"]+)"', r.text)
except Exception as e:
    R["iip_dims"] = repr(e)
for name, url, cols in [
    ("weo", B + "IMF.RES,WEO/ARG+JPN..A?startPeriod=2026&endPeriod=2026", ["COUNTRY", "INDICATOR", "TIME_PERIOD", "OBS_VALUE", "SCALE", "UNIT", "SERIES_NAME"]),
    ("cpi", B + "IMF.STA,CPI/ARG+ESP+THA.....?startPeriod=2026-09", ["COUNTRY", "INDEX_TYPE", "COICOP_1999", "TYPE_OF_TRANSFORMATION", "FREQUENCY", "TIME_PERIOD", "OBS_VALUE"]),
    ("iip", B + "IMF.STA,IIP/BRA?lastNObservations=1", None),
    ("ls", B + "IMF.STA,LS/ARG+THA+URY...?startPeriod=2026", ["COUNTRY", "INDICATOR", "TYPE_OF_TRANSFORMATION", "FREQUENCY", "TIME_PERIOD", "OBS_VALUE", "SERIES_NAME"]),
]:
    try:
        st, rs = rows(url)
        if isinstance(rs, str):
            R[name] = [st, rs]
            continue
        if cols is None:
            cols = [c for c in rs[0].keys() if len(c) < 30][:14] if rs else []
            R[name + "_cols"] = list(rs[0].keys()) if rs else []
        R[name] = [st, len(rs), [{c: (x.get(c) or "")[:90] for c in cols} for x in rs[:400]]]
    except Exception as e:
        R[name] = repr(e)
json.dump(R, open("probe/out.json", "w"), ensure_ascii=False, indent=1)
