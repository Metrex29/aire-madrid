"""Regenera el análisis histórico, el análisis ajustado por tiempo y el mapa animado.

Lo llama la Action horaria, pero solo hace trabajo cuando el Ayuntamiento ha publicado un CSV nuevo
(el pipeline anota su fecha de modificación en estado.json). El resto de las horas termina en un segundo.

    python -m aire.regenerar --comprobar   # escribe hace_falta=true|false en $GITHUB_OUTPUT
    python -m aire.regenerar               # regenera si hace falta
    python -m aire.regenerar --forzar      # regenera siempre

Si algo falla se conserva el análisis anterior: se calcula todo en una carpeta temporal y solo se
sustituyen los ficheros cuando está todo calculado y pasa las comprobaciones.
"""
import argparse
import json
import logging
import os
import shutil
import sys
import traceback

import duckdb

from . import analisis, ajustado, config, evolucion, gold, historico
from .run import _leer_json, ahora_madrid

log = logging.getLogger("aire.regenerar")
DIR_FINAL = analisis.DIR_SALIDA
DIR_NUEVO = config.SITIO / "analisis.nuevo"
FICHEROS = ("resumen", "anual", "madrid_central", "confinamiento", "evolucion", "ajustado")


def hace_falta(estado):
    """Hay un CSV publicado que todavía no se ha usado para el análisis."""
    publicado = estado.get("historico_modificado")
    return bool(publicado) and publicado != estado.get("analisis_modificado")


def comprobar_resultado(nuevo, anterior):
    """Rechaza un resultado que parezca peor que el publicado (menos datos o más viejo)."""
    if not anterior:
        return
    if nuevo["resumen"]["hasta"] < anterior["resumen"]["hasta"]:
        raise ValueError(f"los datos acaban antes que los publicados ({nuevo['resumen']['hasta']} < {anterior['resumen']['hasta']})")
    if nuevo["resumen"]["lecturas"] < 0.95 * anterior["resumen"]["lecturas"]:
        raise ValueError(f"hay muchas menos lecturas que antes ({nuevo['resumen']['lecturas']:,} frente a {anterior['resumen']['lecturas']:,})")
    if not nuevo["anual"].get("NO2", {}).get("serie"):
        raise ValueError("la serie anual de NO2 está vacía")
    if len(nuevo["evolucion"]["meses"]) < len(anterior["evolucion"]["meses"]):
        raise ValueError("el mapa animado tiene menos meses que el publicado")


def _anterior():
    try:
        return {n: json.loads((DIR_FINAL / f"{n}.json").read_text(encoding="utf-8")) for n in ("resumen", "anual", "evolucion")}
    except (OSError, json.JSONDecodeError):
        return None


def calcular(ahora):
    historico.descargar()
    n = historico.construir_parquet()
    log.info("histórico: %s lecturas válidas", f"{n:,}")

    con = duckdb.connect()
    analisis.preparar(con)
    resultado = {
        "resumen": {**analisis.resumen_general(con), "generado": ahora.strftime("%Y-%m-%d")},
        "anual": analisis.tendencia_anual(con),
        "madrid_central": analisis.madrid_central(con),
        "confinamiento": analisis.confinamiento(con),
        "evolucion": evolucion.construir(duckdb.connect()),
    }
    # El tiempo viene de una web externa: si falla, se conserva el ajuste anterior
    try:
        hasta = con.execute("SELECT max(dia) FROM dia").fetchone()[0]
        ajustado.descargar_tiempo("2001-01-01", hasta.isoformat())
        resultado["ajustado"] = ajustado.construir(duckdb.connect(), ajustado.cargar_tiempo())
    except Exception as e:  # noqa: BLE001
        log.warning("no se pudo recalcular el ajuste por tiempo, se conserva el anterior: %s", e)
        print(f"::warning::Ajuste por tiempo sin actualizar: {e}")
    return resultado


def publicar(resultado):
    """Escribe en una carpeta temporal y sustituye los ficheros cuando está todo escrito."""
    shutil.rmtree(DIR_NUEVO, ignore_errors=True)
    DIR_NUEVO.mkdir(parents=True)
    for nombre, objeto in resultado.items():
        analisis.escribir(f"{nombre}.json", objeto, DIR_NUEVO)
    DIR_FINAL.mkdir(parents=True, exist_ok=True)
    for f in DIR_NUEVO.glob("*.json"):
        os.replace(f, DIR_FINAL / f.name)
    shutil.rmtree(DIR_NUEVO, ignore_errors=True)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    p = argparse.ArgumentParser()
    p.add_argument("--comprobar", action="store_true")
    p.add_argument("--forzar", action="store_true")
    args = p.parse_args()

    estado = _leer_json(config.RUTA_ESTADO, {})
    falta = args.forzar or hace_falta(estado)
    if args.comprobar:
        salida = os.environ.get("GITHUB_OUTPUT")
        linea = f"hace_falta={'true' if falta else 'false'}\n"
        (open(salida, "a", encoding="utf-8").write(linea) if salida else print(linea.strip()))
        return
    if not falta:
        log.info("el análisis ya usa el último CSV publicado")
        return

    ahora = ahora_madrid()
    try:
        resultado = calcular(ahora)
        comprobar_resultado(resultado, _anterior())
        publicar(resultado)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        print(f"::warning::No se regeneró el análisis, se conserva el anterior: {e}")
        estado["analisis_error"] = f"{ahora:%Y-%m-%d %H:%M} {e}"
        gold.escribir(config.SITIO_DATOS, "estado.json", estado)
        return
    estado["analisis_modificado"] = estado.get("historico_modificado")
    estado["analisis_generado"] = ahora.strftime("%Y-%m-%d %H:%M")
    estado.pop("analisis_error", None)
    gold.escribir(config.SITIO_DATOS, "estado.json", estado)
    log.info("análisis regenerado")


if __name__ == "__main__":
    sys.exit(main())
