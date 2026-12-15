"""Capa gold: las tablas que lee la web, ya resumidas, en JSON."""
import json
from datetime import timedelta

from . import config, ica

MIN_HORAS_DIA = 18  # un día solo cuenta si tiene al menos el 75 % de las horas


def filas(con, sql, params=None):
    cur = con.execute(sql, params or [])
    nombres = [d[0] for d in cur.description]
    return [dict(zip(nombres, f)) for f in cur.fetchall()]


def _redondeo(x, n=1):
    return None if x is None else round(float(x), n)


def preparar_vistas(con, ruta_silver):
    con.execute(f"CREATE OR REPLACE VIEW silver AS SELECT * FROM read_parquet('{ruta_silver.as_posix()}')")
    con.execute(
        """
        CREATE OR REPLACE VIEW lecturas AS
        SELECT s.estacion, m.nombre AS contaminante, m.unidad, s.ts, s.valor
        FROM silver s JOIN magnitudes m ON m.id = s.magnitud
        """
    )


def estaciones(con):
    return filas(con, "SELECT codigo, nombre, tipo, lat, lon FROM estaciones ORDER BY codigo")


def actual(con, ahora):
    """Última lectura válida de cada estación (dentro de las últimas 12 h) y su índice."""
    limite = (ahora - timedelta(hours=12)).strftime("%Y-%m-%d %H:%M:%S")
    ultimas = filas(
        con,
        """
        SELECT estacion, contaminante, ts, valor FROM (
          SELECT *, row_number() OVER (PARTITION BY estacion, contaminante ORDER BY ts DESC) rn
          FROM lecturas WHERE ts >= CAST(? AS TIMESTAMP)
        ) WHERE rn = 1
        """,
        [limite],
    )
    por_estacion = {}
    for f in ultimas:
        d = por_estacion.setdefault(f["estacion"], {"valores": {}, "horas": {}})
        d["valores"][f["contaminante"]] = _redondeo(f["valor"])
        d["horas"][f["contaminante"]] = f["ts"].strftime("%Y-%m-%d %H:%M")
    salida = []
    for e in estaciones(con):
        d = por_estacion.get(e["codigo"], {"valores": {}, "horas": {}})
        i, culpable = ica.peor_indice(d["valores"])
        salida.append(
            {
                "estacion": e["codigo"],
                "indice": i,
                "etiqueta": ica.ETIQUETAS.get(i),
                "contaminante_peor": culpable,
                "valores": d["valores"],
                "horas": d["horas"],
            }
        )
    medias = {}
    for c in config.PRINCIPALES:
        vals = [s["valores"][c] for s in salida if c in s["valores"]]
        medias[c] = {"media": _redondeo(sum(vals) / len(vals)) if vals else None, "estaciones": len(vals)}
    indices = [s["indice"] for s in salida if s["indice"] is not None]
    return {
        "estaciones": salida,
        "ciudad": medias,
        "peor_indice": max(indices) if indices else None,
        "umbrales": ica.UMBRALES,
        "etiquetas": ica.ETIQUETAS,
    }


def diario(con, ahora, dias=90):
    desde = (ahora - timedelta(days=dias)).strftime("%Y-%m-%d")
    f = filas(
        con,
        f"""
        WITH d AS (
          SELECT estacion, contaminante, CAST(ts AS DATE) AS dia, avg(valor) AS media
          FROM lecturas WHERE ts >= CAST(? AS TIMESTAMP) AND contaminante IN ({','.join('?' * len(config.PRINCIPALES))})
          GROUP BY ALL HAVING count(*) >= {MIN_HORAS_DIA}
        )
        SELECT contaminante, dia, avg(media) AS media, count(*) AS estaciones
        FROM d GROUP BY ALL ORDER BY dia
        """,
        [desde, *config.PRINCIPALES],
    )
    salida = {c: [] for c in config.PRINCIPALES}
    for x in f:
        salida[x["contaminante"]].append(
            {"dia": x["dia"].isoformat(), "media": _redondeo(x["media"]), "estaciones": x["estaciones"]}
        )
    return salida


def perfil_horario(con, ahora, dias=30):
    """Media por hora del día, separando estaciones de tráfico del resto."""
    desde = (ahora - timedelta(days=dias)).strftime("%Y-%m-%d")
    f = filas(
        con,
        """
        SELECT l.contaminante, extract(hour FROM l.ts) AS hora,
               CASE WHEN e.tipo LIKE '%tráfico' THEN 'trafico' ELSE 'fondo' END AS grupo,
               avg(l.valor) AS media
        FROM lecturas l JOIN estaciones e ON e.codigo = l.estacion
        WHERE l.ts >= CAST(? AS TIMESTAMP) AND l.contaminante IN ('NO2', 'O3')
        GROUP BY ALL
        """,
        [desde],
    )
    salida = {}
    for x in f:
        serie = salida.setdefault(x["contaminante"], {}).setdefault(x["grupo"], [None] * 24)
        serie[int(x["hora"])] = _redondeo(x["media"])
    return {"dias": dias, "series": salida}


