"""Ejecuta el pipeline completo: extraer, transformar, resumir.

    python -m aire.run              # descarga datos nuevos
    python -m aire.run --sin-red    # reutiliza lo que haya en data/bronze
"""
import argparse
import json
import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import duckdb

from . import config, extract, gold, transform

log = logging.getLogger("aire")
MAX_HISTORIAL = 336  # dos semanas de ejecuciones horarias


def ahora_madrid():
    return datetime.now(ZoneInfo("Europe/Madrid")).replace(tzinfo=None, microsecond=0)


def _leer_json(ruta, defecto):
    if ruta.exists():
        try:
            return json.loads(ruta.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            log.warning("%s corrupto, se ignora", ruta.name)
    return defecto


def ejecutar(sin_red=False, ahora=None):
    ahora = ahora or ahora_madrid()
    estado = _leer_json(config.RUTA_ESTADO, {})
    primera_vez = not config.RUTA_SILVER.exists()
    usar_historico = False

    if not sin_red:
        extract.descargar_tiempo_real()
        extract.descargar_estaciones()
        # El CSV validado se publica por meses: solo se baja si es nuevo
        try:
            url, modificado = extract.metadatos_historico()
            if primera_vez or modificado != estado.get("historico_modificado"):
                extract.descargar_historico(url)
                estado["historico_modificado"] = modificado
                usar_historico = True
        except Exception as e:
            if primera_vez:
                raise
            log.warning("no se pudo comprobar el histórico, sigo con tiempo real: %s", e)

    con = duckdb.connect()
    transform.preparar(con)
    transform.cargar_estaciones(con, config.RUTA_ESTACIONES)
    transform.cargar_tiempo_real(con, config.RUTA_TIEMPO_REAL)
    fuentes = ["tiempo_real"]
    if usar_historico:
        transform.cargar_historico(con, config.RUTA_HISTORICO, (ahora - timedelta(days=config.DIAS_RELLENO)).date())
        fuentes.append("historico")

    transform.a_largo(con)
    transform.clasificar(con, ahora)
    estadistica = transform.estadisticas(con)
    rechazos = transform.mayores_rechazos(con)
    log.info("lote: %s", estadistica)
    transform.actualizar_silver(con, config.RUTA_SILVER, ahora, ahora)

    gold.preparar_vistas(con, config.RUTA_SILVER)
    destino = config.SITIO_DATOS
    gold.escribir(destino, "estaciones.json", gold.estaciones(con))
    gold.escribir(destino, "actual.json", gold.actual(con, ahora))
    gold.escribir(destino, "diario.json", gold.diario(con, ahora))
    gold.escribir(destino, "perfil_horario.json", gold.perfil_horario(con, ahora))
    gold.escribir(destino, "ranking.json", gold.ranking(con, ahora))
    q = gold.calidad(con, ahora, estadistica, rechazos, fuentes)
    gold.escribir(destino, "calidad.json", q)

    estado["ultima_ejecucion"] = ahora.strftime("%Y-%m-%d %H:%M")
    gold.escribir(destino, "estado.json", estado)

    historial = _leer_json(config.RUTA_HISTORIAL, [])
    historial.append(
        {
            "ejecucion": ahora.strftime("%Y-%m-%d %H:%M"),
            "validas": estadistica["validas"],
            "rechazadas": sum(estadistica["rechazadas"].values()),
            "pendientes": estadistica["pendientes"],
            "retraso_minutos": q["retraso_minutos"],
            "cobertura_24h": q["cobertura_24h"],
        }
    )
    gold.escribir(destino, "historial.json", historial[-MAX_HISTORIAL:])
    log.info("listo: %s filas en silver, datos hasta %s", q["filas_silver"], q["ultima_hora_con_datos"])
    return q


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    p = argparse.ArgumentParser()
    p.add_argument("--sin-red", action="store_true", help="no descargar, usar data/bronze")
    args = p.parse_args()
    ejecutar(sin_red=args.sin_red)


if __name__ == "__main__":
    main()
