import pytest

from aire import regenerar


def _resultado(hasta="2026-11-30", lecturas=27_000_000, meses=300, no2=True):
    return {
        "resumen": {"hasta": hasta, "lecturas": lecturas},
        "anual": {"NO2": {"serie": [{"ano": 2001, "media": 54.0}] if no2 else []}},
        "evolucion": {"meses": ["m"] * meses},
    }


def test_hace_falta_solo_con_un_csv_nuevo():
    assert not regenerar.hace_falta({})
    assert regenerar.hace_falta({"historico_modificado": "2026-12-01"})
    assert not regenerar.hace_falta({"historico_modificado": "2026-12-01", "analisis_modificado": "2026-12-01"})
    assert regenerar.hace_falta({"historico_modificado": "2027-01-02", "analisis_modificado": "2026-12-01"})


def test_acepta_un_resultado_mas_nuevo():
    regenerar.comprobar_resultado(_resultado("2026-12-31", 27_200_000, 301), _resultado())
    regenerar.comprobar_resultado(_resultado(), None)  # primera vez: no hay con qué comparar


@pytest.mark.parametrize("nuevo", [
    _resultado(hasta="2026-10-31"),
    _resultado(lecturas=20_000_000),
    _resultado(no2=False),
    _resultado(meses=250),
])
def test_rechaza_un_resultado_peor_que_el_publicado(nuevo):
    with pytest.raises(ValueError):
        regenerar.comprobar_resultado(nuevo, _resultado())


def test_publicar_sustituye_los_ficheros_y_no_deja_la_carpeta_temporal(tmp_path, monkeypatch):
    monkeypatch.setattr(regenerar, "DIR_FINAL", tmp_path / "analisis")
    monkeypatch.setattr(regenerar, "DIR_NUEVO", tmp_path / "analisis.nuevo")
    (tmp_path / "analisis").mkdir()
    (tmp_path / "analisis" / "resumen.json").write_text('{"viejo":1}')
    regenerar.publicar({"resumen": {"nuevo": 2}})
    assert (tmp_path / "analisis" / "resumen.json").read_text() == '{"nuevo":2}'
    assert not (tmp_path / "analisis.nuevo").exists()
