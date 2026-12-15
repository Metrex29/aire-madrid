# Databricks notebook source
# MAGIC %md
# MAGIC # 03 · Gold
# MAGIC Las tres preguntas del análisis, calculadas con Spark sobre `silver_lecturas`:
# MAGIC tendencia anual, Madrid Central y confinamiento. Es la misma lógica que `src/aire/analisis.py` (DuckDB).
# MAGIC
# MAGIC Para comparar años hay que comparar lo mismo: solo cuentan las estaciones con al menos 250 días de datos
# MAGIC en cada año del periodo. Un día cuenta con 18 horas válidas.

# COMMAND ----------

dbutils.widgets.text("catalogo", "workspace")
dbutils.widgets.text("esquema", "aire_madrid")
catalogo = dbutils.widgets.get("catalogo")
esquema = dbutils.widgets.get("esquema")
spark.sql(f"USE CATALOG {catalogo}")
spark.sql(f"USE SCHEMA {esquema}")

MAGNITUD = {"NO2": 8, "PM10": 10, "PM2.5": 9, "O3": 14}
CARMEN = 35  # única estación dentro de la zona de Madrid Central

def lista(xs):
    return ", ".join(str(int(x)) for x in xs) or "NULL"

# COMMAND ----------

# media diaria por estación y contaminante, solo días con al menos 18 horas
spark.sql(f"""
    CREATE OR REPLACE TABLE gold_dia AS
    SELECT estacion, magnitud, CAST(ts AS DATE) AS dia, AVG(valor) AS media
    FROM silver_lecturas
    WHERE magnitud IN ({lista(MAGNITUD.values())})
    GROUP BY estacion, magnitud, CAST(ts AS DATE)
    HAVING COUNT(*) >= 18
""")

maximo = spark.sql("SELECT MAX(ts) AS m FROM silver_lecturas").first().m
hasta = maximo.year if (maximo.month, maximo.day) >= (12, 31) else maximo.year - 1

def primer_ano(mag, minimo_estaciones=3):
    f = spark.sql(f"""
        SELECT a FROM (SELECT YEAR(dia) AS a, estacion, COUNT(*) AS n FROM gold_dia WHERE magnitud = {mag} GROUP BY 1, 2)
        WHERE n >= 250 GROUP BY a HAVING COUNT(*) >= {minimo_estaciones} ORDER BY a LIMIT 1
    """).first()
    return f.a if f else None

def cohorte(mag, desde, hasta):
    filas = spark.sql(f"""
        SELECT estacion FROM (
            SELECT estacion, YEAR(dia) AS a, COUNT(*) AS n FROM gold_dia
            WHERE magnitud = {mag} AND YEAR(dia) BETWEEN {desde} AND {hasta} GROUP BY 1, 2
        ) WHERE n >= 250 GROUP BY estacion HAVING COUNT(*) = {hasta - desde + 1} ORDER BY estacion
    """).collect()
    return [f.estacion for f in filas]

# COMMAND ----------

# MAGIC %md
# MAGIC ## 1. ¿Cuánto ha bajado el aire sucio?

# COMMAND ----------

anuales = None
for nombre, mag in MAGNITUD.items():
    desde = primer_ano(mag)
    if desde is None:
        continue
    est = cohorte(mag, desde, hasta)
    df = spark.sql(f"""
        SELECT '{nombre}' AS contaminante, a AS ano, AVG(m) AS media, {len(est)} AS estaciones
        FROM (
            SELECT estacion, YEAR(dia) AS a, AVG(media) AS m, COUNT(*) AS n FROM gold_dia
            WHERE magnitud = {mag} AND estacion IN ({lista(est)}) AND YEAR(dia) BETWEEN {desde} AND {hasta}
            GROUP BY estacion, YEAR(dia)
        ) WHERE n >= 250 GROUP BY a
    """)
    anuales = df if anuales is None else anuales.unionByName(df)

anuales.write.mode("overwrite").saveAsTable("gold_anual")
spark.table("gold_anual").filter("contaminante = 'NO2'").orderBy("ano").show(30)

# COMMAND ----------

# MAGIC %md
# MAGIC ## 2. ¿Se nota Madrid Central?
# MAGIC Plaza del Carmen frente al resto de la cohorte de NO₂, como media móvil de 12 meses con base 100 en los 12 meses
# MAGIC anteriores a la apertura (diciembre de 2017 a noviembre de 2018).

# COMMAND ----------

est = cohorte(8, primer_ano(8), hasta)
resto = [e for e in est if e != CARMEN]

spark.sql(f"""
    CREATE OR REPLACE TEMP VIEW mensual AS
    SELECT date_trunc('month', dia) AS mes,
           AVG(CASE WHEN estacion = {CARMEN} THEN media END) AS centro,
           AVG(CASE WHEN estacion IN ({lista(resto)}) THEN media END) AS resto
    FROM gold_dia
    WHERE magnitud = 8 AND estacion IN ({lista(est)}) AND dia >= DATE '2015-01-01'
    GROUP BY 1
""")

