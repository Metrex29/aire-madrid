import duckdb
import pytest

from aire import evolucion


@pytest.fixture
def datos(tmp_path):
    """NO2 de 2024-01 a 2024-03 en dos estaciones: la 4 vale 50 siempre, la 8 vale 20 y en febrero solo tiene 10 días."""
    c = duckdb.connect()
    c.execute(
        """
        CREATE TABLE crudo AS
        SELECT e AS estacion, 8 AS magnitud, ts, CASE WHEN e = 4 THEN 50.0 ELSE 20.0 END AS valor
        FROM generate_series(TIMESTAMP '2024-01-01', TIMESTAMP '2024-03-31 23:00', INTERVAL 1 HOUR) t(ts),
             (VALUES (4), (8)) s(e)
        WHERE NOT (e = 8 AND month(ts) = 2 AND day(ts) > 10)
        """
    )
    h = tmp_path / "h.parquet"
    c.execute(f"COPY crudo TO '{h.as_posix()}' (FORMAT parquet)")
    csv = tmp_path / "estaciones.csv"
    csv.write_text(
        "CODIGO_CORTO;ESTACION;NOM_TIPO;LONGITUD;LATITUD\n4;Plaza de España;Urbana tráfico;-3.71;40.42\n"
        "8;Escuelas Aguirre;Urbana fondo;-3.68;40.42\n99;Sin datos;Suburbana;-3.6;40.4\n",
        encoding="utf-8",
    )
    return evolucion.construir(duckdb.connect(), h, csv)


def test_solo_salen_las_estaciones_con_datos(datos):
    assert [e["id"] for e in datos["estaciones"]] == [4, 8]


def test_meses_y_dias(datos):
    assert datos["meses"] == ["2024-01", "2024-02", "2024-03"]
    assert len(datos["dias"]) == 365 and datos["dias"][-1] == "2024-03-31"


def test_un_mes_incompleto_queda_vacio(datos):
    no2 = datos["contaminantes"]["NO2"]["mensual"]
    assert no2["4"] == [50.0, 50.0, 50.0]
    assert no2["8"] == [20.0, None, 20.0]  # febrero solo tiene 10 días


def test_el_diario_cubre_el_ultimo_ano(datos):
    d = datos["contaminantes"]["NO2"]["diario"]["8"]
    assert d[-1] == 20.0 and d[0] is None
    assert datos["contaminantes"]["NO2"]["cortes"] == [10, 20, 30, 40]
