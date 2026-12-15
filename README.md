# Aire de Madrid

[![Actualizar datos y desplegar](https://github.com/Metrex29/aire-madrid/actions/workflows/update.yml/badge.svg)](https://github.com/Metrex29/aire-madrid/actions/workflows/update.yml)
[![CI](https://github.com/Metrex29/aire-madrid/actions/workflows/ci.yml/badge.svg)](https://github.com/Metrex29/aire-madrid/actions/workflows/ci.yml)

Pipeline de datos que descarga cada hora la calidad del aire de las 24 estaciones de Madrid, la limpia y la publica en una web con mapa, gráficos y el estado del propio pipeline.

**Web:** https://metrex29.github.io/aire-madrid/

![Captura de la web](docs/captura.png)

## Qué hace

- Lee la API de tiempo real y el CSV horario validado del [Ayuntamiento de Madrid](https://datos.madrid.es/).
- Los junta en una tabla con una fila por estación, contaminante y hora (Parquet).
- Calcula último valor, índice de calidad, media diaria, perfil horario y ranking de estaciones.
- Despliega todo en GitHub Pages con una GitHub Action programada. No hay servidor y no cuesta nada.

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

Cubren el paso de formato ancho a una fila por hora, los motivos de rechazo, la deduplicación, la prioridad entre fuentes, la retención, las bandas del índice y los resúmenes gold.

## Estructura

```
src/aire/
  extract.py     descarga (bronze)
  transform.py   ancho a largo, clasificación, silver
  gold.py        resúmenes en JSON
  ica.py         bandas del índice
  run.py         orquesta todo
site/            web estática (HTML, CSS y JS sin build)
tests/
.github/workflows/
  update.yml     cron horario, pipeline y despliegue
  ci.yml         tests
```

## Datos

[Portal de datos abiertos del Ayuntamiento de Madrid](https://datos.madrid.es/): calidad del aire en tiempo real, datos horarios desde 2001 y estaciones de control. Código bajo licencia MIT.
