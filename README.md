# Aire de Madrid

[![Actualizar datos y desplegar](https://github.com/Metrex29/aire-madrid/actions/workflows/update.yml/badge.svg)](https://github.com/Metrex29/aire-madrid/actions/workflows/update.yml)
[![CI](https://github.com/Metrex29/aire-madrid/actions/workflows/ci.yml/badge.svg)](https://github.com/Metrex29/aire-madrid/actions/workflows/ci.yml)

Pipeline de datos que descarga cada hora la calidad del aire de las 24 estaciones de Madrid, la limpia y la publica en una web. La portada es un mapa animado de 25 años de aire; el resto muestra el estado actual, el análisis y el estado del propio pipeline.

**Web:** https://metrex29.github.io/aire-madrid/

![El mapa animado, de 2001 a hoy](docs/humo.gif)

## Qué hace

- Lee la API de tiempo real y el CSV horario validado del [Ayuntamiento de Madrid](https://datos.madrid.es/).
- Los junta en una tabla con una fila por estación, contaminante y hora (Parquet).
- Calcula último valor, índice de calidad, media diaria, perfil horario y ranking de estaciones.
- Despliega todo en GitHub Pages con una GitHub Action programada. No hay servidor y no cuesta nada.
- Analiza los 27 millones de lecturas horarias desde 2001 y responde tres preguntas en [otra página](https://metrex29.github.io/aire-madrid/analisis.html).

## Arquitectura

```mermaid
flowchart LR
    A[API tiempo real<br/>solo el día en curso] --> B
    C[CSV horario validado<br/>se publica por meses] --> B
    B[Bronze<br/>JSON y CSV tal cual] --> D[Silver<br/>Parquet · 1 fila por hora<br/>validado y sin duplicados]
    D --> E[Gold<br/>JSON resumidos]
    E --> F[Web estática<br/>GitHub Pages]
    D -. se publica y se recupera en la siguiente ejecución .-> D
```

| Capa | Qué contiene | Dónde |
|---|---|---|
| Bronze | Lo descargado, sin tocar | `data/bronze/` (no se versiona) |
| Silver | `lecturas.parquet`: estación, magnitud, hora, valor, fuente | web publicada |
| Gold | `actual`, `diario`, `perfil_horario`, `ranking`, `calidad` en JSON | web publicada |

## Análisis de 25 años

`python -m aire.historico` baja los 24 ZIP anuales y el CSV del año en curso (288 ficheros mensuales), los pasa a una fila por hora y deja un Parquet de 43 MB con 27 millones de lecturas válidas. `python -m aire.analisis` calcula tres cosas sobre él:

| Pregunta | Resultado |
|---|---|
| ¿Cuánto ha bajado el NO₂? | De 54,1 µg/m³ de media en 2001 a 22,8 en 2025 (−58 %), con las 10 estaciones que midieron todos los años |
| ¿Se nota Madrid Central? | En Plaza del Carmen el NO₂ baja un 16 % en los 12 meses siguientes a la apertura. En el resto de estaciones, un 2 % |
| ¿Y el confinamiento? | NO₂ un 51 % por debajo de lo normal entre el 15 de marzo y el 30 de abril de 2020. El ozono no baja |

La portada (`site/index.html`) es un mapa animado que arranca solo en 2001 y avanza hasta hoy: los valores de las 24 estaciones se reparten por el mapa como una mancha de humo (interpolación por distancia inversa dibujada en un canvas sobre Leaflet), con vista alternativa de círculos por estación, deslizador de fecha, botón de reproducir, selector de contaminante y dos escalas, mes a mes desde 2001 y día a día durante el último año. Los colores van del verde (por debajo de la guía de la OMS) al rojo (por encima del límite europeo de media anual). `python -m aire.evolucion` genera sus datos (320 KB de JSON).

**Descontando el tiempo.** `python -m aire.ajustado` (o `aire.regenerar`) repite el análisis con una regresión sobre el viento, la lluvia y la temperatura diarios de Madrid (Open-Meteo, CC BY 4.0), el mes y el día de la semana:

| Pregunta | Resultado |
|---|---|
| NO₂ 2001-2025 con el tiempo de un año medio | −65 % (sin ajustar, −58 %). 2025 fue peor que la media para dispersar el NO₂ |
| Madrid Central, ajustado | −17 % en Plaza del Carmen frente al resto, con intervalo de confianza 95 % de −25 % a −9 % |
| Aperturas falsas (mismo cálculo con fechas en las que no pasó nada) | −5 % y +1 %. El efecto real es 3,7 veces el mayor, pero los intervalos se rozan: indicio claro, no prueba |

El intervalo sale de un remuestreo por bloques de 14 días, porque el NO₂ de un día se parece al del día anterior. No he portado esta parte a Databricks.

Para comparar años hay que comparar lo mismo. Las estaciones pasaron de 12 a 24 en 2010, así que cada comparación usa solo las que midieron todos los años del periodo, con al menos 250 días de datos al año. Un día cuenta con 18 horas válidas.

Lo que no demuestra: son pocas estaciones y Madrid Central se compara con una sola estación dentro de la zona, suponiendo que sin la medida habría evolucionado como el resto. El tiempo está descontado, pero no los cambios de tráfico, la flota ni los desvíos a calles cercanas. Sirve para ver una diferencia, no para atribuir una causa.

## Versión en Databricks

El mismo análisis en Databricks Free Edition (Unity Catalog, Delta, PySpark serverless), definido como Asset Bundle en `databricks/`:

![Job en Databricks](docs/databricks-job.png)

| Tarea | Qué hace |
|---|---|
| `bronce` | Lee los 288 CSV mensuales del volumen tal como vienen y los guarda en `bronce_horario` |
| `silver` | Una fila por estación, contaminante y hora (`stack` sobre las 24 columnas). Descarta lo no válido y cuenta los motivos en `silver_calidad`. `silver_lecturas` usa liquid clustering por `(magnitud, ts)` y una restricción `CHECK` |
| `gold` | Tendencia anual, Madrid Central (ventanas de 12 meses) y confinamiento, en tablas Delta |
| `validacion` | Compara lo que sale en Spark con los JSON de la versión DuckDB. Si no coinciden, el job falla |

![Tablas en Unity Catalog](docs/databricks-tablas.png)

Las 27 millones de lecturas dan las mismas cifras en los dos motores: el recuento de silver, las medias anuales, Madrid Central y el confinamiento. El job entero tarda minuto y medio en serverless.

Un fallo que salió al validar: en `gold` usaba una vista temporal con el mismo nombre para NO₂ y ozono. Spark Connect resuelve el plan al ejecutarlo, no al crear el DataFrame, y el confinamiento de NO₂ se calculaba contra la base del ozono (−74 % en lugar de −51 %). Ahora hay una vista por contaminante.

Para desplegarlo en otro workspace:

```bash
cd databricks
databricks auth login --host <url-del-workspace> --profile aire
databricks bundle deploy -p aire
# subir los CSV de data/bronze/historico/csv al volumen bronce/csv y los JSON de site/analisis a bronce/referencia
databricks bundle run historico -p aire
```

## dbt

La parte del análisis que hace la serie anual de NO₂, PM10, PM2.5 y ozono también está escrita como proyecto de [dbt](https://www.getdbt.com/) en `dbt/`, con DuckDB como motor. Lee el Parquet del histórico y construye por capas: `stg_lecturas` (una fila por lectura con el nombre del contaminante), `dia_estacion` (media diaria, días con al menos 18 horas), `estacion_ano`, `cohorte_estaciones` (estaciones con datos suficientes todos los años) y `tendencia_anual`.

Lleva 23 tests: claves únicas y no nulas, relación con la tabla de magnitudes, valores en rango, lecturas sin duplicados, cohorte con al menos tres estaciones y serie sin años saltados. Si falla uno, dbt no construye los modelos que dependen de él.

```
pip install -r requirements-dbt.txt
cd dbt
dbt build --profiles-dir .
python comparar.py        # misma serie que aire.analisis
```

Sobre los 27 millones de lecturas reales tarda unos 8 segundos y da exactamente las mismas series y las mismas estaciones que el código de Python. La CI lo ejecuta con una muestra sintética (`dbt/muestra.py`) porque los datos no están en el repo. No sustituye al pipeline de Python: es una segunda implementación de esa capa para poder compararlas.

## Se regenera solo

El análisis, el ajuste por tiempo y el mapa animado no se calculan a mano: la Action horaria mira si el Ayuntamiento ha publicado un CSV nuevo (cada mes) y, solo entonces, ejecuta `python -m aire.regenerar`. Baja el CSV del año en curso, reconstruye el Parquet de 27 millones de lecturas, recalcula todo y publica los JSON. Los ZIP de los años pasados van en la caché de Actions. El resto de las horas esa parte tarda un segundo.

Si el recálculo falla o sale peor que lo publicado (menos lecturas, datos que acaban antes, serie vacía), se conserva el análisis anterior, la Action avisa con un warning y el error queda en `estado.json`. Todo se calcula en una carpeta temporal y los ficheros se sustituyen al final.

## Decisiones

**DuckDB y Parquet.** Todo cabe en un portátil y el SQL es la forma más clara de describir las reglas. No necesito un clúster para unos cientos de miles de filas.

**Los datos no están en el repo.** Cada ejecución descarga de la web publicada el Parquet de la vez anterior, añade lo nuevo y vuelve a publicar. Así el historial de git no se llena de commits horarios con binarios.

**Dos fuentes que se corrigen entre sí.** La API de tiempo real es provisional y solo trae el día en curso. El CSV validado llega por meses. Cuando aparece uno nuevo, el pipeline lo detecta por su fecha de modificación, lo descarga y sustituye las lecturas provisionales por las validadas.

**Cada lectura se clasifica.** Una hora que aún no ha terminado es *pendiente*, no un error. Las demás se aceptan o se rechazan con un motivo (`dato_no_validado`, `valor_negativo`, `estacion_desconocida`...) y el recuento sale en la web.

**Un día solo cuenta con 18 horas válidas.** Es el 75 % que se suele exigir para una media diaria.

## Lo que no hace bien (todavía)

- **La fuente va con retraso.** Al escribir esto la API tenía validado solo hasta las 04:00 de una consulta hecha pasadas las 09:00. La web lo dice en la cabecera.
- **Faltan días.** Entre el último CSV publicado y hoy, la API solo da el día en curso. Esos días aparecen como hueco hasta que el Ayuntamiento publique el mes. La web lo muestra en lugar de rellenarlo.
- **El índice es una simplificación.** Aplico las bandas de la Agencia Europea de Medio Ambiente a valores horarios y me quedo con el peor contaminante. El índice oficial usa media móvil de 24 h para las partículas.

## Ejecutarlo en local

```bash
pip install -r requirements.txt
export PYTHONPATH=src            # en PowerShell: $env:PYTHONPATH = "src"
python -m aire.run               # descarga y genera site/data/
python -m http.server 8000 --directory site
```

La primera ejecución baja unos 23 MB de histórico. `python -m aire.run --sin-red` reutiliza lo que haya en `data/bronze/`.

## Tests

```bash
python -m pytest
```

Cubren el paso de formato ancho a una fila por hora, los motivos de rechazo, la deduplicación, la prioridad entre fuentes, la retención, las bandas del índice, los resúmenes gold y el análisis histórico (cohortes, medias móviles con huecos y el 29 de febrero de 2020).

## Estructura

```
src/aire/
  extract.py     descarga (bronze)
  transform.py   ancho a largo, clasificación, silver
  gold.py        resúmenes en JSON
  ica.py         bandas del índice
  run.py         orquesta el pipeline horario
  historico.py   carga del histórico 2001-hoy (a mano)
  analisis.py    tendencia, Madrid Central y confinamiento
  ajustado.py    tendencia y Madrid Central descontando el tiempo
  regenerar.py   recalcula el análisis cuando hay un CSV nuevo
  evolucion.py   datos del mapa de la portada (media por estación y mes o día)
databricks/      versión Spark: bundle y notebooks bronce, silver, gold y validación
dbt/             proyecto dbt con DuckDB: modelos por capas, 23 tests y comparación con el código Python
site/            web estática (HTML, CSS y JS sin build): index.html es la portada con el mapa,
                 ahora.html el estado actual y analisis.html el análisis. Tipografía Bricolage Grotesque alojada en fonts/
  analisis/      resultados del análisis histórico en JSON
tests/
.github/workflows/
  update.yml     cron horario, pipeline y despliegue
  ci.yml         tests
```

## Datos

[Portal de datos abiertos del Ayuntamiento de Madrid](https://datos.madrid.es/): calidad del aire en tiempo real, datos horarios desde 2001 y estaciones de control. Código bajo licencia MIT.
