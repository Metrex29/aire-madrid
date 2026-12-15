"""De bronze (formato ancho, una fila por día con 24 columnas) a silver (una fila por hora).

Silver guarda solo lecturas válidas, sin duplicados. Todo lo demás se cuenta
por motivo para poder enseñarlo en el panel de calidad.
"""
from datetime import timedelta

from . import config

HORAS = range(1, 25)
COLUMNAS_BASE = ["ESTACION", "MAGNITUD", "ANO", "MES", "DIA"]
COLUMNAS_HORA = [f"{p}{h:02d}" for h in HORAS for p in ("H", "V")]
COLUMNAS = COLUMNAS_BASE + COLUMNAS_HORA


def _literal(ts):
    return f"TIMESTAMP '{ts.strftime('%Y-%m-%d %H:%M:%S')}'"


def preparar(con):
    """Crea la tabla de entrada y las dimensiones vacías."""
    cols = ", ".join(f"{c} VARCHAR" for c in COLUMNAS)
    con.execute(f"CREATE OR REPLACE TABLE ancha (fuente VARCHAR, {cols})")
    con.execute("CREATE OR REPLACE TABLE magnitudes (id INTEGER, nombre VARCHAR, unidad VARCHAR)")
    con.executemany(
        "INSERT INTO magnitudes VALUES (?, ?, ?)",
        [(i, n, u) for i, (n, u) in config.MAGNITUDES.items()],
    )


def cargar_estaciones(con, ruta_csv):
    con.execute(
        """
        CREATE OR REPLACE TABLE estaciones AS
        SELECT CAST(CODIGO_CORTO AS INTEGER) AS codigo,
               ESTACION AS nombre,
               NOM_TIPO AS tipo,
               CAST(LATITUD AS DOUBLE) AS lat,
               CAST(LONGITUD AS DOUBLE) AS lon
        FROM read_csv(?, delim=';', quote='"', header=true, all_varchar=true)
        WHERE CODIGO_CORTO IS NOT NULL
        """,
        [str(ruta_csv)],
    )


def cargar_tiempo_real(con, ruta_json):
    cols = ", ".join(f"CAST({c} AS VARCHAR)" for c in COLUMNAS)
    con.execute(
        f"""
        INSERT INTO ancha
        SELECT 'tiempo_real', {cols}
        FROM (SELECT unnest(records, recursive := true) FROM read_json(?))
        """,
        [str(ruta_json)],
    )


def cargar_historico(con, ruta_csv, desde):
    cols = ", ".join(COLUMNAS)
    con.execute(
        f"""
        INSERT INTO ancha
        SELECT 'historico', {cols}
        FROM read_csv(?, delim=';', quote='"', header=true, all_varchar=true)
        WHERE make_date(TRY_CAST(ANO AS INTEGER), TRY_CAST(MES AS INTEGER), TRY_CAST(DIA AS INTEGER))
              >= CAST(? AS DATE)
        """,
        [str(ruta_csv), desde.strftime("%Y-%m-%d")],
    )


def a_largo(con):
    """Pasa de una fila por día a una fila por hora."""
    trozos = []
    for h in HORAS:
        hh = f"{h:02d}"
        trozos.append(
            f"""SELECT fuente,
                   TRY_CAST(ESTACION AS INTEGER) AS estacion,
                   TRY_CAST(MAGNITUD AS INTEGER) AS magnitud,
                   make_timestamp(TRY_CAST(ANO AS BIGINT), TRY_CAST(MES AS BIGINT),
                                  TRY_CAST(DIA AS BIGINT), {h - 1}, 0, 0.0) AS ts,
                   TRY_CAST(H{hh} AS DOUBLE) AS valor,
                   V{hh} AS validez
                FROM ancha"""
        )
    con.execute("CREATE OR REPLACE TABLE largo AS " + " UNION ALL ".join(trozos))


