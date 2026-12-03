import io, requests, pandas as pd
r = requests.get("https://cdn.bancentral.gov.do/documents/entorno-internacional/documents/Serie_Historica_Spread_del_EMBI.xlsx", headers={"User-Agent": "Mozilla/5.0 (Tablero de Mercados)"}, timeout=120)
print(r.status_code, len(r.content), r.headers.get("last-modified"))
df = pd.read_excel(io.BytesIO(r.content), sheet_name=0, header=None)
for i in range(df.shape[0] - 4, df.shape[0]):
    print(i, repr(df.iat[i, 0]), type(df.iat[i, 0]), [df.iat[i, j] for j in range(1, 8)])
