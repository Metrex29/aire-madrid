"""Datos para la animación de la web: media de cada estación por mes (2001-hoy) y por día (último año).

Sale de silver/historico.parquet, así que se ejecuta a mano igual que analisis.py y el JSON
resultante se guarda en el repo (site/analisis/evolucion.json).
"""
import json
import logging
from datetime import timedelta

import duckdb

from . import config
from .analisis import DIR_SALIDA, MIN_HORAS_DIA, preparar
from .historico import RUTA_PARQUET
from .transform import cargar_estaciones

log = logging.getLogger(__name__)

MIN_DIAS_MES = 20  # un mes cuenta con 20 días de 18 horas
DIAS_ANIMACION = 365
CONTAMINANTES = ("NO2", "PM10", "PM2.5", "O3")

# Cortes de las clases de color, µg/m³. El último es el límite de la UE (media anual), salvo ozono.
CLASES = {
    "NO2": {"cortes": [10, 20, 30, 40], "referencia": "Límite UE: 40 · guía OMS: 10"},
    "PM10": {"cortes": [15, 25, 35, 40], "referencia": "Límite UE: 40 · guía OMS: 15"},
    "PM2.5": {"cortes": [5, 10, 15, 25], "referencia": "Límite UE: 25 · guía OMS: 5"},
    "O3": {"cortes": [40, 60, 80, 100], "referencia": "Sin límite para la media. Guía OMS para la temporada alta: 60"},
}


def _estaciones(con, ruta_estaciones):
    cargar_estaciones(con, ruta_estaciones)
    ids = {r[0] for r in con.execute("SELECT DISTINCT estacion FROM dia").fetchall()}
    filas = con.execute("SELECT codigo, nombre, tipo, lat, lon FROM estaciones ORDER BY codigo").fetchall()
    return [
        {"id": c, "nombre": n, "tipo": t, "lat": round(la, 5), "lon": round(lo, 5)}
        for c, n, t, la, lo in filas if c in ids
    ]


def _meses(desde, hasta):
    a, m = desde
    while (a, m) <= hasta:
        yield f"{a}-{m:02d}"
        m += 1
        if m == 13:
            a, m = a + 1, 1


def _tabla(claves, filas, ids):
    """filas: (estacion, clave, valor). Devuelve {estacion: [valor o None por clave]}."""
    pos = {k: i for i, k in enumerate(claves)}
    salida = {str(e): [None] * len(claves) for e in ids}
    for e, k, v in filas:
        if k in pos and str(e) in salida:
            salida[str(e)][pos[k]] = round(v, 1)
    return salida


def construir(con, ruta_historico=RUTA_PARQUET, ruta_estaciones=config.RUTA_ESTACIONES):
    preparar(con, ruta_historico)
    estaciones = _estaciones(con, ruta_estaciones)
    ids = [e["id"] for e in estaciones]
    ultimo = con.execute("SELECT max(dia) FROM dia").fetchone()[0]
    primero_mes = con.execute("SELECT min(dia) FROM dia").fetchone()[0]
    ultimo_mes = (ultimo.year, ultimo.month)
    meses = list(_meses((primero_mes.year, primero_mes.month), ultimo_mes))
    dias = [(ultimo - timedelta(days=i)).isoformat() for i in range(DIAS_ANIMACION - 1, -1, -1)]

    salida = {"estaciones": estaciones, "meses": meses, "dias": dias, "min_horas_dia": MIN_HORAS_DIA,
              "min_dias_mes": MIN_DIAS_MES, "contaminantes": {}}
    for nombre in CONTAMINANTES:
        mag = next(i for i, (n, _) in config.MAGNITUDES.items() if n == nombre)
        mensual = con.execute(
            f"""
            SELECT estacion, strftime(dia, '%Y-%m') AS mes, avg(media)
            FROM dia WHERE magnitud = ? GROUP BY ALL HAVING count(*) >= {MIN_DIAS_MES}
            """,
            [mag],
        ).fetchall()
        diario = con.execute(
            "SELECT estacion, CAST(dia AS VARCHAR), media FROM dia WHERE magnitud = ? AND dia >= ?",
            [mag, dias[0]],
        ).fetchall()
        salida["contaminantes"][nombre] = {
            **CLASES[nombre],
            "mensual": _tabla(meses, mensual, ids),
            "diario": _tabla(dias, diario, ids),
        }
    return salida


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    con = duckdb.connect()
    datos = construir(con)
    DIR_SALIDA.mkdir(parents=True, exist_ok=True)
    ruta = DIR_SALIDA / "evolucion.json"
    ruta.write_text(json.dumps(datos, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log.info("%s: %d estaciones, %d meses, %d días, %.0f KB", ruta, len(datos["estaciones"]),
             len(datos["meses"]), len(datos["dias"]), ruta.stat().st_size / 1024)


if __name__ == "__main__":
    main()
