# Databricks notebook source
# MAGIC %md
# MAGIC # 02 · Silver
# MAGIC Pasa de una fila por día a **una fila por estación, contaminante y hora**, y deja solo lecturas válidas.
# MAGIC Lo que se descarta se cuenta por motivo en `silver_calidad`.

# COMMAND ----------

dbutils.widgets.text("catalogo", "workspace")
dbutils.widgets.text("esquema", "aire_madrid")
catalogo = dbutils.widgets.get("catalogo")
esquema = dbutils.widgets.get("esquema")
spark.sql(f"USE CATALOG {catalogo}")
spark.sql(f"USE SCHEMA {esquema}")

# COMMAND ----------

from pyspark.sql import functions as F

# stack() convierte las 24 columnas (H01, V01, ... H24, V24) en 24 filas
partes = ", ".join(f"{h}, H{h:02d}, V{h:02d}" for h in range(1, 25))
largo = spark.table("bronce_horario").selectExpr(
    "try_cast(ESTACION as int) as estacion",
    "try_cast(MAGNITUD as int) as magnitud",
    "try_cast(ANO as int) as ano",
    "try_cast(MES as int) as mes",
    "try_cast(DIA as int) as dia",
    f"stack(24, {partes}) as (hora, valor_txt, validez)",
)

# ts es el inicio de la hora (la columna H01 es de 00:00 a 01:00)
lecturas = largo.select(
    "estacion", "magnitud",
    F.expr("try_make_timestamp(ano, mes, dia, hora - 1, 0, 0)").alias("ts"),
    F.expr("try_cast(valor_txt as double)").alias("valor"),
    "validez",
)

# motivo de rechazo, o null si la lectura es válida
clasificado = lecturas.withColumn(
    "motivo",
    F.when(F.col("ts").isNull(), "fecha_invalida")
     .when(F.col("estacion").isNull() | F.col("magnitud").isNull(), "estacion_o_magnitud_nula")
     .when(F.col("validez").isNull() | (F.col("validez") != "V"), "dato_no_validado")
     .when(F.col("valor").isNull(), "valor_nulo")
     .when(F.col("valor") < 0, "valor_negativo"),
)

# COMMAND ----------

calidad = clasificado.groupBy(F.coalesce("motivo", F.lit("valida")).alias("motivo")).count().orderBy(F.desc("count"))
calidad.write.mode("overwrite").saveAsTable("silver_calidad")
calidad.show()

# COMMAND ----------

# válidas y sin duplicados. Si una hora llegara dos veces nos quedamos con el valor mayor (igual que la versión DuckDB)
(clasificado.filter("motivo IS NULL")
    .groupBy("estacion", "magnitud", "ts").agg(F.max("valor").alias("valor"))
    .createOrReplaceTempView("lecturas_validas"))

# liquid clustering por contaminante y hora: las consultas del análisis filtran por magnitud y rango de fechas
spark.sql("""
    CREATE OR REPLACE TABLE silver_lecturas
    CLUSTER BY (magnitud, ts)
    COMMENT 'Una fila por estación, magnitud y hora. Solo lecturas válidas, sin duplicados.'
    AS SELECT estacion, magnitud, ts, valor FROM lecturas_validas
""")
spark.sql("ALTER TABLE silver_lecturas ADD CONSTRAINT valor_no_negativo CHECK (valor >= 0)")

# COMMAND ----------

spark.sql("SELECT COUNT(*) AS lecturas, MIN(ts) AS desde, MAX(ts) AS hasta, COUNT(DISTINCT estacion) AS estaciones FROM silver_lecturas").show()
