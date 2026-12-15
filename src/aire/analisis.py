"""Análisis del histórico 2001-hoy. Lee el Parquet de `historico.py` y escribe JSON en site/analisis/.

    python -m aire.analisis

Tres preguntas:
  1. ¿Cuánto ha bajado el aire sucio en 25 años?
  2. ¿Se nota Madrid Central en la estación de Plaza del Carmen?
  3. ¿Qué pasó con el confinamiento de 2020?

Para comparar años hay que comparar lo mismo: solo cuentan las estaciones que midieron
cada contaminante, con datos suficientes, todos los años del periodo (la "cohorte").
Las estaciones pasaron de 12 en 2001 a 24 en 2010, y sin este filtro la tendencia
mezclaría lugares distintos.
"""
import json
import logging
from datetime import date, timedelta
from pathlib import Path

import duckdb

from . import config
from .historico import RUTA_PARQUET

log = logging.getLogger(__name__)
DIR_SALIDA = config.SITIO / "analisis"

MAGNITUD = {nombre: id_ for id_, (nombre, _) in config.MAGNITUDES.items()}
MIN_HORAS_DIA = 18
MIN_DIAS_ANO = 250
CARMEN = 35  # única estación dentro de la zona de Madrid Central
LIMITES = {  # media anual, µg/m³
    "NO2": {"limite_ue": 40, "guia_oms": 10},
    "PM10": {"limite_ue": 40, "guia_oms": 15},
    "PM2.5": {"limite_ue": 25, "guia_oms": 5},
}


def preparar(con, ruta=RUTA_PARQUET):
    con.execute(f"CREATE OR REPLACE VIEW h AS SELECT * FROM read_parquet('{Path(ruta).as_posix()}')")
    # media diaria por estación y contaminante, solo días con al menos 18 horas
    con.execute(
        f"""
        CREATE OR REPLACE TABLE dia AS
        SELECT estacion, magnitud, CAST(ts AS DATE) AS dia, avg(valor) AS media
        FROM h WHERE magnitud IN ({','.join(str(MAGNITUD[c]) for c in ('NO2', 'PM10', 'PM2.5', 'O3'))})
        GROUP BY ALL HAVING count(*) >= {MIN_HORAS_DIA}
        """
    )


def ultimo_ano_completo(con):
    maximo = con.execute("SELECT max(ts) FROM h").fetchone()[0]
    return maximo.year if (maximo.month, maximo.day) >= (12, 31) else maximo.year - 1


def primer_ano(con, contaminante, minimo_estaciones=3):
    """Primer año en que al menos `minimo_estaciones` tienen datos suficientes."""
    f = con.execute(
        f"""
        SELECT a FROM (
          SELECT year(dia) AS a, estacion, count(*) AS n FROM dia WHERE magnitud = ? GROUP BY ALL
        ) WHERE n >= {MIN_DIAS_ANO} GROUP BY a HAVING count(*) >= ? ORDER BY a LIMIT 1
        """,
        [MAGNITUD[contaminante], minimo_estaciones],
    ).fetchone()
    return f[0] if f else None


def cohorte(con, contaminante, desde, hasta):
    """Estaciones con al menos 250 días de datos en cada año de desde a hasta."""
    filas = con.execute(
        f"""
        SELECT estacion FROM (
          SELECT estacion, year(dia) AS a, count(*) AS n FROM dia
          WHERE magnitud = ? AND year(dia) BETWEEN ? AND ? GROUP BY ALL
        ) WHERE n >= {MIN_DIAS_ANO}
        GROUP BY estacion HAVING count(*) = ? ORDER BY estacion
        """,
        [MAGNITUD[contaminante], desde, hasta, hasta - desde + 1],
    ).fetchall()
    return [f[0] for f in filas]


def _en(lista):
    return ",".join(str(int(x)) for x in lista) or "NULL"


def tendencia_anual(con):
    hasta = ultimo_ano_completo(con)
    salida = {}
    for c in ("NO2", "PM10", "PM2.5", "O3"):
        desde = primer_ano(con, c)
        if desde is None:
            continue
        est = cohorte(con, c, desde, hasta)
        serie = con.execute(
            f"""
            SELECT a, avg(m) AS media FROM (
              SELECT estacion, year(dia) AS a, avg(media) AS m, count(*) AS n FROM dia
              WHERE magnitud = ? AND estacion IN ({_en(est)}) AND year(dia) BETWEEN ? AND ?
              GROUP BY ALL
            ) WHERE n >= {MIN_DIAS_ANO} GROUP BY a ORDER BY a
            """,
            [MAGNITUD[c], desde, hasta],
        ).fetchall()
        salida[c] = {
            "desde": desde,
            "hasta": hasta,
            "estaciones": est,
            "serie": [{"ano": a, "media": round(m, 1)} for a, m in serie],
            **LIMITES.get(c, {}),
        }
    return salida


def _media_movil(valores, n=12, minimo=None):
    """Media móvil de n valores. Con `minimo`, tolera huecos y promedia lo que haya si hay
    al menos esos valores; sin él, la ventana tiene que estar completa."""
    minimo = minimo or n
    salida = []
    for i in range(len(valores)):
        ventana = valores[i + 1 - n : i + 1] if i + 1 >= n else []
        reales = [v for v in ventana if v is not None]
        salida.append(sum(reales) / len(reales) if len(ventana) == n and len(reales) >= minimo else None)
    return salida


