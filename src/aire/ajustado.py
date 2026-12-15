"""Lo mismo que analisis.py pero descontando el tiempo atmosférico.

El NO2 depende mucho del viento, la lluvia y la temperatura, y eso cambia de un año a otro.
Aquí se ajusta una regresión sobre los datos diarios de Open-Meteo (viento, lluvia y temperatura
de Madrid) para dos cosas:

  1. la tendencia anual del NO2 «con el tiempo de un año medio»;
  2. el efecto de Madrid Central: Plaza del Carmen frente al resto de la cohorte, con intervalo
     de confianza y con dos «aperturas falsas» (los dos años anteriores) para ver cuánto ruido hay.

Se ejecuta a mano, igual que analisis.py. Resultado: site/analisis/ajustado.json.
"""
import json
import logging
import math
from datetime import date
from pathlib import Path

import duckdb
import numpy as np

from . import config
from .analisis import CARMEN, DIR_SALIDA, MAGNITUD, cohorte, preparar, primer_ano, ultimo_ano_completo, _en
from .extract import _get
from .historico import RUTA_PARQUET

log = logging.getLogger(__name__)

RUTA_TIEMPO = config.BRONCE / "tiempo_madrid.json"
URL_TIEMPO = (
    "https://archive-api.open-meteo.com/v1/archive?latitude=40.42&longitude=-3.70"
    "&start_date={desde}&end_date={hasta}"
    "&daily=temperature_2m_mean,wind_speed_10m_mean,precipitation_sum&timezone=Europe%2FMadrid"
)
MIN_ESTACIONES_DIA = 8  # de 10 en la cohorte, para la media diaria de la ciudad
MIN_CONTROL_DIA = 5  # estaciones de control con dato para comparar con Plaza del Carmen
REPETICIONES = 1000
BLOQUE_DIAS = 14  # el NO2 de un día se parece al del día anterior: se remuestrea por bloques


# ---------- tiempo ----------
def descargar_tiempo(desde, hasta, destino=RUTA_TIEMPO):
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(_get(URL_TIEMPO.format(desde=desde, hasta=hasta)))
    return destino


def cargar_tiempo(ruta=RUTA_TIEMPO):
    """{fecha: (temperatura, viento, lluvia)} sin días incompletos."""
    d = json.loads(Path(ruta).read_text(encoding="utf-8"))["daily"]
    salida = {}
    for f, t, v, ll in zip(d["time"], d["temperature_2m_mean"], d["wind_speed_10m_mean"], d["precipitation_sum"]):
        if None not in (t, v, ll):
            salida[date.fromisoformat(f)] = (t, v, ll)
    return salida


def _tiempo_columnas(fechas, tiempo):
    t = np.array([tiempo[f][0] for f in fechas])
    v = np.array([tiempo[f][1] for f in fechas])
    ll = np.log1p(np.array([tiempo[f][2] for f in fechas]))
    return np.column_stack([v, ll, t, t**2])


def _calendario(fechas, con_dia_semana):
    meses = np.array([[1.0 if f.month == m else 0.0 for m in range(2, 13)] for f in fechas])
    if not con_dia_semana:
        return meses
    dias = np.array([[1.0 if f.weekday() == d else 0.0 for d in range(1, 7)] for f in fechas])
    return np.column_stack([meses, dias])


def mco(X, y):
    coef, *_ = np.linalg.lstsq(X, y, rcond=None)
    return coef


# ---------- 1. tendencia ajustada ----------
def tendencia(con, tiempo):
    hasta = ultimo_ano_completo(con)
    desde = primer_ano(con, "NO2")
    est = cohorte(con, "NO2", desde, hasta)
    filas = con.execute(
        f"""
        SELECT dia, avg(media) FROM dia
        WHERE magnitud = ? AND estacion IN ({_en(est)}) AND year(dia) BETWEEN ? AND ?
        GROUP BY dia HAVING count(*) >= {MIN_ESTACIONES_DIA} ORDER BY dia
        """,
        [MAGNITUD["NO2"], desde, hasta],
    ).fetchall()
    filas = [(f, v) for f, v in filas if f in tiempo and v > 0]
    fechas = [f for f, _ in filas]
    y = np.log(np.array([v for _, v in filas]))
    anos = sorted({f.year for f in fechas})
    D = np.array([[1.0 if f.year == a else 0.0 for a in anos] for f in fechas])
    W = np.column_stack([_tiempo_columnas(fechas, tiempo), _calendario(fechas, True)])
    X = np.column_stack([D, W])
    coef = mco(X, y)
    resid = y - X @ coef
    r2 = 1 - resid.var() / y.var()
    suavizado = float(np.mean(np.exp(resid)))
    nivel_tiempo = W.mean(axis=0) @ coef[len(anos):]
    serie = []
    for k, a in enumerate(anos):
        dias = [i for i, f in enumerate(fechas) if f.year == a]
        bruta = float(np.mean(np.exp(y[dias])))
        ajustada = float(math.exp(coef[k] + nivel_tiempo) * suavizado)
        serie.append({"ano": a, "bruta": round(bruta, 1), "ajustada": round(ajustada, 1), "dias": len(dias)})
    primero, ultimo = serie[0], serie[-1]
    return {
        "contaminante": "NO2", "estaciones": est, "desde": desde, "hasta": hasta, "serie": serie,
        "cambio_bruto": round((ultimo["bruta"] / primero["bruta"] - 1) * 100, 1),
        "cambio_ajustado": round((ultimo["ajustada"] / primero["ajustada"] - 1) * 100, 1),
        "r2_modelo": round(float(r2), 2),
    }


