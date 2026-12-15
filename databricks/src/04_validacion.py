# Databricks notebook source
# MAGIC %md
# MAGIC # 04 · Validación
# MAGIC Compara lo que ha calculado Spark con lo que publicó la versión DuckDB (JSON en `bronce/referencia`).
# MAGIC Si los dos motores no dan lo mismo, la tarea falla.

# COMMAND ----------

import json
import pandas as pd

dbutils.widgets.text("catalogo", "workspace")
dbutils.widgets.text("esquema", "aire_madrid")
catalogo = dbutils.widgets.get("catalogo")
esquema = dbutils.widgets.get("esquema")
spark.sql(f"USE CATALOG {catalogo}")
spark.sql(f"USE SCHEMA {esquema}")

ref = f"/Volumes/{catalogo}/{esquema}/bronce/referencia"
def leer(nombre):
    with open(f"{ref}/{nombre}.json", encoding="utf-8") as f:
        return json.load(f)

resumen, anual, central, covid = leer("resumen"), leer("anual"), leer("madrid_central"), leer("confinamiento")
TOL = 0.06  # las referencias están redondeadas a un decimal
comprobaciones = []

def comparar(nombre, spark_valor, duckdb_valor, tol=TOL):
    ok = abs(float(spark_valor) - float(duckdb_valor)) <= tol
    comprobaciones.append((nombre, str(round(float(spark_valor), 2)), str(round(float(duckdb_valor), 2)), bool(ok)))

def igual(nombre, spark_valor, duckdb_valor):
    comprobaciones.append((nombre, str(spark_valor), str(duckdb_valor), bool(spark_valor == duckdb_valor)))

# COMMAND ----------

# 1. volumen de silver
n = spark.table("silver_lecturas").count()
comparar("lecturas válidas en silver", n, resumen["lecturas"], tol=0)

# 2. medias anuales de cada contaminante y año
gold = spark.table("gold_anual").toPandas()
for c, d in anual.items():
    for p in d["serie"]:
        fila = gold[(gold.contaminante == c) & (gold.ano == p["ano"])]
        comparar(f"{c} {p['ano']}", fila.media.iloc[0], p["media"])

# COMMAND ----------

# 3. Madrid Central
mc = spark.table("gold_madrid_central").toPandas().set_index("mes")
antes, despues = mc.loc[pd.Timestamp("2018-11-01")], mc.loc[pd.Timestamp("2019-11-01")]
r = central["resumen"]
comparar("Madrid Central: cambio Plaza del Carmen (%)", (despues.centro_no2 / antes.centro_no2 - 1) * 100, r["cambio_centro"])
comparar("Madrid Central: cambio resto (%)", (despues.resto_no2 / antes.resto_no2 - 1) * 100, r["cambio_resto"])

# 4. confinamiento
cf = spark.table("gold_confinamiento").toPandas()
cf["dia"] = pd.to_datetime(cf.dia).dt.strftime("%Y-%m-%d")
for c, d in covid.items():
    x = cf[cf.contaminante == c]
    periodo = x[(x.dia >= d["periodo"][0]) & (x.dia <= d["periodo"][1])]
    comparar(f"{c}: cambio medio 15 mar-30 abr (%)", periodo.cambio.mean(), d["cambio_medio"])
    extremo = periodo.loc[periodo.cambio.idxmin() if c == "NO2" else periodo.cambio.idxmax()]
    comparar(f"{c}: día extremo (%)", extremo.cambio, d["peor_dia"]["cambio"])
    igual(f"{c}: fecha del día extremo", extremo.dia, d["peor_dia"]["dia"])

# COMMAND ----------

tabla = pd.DataFrame(comprobaciones, columns=["comprobación", "spark", "duckdb", "coincide"])
display(spark.createDataFrame(tabla))
fallos = tabla[~tabla.coincide]
print(f"{len(tabla) - len(fallos)} de {len(tabla)} comprobaciones coinciden")
assert fallos.empty, f"Spark y DuckDB no coinciden:\n{fallos}"
