"""Prueba de fuentes de riesgo país (EMBI) para América Latina: Ipeadata y BCRP mensual."""
import requests

H = {"User-Agent": "Mozilla/5.0 (Tablero de Mercados; actualizacion automatica)"}
try:
    r = requests.get("http://www.ipeadata.gov.br/api/odata4/Metadados?$filter=contains(SERNOME,'EMBI')", headers=H, timeout=90)
    print("IPEA meta", r.status_code)
    for m in r.json().get("value", []):
        print("IPEA", m.get("SERCODIGO"), "|", m.get("SERNOME"), "|", m.get("PERNOME"), "|", m.get("SERMAXDATA"), "|", m.get("SERATUALIZACAO"))
except Exception as e:
    print("IPEA error", e)
try:
    r = requests.get("http://www.ipeadata.gov.br/api/odata4/ValoresSerie(SERCODIGO='JPM366_EMBI366')", headers=H, timeout=90)
    v = r.json().get("value", [])
    print("IPEA EMBI BR ultimos", v[-5:])
except Exception as e:
    print("IPEA valores error", e)
for cod in ["PN01129XM", "PN01130XM", "PN01131XM", "PN01132XM", "PN01133XM", "PN01134XM", "PN01135XM", "PN01136XM", "PN01137XM", "PN01138XM"]:
    try:
        r = requests.get(f"https://estadisticas.bcrp.gob.pe/estadisticas/series/api/{cod}/json/2026-1/2026-12", headers=H, timeout=60)
        j = r.json()
        print("BCRP mensual", cod, j["config"]["series"][0]["name"][-60:], [(p["name"], p["values"][0]) for p in j["periods"]][-4:])
    except Exception as e:
        print("BCRP mensual", cod, "error", e)