# ---------- 2. Madrid Central ----------
def _panel(con, est_control):
    return con.execute(
        f"""
        SELECT dia, avg(media) FILTER (estacion = {CARMEN}) AS centro,
               avg(media) FILTER (estacion IN ({_en(est_control)})) AS resto,
               count(*) FILTER (estacion IN ({_en(est_control)})) AS n
        FROM dia WHERE magnitud = ? GROUP BY dia
        HAVING centro IS NOT NULL AND n >= {MIN_CONTROL_DIA} ORDER BY dia
        """,
        [MAGNITUD["NO2"]],
    ).fetchall()


def _efecto(fechas, y, post, tiempo, ajustar, rng):
    """Cambio % de Plaza del Carmen frente al control tras `post`, con IC 95 % por bloques."""
    cols = [np.ones(len(y)), post]
    if ajustar:
        cols += [_tiempo_columnas(fechas, tiempo), _calendario(fechas, False)]
    X = np.column_stack(cols)
    coef = mco(X, y)
    puntual = math.exp(coef[1]) - 1
    n = len(y)
    bloques = [list(range(i, min(i + BLOQUE_DIAS, n))) for i in range(0, n, BLOQUE_DIAS)]
    estimas = []
    for _ in range(REPETICIONES):
        idx = np.concatenate([bloques[j] for j in rng.integers(0, len(bloques), len(bloques))])
        estimas.append(math.exp(mco(X[idx], y[idx])[1]) - 1)
    lo, hi = np.percentile(estimas, [2.5, 97.5])
    return round(puntual * 100, 1), [round(float(lo) * 100, 1), round(float(hi) * 100, 1)]


def madrid_central(con, tiempo):
    hasta = ultimo_ano_completo(con)
    est = cohorte(con, "NO2", primer_ano(con, "NO2"), hasta)
    control = [e for e in est if e != CARMEN]
    panel = _panel(con, control)
    rng = np.random.default_rng(2018)
    ventanas = []
    # cada ventana compara 12 meses (dic-nov) con los 12 siguientes; la última es la real
    for ano_base, nombre, tipo in ((2015, "Apertura falsa de 2016", "placebo"), (2016, "Apertura falsa de 2017", "placebo"),
                                   (2017, "Madrid Central (30 nov 2018)", "real")):
        ini, med, fin = date(ano_base, 12, 1), date(ano_base + 1, 12, 1), date(ano_base + 2, 12, 1)
        filas = [(f, c, r) for f, c, r, _ in panel if ini <= f < fin and f in tiempo and c > 0 and r > 0]
        fechas = [f for f, _, _ in filas]
        y = np.log(np.array([c for _, c, _ in filas])) - np.log(np.array([r for _, _, r in filas]))
        post = np.array([1.0 if f >= med else 0.0 for f in fechas])
        bruto, ic_bruto = _efecto(fechas, y, post, tiempo, False, rng)
        ajustado, ic = _efecto(fechas, y, post, tiempo, True, rng)
        ventanas.append({"nombre": nombre, "tipo": tipo, "antes": f"{ini:%Y-%m} a {med:%Y-%m}", "despues": f"{med:%Y-%m} a {fin:%Y-%m}",
                         "dias": len(fechas), "bruto": bruto, "ic_bruto": ic_bruto, "ajustado": ajustado, "ic": ic})
    return {"estacion": "Plaza del Carmen", "control": len(control), "ventanas": ventanas, "bloque_dias": BLOQUE_DIAS,
            "repeticiones": REPETICIONES}


def construir(con, tiempo, ruta_historico=RUTA_PARQUET):
    preparar(con, ruta_historico)
    return {
        "fuente_tiempo": "Open-Meteo (archivo histórico, ERA5), CC BY 4.0",
        "variables": ["viento medio diario", "lluvia (log)", "temperatura media y su cuadrado", "mes", "día de la semana"],
        "tendencia": tendencia(con, tiempo),
        "madrid_central": madrid_central(con, tiempo),
    }


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    con = duckdb.connect()
    preparar(con)
    hasta = con.execute("SELECT max(dia) FROM dia").fetchone()[0]
    if not RUTA_TIEMPO.exists():
        log.info("descargando el tiempo de Madrid de Open-Meteo")
        descargar_tiempo("2001-01-01", hasta.isoformat())
    datos = construir(con, cargar_tiempo())
    DIR_SALIDA.mkdir(parents=True, exist_ok=True)
    ruta = DIR_SALIDA / "ajustado.json"
    ruta.write_text(json.dumps(datos, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log.info("escrito %s", ruta)


if __name__ == "__main__":
    main()
