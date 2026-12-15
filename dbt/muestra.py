"""Genera un Parquet pequeño y sintético con la misma forma que el histórico, para probar dbt en CI.

    python dbt/muestra.py [salida.parquet]
"""
import sys
from pathlib import Path

import duckdb

salida = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "target" / "muestra.parquet")
salida.parent.mkdir(parents=True, exist_ok=True)
con = duckdb.connect()
con.execute(
    f"""
    COPY (
      SELECT e AS estacion, m AS magnitud, ts,
             round(40 + 10 * sin(e + epoch(ts) / 86400.0 / 30) - 2 * (year(ts) - 2001) + (m % 5), 1) AS valor
      FROM range(1, 6) t1(e),
           (VALUES (8), (10), (9), (14)) t2(m),
           generate_series(TIMESTAMP '2001-01-01', TIMESTAMP '2005-12-31 23:00:00', INTERVAL 1 HOUR) t3(ts)
      ORDER BY ts, estacion, magnitud
    ) TO '{salida.as_posix()}' (FORMAT parquet)
    """
)
print(salida, con.execute(f"SELECT count(*) FROM read_parquet('{salida.as_posix()}')").fetchone()[0], "filas")
