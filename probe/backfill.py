"""Carga única: cierres diarios del S&P Merval (sep-2024 a 16/10/2026) desde las páginas históricas mensuales de Rava.
Yahoo dejó de devolver la historia del ^MERV cuando S&P dejó de calcular el índice."""
import json
import sys
import time

sys.path.insert(0, "scripts")
import update_data as U  # noqa: E402

out = {}
meses = [(y, m) for y in (2024, 2025, 2026) for m in range(1, 13) if (2024, 9) <= (y, m) <= (2026, 10)]
for y, m in meses:
    url = f"https://www.rava.com/cotizaciones/historico/merval/{y}/{m:02d}"
    try:
        c = U.rava_cierres(url, 300000, 6000000)
        out.update({d: v for d, v in c.items() if d <= "2026-10-16"})
        print(url, len(c))
    except Exception as e:
        print(url, "error", e)
    time.sleep(1.5)
for dia in ("02", "09", "16"):  # la página mensual de octubre-2026 cambió de formato: se usan las diarias (últimos 5 días)
    url = f"https://www.rava.com/cotizaciones/historico/merval/2026/10/{dia}"
    try:
        c = U.rava_cierres(url, 300000, 6000000)
        out.update({d: v for d, v in c.items() if d <= "2026-10-16"})
        print(url, len(c), sorted(c.items())[-2:])
    except Exception as e:
        print(url, "error", e)
    time.sleep(1.5)
print("total", len(out), min(out) if out else None, max(out) if out else None)
if len(out) > 200:
    json.dump({"_nota": "Cierres diarios del S&P Merval hasta el 16/10/2026 (último día del índice), de las páginas históricas de Rava. Carga única: base del empalme con el MSCI Merval.",
               "cierres": dict(sorted(out.items()))}, open("data/paises/merval_sp.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print("guardado")
