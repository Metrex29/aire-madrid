from datetime import datetime

from conftest import añadir_dia, pipeline

from aire import gold, transform

AHORA = datetime(2026, 12, 15, 12, 30)


def silver(con, tmp_path):
    ruta = tmp_path / "silver.parquet"
    pipeline(con, AHORA)
    transform.actualizar_silver(con, ruta, AHORA, AHORA)
    gold.preparar_vistas(con, ruta)


def test_un_dia_solo_cuenta_con_al_menos_18_horas(con, tmp_path):
    añadir_dia(con, 4, 8, "2026-12-13", {h: (30, "V") for h in range(1, 25)})  # completo
    añadir_dia(con, 4, 8, "2026-12-12", {h: (90, "V") for h in range(1, 11)})  # 10 horas
    silver(con, tmp_path)
    no2 = gold.diario(con, AHORA)["NO2"]
    assert [d["dia"] for d in no2] == ["2026-12-13"]
    assert no2[0]["media"] == 30.0


def test_actual_calcula_el_indice_con_la_ultima_lectura(con, tmp_path):
    añadir_dia(con, 4, 8, "2026-12-15", {1: (20, "V"), 2: (100, "V")})  # NO2 sube a 100
    añadir_dia(con, 4, 10, "2026-12-15", {1: (10, "V"), 2: (10, "V")})
    silver(con, tmp_path)
    a = gold.actual(con, AHORA)
    est4 = next(e for e in a["estaciones"] if e["estacion"] == 4)
    assert est4["valores"]["NO2"] == 100.0
    assert est4["indice"] == 3  # 100 µg/m³ de NO2 es "Regular"
    assert est4["contaminante_peor"] == "NO2"
    est8 = next(e for e in a["estaciones"] if e["estacion"] == 8)
    assert est8["indice"] is None  # sin datos, no se inventa nada


def test_los_huecos_se_detectan(con, tmp_path):
    añadir_dia(con, 4, 8, "2026-12-10", {1: (30, "V")})
    añadir_dia(con, 4, 8, "2026-12-14", {1: (30, "V")})
    silver(con, tmp_path)
    assert gold._huecos(con, AHORA) == [{"desde": "2026-12-11", "hasta": "2026-12-13"}]


def test_perfil_horario_separa_trafico_y_fondo(con, tmp_path):
    añadir_dia(con, 4, 8, "2026-12-14", {9: (60, "V")})  # estación de tráfico, 08:00
    añadir_dia(con, 8, 8, "2026-12-14", {9: (20, "V")})  # estación de fondo
    silver(con, tmp_path)
    p = gold.perfil_horario(con, AHORA)["series"]["NO2"]
    assert p["trafico"][8] == 60.0
    assert p["fondo"][8] == 20.0
