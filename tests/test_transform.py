from datetime import datetime, timedelta

from conftest import añadir_dia, pipeline

from aire import transform

AHORA = datetime(2026, 12, 15, 12, 30)


def test_cada_dia_se_convierte_en_24_horas(con):
    añadir_dia(con, 4, 8, "2026-12-10", {h: (h * 2, "V") for h in range(1, 25)})
    transform.a_largo(con)
    n, primera, ultima = con.execute("SELECT count(*), min(ts), max(ts) FROM largo").fetchone()
    assert n == 24
    assert primera == datetime(2026, 12, 10, 0, 0)  # H01 es la hora que empieza a las 00:00
    assert ultima == datetime(2026, 12, 10, 23, 0)  # H24 empieza a las 23:00


def test_motivos_de_rechazo(con):
    d = "2026-12-14"
    añadir_dia(con, 4, 8, d, {1: (30, "V")})  # válida
    añadir_dia(con, 4, 10, d, {1: (0, "N")})  # sin validar
    añadir_dia(con, 4, 14, d, {1: (-5, "V")})  # negativa
    añadir_dia(con, 99, 8, d, {1: (30, "V")})  # estación que no existe
    añadir_dia(con, 4, 999, d, {1: (30, "V")})  # magnitud que no existe
    pipeline(con, AHORA)
    motivos = dict(
        con.execute(
            "SELECT estacion*10000+magnitud, motivo FROM clasificado WHERE ts = TIMESTAMP '2026-12-14 00:00:00'"
        ).fetchall()
    )
    assert motivos[4 * 10000 + 8] is None
    assert motivos[4 * 10000 + 10] == "dato_no_validado"
    assert motivos[4 * 10000 + 14] == "valor_negativo"
    assert motivos[99 * 10000 + 8] == "estacion_desconocida"
    assert motivos[4 * 10000 + 999] == "magnitud_desconocida"


def test_las_horas_que_faltan_por_llegar_no_son_error(con):
    # son las 12:30: la hora 12:00-13:00 (H13) aún no ha terminado, ni las siguientes
    añadir_dia(con, 4, 8, "2026-12-15", {11: (30, "V"), 12: (0, "N"), 13: (0, "N")})
    pipeline(con, AHORA)
    est = transform.estadisticas(con)
    assert est["validas"] == 1
    assert est["pendientes"] == 12  # H13..H24
    assert est["rechazadas"] == {"dato_no_validado": 11}  # H01..H10 sin dato y H12 sin validar
    assert est["leidas"] == 24
    assert est["leidas"] == est["validas"] + est["pendientes"] + sum(est["rechazadas"].values())


def test_silver_no_duplica_y_gana_la_carga_mas_reciente(con, tmp_path):
    ruta = tmp_path / "silver.parquet"
    añadir_dia(con, 4, 8, "2026-12-14", {1: (30, "V")})
    pipeline(con, AHORA)
    transform.actualizar_silver(con, ruta, AHORA, AHORA)
    transform.actualizar_silver(con, ruta, AHORA, AHORA)  # misma carga otra vez
    assert con.execute(f"SELECT count(*) FROM read_parquet('{ruta.as_posix()}')").fetchone()[0] == 1

    con.execute("DELETE FROM ancha")
    añadir_dia(con, 4, 8, "2026-12-14", {1: (45, "V")})  # el valor se corrige
    pipeline(con, AHORA)
    transform.actualizar_silver(con, ruta, AHORA, AHORA + timedelta(hours=1))
    valores = con.execute(f"SELECT valor FROM read_parquet('{ruta.as_posix()}')").fetchall()
    assert valores == [(45.0,)]


def test_en_empate_el_historico_validado_gana_al_tiempo_real(con, tmp_path):
    ruta = tmp_path / "silver.parquet"
    añadir_dia(con, 4, 8, "2026-12-14", {1: (30, "V")}, fuente="tiempo_real")
    añadir_dia(con, 4, 8, "2026-12-14", {1: (32, "V")}, fuente="historico")
    pipeline(con, AHORA)
    transform.actualizar_silver(con, ruta, AHORA, AHORA)
    fila = con.execute(f"SELECT valor, fuente FROM read_parquet('{ruta.as_posix()}')").fetchall()
    assert fila == [(32.0, "historico")]


def test_silver_olvida_lo_que_supera_la_retencion(con, tmp_path):
    ruta = tmp_path / "silver.parquet"
    añadir_dia(con, 4, 8, "2026-12-14", {1: (30, "V")})
    añadir_dia(con, 4, 8, "2025-01-01", {1: (20, "V")})
    pipeline(con, AHORA)
    transform.actualizar_silver(con, ruta, AHORA, AHORA, retencion_dias=365)
    assert con.execute(f"SELECT count(*) FROM read_parquet('{ruta.as_posix()}')").fetchone()[0] == 1


def test_cargar_estaciones_lee_el_csv_del_ayuntamiento(con, tmp_path):
    csv = tmp_path / "estaciones.csv"
    csv.write_text(
        "﻿CODIGO;CODIGO_CORTO;ESTACION;NOM_TIPO;LONGITUD;LATITUD\n"
        "28079004;4;Plaza de España;Urbana tráfico;-3.7122567;40.4238823\n",
        encoding="utf-8",
    )
    transform.cargar_estaciones(con, csv)
    assert con.execute("SELECT codigo, nombre, lat FROM estaciones").fetchall() == [(4, "Plaza de España", 40.4238823)]