# ventana de 12 meses; se admiten 2 meses sin dato (Plaza del Carmen no tiene octubre y noviembre de 2023)
spark.sql("""
    CREATE OR REPLACE TEMP VIEW movil AS
    SELECT mes,
           CASE WHEN COUNT(*) OVER w = 12 AND COUNT(centro) OVER w >= 10 THEN AVG(centro) OVER w END AS centro12,
           CASE WHEN COUNT(*) OVER w = 12 AND COUNT(resto) OVER w >= 10 THEN AVG(resto) OVER w END AS resto12
    FROM mensual
    WINDOW w AS (ORDER BY mes ROWS BETWEEN 11 PRECEDING AND CURRENT ROW)
""")

spark.sql("""
    CREATE OR REPLACE TABLE gold_madrid_central AS
    SELECT m.mes,
           m.centro12 / b.centro12 * 100 AS centro,
           m.resto12 / b.resto12 * 100 AS resto,
           m.centro12 AS centro_no2, m.resto12 AS resto_no2
    FROM movil m CROSS JOIN (SELECT * FROM movil WHERE mes = DATE '2018-11-01') b
    WHERE m.mes >= DATE '2016-01-01' AND (m.centro12 IS NOT NULL OR m.resto12 IS NOT NULL)
""")

spark.sql("""
    SELECT ROUND(a.centro_no2, 1) AS centro_antes, ROUND(d.centro_no2, 1) AS centro_despues,
           ROUND((d.centro_no2 / a.centro_no2 - 1) * 100, 1) AS cambio_centro,
           ROUND(a.resto_no2, 1) AS resto_antes, ROUND(d.resto_no2, 1) AS resto_despues,
           ROUND((d.resto_no2 / a.resto_no2 - 1) * 100, 1) AS cambio_resto
    FROM gold_madrid_central a, gold_madrid_central d
    WHERE a.mes = DATE '2018-11-01' AND d.mes = DATE '2019-11-01'
""").show()

# COMMAND ----------

# MAGIC %md
# MAGIC ## 3. ¿Qué pasó con el confinamiento?
# MAGIC Media de 7 días en 2020 frente a la media de los mismos días de 2017 a 2019, con las estaciones que midieron
# MAGIC en esos años. 2017-2019 no tienen 29 de febrero: se interpola entre sus días vecinos.

# COMMAND ----------

confinamiento = None
for nombre, mag in (("NO2", 8), ("O3", 14)):
    est = cohorte(mag, 2017, 2020)
    # una vista por contaminante: Spark Connect resuelve los planes al ejecutarlos, no al crearlos,
    # y con un nombre compartido el DataFrame de NO2 acabaría leyendo la base del ozono
    vista = f"base_{nombre.lower()}"
    spark.sql(f"""
        CREATE OR REPLACE TEMP VIEW {vista} AS
        WITH b AS (
            SELECT date_format(dia, 'MM-dd') AS md, AVG(media) AS base FROM gold_dia
            WHERE magnitud = {mag} AND estacion IN ({lista(est)}) AND YEAR(dia) BETWEEN 2017 AND 2019
            GROUP BY 1
        )
        SELECT * FROM b
        UNION ALL
        SELECT '02-29', AVG(base) FROM b WHERE md IN ('02-28', '03-01') AND NOT EXISTS (SELECT 1 FROM b WHERE md = '02-29')
    """)
    df = spark.sql(f"""
        WITH d AS (
            SELECT g.dia, AVG(g.media) AS valor FROM gold_dia g
            WHERE g.magnitud = {mag} AND g.estacion IN ({lista(est)})
              AND g.dia BETWEEN DATE '2020-01-15' AND DATE '2020-07-31'
            GROUP BY g.dia
        ),
        j AS (SELECT d.dia, d.valor, b.base FROM d JOIN {vista} b ON b.md = date_format(d.dia, 'MM-dd')),
        m AS (
            SELECT dia,
                   CASE WHEN COUNT(*) OVER w = 7 THEN AVG(valor) OVER w END AS valor7,
                   CASE WHEN COUNT(*) OVER w = 7 THEN AVG(base) OVER w END AS base7
            FROM j WINDOW w AS (ORDER BY dia ROWS BETWEEN 6 PRECEDING AND CURRENT ROW)
        )
        SELECT '{nombre}' AS contaminante, dia, valor7 AS valor, base7 AS base, (valor7 / base7 - 1) * 100 AS cambio
        FROM m WHERE valor7 IS NOT NULL
    """)
    confinamiento = df if confinamiento is None else confinamiento.unionByName(df)

confinamiento.write.mode("overwrite").saveAsTable("gold_confinamiento")

spark.sql("""
    SELECT contaminante, ROUND(AVG(cambio), 1) AS cambio_medio_15mar_30abr
    FROM gold_confinamiento WHERE dia BETWEEN DATE '2020-03-15' AND DATE '2020-04-30'
    GROUP BY contaminante
""").show()