def ranking(con, ahora, dias=30):
    desde = (ahora - timedelta(days=dias)).strftime("%Y-%m-%d")
    return filas(
        con,
        f"""
        WITH d AS (
          SELECT estacion, contaminante, CAST(ts AS DATE) AS dia, avg(valor) AS media
          FROM lecturas WHERE ts >= CAST(? AS TIMESTAMP) AND contaminante IN ('NO2', 'PM2.5')
          GROUP BY ALL HAVING count(*) >= {MIN_HORAS_DIA}
        ),
        h AS (
          SELECT estacion, count(*) FILTER (valor > 200) AS no2_horas_200, count(*) AS no2_horas
          FROM lecturas WHERE contaminante = 'NO2' AND ts >= CAST(? AS TIMESTAMP) GROUP BY estacion
        )
        SELECT e.codigo AS estacion, e.nombre, e.tipo,
               round(avg(d.media) FILTER (d.contaminante = 'NO2'), 1) AS no2_media,
               count(*) FILTER (d.contaminante = 'NO2' AND d.media > 25) AS no2_dias_oms,
               count(*) FILTER (d.contaminante = 'NO2') AS no2_dias,
               round(avg(d.media) FILTER (d.contaminante = 'PM2.5'), 1) AS pm25_media,
               count(*) FILTER (d.contaminante = 'PM2.5' AND d.media > 15) AS pm25_dias_oms,
               count(*) FILTER (d.contaminante = 'PM2.5') AS pm25_dias,
               any_value(h.no2_horas_200) AS no2_horas_200
        FROM estaciones e
        LEFT JOIN d ON d.estacion = e.codigo
        LEFT JOIN h ON h.estacion = e.codigo
        GROUP BY e.codigo, e.nombre, e.tipo
        ORDER BY no2_media DESC NULLS LAST
        """,
        [desde, desde],
    )


def _huecos(con, ahora):
    """Rangos de días completos sin ninguna lectura, desde el primer dato hasta ayer."""
    dias_con_datos = {f["dia"] for f in filas(con, "SELECT DISTINCT CAST(ts AS DATE) AS dia FROM silver")}
    if not dias_con_datos:
        return []
    dia, ayer = min(dias_con_datos), ahora.date() - timedelta(days=1)
    rangos, inicio = [], None
    while dia <= ayer:
        if dia not in dias_con_datos:
            inicio = inicio or dia
        elif inicio:
            rangos.append({"desde": inicio.isoformat(), "hasta": (dia - timedelta(days=1)).isoformat()})
            inicio = None
        dia += timedelta(days=1)
    if inicio:
        rangos.append({"desde": inicio.isoformat(), "hasta": ayer.isoformat()})
    return rangos


def calidad(con, ahora, estadistica, rechazos, cargadas):
    """Estado del pipeline: frescura, cobertura y qué se ha rechazado."""
    r = filas(con, "SELECT min(ts) AS desde, max(ts) AS hasta, count(*) AS filas FROM silver")[0]
    ultima = r["hasta"]
    retraso = None
    if ultima is not None:
        retraso = round((ahora - (ultima + timedelta(hours=1))).total_seconds() / 60)
    limite24 = (ahora - timedelta(hours=24)).strftime("%Y-%m-%d %H:%M:%S")
    limite7 = (ahora - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")
    cobertura = filas(
        con,
        """
        SELECT
          (SELECT count(*) FROM silver WHERE ts >= CAST(? AS TIMESTAMP) AND ts + INTERVAL 1 HOUR <= CAST(? AS TIMESTAMP)) AS recibidas,
          (SELECT count(DISTINCT (estacion, magnitud)) FROM silver WHERE ts >= CAST(? AS TIMESTAMP)) AS series
        """,
        [limite24, ahora.strftime("%Y-%m-%d %H:%M:%S"), limite7],
    )[0]
    esperadas = cobertura["series"] * 24
    huecos = _huecos(con, ahora)
    return {
        "generado": ahora.strftime("%Y-%m-%d %H:%M"),
        "ultima_hora_con_datos": ultima.strftime("%Y-%m-%d %H:%M") if ultima else None,
        "retraso_minutos": retraso,
        "filas_silver": r["filas"],
        "desde": r["desde"].strftime("%Y-%m-%d") if r["desde"] else None,
        "series_activas": cobertura["series"],
        "cobertura_24h": round(cobertura["recibidas"] / esperadas, 3) if esperadas else None,
        "ultima_carga": {**estadistica, "fuentes": cargadas},
        "huecos": huecos,
        "mayores_rechazos": rechazos,
    }


def escribir(destino, nombre, objeto):
    destino.mkdir(parents=True, exist_ok=True)
    ruta = destino / nombre
    ruta.write_text(json.dumps(objeto, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return ruta
