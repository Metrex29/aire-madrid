"""Comprueba que dbt y el código Python dan la misma serie anual.

    python dbt/comparar.py        (después de `dbt build` en dbt/)

Lee target/aire.duckdb (dbt) y recalcula con aire.analisis sobre el mismo Parquet.
"""
import os
import sys
from pathlib import Path

import duckdb

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "src"))
from aire import analisis  # noqa: E402


def main():
    parquet = Path(os.environ.get("AIRE_PARQUET", RAIZ / "data" / "silver" / "historico.parquet"))
    py = duckdb.connect()
    analisis.preparar(py, parquet)
    esperado = analisis.tendencia_anual(py)

    con = duckdb.connect(str(Path(__file__).parent / "target" / "aire.duckdb"), read_only=True)
    ok = True
    for cont, datos in esperado.items():
        dbt = con.execute(
            "select ano, media from tendencia_anual where contaminante = ? order by ano", [cont]
        ).fetchall()
        py_serie = [(f["ano"], f["media"]) for f in datos["serie"]]
        est_dbt = [r[0] for r in con.execute(
            "select estacion from cohorte_estaciones where contaminante = ? order by estacion", [cont]).fetchall()]
        igual = dbt == py_serie and est_dbt == datos["estaciones"]
        ok &= igual
        print(f"{cont:6} {'igual' if igual else 'DISTINTO'}: {len(py_serie)} años, {len(est_dbt)} estaciones")
        if not igual:
            print("  dbt:", dbt[:3], est_dbt)
            print("  py :", py_serie[:3], datos["estaciones"])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
