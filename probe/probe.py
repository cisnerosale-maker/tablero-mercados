import json, time, traceback, requests, sys
H={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36","Accept":"*/*"}
R={}
def t(name,url,n=3000,**kw):
    try:
        r=requests.get(url,headers={**H,**kw.pop("headers",{})},timeout=40,**kw)
        R[name]={"status":r.status_code,"len":len(r.content),"ct":r.headers.get("content-type"),"body":r.text[:n]}
    except Exception as e:
        R[name]={"error":repr(e)[:400]}
C="ARG/BRA/CHL/URY/COL/ESP/ITA/THA/JPN/USA/DEU/MEX/PER"
for ind in ["NGDPD","GGXWDG_NGDP","GGXCNL_NGDP","GGXONLB_NGDP","LUR","PCPIPCH","BCA_NGDPD","NGDP_RPCH"]:
    t("imf_"+ind,f"https://www.imf.org/external/datamapper/api/v1/{ind}/{C}?periods=2024,2025,2026",n=4000)
t("wb_res","https://api.worldbank.org/v2/country/AR;BR;CL;UY;CO;ES;IT;TH;JP;US;DE;MX;PE/indicator/FI.RES.TOTL.CD?format=json&mrv=2&per_page=100",n=2500)
t("wb_stdebt","https://api.worldbank.org/v2/country/AR;BR;CL;UY;CO;TH;MX;PE/indicator/DT.DOD.DSTC.IR.ZS?format=json&mrv=2&per_page=100",n=2500)
t("bis_v1","https://stats.bis.org/api/v1/data/WS_CBPOL/D.AR+BR+CL+CO+UY+TH+JP+US+XM+MX+PE?lastNObservations=1&format=csv",n=5000)
t("bis_v2","https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/D.AR+BR+CL+CO+UY+TH+JP+US+XM+MX+PE?lastNObservations=1&format=csv",n=5000)
t("dbn_bis","https://api.db.nomics.world/v22/series/BIS/WS_CBPOL/D.AR?observations=1&format=json",n=1500)
t("dbn_ifs_cpi","https://api.db.nomics.world/v22/series/IMF/IFS/M.AR.PCPI_PC_CP_A_PT?observations=1",n=1500)
t("dbn_imf_providers","https://api.db.nomics.world/v22/providers/IMF",n=4000)
t("imf_api_dataflow","https://api.imf.org/external/sdmx/2.1/dataflow",n=200)
try:
    r=requests.get("https://api.imf.org/external/sdmx/2.1/dataflow",headers=H,timeout=60)
    import re
    ids=re.findall(r'<str:Dataflow[^>]*id="([^"]+)"[^>]*agencyID="([^"]+)"',r.text)
    R["imf_api_dataflow_ids"]=ids[:400]
except Exception as e: R["imf_api_dataflow_ids"]=repr(e)
syms="US10Y|DE10Y-DE|JP10Y-JP|IT10Y-IT|ES10Y-ES|BR10Y-BR|MX10Y-MX|CL10Y-CL|CO10Y-CO|TH10Y-TH|PE10Y-PE|UY10Y-UY|AR10Y-AR|US5YCDS|BR5YCDS"
t("cnbc",f"https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols={syms}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1",n=12000)
t("bcrp","https://estadisticas.bcrp.gob.pe/estadisticas/series/api/PD04710XD-PD04711XD-PD04713XD-PD04715XD-PD38581XD-PD04709XD-PD04708XD-PD38580XD/json/2026-11-20/2026-12-02",n=4000)
t("wgb","https://www.worldgovernmentbonds.com/",n=1500)
t("wgb_ur","https://www.worldgovernmentbonds.com/country/uruguay/",n=1500)
t("bcra_v4","https://api.bcra.gob.ar/estadisticas/v4.0/monetarias",n=60000)
t("bcra_v3","https://api.bcra.gob.ar/estadisticas/v3.0/monetarias",n=60000)
t("dolarapi","https://dolarapi.com/v1/dolares",n=3000)
t("fred_jp10","https://fred.stlouisfed.org/graph/fredgraph.csv?id=IRLTLT01JPM156N",n=300)
t("rafap","https://www.rafap.com.uy/mvdcms/",n=500)
t("bevsa_ubi","https://web.bevsa.com.uy/CurvasVectorPrecios/CurvasIndices/ubi.aspx",n=1500)
import yfinance as yf
tk=["^MERV","^BVSP","^IPSA","ECH","^COLCAP","ICOLCAP.CL","GXG","^MXX","^SPBLPGPT","EPU","^IBEX","FTSEMIB.MI","^SET.BK","^N225","^GSPC","^GDAXI","DX-Y.NYB","^VIX","^TNX","ARS=X","BRL=X","CLP=X","UYU=X","COP=X","EURUSD=X","THB=X","JPY=X","MXN=X","PEN=X","GC=F","BZ=F","ZS=F","ARGT","EWZ","EWW","EWJ","EWI","EWP","THD","^TYX","^IRX"]
df=yf.download(tk,period="1mo",interval="1d",group_by="ticker",auto_adjust=False,progress=False,threads=False)
Y={}
for x in tk:
    try:
        c=df[x]["Close"].dropna(); Y[x]=[str(c.index[-1].date()),float(c.iloc[-1]),len(c)]
    except Exception as e: Y[x]=repr(e)[:100]
R["yahoo"]=Y
json.dump(R,open("probe/out.json","w"),ensure_ascii=False,indent=1)
