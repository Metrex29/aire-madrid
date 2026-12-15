"""Capa bronze: descarga de los datos abiertos del Ayuntamiento de Madrid, tal cual."""
import json
import logging
import time
import urllib.request
from datetime import datetime, timezone

from . import config

log = logging.getLogger(__name__)
CABECERAS = {"User-Agent": "aire-madrid (proyecto de portfolio, datos abiertos)"}


def _get(url, reintentos=3, espera=5):
    for intento in range(1, reintentos + 1):
        try:
            peticion = urllib.request.Request(url, headers=CABECERAS)
            with urllib.request.urlopen(peticion, timeout=60) as r:
                return r.read()
        except Exception as e:  # red, 5xx, timeout
            log.warning("fallo descargando %s (intento %s/%s): %s", url, intento, reintentos, e)
            if intento == reintentos:
                raise
            time.sleep(espera * intento)


def descargar_tiempo_real(destino=config.RUTA_TIEMPO_REAL):
    """Guarda la respuesta de la API junto con el momento de la extracción."""
    crudo = json.loads(_get(config.URL_TIEMPO_REAL))
    paquete = {
        "extraido": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "fuente": config.URL_TIEMPO_REAL,
        "records": crudo["records"],
    }
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_text(json.dumps(paquete), encoding="utf-8")
    log.info("tiempo real: %s registros", len(paquete["records"]))
    return destino


def descargar_estaciones(destino=config.RUTA_ESTACIONES):
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(_get(config.URL_ESTACIONES))
    return destino


def metadatos_historico():
    """URL y fecha de última modificación del CSV horario validado (se publica por meses)."""
    ficha = json.loads(_get(config.URL_CKAN_HISTORICO))
    recursos = [r for r in ficha["result"]["resources"] if r.get("format") == "CSV"]
    if not recursos:
        raise RuntimeError("el dataset histórico no tiene recurso CSV")
    return recursos[0]["url"], recursos[0].get("last_modified")


def descargar_historico(url, destino=config.RUTA_HISTORICO):
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(_get(url, espera=10))
    log.info("histórico descargado: %.1f MB", destino.stat().st_size / 1e6)
    return destino
