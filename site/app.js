(function () {
  const COLORES = ["#50f0e6", "#50ccaa", "#f0e641", "#ff5050", "#960032", "#7d2181"];
  const TINTA = ["#111", "#111", "#111", "#111", "#fff", "#fff"];
  const PRINCIPALES = ["NO2", "PM10", "PM2.5", "O3"];
  const NOMBRE = { NO2: "NO₂", PM10: "PM10", "PM2.5": "PM2.5", O3: "O₃", SO2: "SO₂", NO: "NO", NOx: "NOx", CO: "CO", TOL: "Tolueno", BEN: "Benceno", EBE: "Etilbenceno" };
  const UNIDAD = (c) => (c === "CO" ? "mg/m³" : "µg/m³");
  const REF_OMS = { NO2: 25, PM10: 45, "PM2.5": 15 };
  const MOTIVOS = {
    dato_no_validado: "La estación no entregó el dato o no lo ha validado",
    valor_negativo: "Valor por debajo de cero",
    valor_nulo: "Marcado como válido pero sin valor",
    estacion_desconocida: "Estación que no está en el catálogo",
    magnitud_desconocida: "Contaminante que no está en el catálogo",
    fecha_invalida: "Fecha que no se puede interpretar",
  };
  const $ = (s) => document.querySelector(s);
  const n0 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 0 }));
  const n1 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 1 }));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fecha = (s) => new Date(s.replace(" ", "T") + ":00Z");
  const diaMes = (d) => d.toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
  const hhmm = (d) => d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  const duracion = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`);
  const rangoDias = (h) => {
    const a = new Date(h.desde + "T00:00:00Z"), b = new Date(h.hasta + "T00:00:00Z");
    const f = (d) => d.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    return a.getTime() === b.getTime() ? `el ${f(a)}` : `del ${f(a)} al ${f(b)}`;
  };

  let D = {}; // datos cargados
  const estado = { mapa: "indice", diario: "NO2", perfil: "NO2" };
  let mapa, capaMarcas, marcas = {};

  function indiceDe(c, v) {
    const u = D.actual.umbrales[c];
    if (v == null || !u) return null;
    for (let i = 0; i < u.length; i++) if (v <= u[i]) return i + 1;
    return 6;
  }

  function marca(idx, texto, extra) {
    if (idx == null) return `<span class="marca sin ${extra || ""}" aria-label="sin dato">–</span>`;
    return `<span class="marca ${extra || ""}" style="background:${COLORES[idx - 1]};color:${TINTA[idx - 1]}">${texto}</span>`;
  }

  function segmentado(host, opciones, clave, alCambiar) {
    host.innerHTML = opciones
      .map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${estado[clave] === v}">${t}</button>`)
      .join("");
    host.querySelectorAll("button").forEach((b) =>
      b.addEventListener("click", () => {
        estado[clave] = b.dataset.v;
        host.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        alCambiar();
      }));
  }

  /* ---------- cabecera y KPIs ---------- */
  function cabecera() {
    const q = D.calidad;
    const pildora = $("#frescura");
    if (!q.ultima_hora_con_datos) { pildora.textContent = "Sin datos"; pildora.className = "pildora aviso"; return; }
    const hasta = new Date(fecha(q.ultima_hora_con_datos).getTime() + 3600e3);
    pildora.textContent = `Datos hasta las ${hhmm(hasta)} del ${diaMes(hasta)}`;
    pildora.className = "pildora " + (q.retraso_minutos > 12 * 60 ? "aviso" : "ok");
    pildora.title = `Última ejecución del pipeline: ${q.generado} (hora de Madrid)`;
    $("#nota-ahora").textContent =
      `Media de las estaciones con dato en las últimas 12 h. El Ayuntamiento publica las lecturas validadas con retraso: ahora mismo van ${duracion(Math.max(q.retraso_minutos, 0))} por detrás.`;
  }

  function kpis() {
    const ciudad = D.actual.ciudad;
    $("#kpis").innerHTML = PRINCIPALES.map((c) => {
      const v = ciudad[c].media, i = indiceDe(c, v);
      return `<div class="kpi">
        <div class="kpi-etiqueta">${NOMBRE[c]}</div>
        <div class="kpi-valor">${n1(v)} <small>${UNIDAD(c)}</small></div>
        <div class="kpi-pie">${i ? `<span class="chip" style="background:${COLORES[i - 1]}"></span>${D.actual.etiquetas[i]}` : "Sin dato"} · ${ciudad[c].estaciones} estaciones</div>
      </div>`;
    }).join("");
  }

  /* ---------- mapa ---------- */
  function valorEstacion(s) {
    if (estado.mapa === "indice") return { idx: s.indice, txt: s.indice, largo: s.etiqueta || "Sin dato" };
    const v = s.valores[estado.mapa];
    const idx = indiceDe(estado.mapa, v);
    return { idx, txt: v == null ? "–" : Math.round(v), largo: v == null ? "Sin dato" : `${n1(v)} ${UNIDAD(estado.mapa)}` };
  }

  function popup(e, s) {
    const filas = Object.keys(s.valores)
      .sort((a, b) => (PRINCIPALES.includes(b) - PRINCIPALES.includes(a)) || a.localeCompare(b))
      .map((c) => `<tr><td>${NOMBRE[c] || c}</td><td>${n1(s.valores[c])} ${UNIDAD(c)}</td></tr>`).join("");
    const hora = Object.values(s.horas)[0];
    return `<div class="popup"><b>${esc(e.nombre)}</b>${esc(e.tipo)}<table>${filas || "<tr><td>Sin lecturas recientes</td></tr>"}</table>
      ${hora ? `<div class="hora">Lectura de las ${hora.slice(11)} h</div>` : ""}</div>`;
  }

  function pintarMapa() {
    const porCodigo = Object.fromEntries(D.actual.estaciones.map((s) => [s.estacion, s]));
    if (!mapa) {
      mapa = L.map("mapa", { scrollWheelZoom: false }).setView([40.42, -3.69], 11);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap", maxZoom: 18,
      }).addTo(mapa);
      capaMarcas = L.layerGroup().addTo(mapa);
    }
    capaMarcas.clearLayers();
    marcas = {};
    D.estaciones.forEach((e) => {
      const s = porCodigo[e.codigo];
      const v = valorEstacion(s);
      const icono = L.divIcon({ className: "", html: marca(v.idx, v.txt, "marca-mapa"), iconSize: [30, 30], iconAnchor: [15, 15] });
      const m = L.marker([e.lat, e.lon], { icon: icono, title: e.nombre, keyboard: true }).bindPopup(popup(e, s));
      m.addTo(capaMarcas);
      marcas[e.codigo] = m;
    });

    $("#lista-estaciones").innerHTML = D.estaciones
      .map((e) => ({ e, v: valorEstacion(porCodigo[e.codigo]) }))
      .sort((a, b) => (b.v.idx || 0) - (a.v.idx || 0) || a.e.nombre.localeCompare(b.e.nombre, "es"))
      .map(({ e, v }) => `<li tabindex="0" data-c="${e.codigo}">${marca(v.idx, v.txt)}
        <span class="nombre"><b>${esc(e.nombre)}</b><span>${esc(e.tipo)}</span></span>
        <span class="valor">${esc(v.largo)}</span></li>`).join("");
    document.querySelectorAll("#lista-estaciones li").forEach((li) => {
      const ir = () => { const m = marcas[li.dataset.c]; mapa.flyTo(m.getLatLng(), 13, { duration: 0.6 }); m.openPopup(); };
      li.addEventListener("click", ir);
      li.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ir(); } });
    });

    const u = D.actual.umbrales[estado.mapa];
    $("#leyenda-bandas").innerHTML = [1, 2, 3, 4, 5, 6].map((i) => {
      const rango = u ? (i === 1 ? `≤ ${u[0]}` : i === 6 ? `> ${u[4]}` : `${u[i - 2] + 1}–${u[i - 1]}`) : "";
      return `<span><span class="chip" style="background:${COLORES[i - 1]}"></span>${D.actual.etiquetas[i]} ${rango}</span>`;
    }).join("");
  }

  /* ---------- gráficos ---------- */
  function tabla(host, cabeceras, filas) {
    host.innerHTML = `<div class="tabla-scroll"><table class="tabla tabla-compacta"><thead><tr>${cabeceras.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${
      filas.map((f) => `<tr>${f.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  function pintarDiario() {
    const c = estado.diario;
    const datos = D.diario[c] || [];
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    lineChart($("#g-diario"), {
      series: [{ nombre: `${NOMBRE[c]}, media de la ciudad`, color: css("--serie-1"),
                 puntos: datos.map((d) => ({ x: Date.parse(d.dia + "T00:00:00Z"), y: d.media })) }],
      tipoX: "fecha", unidad: UNIDAD(c), maxHueco: 36 * 3600e3,
      ref: REF_OMS[c] ? { valor: REF_OMS[c], etiqueta: `Guía diaria OMS ${REF_OMS[c]}` } : null,
      aria: `Media diaria de ${NOMBRE[c]} en Madrid`,
    });
    tabla($("#t-diario-datos"), ["Día", `${NOMBRE[c]} (${UNIDAD(c)})`, "Estaciones"],
      [...datos].reverse().map((d) => [new Date(d.dia + "T00:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }), n1(d.media), d.estaciones]));
    const h = D.calidad.huecos.filter((x) => datos.length && x.hasta >= datos[0].dia);
    let nota = $("#nota-huecos");
    if (!nota) { nota = document.createElement("p"); nota.id = "nota-huecos"; nota.className = "nota"; $("#g-diario").after(nota); nota.style.marginTop = "8px"; }
    nota.textContent = h.length ? `Sin datos ${h.map(rangoDias).join(" y ")}: la fuente no los ofrece en abierto todavía (más abajo, en el estado del pipeline).` : "";
  }

  function pintarPerfil() {
    const c = estado.perfil;
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const s = (D.perfil.series[c]) || {};
    const serie = (clave, nombre, color) => ({ nombre, color, puntos: (s[clave] || []).map((y, h) => ({ x: h, y })) });
    lineChart($("#g-perfil"), {
      series: [serie("trafico", "Tráfico", css("--serie-1")), serie("fondo", "Fondo", css("--serie-2"))],
      tipoX: "hora", unidad: UNIDAD(c), etiquetasFinales: true, aria: `Perfil horario de ${NOMBRE[c]}, estaciones de tráfico y de fondo`,
    });
    $("#nota-perfil").textContent =
      `Media por hora del día en los últimos ${D.perfil.dias} días, separando estaciones de tráfico del resto. ` +
      (c === "O3" ? "El ozono se comporta al revés que el NO₂: lo crea el sol y lo consume el NO recién emitido por los coches." : "");
    const filas = [];
    for (let h = 0; h < 24; h++) filas.push([String(h).padStart(2, "0") + ":00", n1((s.trafico || [])[h]), n1((s.fondo || [])[h])]);
    tabla($("#t-perfil-datos"), ["Hora", "Tráfico", "Fondo"], filas);
  }

  /* ---------- ranking ---------- */
  function pintarRanking() {
    const max = Math.max(...D.ranking.map((r) => r.no2_media || 0), 1);
    const dias = (a, b) => (b ? `${a} de ${b}` : "–");
    $("#ranking").innerHTML = `<thead><tr><th>Estación</th><th class="izq">Tipo</th><th>NO₂ medio</th><th>Días NO₂ &gt; 25</th><th>PM2.5 medio</th><th>Días PM2.5 &gt; 15</th><th>Horas NO₂ &gt; 200</th></tr></thead><tbody>${
      D.ranking.map((r) => `<tr><td>${esc(r.nombre)}</td><td class="izq">${esc(r.tipo)}</td>
        <td>${r.no2_media == null ? "–" : `<span class="barra-celda">${n1(r.no2_media)} <span class="barra" style="width:${Math.round((r.no2_media / max) * 90)}px"></span></span>`}</td>
        <td>${dias(r.no2_dias_oms, r.no2_dias)}</td><td>${n1(r.pm25_media)}</td><td>${dias(r.pm25_dias_oms, r.pm25_dias)}</td>
        <td>${r.no2_horas_200 == null ? "–" : n0(r.no2_horas_200)}</td></tr>`).join("")}</tbody>`;
  }

  /* ---------- estado del pipeline ---------- */
  function pintarCalidad() {
    const q = D.calidad, c = q.ultima_carga;
    const rech = Object.values(c.rechazadas).reduce((a, b) => a + b, 0);
    const ult = q.ultima_hora_con_datos ? new Date(fecha(q.ultima_hora_con_datos).getTime() + 3600e3) : null;
    const tiles = [
      ["Datos hasta", ult ? hhmm(ult) : "–", ult ? `${diaMes(ult)} · retraso de la fuente ${duracion(Math.max(q.retraso_minutos, 0))}` : ""],
      ["Última carga", n0(c.validas), `lecturas válidas de ${n0(c.leidas)} leídas (${c.fuentes.join(" + ").replace("tiempo_real", "tiempo real").replace("historico", "histórico")})`],
      ["Cobertura 24 h", q.cobertura_24h == null ? "–" : Math.round(q.cobertura_24h * 100) + " %", "de las lecturas que se esperan de las series activas"],
      ["Series activas", n0(q.series_activas), `estación × contaminante · ${n0(q.filas_silver)} filas en silver desde ${q.desde ? diaMes(new Date(q.desde + "T00:00:00Z")) : "–"}`],
    ];
    $("#calidad-kpis").innerHTML = tiles.map(([e, v, p]) => `<div class="kpi"><div class="kpi-etiqueta">${e}</div><div class="kpi-valor">${v}</div><div class="kpi-pie">${p}</div></div>`).join("");

    const mayor = Math.max(...Object.values(c.rechazadas), 1);
    $("#rechazos").innerHTML = (rech
      ? Object.entries(c.rechazadas).map(([m, n]) => `<div class="motivo"><span>${m.replaceAll("_", " ")}</span><span><span class="barra" style="display:block;width:${Math.max(2, (n / mayor) * 100)}%"></span></span><span class="n">${n0(n)}</span><small>${MOTIVOS[m] || ""}</small></div>`).join("")
      : "<p class='nota'>Ninguna.</p>") +
      `<p class="nota">${n0(c.pendientes)} lecturas son de horas que aún no han terminado. No se cuentan como error.</p>`;

    $("#mayores-rechazos").innerHTML = `<thead><tr><th>Estación</th><th class="izq">Contaminante</th><th>Lecturas</th></tr></thead><tbody>${
      q.mayores_rechazos.slice(0, 6).map((r) => `<tr><td>${esc(r.estacion)}</td><td class="izq">${NOMBRE[r.contaminante] || esc(r.contaminante)}</td><td>${n0(r.n)}</td></tr>`).join("") || "<tr><td colspan='3'>Nada que mostrar</td></tr>"}</tbody>`;

    $("#huecos").innerHTML = q.huecos.length
      ? `<ul class="huecos">${q.huecos.map((h) => `<li>${rangoDias(h)}</li>`).join("")}</ul><p class="nota">El CSV validado del Ayuntamiento se publica por meses y la API de tiempo real solo trae el día en curso. Cuando publiquen el mes, el pipeline lo detecta y rellena estos días.</p>`
      : "<p class='nota'>Ninguno.</p>";

    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const h = D.historial.filter((x) => x.retraso_minutos != null);
    const hist = $("#g-historial");
    const tramo = h.length ? fecha(h[h.length - 1].ejecucion) - fecha(h[0].ejecucion) : 0;
    if (h.length < 2 || tramo < 3 * 3600e3) {
      hist.querySelectorAll("svg, .tooltip, p").forEach((n) => n.remove());
      hist.insertAdjacentHTML("beforeend", "<p class='nota' style='padding:8px 12px;margin:0'>La gráfica se rellena con cada ejecución horaria. Aún no hay suficiente historial.</p>");
      return;
    }
    lineChart(hist, {
      series: [{ nombre: "Retraso", color: css("--serie-1"), puntos: h.map((x) => ({ x: fecha(x.ejecucion).getTime(), y: +(x.retraso_minutos / 60).toFixed(1) })) }],
      tipoX: "fecha", unidad: "h", altura: 180, maxHueco: 6 * 3600e3, aria: "Retraso de la fuente en cada ejecución del pipeline",
    });
  }

  function dibujarTodo() { pintarDiario(); pintarPerfil(); pintarCalidad(); }

  async function iniciar() {
    const nombres = ["estaciones", "actual", "diario", "perfil_horario", "ranking", "calidad", "historial"];
    try {
      const r = await Promise.all(nombres.map((n) => fetch(`data/${n}.json`, { cache: "no-cache" }).then((x) => { if (!x.ok) throw new Error(n); return x.json(); })));
      D = { estaciones: r[0], actual: r[1], diario: r[2], perfil: r[3], ranking: r[4], calidad: r[5], historial: r[6] };
    } catch (e) {
      $("#frescura").textContent = "No se han podido cargar los datos";
      $("#frescura").className = "pildora aviso";
      return;
    }
    cabecera(); kpis();
    segmentado($("#sel-mapa"), [["indice", "Índice"], ...PRINCIPALES.map((c) => [c, NOMBRE[c]])], "mapa", pintarMapa);
    segmentado($("#sel-diario"), PRINCIPALES.map((c) => [c, NOMBRE[c]]), "diario", pintarDiario);
    segmentado($("#sel-perfil"), [["NO2", NOMBRE.NO2], ["O3", NOMBRE.O3]], "perfil", pintarPerfil);
    pintarMapa(); pintarRanking(); dibujarTodo();

    let t, ancho = document.body.clientWidth;
    new ResizeObserver(() => {
      if (document.body.clientWidth === ancho) return;
      ancho = document.body.clientWidth;
      clearTimeout(t); t = setTimeout(dibujarTodo, 120);
    }).observe(document.body);
  }
  iniciar();
})();
