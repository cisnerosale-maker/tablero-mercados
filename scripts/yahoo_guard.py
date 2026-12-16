"""Guardia contra los «retrocesos» de Yahoo Finance.

A veces Yahoo devuelve la historia diaria sin la última rueda (pasó el 16/12/2026: durante la madrugada
las acciones e índices de EE.UU. volvieron al cierre del 14/12 aunque ya había cotizado el 15/12).
Esta guardia recuerda las últimas ruedas de cada símbolo en un archivo y, si Yahoo no trae alguna,
la vuelve a poner. Así ningún precio puede volver a una fecha anterior a la que ya se había mostrado.

Uso:
    g = Guardia(ruta_json)
    pts = g.completar("AAPL", pts)   # pts: lista [(fecha 'AAAA-MM-DD', valor)] ascendente
    g.guardar()
    g.aviso()                        # texto para la lista de avisos, o None
"""
from __future__ import annotations

import datetime as dt
import json
import pathlib

RUEDAS = 6  # cuántas ruedas recientes se recuerdan por símbolo


class Guardia:
    def __init__(self, ruta: pathlib.Path):
        self.ruta = pathlib.Path(ruta)
        try:
            self.datos = json.loads(self.ruta.read_text(encoding="utf-8")).get("simbolos", {})
        except Exception:  # noqa: BLE001
            self.datos = {}
        self.completados: dict[str, list[str]] = {}

    def completar(self, clave: str, pts: list) -> list:
        pts = sorted((str(f)[:10], float(v)) for f, v in pts if v is not None)
        if not pts:
            return pts
        fechas = {f for f, _ in pts}
        # Solo se reponen ruedas recientes que Yahoo dejó de traer (no se tocan huecos viejos).
        desde = pts[-RUEDAS][0] if len(pts) >= RUEDAS else pts[0][0]
        lim = (dt.date.today() - dt.timedelta(days=15)).isoformat()
        faltan = [(f, v) for f, v in self.datos.get(clave, []) if f not in fechas and f > desde and f >= lim]
        if faltan:
            pts = sorted(pts + [(f, float(v)) for f, v in faltan])
            self.completados[clave] = [f for f, _ in faltan]
        self.datos[clave] = [[f, v] for f, v in pts[-RUEDAS:]]
        return pts

    def guardar(self):
        self.ruta.parent.mkdir(parents=True, exist_ok=True)
        out = {"_nota": "Últimas ruedas de cada símbolo de Yahoo (lo usa scripts/yahoo_guard.py para que ningún precio retroceda de fecha).",
               "simbolos": dict(sorted(self.datos.items()))}
        self.ruta.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    def aviso(self) -> str | None:
        if not self.completados:
            return None
        fechas = sorted({f for fs in self.completados.values() for f in fs})
        claves = sorted(self.completados)
        lista = ", ".join(claves[:8]) + (f" y {len(claves) - 8} más" if len(claves) > 8 else "")
        return (f"Yahoo no trajo la rueda del {', '.join(f[8:10] + '/' + f[5:7] for f in fechas)} para {lista}: "
                "se usa el último precio guardado de esa rueda")
