(function () {
  const NOMBRE = { NO2: "NO₂", PM10: "PM10", "PM2.5": "PM2.5", O3: "O₃" };
  const $ = (s) => document.querySelector(s);
  const n1 = (v) => Number(v).toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const pct = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + n1(Math.abs(v)) + " %";
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const utc = (iso) => Date.parse(iso.length === 7 ? iso + "-01T00:00:00Z" : iso + "T00:00:00Z");
  const fechaLarga = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "long", timeZone: "UTC" });
  const estado = { anual: "NO2", covid: "NO2" };
  let D = {}, nombres = {};

  function kpi(etiqueta, valor, pie) {
    return `<div class="kpi"><div class="kpi-etiqueta">${etiqueta}</div><div class="kpi-valor">${valor}</div><div class="kpi-pie">${pie || ""}</div></div>`;
  }
  function tabla(host, cabeceras, filas) {
    host.innerHTML = `<div class="tabla-scroll"><table class="tabla tabla-compacta"><thead><tr>${cabeceras.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${
      filas.map((f) => `<tr>${f.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  function segmentado(host, opciones, clave, alCambiar) {
    host.innerHTML = opciones.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${estado[clave] === v}">${t}</button>`).join("");
    host.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      estado[clave] = b.dataset.v;
      host.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      alCambiar();
    }));
  }
  const nombreEstacion = (c) => nombres[c] || `estación ${c}`;

  function anual() {
    const c = estado.anual, d = D.anual[c], s = d.serie;
    const primero = s[0], ultimo = s[s.length - 1];
    const cambio = (ultimo.media / primero.media - 1) * 100;
    $("#kpis-anual").innerHTML =
      kpi(`${NOMBRE[c]} en ${primero.ano}`, `${n1(primero.media)} <small>µg/m³</small>`, "media anual") +
      kpi(`${NOMBRE[c]} en ${ultimo.ano}`, `${n1(ultimo.media)} <small>µg/m³</small>`, "media anual") +
      kpi("Cambio", pct(cambio), `en ${ultimo.ano - primero.ano} años`);
    const extra = c === "O3" ? " El ozono es el único que sube: se forma con el sol y lo consume el NO que sale de los coches, así que suele aumentar cuando baja el NO₂." : "";
    const pocas = d.estaciones.length < 6 ? " Hay pocas estaciones con serie completa, así que tómalo con más cuidado." : "";
    $("#nota-anual").textContent =
      `Media anual de las ${d.estaciones.length} estaciones que midieron ${NOMBRE[c]} todos los años de ${d.desde} a ${d.hasta}: ${d.estaciones.map(nombreEstacion).join(", ")}.${pocas}${extra}`;
    const refs = [];
    if (d.limite_ue) refs.push({ valor: d.limite_ue, etiqueta: `Límite UE ${d.limite_ue}` });
    if (d.guia_oms) refs.push({ valor: d.guia_oms, etiqueta: `Guía OMS 2021: ${d.guia_oms}` });
    lineChart($("#g-anual"), {
      series: [{ nombre: `${NOMBRE[c]}, media anual`, color: css("--serie-1"), puntos: s.map((p) => ({ x: p.ano, y: p.media })) }],
      tipoX: "ano", unidad: "µg/m³", refs, aria: `Media anual de ${NOMBRE[c]} en Madrid desde ${d.desde}`,
    });
    tabla($("#t-anual-datos"), ["Año", `${NOMBRE[c]} (µg/m³)`], [...s].reverse().map((p) => [p.ano, n1(p.media)]));
  }

  function central() {
    const m = D.central, r = m.resumen;
    $("#kpis-central").innerHTML =
      kpi("Plaza del Carmen", pct(r.cambio_centro), `NO₂: de ${n1(r.base_centro)} a ${n1(r.un_ano_despues_centro)} µg/m³`) +
      kpi(`Resto de la ciudad (${r.estaciones_resto} estaciones)`, pct(r.cambio_resto), `NO₂: de ${n1(r.base_resto)} a ${n1(r.un_ano_despues_resto)} µg/m³`);
    $("#nota-central").textContent =
      "Media móvil de 12 meses del NO₂, con base 100 en los 12 meses anteriores a la apertura (diciembre de 2017 a noviembre de 2018). " +
      "Los dos cambios comparan ese año con los 12 meses siguientes. Plaza del Carmen es la única estación dentro de la zona.";
    lineChart($("#g-central"), {
      series: [
        { nombre: "Plaza del Carmen", color: css("--serie-1"), puntos: m.serie.map((p) => ({ x: utc(p.mes), y: p.centro })) },
        { nombre: "Resto", color: css("--serie-2"), puntos: m.serie.map((p) => ({ x: utc(p.mes), y: p.resto })) },
      ],
      tipoX: "mes", unidad: "", etiquetasFinales: true, yMin: 40, maxHueco: 40 * 86400e3,
      formatoValor: (v) => n1(v),
      marcas: [{ x: utc("2018-11-30"), etiqueta: "Apertura (30 nov 2018)" }, { x: utc("2019-03-15"), etiqueta: "Multas (mar 2019)" }],
      aria: "NO2 en Plaza del Carmen frente al resto de estaciones, media móvil de 12 meses con base 100",
    });
    tabla($("#t-central-datos"), ["Mes", "Plaza del Carmen", "Resto"], [...m.serie].reverse().map((p) => [p.mes, n1(p.centro), n1(p.resto)]));
  }

  function covid() {
    const c = estado.covid, d = D.covid[c], s = d.serie;
    const [ini, fin] = d.periodo;
    $("#kpis-covid").innerHTML =
      kpi(`${NOMBRE[c]}, del ${fechaLarga(ini)} al ${fechaLarga(fin)}`, pct(d.cambio_medio), "frente a los mismos días de 2017 a 2019") +
      kpi(c === "NO2" ? "Mayor caída" : "Mayor subida", pct(d.peor_dia.cambio), `el ${fechaLarga(d.peor_dia.dia)} (media de 7 días)`);
    $("#nota-covid").textContent =
      `Media de 7 días de ${NOMBRE[c]} en 2020 frente a la media de los mismos días de 2017 a 2019, con las ${d.estaciones} estaciones que midieron en esos años. ` +
      (c === "O3" ? "El ozono no baja: sube algo, porque hay menos NO que lo consuma." : "El efecto es enorme y casi inmediato.");
    lineChart($("#g-covid"), {
      series: [
        { nombre: "2020", color: css("--serie-1"), puntos: s.map((p) => ({ x: utc(p.dia), y: p.valor })) },
        { nombre: "2017-2019", color: css("--serie-2"), puntos: s.map((p) => ({ x: utc(p.dia), y: p.base })) },
      ],
      tipoX: "fecha", unidad: "µg/m³", etiquetasFinales: true, maxHueco: 36 * 3600e3,
      marcas: [{ x: utc("2020-03-14"), etiqueta: "Estado de alarma" }, { x: utc("2020-06-21"), etiqueta: "Fin del estado de alarma" }],
      aria: `${NOMBRE[c]} en 2020 frente a la media de 2017 a 2019`,
    });
    tabla($("#t-covid-datos"), ["Día", "2020", "2017-2019", "Cambio"], [...s].reverse().map((p) => [p.dia, n1(p.valor), n1(p.base), pct(p.cambio)]));
  }

  const dibujar = () => { anual(); central(); covid(); };

  async function iniciar() {
    const pedir = (u, opcional) => fetch(u, { cache: "no-cache" }).then((r) => { if (!r.ok) { if (opcional) return null; throw new Error(u); } return r.json(); });
    try {
      const [resumen, anualD, centralD, covidD, est] = await Promise.all([
        pedir("analisis/resumen.json"), pedir("analisis/anual.json"), pedir("analisis/madrid_central.json"),
        pedir("analisis/confinamiento.json"), pedir("data/estaciones.json", true),
      ]);
      D = { anual: anualD, central: centralD, covid: covidD };
      (est || []).forEach((e) => { nombres[e.codigo] = e.nombre; });
      $("#sub").textContent = `${Number(resumen.lecturas).toLocaleString("es-ES")} lecturas horarias de ${resumen.estaciones} estaciones, de ${resumen.desde.slice(0, 4)} a ${resumen.hasta.slice(0, 4)}. Tres preguntas contestadas con ellas.`;
    } catch (e) {
      $("#sub").textContent = "No se han podido cargar los datos del análisis.";
      return;
    }
    segmentado($("#sel-anual"), Object.keys(D.anual).map((c) => [c, NOMBRE[c]]), "anual", anual);
    segmentado($("#sel-covid"), Object.keys(D.covid).map((c) => [c, NOMBRE[c]]), "covid", covid);
    dibujar();
    let t, ancho = document.body.clientWidth;
    new ResizeObserver(() => {
      if (document.body.clientWidth === ancho) return;
      ancho = document.body.clientWidth; clearTimeout(t); t = setTimeout(dibujar, 120);
    }).observe(document.body);
  }
  iniciar();
})();
