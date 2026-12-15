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
    if (c === "NO2") refs.push({ valor: 20, etiqueta: "Límite UE desde 2030: 20" });
    // hitos del contexto que se explican más abajo (solo los que tienen fecha exacta)
    const marcas = c === "NO2" ? [{ x: 2010, etiqueta: "Límite UE en vigor" }, { x: 2018.9, etiqueta: "Madrid Central" }, { x: 2022.97, etiqueta: "Sentencia TJUE" }] : [];
    lineChart($("#g-anual"), {
      series: [{ nombre: `${NOMBRE[c]}, media anual`, color: css("--serie-1"), puntos: s.map((p) => ({ x: p.ano, y: p.media })) }],
      tipoX: "ano", unidad: "µg/m³", refs, marcas, aria: `Media anual de ${NOMBRE[c]} en Madrid desde ${d.desde}`,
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

  function tiempo() {
    const A = D.ajustado;
    if (!A) { $("#t-tiempo").closest("section").hidden = true; return; }
    const t = A.tendencia, v = A.madrid_central.ventanas, real = v.find((x) => x.tipo === "real"), falsas = v.filter((x) => x.tipo === "placebo");
    const ic = (x) => `IC 95 %: de ${pct(x.ic[0])} a ${pct(x.ic[1])}`;
    $("#kpis-tiempo").innerHTML =
      kpi(`NO₂ de ${t.desde} a ${t.hasta}, tal cual`, pct(t.cambio_bruto), "con los datos medidos") +
      kpi("Con el tiempo de un año medio", pct(t.cambio_ajustado), "descontando viento, lluvia y temperatura") +
      kpi("Madrid Central, ajustado", pct(real.ajustado), ic(real));
    const u = t.serie[t.serie.length - 1];
    $("#nota-tiempo").textContent =
      (u.ajustada < u.bruta
        ? `La caída sale todavía mayor: ${t.hasta} fue más difícil de ventilar que un año normal, y el NO₂ medido (${n1(u.bruta)}) queda por encima de lo que habría con el tiempo medio (${n1(u.ajustada)}). `
        : `La caída sale algo menor: ${t.hasta} ayudó a dispersar el NO₂ más que un año normal. `) +
      `El modelo, con el año incluido, explica el ${Math.round(t.r2_modelo * 100)} % de la variación diaria del NO₂ de la cohorte.`;
    lineChart($("#g-tiempo"), {
      series: [
        { nombre: "Medida", color: css("--serie-2"), puntos: t.serie.map((p) => ({ x: p.ano, y: p.bruta })) },
        { nombre: "Con el tiempo medio", color: css("--serie-1"), puntos: t.serie.map((p) => ({ x: p.ano, y: p.ajustada })) },
      ],
      tipoX: "ano", unidad: "µg/m³", etiquetasFinales: true, refs: [{ valor: 40, etiqueta: "Límite UE 40" }],
      aria: "NO2 anual medido y con el tiempo atmosférico de un año medio",
    });
    bosque($("#g-bosque"), v);
    const ruido = falsas.filter((x) => x.ic[1] < 0 || x.ic[0] > 0);
    $("#nota-bosque").textContent =
      `Cambio de Plaza del Carmen frente a las otras ${A.madrid_central.control} estaciones de la cohorte, 12 meses después frente a 12 meses antes. ` +
      "Las dos aperturas falsas son el mismo cálculo con fechas en las que no pasó nada: dan una idea del ruido. " +
      (ruido.length ? `En ${ruido.map((x) => x.nombre.slice(-4)).join(" y ")} el intervalo no incluye el cero, así que parte de lo que se ve en Plaza del Carmen ya era una deriva anterior a la medida. ` : "") +
      (() => {
        const fuerte = falsas.reduce((m, x) => (x.ajustado < m.ajustado ? x : m));
        const veces = n1(real.ajustado / fuerte.ajustado);
        const solapa = falsas.some((x) => x.ic[0] <= real.ic[1]);
        return `El efecto estimado de Madrid Central (${pct(real.ajustado)}) es ${veces} veces el de la apertura falsa más fuerte (${pct(fuerte.ajustado)})` +
          (solapa ? ", pero los intervalos se rozan: es un indicio claro, no una prueba." : " y su intervalo no se solapa con ninguno de los falsos.");
      })();
    tabla($("#t-tiempo-datos"), ["Comparación", "Antes", "Después", "Sin ajustar", "Ajustado", "IC 95 % ajustado"],
      v.map((x) => [x.nombre, x.antes, x.despues, pct(x.bruto), pct(x.ajustado), `${pct(x.ic[0])} a ${pct(x.ic[1])}`]));
  }

  // intervalos de confianza en horizontal: punto, barra y línea del cero
  function bosque(host, ventanas) {
    host.querySelectorAll("svg").forEach((n) => n.remove());
    const NS = "http://www.w3.org/2000/svg";
    const W = Math.max(host.clientWidth - 16, 300), fila = 46, m = { t: 14, b: 30, l: Math.min(190, W * 0.34), r: 16 };
    const H = m.t + m.b + fila * ventanas.length;
    const lo = Math.min(-30, ...ventanas.map((x) => x.ic[0])) - 2, hi = Math.max(12, ...ventanas.map((x) => x.ic[1])) + 2;
    const X = (v) => m.l + ((v - lo) / (hi - lo)) * (W - m.l - m.r);
    const el = (tag, a, p) => { const n = document.createElementNS(NS, tag); for (const k in a) n.setAttribute(k, a[k]); p.appendChild(n); return n; };
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "Efecto estimado en Plaza del Carmen con intervalo de confianza, dos aperturas falsas y Madrid Central" }, host);
    for (let v = Math.ceil(lo / 10) * 10; v <= hi; v += 10) {
      el("line", { x1: X(v), x2: X(v), y1: m.t, y2: H - m.b, stroke: v === 0 ? css("--texto-2") : css("--rejilla"), "stroke-width": v === 0 ? 1.5 : 1 }, svg);
      el("text", { x: X(v), y: H - 10, "text-anchor": "middle" }, svg).textContent = `${v} %`;
    }
    ventanas.forEach((x, i) => {
      const y = m.t + fila * i + fila / 2, color = x.tipo === "real" ? css("--serie-1") : css("--texto-2");
      el("text", { x: m.l - 10, y: y + 4, "text-anchor": "end", class: x.tipo === "real" ? "etiqueta-serie" : "" }, svg).textContent = x.nombre;
      el("line", { x1: X(x.ic[0]), x2: X(x.ic[1]), y1: y, y2: y, stroke: color, "stroke-width": 2 }, svg);
      [x.ic[0], x.ic[1]].forEach((e) => el("line", { x1: X(e), x2: X(e), y1: y - 5, y2: y + 5, stroke: color, "stroke-width": 2 }, svg));
      el("circle", { cx: X(x.ajustado), cy: y, r: 6, fill: color, stroke: css("--surface"), "stroke-width": 2 }, svg);
      el("text", { x: X(x.ajustado), y: y - 12, "text-anchor": "middle" }, svg).textContent = pct(x.ajustado);
    });
  }

  const dibujar = () => { anual(); central(); tiempo(); covid(); };

  async function iniciar() {
    const pedir = (u, opcional) => fetch(u, { cache: "no-cache" }).then((r) => { if (!r.ok) { if (opcional) return null; throw new Error(u); } return r.json(); });
    try {
      const [resumen, anualD, centralD, covidD, est] = await Promise.all([
        pedir("analisis/resumen.json"), pedir("analisis/anual.json"), pedir("analisis/madrid_central.json"),
        pedir("analisis/confinamiento.json"), pedir("data/estaciones.json", true),
      ]);
      D = { anual: anualD, central: centralD, covid: covidD, ajustado: await pedir("analisis/ajustado.json", true) };
      (est || []).forEach((e) => { nombres[e.codigo] = e.nombre; });
      $("#sub").textContent = `${Number(resumen.lecturas).toLocaleString("es-ES")} lecturas horarias de ${resumen.estaciones} estaciones, de ${resumen.desde.slice(0, 4)} a ${resumen.hasta.slice(0, 4)}. Tres preguntas contestadas con ellas.${resumen.generado ? ` Calculado el ${new Date(resumen.generado + "T00:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}, con datos hasta el ${new Date(resumen.hasta + "T00:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}.` : ""}`;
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
