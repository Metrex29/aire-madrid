# Databricks notebook source
# MAGIC %md
# MAGIC # 01 · Bronce
# MAGIC Carga los CSV mensuales del Ayuntamiento tal como vienen: una fila por día y estación, con 24 columnas de hora.
# MAGIC No se cambia ni se filtra nada. Solo se añade el nombre del fichero de origen.

# COMMAND ----------

dbutils.widgets.text("catalogo", "workspace")
dbutils.widgets.text("esquema", "aire_madrid")
catalogo = dbutils.widgets.get("catalogo")
esquema = dbutils.widgets.get("esquema")

spark.sql(f"USE CATALOG {catalogo}")
spark.sql(f"USE SCHEMA {esquema}")
ruta = f"/Volumes/{catalogo}/{esquema}/bronce/csv"

# COMMAND ----------

from pyspark.sql import functions as F

# todo como texto: los valores vienen con ceros delante ("00020") y algún fichero lleva comillas y BOM
bruto = (
    spark.read.option("header", True).option("sep", ";").option("quote", '"')
    .csv(f"{ruta}/*/*.csv")
    .withColumn("fichero", F.col("_metadata.file_name"))
)
limpias = [c.replace("﻿", "").strip().strip('"') for c in bruto.columns]
bruto = bruto.toDF(*limpias)

(bruto.write.mode("overwrite").option("overwriteSchema", "true").saveAsTable("bronce_horario"))
spark.sql("COMMENT ON TABLE bronce_horario IS 'CSV mensuales del Ayuntamiento de Madrid sin tocar. Una fila por día y estación, 24 columnas de hora.'")

# COMMAND ----------

# comprobación: filas por año y ficheros leídos
spark.sql("""
    SELECT ANO AS ano, COUNT(*) AS filas, COUNT(DISTINCT fichero) AS ficheros, COUNT(DISTINCT ESTACION) AS estaciones
    FROM bronce_horario GROUP BY ANO ORDER BY ANO
""").show(30)
