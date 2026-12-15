import pytest
import json
from datetime import date, timedelta

import numpy as np

from aire import ajustado


def _tiempo(n=730, inicio=date(2016, 1, 1)):
    rng = np.random.default_rng(1)
    fechas = [inicio + timedelta(days=i) for i in range(n)]
    return fechas, {f: (12.0 + 8 * np.sin(i / 58), 10 + 6 * rng.random(), float(rng.random() < 0.2) * 5) for i, f in enumerate(fechas)}


def test_el_efecto_se_recupera_aunque_el_viento_cambie():
    fechas, tiempo = _tiempo()
    rng = np.random.default_rng(2)
    post = np.array([1.0 if f >= date(2017, 1, 1) else 0.0 for f in fechas])
    viento = np.array([tiempo[f][1] for f in fechas])
    # la ratio depende un poco del viento y baja un 20 % tras la fecha
    y = -0.08 * (viento - viento.mean()) + np.log(0.8) * post + rng.normal(0, 0.05, len(fechas))
    efecto, (lo, hi) = ajustado._efecto(fechas, y, post, tiempo, True, np.random.default_rng(3))
    assert efecto == pytest.approx(-20, abs=3)
    assert lo < efecto < hi and hi < 0


def test_sin_efecto_la_estimacion_es_casi_cero():
    fechas, tiempo = _tiempo()
    rng = np.random.default_rng(4)
    post = np.array([1.0 if f >= date(2017, 1, 1) else 0.0 for f in fechas])
    y = rng.normal(0, 0.1, len(fechas))
    efecto, (lo, hi) = ajustado._efecto(fechas, y, post, tiempo, True, np.random.default_rng(5))
    assert abs(efecto) < 3 and hi - lo < 12  # ruido puro: efecto casi nulo y un intervalo estrecho


def test_cargar_tiempo_ignora_dias_incompletos(tmp_path):
    ruta = tmp_path / "t.json"
    ruta.write_text(json.dumps({"daily": {"time": ["2020-01-01", "2020-01-02"], "temperature_2m_mean": [5.0, None],
                                          "wind_speed_10m_mean": [10.0, 12.0], "precipitation_sum": [0.0, 1.0]}}))
    assert list(ajustado.cargar_tiempo(ruta)) == [date(2020, 1, 1)]
