from datetime import date

import duckdb
import pytest

from aire import analisis


@pytest.fixture
def con(tmp_path):
    """NO2 y O3 horarios de 2015 a 2021 para 4 estaciones.
    NO2 vale 40, baja a 20 durante el confinamiento y la 35 (Plaza del Carmen) baja a 28 desde
    diciembre de 2018; la 99 no tiene datos en 2018."""
    c = duckdb.connect()
    c.execute(
        """
        CREATE TABLE crudo AS
        SELECT e AS estacion, m AS magnitud, ts,
          CASE
            WHEN m = 14 THEN 50.0
            WHEN ts BETWEEN TIMESTAMP '2020-03-15' AND TIMESTAMP '2020-04-30 23:00' THEN 20.0
            WHEN e = 35 AND ts >= TIMESTAMP '2018-12-01' THEN 28.0
            ELSE 40.0
          END AS valor
        FROM generate_series(TIMESTAMP '2015-01-01', TIMESTAMP '2021-12-31 23:00', INTERVAL 1 HOUR) t(ts),
             (VALUES (4), (11), (35), (99)) s(e), (VALUES (8), (14)) g(m)
        WHERE NOT (e = 99 AND year(ts) = 2018)
        """
    )
    ruta = tmp_path / "h.parquet"
    c.execute(f"COPY (SELECT * FROM crudo ORDER BY ts) TO '{ruta.as_posix()}' (FORMAT parquet)")
    analisis.preparar(c, ruta)
    return c


def test_media_movil_tolera_huecos_solo_si_se_pide():
    v = [1.0, 2.0, None, 4.0]
    assert analisis._media_movil(v, 4) == [None, None, None, None]
    assert analisis._media_movil(v, 4, minimo=3) == [None, None, None, pytest.approx(7 / 3)]
    assert analisis._media_movil([1.0, 3.0], 2) == [None, 2.0]


def test_ultimo_ano_completo(con):
    assert analisis.ultimo_ano_completo(con) == 2021


def test_la_cohorte_deja_fuera_a_la_estacion_con_un_ano_sin_datos(con):
    assert analisis.cohorte(con, "NO2", 2015, 2021) == [4, 11, 35]
    assert 99 in analisis.cohorte(con, "NO2", 2019, 2021)  # el periodo corto no incluye 2018


def test_primer_ano_pide_al_menos_tres_estaciones(con):
    assert analisis.primer_ano(con, "NO2") == 2015
    assert analisis.primer_ano(con, "PM10") is None  # no hay datos


def test_tendencia_anual_usa_solo_la_cohorte(con):
    t = analisis.tendencia_anual(con)
    assert "PM10" not in t  # sin datos, se omite en vez de fallar
    assert t["NO2"]["estaciones"] == [4, 11, 35]
    por_ano = {p["ano"]: p["media"] for p in t["NO2"]["serie"]}
    assert por_ano[2015] == 40.0
    assert por_ano[2019] < 40.0  # la estación 35 baja desde diciembre de 2018


def test_madrid_central_compara_el_carmen_con_el_resto(con):
    m = analisis.madrid_central(con)
    r = m["resumen"]
    assert r["cambio_centro"] == pytest.approx(-30.0, abs=0.5)
    assert r["cambio_resto"] == pytest.approx(0.0, abs=0.5)
    assert r["estaciones_resto"] == 2


def test_confinamiento_mide_la_caida_y_no_deja_huecos_en_el_29_de_febrero(con):
    c = analisis.confinamiento(con)
    # base de 2017-2019: (40 + 40 + 36) / 3 = 38,67; en 2020 todas valen 20
    esperado = (20 / (116 / 3) - 1) * 100
    assert c["NO2"]["peor_dia"]["cambio"] == pytest.approx(esperado, abs=0.1)  # ventana de 7 días ya completa
    assert esperado < c["NO2"]["cambio_medio"] < esperado + 4  # los primeros días del periodo aún suavizan
    assert c["O3"]["cambio_medio"] == pytest.approx(0.0, abs=0.1)
    dias = [date.fromisoformat(p["dia"]) for p in c["NO2"]["serie"]]
    assert all((b - a).days == 1 for a, b in zip(dias, dias[1:]))  # sin saltos
    assert date(2020, 2, 29) in dias