def madrid_central(con):
    """Plaza del Carmen frente al resto de la cohorte de NO2, como media móvil de 12 meses
    con base 100 en los 12 meses anteriores a la apertura (diciembre 2017 - noviembre 2018)."""
    hasta = ultimo_ano_completo(con)
    est = cohorte(con, "NO2", primer_ano(con, "NO2"), hasta)
    if CARMEN not in est:
        raise RuntimeError("Plaza del Carmen no cumple los criterios de cohorte")
    resto = [e for e in est if e != CARMEN]
    meses = con.execute(
        f"""
        SELECT date_trunc('month', dia) AS mes,
               avg(media) FILTER (estacion = {CARMEN}) AS centro,
               avg(media) FILTER (estacion IN ({_en(resto)})) AS resto
        FROM dia WHERE magnitud = ? AND estacion IN ({_en(est)}) AND dia >= DATE '2015-01-01'
        GROUP BY 1 ORDER BY 1
        """,
        [MAGNITUD["NO2"]],
    ).fetchall()
    fechas = [m[0].date() for m in meses]
    # Plaza del Carmen no tiene datos de octubre y noviembre de 2023: se admiten 2 meses sin dato por ventana
    centro, rest = _media_movil([m[1] for m in meses], minimo=10), _media_movil([m[2] for m in meses], minimo=10)
    i_base = fechas.index(date(2018, 11, 1))
    serie = []
    for i, f in enumerate(fechas):
        if f >= date(2016, 1, 1) and (centro[i] is not None or rest[i] is not None):
            idx = lambda v, base: None if v is None else round(v / base * 100, 1)  # noqa: E731
            serie.append({"mes": f.strftime("%Y-%m"), "centro": idx(centro[i], centro[i_base]),
                          "resto": idx(rest[i], rest[i_base])})
    i_fin = fechas.index(date(2019, 11, 1))
    resumen = {
        "base_centro": round(centro[i_base], 1), "base_resto": round(rest[i_base], 1),
        "un_ano_despues_centro": round(centro[i_fin], 1), "un_ano_despues_resto": round(rest[i_fin], 1),
        "cambio_centro": round((centro[i_fin] / centro[i_base] - 1) * 100, 1),
        "cambio_resto": round((rest[i_fin] / rest[i_base] - 1) * 100, 1),
        "estaciones_resto": len(resto),
    }
    return {"estacion": "Plaza del Carmen", "serie": serie, "resumen": resumen}


def confinamiento(con):
    """Media de 7 días de NO2 y O3 en 2020 frente a la media de los mismos días de 2017-2019."""
    salida = {}
    for c in ("NO2", "O3"):
        est = cohorte(con, c, 2017, 2020)
        base = dict(
            con.execute(
                f"""
                SELECT strftime(dia, '%m-%d'), avg(media) FROM dia
                WHERE magnitud = ? AND estacion IN ({_en(est)}) AND year(dia) BETWEEN 2017 AND 2019
                GROUP BY 1
                """,
                [MAGNITUD[c]],
            ).fetchall()
        )
        dias = con.execute(
            f"""
            SELECT dia, avg(media) FROM dia
            WHERE magnitud = ? AND estacion IN ({_en(est)}) AND dia BETWEEN DATE '2020-01-15' AND DATE '2020-07-31'
            GROUP BY 1 ORDER BY 1
            """,
            [MAGNITUD[c]],
        ).fetchall()
        # 2017-2019 no tienen 29 de febrero: se interpola entre sus días vecinos
        base.setdefault("02-29", (base["02-28"] + base["03-01"]) / 2)
        serie = [(d, v, base.get(d.strftime("%m-%d"))) for d, v in dias]
        v7 = _media_movil([s[1] for s in serie], 7)
        b7 = _media_movil([s[2] for s in serie], 7)
        puntos = [{"dia": s[0].isoformat(), "valor": round(v7[i], 1), "base": round(b7[i], 1),
                   "cambio": round((v7[i] / b7[i] - 1) * 100, 1)}
                  for i, s in enumerate(serie) if v7[i] is not None and b7[i]]
        ini, fin = "2020-03-15", "2020-04-30"
        duro = [p for p in puntos if ini <= p["dia"] <= fin]
        salida[c] = {
            "estaciones": len(est),
            "serie": puntos,
            "periodo": [ini, fin],
            "cambio_medio": round(sum(p["cambio"] for p in duro) / len(duro), 1),
            "peor_dia": min(duro, key=lambda p: p["cambio"]) if c == "NO2" else max(duro, key=lambda p: p["cambio"]),
        }
    return salida


def resumen_general(con):
    n, d, h, e = con.execute("SELECT count(*), min(ts), max(ts), count(DISTINCT estacion) FROM h").fetchone()
    return {"lecturas": n, "desde": d.strftime("%Y-%m-%d"), "hasta": h.strftime("%Y-%m-%d"), "estaciones": e}


def escribir(nombre, objeto, destino=DIR_SALIDA):
    destino.mkdir(parents=True, exist_ok=True)
    (destino / nombre).write_text(json.dumps(objeto, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    con = duckdb.connect()
    preparar(con)
    escribir("resumen.json", resumen_general(con))
    escribir("anual.json", tendencia_anual(con))
    escribir("madrid_central.json", madrid_central(con))
    escribir("confinamiento.json", confinamiento(con))
    log.info("análisis escrito en %s", DIR_SALIDA)


if __name__ == "__main__":
    main()
