"""Índice de calidad del aire por bandas de la Agencia Europea de Medio Ambiente (AEMA).

Es una versión simplificada: se aplica a los valores horarios de cada
contaminante (la AEMA usa media móvil de 24 h para las partículas) y el índice
de una estación es el peor de sus contaminantes.
"""

# Límites superiores de cada banda, en µg/m³
UMBRALES = {
    "NO2": [40, 90, 120, 230, 340],
    "PM10": [20, 40, 50, 100, 150],
    "PM2.5": [10, 20, 25, 50, 75],
    "O3": [50, 100, 130, 240, 380],
    "SO2": [100, 200, 350, 500, 750],
}

ETIQUETAS = {
    1: "Buena",
    2: "Razonable",
    3: "Regular",
    4: "Desfavorable",
    5: "Muy desfavorable",
    6: "Extremadamente desfavorable",
}


def indice(contaminante, valor):
    """Devuelve 1..6, o None si el contaminante no tiene bandas o el valor es nulo."""
    if valor is None or contaminante not in UMBRALES:
        return None
    for i, limite in enumerate(UMBRALES[contaminante], start=1):
        if valor <= limite:
            return i
    return 6


def peor_indice(lecturas):
    """lecturas: dict contaminante -> valor. Devuelve (indice, contaminante) del peor."""
    peor = (None, None)
    for contaminante, valor in lecturas.items():
        i = indice(contaminante, valor)
        if i is not None and (peor[0] is None or i > peor[0]):
            peor = (i, contaminante)
    return peor