def clasificar(con, ahora):
    """Marca cada lectura con el motivo de rechazo, o NULL si es válida.

    ts es el inicio de la hora, en hora local de Madrid. Una hora que aún no ha
    terminado se marca como 'pendiente': no es un error, solo no ha llegado.
    """
    con.execute(
        f"""
        CREATE OR REPLACE TABLE clasificado AS
        SELECT *,
          CASE
            WHEN ts IS NULL THEN 'fecha_invalida'
            WHEN ts + INTERVAL 1 HOUR > {_literal(ahora)} THEN 'pendiente'
            WHEN estacion IS NULL OR estacion NOT IN (SELECT codigo FROM estaciones)
                 THEN 'estacion_desconocida'
            WHEN magnitud IS NULL OR magnitud NOT IN (SELECT id FROM magnitudes)
                 THEN 'magnitud_desconocida'
            WHEN validez IS DISTINCT FROM 'V' THEN 'dato_no_validado'
            WHEN valor IS NULL THEN 'valor_nulo'
            WHEN valor < 0 THEN 'valor_negativo'
          END AS motivo
        FROM largo
        """
    )


def estadisticas(con):
    filas = con.execute("SELECT coalesce(motivo, 'valida'), count(*) FROM clasificado GROUP BY 1").fetchall()
    cuentas = dict(filas)
    validas = cuentas.pop("valida", 0)
    pendientes = cuentas.pop("pendiente", 0)
    return {
        "leidas": validas + pendientes + sum(cuentas.values()),
        "validas": validas,
        "pendientes": pendientes,
        "rechazadas": dict(sorted(cuentas.items())),
    }


def mayores_rechazos(con, limite=10):
    """Las series (estación + contaminante) que más lecturas rechazadas aportan."""
    filas = con.execute(
        """
        SELECT coalesce(e.nombre, 'estación ' || c.estacion) AS estacion,
               coalesce(m.nombre, 'magnitud ' || c.magnitud) AS contaminante,
               c.motivo, count(*) AS n
        FROM clasificado c
        LEFT JOIN estaciones e ON e.codigo = c.estacion
        LEFT JOIN magnitudes m ON m.id = c.magnitud
        WHERE c.motivo IS NOT NULL AND c.motivo <> 'pendiente'
        GROUP BY ALL ORDER BY n DESC LIMIT ?
        """,
        [limite],
    ).fetchall()
    return [dict(zip(("estacion", "contaminante", "motivo", "n"), f)) for f in filas]


def actualizar_silver(con, ruta, ahora, cargado, retencion_dias=config.RETENCION_DIAS):
    """Añade las lecturas válidas al parquet, sin duplicar (estación, magnitud, hora).

    Si una misma hora llega dos veces gana la carga más reciente; si coinciden en
    la misma ejecución, el histórico validado gana al tiempo real provisional.
    """
    con.execute(
        f"""
        CREATE OR REPLACE TABLE nuevas AS
        SELECT estacion, magnitud, ts, valor, fuente, {_literal(cargado)} AS cargado
        FROM clasificado WHERE motivo IS NULL
        """
    )
    origen = "SELECT * FROM nuevas"
    if ruta.exists():
        origen += f" UNION ALL SELECT estacion, magnitud, ts, valor, fuente, cargado FROM read_parquet('{ruta.as_posix()}')"
    limite = ahora - timedelta(days=retencion_dias)
    tmp = ruta.with_suffix(".tmp")
    ruta.parent.mkdir(parents=True, exist_ok=True)
    con.execute(
        f"""
        COPY (
          SELECT estacion, magnitud, ts, valor, fuente, cargado FROM (
            SELECT *, row_number() OVER (
                PARTITION BY estacion, magnitud, ts ORDER BY cargado DESC, fuente ASC) AS rn
            FROM ({origen})
          )
          WHERE rn = 1 AND ts >= {_literal(limite)}
          ORDER BY ts, estacion, magnitud
        ) TO '{tmp.as_posix()}' (FORMAT parquet, COMPRESSION zstd)
        """
    )
    tmp.replace(ruta)
