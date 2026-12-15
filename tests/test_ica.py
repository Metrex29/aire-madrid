from aire import ica


def test_bandas_de_no2():
    assert ica.indice("NO2", 0) == 1
    assert ica.indice("NO2", 40) == 1
    assert ica.indice("NO2", 41) == 2
    assert ica.indice("NO2", 230) == 4
    assert ica.indice("NO2", 1000) == 6


def test_sin_dato_o_sin_bandas():
    assert ica.indice("NO2", None) is None
    assert ica.indice("CO", 0.4) is None


def test_el_peor_contaminante_manda():
    assert ica.peor_indice({"NO2": 20, "PM10": 60, "O3": 30}) == (4, "PM10")


def test_estacion_sin_lecturas():
    assert ica.peor_indice({}) == (None, None)
    assert ica.peor_indice({"CO": 1.0}) == (None, None)
