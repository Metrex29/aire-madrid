import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from aire import transform  # noqa: E402


@pytest.fixture
def con():
    c = duckdb.connect()
    transform.preparar(c)
    c.execute("CREATE TABLE estaciones (codigo INTEGER, nombre VARCHAR, tipo VARCHAR, lat DOUBLE, lon DOUBLE)")
    c.execute("INSERT INTO estaciones VALUES (4, 'Plaza de España', 'Urbana tráfico', 40.42, -3.71)")
    c.execute("INSERT INTO estaciones VALUES (8, 'Escuelas Aguirre', 'Urbana fondo', 40.42, -3.68)")
    return c


def añadir_dia(con, estacion, magnitud, dia, horas, fuente="tiempo_real"):
    """Inserta una fila ancha. horas: {hora(1..24): (valor, validez)}."""
    ano, mes, d = dia.split("-")
    fila = {c: None for c in transform.COLUMNAS}
    fila.update(ESTACION=str(estacion), MAGNITUD=str(magnitud), ANO=ano, MES=mes, DIA=d)
    for h, (valor, validez) in horas.items():
        fila[f"H{h:02d}"] = str(valor)
        fila[f"V{h:02d}"] = validez
    cols = ["fuente"] + transform.COLUMNAS
    con.execute(
        f"INSERT INTO ancha ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
        [fuente] + [fila[c] for c in transform.COLUMNAS],
    )


def pipeline(con, ahora):
    transform.a_largo(con)
    transform.clasificar(con, ahora)
