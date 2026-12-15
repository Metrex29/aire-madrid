"""Histórico completo (2001 hasta hoy): descarga de los ZIP anuales y paso a un único Parquet.

Se ejecuta a mano, no en la Action horaria:

    python -m aire.historico
"""
import json
import logging
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import duckdb

from . import config, extract, transform

log = logging.getLogger(__name__)

DIR_HISTORICO = config.BRONCE / "historico"
RUTA_PARQUET = config.RAIZ / "data" / "silver" / "historico.parquet"


def _zips_anuales():
    """Pares (año, url) de los ZIP anuales del dataset horario."""
    ficha = json.loads(extract._get(config.URL_CKAN_HISTORICO))
    pares = []
    for r in ficha["result"]["resources"]:
        if r.get("format") != "ZIP":
            continue
        m = re.search(r"(\d{4})\s*$", r.get("description") or "")
        if m:
            pares.append((int(m.group(1)), r["url"]))
    return sorted(pares)


def descargar(destino=DIR_HISTORICO):
    """Baja los ZIP que falten y extrae solo los CSV mensuales (también vienen en TXT y XML)."""
    destino.mkdir(parents=True, exist_ok=True)

    def uno(par):
        ano, url = par
        carpeta = destino / "csv" / str(ano)
        if carpeta.exists() and any(carpeta.glob("*.csv")):
            return ano, "ya estaba"
        zip_ruta = destino / f"{ano}.zip"
        zip_ruta.write_bytes(extract._get(url, espera=10))
        carpeta.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_ruta) as z:
            for nombre in z.namelist():
                if nombre.lower().endswith(".csv"):
                    (carpeta / Path(nombre).name).write_bytes(z.read(nombre))
        zip_ruta.unlink()
        return ano, "descargado"

    with ThreadPoolExecutor(4) as ex:
        for ano, estado in ex.map(uno, _zips_anuales()):
            log.info("%s: %s", ano, estado)

    # del año siguiente al último ZIP hasta hoy hay un único CSV
    if not config.RUTA_HISTORICO.exists():
        url, _ = extract.metadatos_historico()
        extract.descargar_historico(url)


def ficheros_csv():
    csvs = sorted((DIR_HISTORICO / "csv").glob("*/*.csv"))
    if config.RUTA_HISTORICO.exists():
        csvs.append(config.RUTA_HISTORICO)
    return [str(c) for c in csvs]


def construir_parquet(salida=RUTA_PARQUET, ficheros=None):
    """Una fila por estación, magnitud y hora; solo lecturas válidas. Devuelve el nº de filas."""
    ficheros = ficheros or ficheros_csv()
    con = duckdb.connect()
    cols = ", ".join(transform.COLUMNAS)
    con.execute(
        f"""
        CREATE TABLE ancha AS
        SELECT 'historico' AS fuente, {cols}
        FROM read_csv(?, delim=';', quote='"', header=true, all_varchar=true, union_by_name=true)
        """,
        [ficheros],
    )
    transform.a_largo(con)
    salida.parent.mkdir(parents=True, exist_ok=True)
    con.execute(
        f"""
        COPY (
          SELECT estacion, magnitud, ts, valor FROM largo
          WHERE ts IS NOT NULL AND validez = 'V' AND valor >= 0 AND estacion IS NOT NULL AND magnitud IS NOT NULL
          QUALIFY row_number() OVER (PARTITION BY estacion, magnitud, ts ORDER BY valor DESC) = 1
          ORDER BY ts, estacion, magnitud
        ) TO '{salida.as_posix()}' (FORMAT parquet, COMPRESSION zstd)
        """
    )
    return con.execute(f"SELECT count(*) FROM read_parquet('{salida.as_posix()}')").fetchone()[0]


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    descargar()
    n = construir_parquet()
    log.info("histórico listo: %s lecturas válidas en %s", f"{n:,}", RUTA_PARQUET)


if __name__ == "__main__":
    main()
