from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
BRONCE = RAIZ / "data" / "bronze"
SITIO = RAIZ / "site"
SITIO_DATOS = SITIO / "data"

RUTA_TIEMPO_REAL = BRONCE / "tiempo_real.json"
RUTA_ESTACIONES = BRONCE / "estaciones.csv"
RUTA_HISTORICO = BRONCE / "historico.csv"
RUTA_SILVER = SITIO_DATOS / "lecturas.parquet"
RUTA_HISTORIAL = SITIO_DATOS / "historial.json"
RUTA_ESTADO = SITIO_DATOS / "estado.json"

URL_TIEMPO_REAL = (
    "https://ciudadesabiertas.madrid.es/dynamicAPI/API/query/"
    "calair_tiemporeal.json?pageSize=5000"
)
URL_ESTACIONES = (
    "https://datos.madrid.es/dataset/212629-0-estaciones-control-aire/resource/"
    "212629-0-estaciones-control-aire-csv/download/212629-0-estaciones-control-aire-csv.csv"
)
URL_CKAN_HISTORICO = (
    "https://datos.madrid.es/api/3/action/package_show?id=201200-0-calidad-aire-horario"
)

# Ventana que se guarda en la capa silver y días que se cargan la primera vez
RETENCION_DIAS = 365
DIAS_RELLENO = 120

# Código de magnitud del Ayuntamiento -> (nombre, unidad)
MAGNITUDES = {
    1: ("SO2", "µg/m³"),
    6: ("CO", "mg/m³"),
    7: ("NO", "µg/m³"),
    8: ("NO2", "µg/m³"),
    9: ("PM2.5", "µg/m³"),
    10: ("PM10", "µg/m³"),
    12: ("NOx", "µg/m³"),
    14: ("O3", "µg/m³"),
    20: ("TOL", "µg/m³"),
    30: ("BEN", "µg/m³"),
    35: ("EBE", "µg/m³"),
    42: ("TCH", "mg/m³"),
    43: ("CH4", "mg/m³"),
    44: ("NMHC", "mg/m³"),
}

# Contaminantes que entran en el índice y en la web
PRINCIPALES = ["NO2", "PM10", "PM2.5", "O3"]
