(function () {
  const COLORES = ["#2fb36b", "#a3cf3c", "#f0e641", "#f47230", "#d7263d"];
  const TINTA = ["#111", "#111", "#111", "#111", "#fff"];
  const NOMBRE = { NO2: "NO₂", PM10: "PM10", "PM2.5": "PM2.5", O3: "O₃" };
  const VELOCIDAD = { lento: 400, normal: 160, rapido: 60 };
  const $ = (s) => document.querySelector(s);
  const n0 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 0 }));
  const n1 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 1 }));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const NS = "http://www.w3.org/2000/svg";

  let D, mapa, marcas = {}, temporizador = null, grafico = null;
  const estado = { cont: "NO2", modo: "mensual", i: 0, vel: "normal" };

  const claves = () => (estado.modo === "mensual" ? D.meses : D.dias);
  const serie = (id) => D.contaminantes[estado.cont][estado.modo][String(id)];
  const cortes = () => D.contaminantes[estado.cont].cortes;

  function clase(v) {
    if (v == null) return null;
    const c = cortes();
    for (let i = 0; i < c.length; i++) if (v <= c[i]) return i;
    return c.length;
  }

  function marca(v) {
    const k = clase(v);
    if (k == null) return '<span class="marca marca-mapa sin" aria-label="sin dato">–</span>';
    return `<span class="marca marca-mapa" style="background:${COLORES[k]};color:${TINTA[k]}">${n0(v)}</span>`;
  }

  function etiquetaFecha(clave) {
    if (estado.modo === "mensual") {
      const t = new Date(clave + "-01T00:00:00Z").toLocaleDateString("es-ES", { month: "long", year: "numeric", timeZone: "UTC" });
      return t.charAt(0).toUpperCase() + t.slice(1);
    }
    return new Date(clave + "T00:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }

  function segmentado(host, opciones, clave, alCambiar) {
    host.innerHTML = opciones.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${estado[clave] === v}">${t}</button>`).join("");
    host.querySelectorAll("button").forEach((b) =>
      b.addEventListener("click", () => {
        estado[clave] = b.dataset.v;
        host.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        alCambiar();
      }));
  }

  /* ---------- mapa ---------- */
  function crearMapa() {
    mapa = L.map("mapa", { scrollWheelZoom: false }).setView([40.42, -3.69], 11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap", maxZoom: 18 }).addTo(mapa);
    D.estaciones.forEach((e) => {
      const m = L.marker([e.lat, e.lon], { title: e.nombre, keyboard: true,
        icon: L.divIcon({ className: "", html: marca(null), iconSize: [30, 30], iconAnchor: [15, 15] }) });
      m.bindPopup(() => {
        const v = serie(e.id)[estado.i];
        return `<div class="popup"><b>${esc(e.nombre)}</b>${esc(e.tipo)}<table><tr><td>${NOMBRE[estado.cont]} · ${esc(etiquetaFecha(claves()[estado.i]))}</td><td>${v == null ? "sin dato" : n1(v) + " µg/m³"}</td></tr></table></div>`;
      });
      m.addTo(mapa);
      marcas[e.id] = m;
    });
  }

  /* ---------- un fotograma ---------- */
  function pintar() {
    const i = estado.i;
    const valores = D.estaciones.map((e) => ({ e, v: serie(e.id)[i] }));
    valores.forEach(({ e, v }) => marcas[e.id].setIcon(L.divIcon({ className: "", html: marca(v), iconSize: [30, 30], iconAnchor: [15, 15] })));

    $("#fecha-grande").textContent = etiquetaFecha(claves()[i]);
    $("#deslizador").value = i;
    const campo = $("#ir-fecha");
    campo.value = estado.modo === "mensual" ? claves()[i] : claves()[i];

    const con = valores.filter((x) => x.v != null);
    const media = con.length ? con.reduce((a, x) => a + x.v, 0) / con.length : null;
    const limite = cortes()[3];
    const sobre = con.filter((x) => x.v > limite).length;
    const k = clase(media);
    $("#kpis-evo").innerHTML = `
      <div class="kpi"><div class="kpi-etiqueta">Media de Madrid · ${NOMBRE[estado.cont]}</div>
        <div class="kpi-valor">${n1(media)} <small>µg/m³</small></div>
        <div class="kpi-pie">${k == null ? "" : `<span class="chip" style="background:${COLORES[k]}"></span>`}${con.length} estaciones con dato</div></div>
      <div class="kpi"><div class="kpi-etiqueta">Por encima de ${n0(limite)} µg/m³</div>
        <div class="kpi-valor">${con.length ? sobre : "–"} <small>de ${con.length}</small></div>
        <div class="kpi-pie">${esc(D.contaminantes[estado.cont].referencia)}</div></div>`;

    $("#lista-evo").innerHTML = con
      .sort((a, b) => b.v - a.v)
      .map(({ e, v }) => `<li tabindex="0" data-c="${e.id}">${marca(v).replace("marca-mapa", "")}
        <span class="nombre"><b>${esc(e.nombre)}</b><span>${esc(e.tipo)}</span></span>
        <span class="valor">${n1(v)} µg/m³</span></li>`).join("") || '<li class="vacio">Ninguna estación tiene datos en esta fecha.</li>';
    document.querySelectorAll("#lista-evo li[data-c]").forEach((li) => {
      const ir = () => { const m = marcas[li.dataset.c]; mapa.flyTo(m.getLatLng(), 13, { duration: 0.6 }); m.openPopup(); };
      li.addEventListener("click", ir);
      li.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ir(); } });
    });
    moverCursor();
  }

  function leyenda() {
    const c = cortes();
    const rangos = [`≤ ${c[0]}`, `${c[0]}–${c[1]}`, `${c[1]}–${c[2]}`, `${c[2]}–${c[3]}`, `> ${c[3]}`];
    $("#leyenda-evo").innerHTML = `<span><b>µg/m³</b></span>` + rangos.map((r, k) => `<span><span class="chip" style="background:${COLORES[k]}"></span>${r}</span>`).join("")
      + `<span><span class="chip sin-dato"></span>sin dato</span>`;
  }

  /* ---------- gráfico de la media de Madrid con cursor ---------- */
  function mediaCiudad() {
    const n = claves().length;
    return Array.from({ length: n }, (_, i) => {
      const v = D.estaciones.map((e) => serie(e.id)[i]).filter((x) => x != null);
      return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null;
    });
  }

  function el(tag, attrs, padre) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (padre) padre.appendChild(n);
    return n;
  }

  function dibujarGrafico() {
    const host = $("#g-evo");
    host.querySelectorAll("svg").forEach((n) => n.remove());
    const W = Math.max(host.clientWidth - 16, 280), H = 240, m = { t: 14, r: 18, b: 30, l: 42 };
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img",
      "aria-label": `Media de las estaciones de Madrid, ${NOMBRE[estado.cont]}, con la fecha elegida marcada` }, host);
    const y = mediaCiudad();
    const n = y.length;
    const limite = cortes()[3];
    const ymax = Math.max(limite, ...y.filter((v) => v != null)) * 1.08;
    const X = (i) => m.l + (i / (n - 1)) * (W - m.l - m.r);
    const Y = (v) => H - m.b - (v / ymax) * (H - m.t - m.b);

    const paso = [5, 10, 20, 25, 50].find((p) => ymax / p <= 6) || 50;
    for (let v = 0; v <= ymax; v += paso) {
      el("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: css("--rejilla"), "stroke-width": 1 }, svg);
      el("text", { x: m.l - 6, y: Y(v) + 4, "text-anchor": "end" }, svg).textContent = v;
    }
    el("line", { x1: m.l, x2: W - m.r, y1: Y(limite), y2: Y(limite), stroke: css("--serie-2"), "stroke-width": 1.5, "stroke-dasharray": "5 4" }, svg);
    el("text", { x: W - m.r, y: Y(limite) - 5, "text-anchor": "end" }, svg).textContent = estado.cont === "O3" ? `${limite} µg/m³` : `Límite UE ${limite}`;

    // etiquetas del eje x: años en mensual, meses en diario
    const marcasX = [];
    claves().forEach((k, i) => {
      if (estado.modo === "mensual" ? k.endsWith("-01") && Number(k.slice(0, 4)) % 5 === 1 : k.endsWith("-01") || k.endsWith("-04") || k.endsWith("-07") || k.endsWith("-10")) marcasX.push([i, k]);
    });
    marcasX.forEach(([i, k]) => {
      el("text", { x: X(i), y: H - 8, "text-anchor": "middle" }, svg).textContent =
        estado.modo === "mensual" ? k.slice(0, 4) : new Date(k.slice(0, 7) + "-01T00:00:00Z").toLocaleDateString("es-ES", { month: "short", timeZone: "UTC" });
    });

    // línea con cortes donde no hay datos
    let d = "", abierto = false;
    y.forEach((v, i) => {
      if (v == null) { abierto = false; return; }
      d += `${abierto ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
      abierto = true;
    });
    el("path", { d, fill: "none", stroke: css("--serie-1"), "stroke-width": 2, "stroke-linejoin": "round" }, svg);

    const linea = el("line", { y1: m.t, y2: H - m.b, stroke: css("--texto"), "stroke-width": 1.5 }, svg);
    const punto = el("circle", { r: 5, fill: css("--serie-1"), stroke: css("--surface"), "stroke-width": 2 }, svg);
    const zona = el("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "transparent", style: "cursor:pointer" }, svg);

    const aIndice = (ev) => {
      const r = svg.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * W;
      return Math.max(0, Math.min(n - 1, Math.round(((x - m.l) / (W - m.l - m.r)) * (n - 1))));
    };
    let arrastrando = false;
    zona.addEventListener("pointerdown", (ev) => { arrastrando = true; zona.setPointerCapture(ev.pointerId); parar(); ir(aIndice(ev)); });
    zona.addEventListener("pointermove", (ev) => { if (arrastrando) ir(aIndice(ev)); });
    zona.addEventListener("pointerup", () => { arrastrando = false; });

    grafico = { y, X, Y, linea, punto };
  }

  function moverCursor() {
    if (!grafico) return;
    const { y, X, Y, linea, punto } = grafico;
    const x = X(estado.i);
    linea.setAttribute("x1", x); linea.setAttribute("x2", x);
    if (y[estado.i] == null) punto.setAttribute("visibility", "hidden");
    else { punto.setAttribute("visibility", "visible"); punto.setAttribute("cx", x); punto.setAttribute("cy", Y(y[estado.i])); }
  }

  function tablaAnual() {
    if (estado.modo !== "mensual") { $("#t-evo-datos").innerHTML = ""; return; }
    const y = mediaCiudad();
    const porAno = {};
    D.meses.forEach((k, i) => { if (y[i] != null) (porAno[k.slice(0, 4)] ||= []).push(y[i]); });
    $("#t-evo-datos").innerHTML = `<div class="tabla-scroll"><table class="tabla"><thead><tr><th>Año</th><th>Media (µg/m³)</th><th>Meses con dato</th></tr></thead><tbody>${
      Object.entries(porAno).map(([a, v]) => `<tr><td>${a}</td><td>${n1(v.reduce((s, x) => s + x, 0) / v.length)}</td><td>${v.length}</td></tr>`).join("")}</tbody></table></div>`;
  }

  /* ---------- reproducción ---------- */
  function ir(i) { estado.i = Math.max(0, Math.min(claves().length - 1, i)); pintar(); }
  function parar() {
    if (temporizador) clearInterval(temporizador);
    temporizador = null;
    const b = $("#play"); b.textContent = "▶"; b.setAttribute("aria-label", "Reproducir");
  }
  function reproducir() {
    if (temporizador) return parar();
    if (estado.i >= claves().length - 1) ir(0);
    const b = $("#play"); b.textContent = "❚❚"; b.setAttribute("aria-label", "Pausar");
    temporizador = setInterval(() => {
      if (estado.i >= claves().length - 1) return parar();
      ir(estado.i + 1);
    }, VELOCIDAD[estado.vel]);
  }
  function reiniciarVelocidad() { if (temporizador) { parar(); reproducir(); } }

  function cambiarEscala() {
    parar();
    const campo = $("#ir-fecha");
    campo.type = estado.modo === "mensual" ? "month" : "date";
    campo.min = claves()[0]; campo.max = claves()[claves().length - 1];
    $("#deslizador").max = claves().length - 1;
    estado.i = estado.modo === "mensual" ? 0 : claves().length - 1;
    $("#nota-evo").textContent = estado.modo === "mensual"
      ? "Escala mensual: media del mes de cada estación, de enero de 2001 al último mes publicado por el Ayuntamiento."
      : "Escala diaria: media del día de cada estación durante el último año con datos validados.";
    cambiarContaminante();
  }

  function cambiarContaminante() {
    leyenda();
    dibujarGrafico();
    tablaAnual();
    pintar();
  }

  function iniciar() {
    segmentado($("#sel-cont"), Object.entries(NOMBRE), "cont", cambiarContaminante);
    segmentado($("#sel-modo"), [["mensual", "Por meses · 2001-hoy"], ["diario", "Por días · último año"]], "modo", cambiarEscala);
    segmentado($("#sel-vel"), [["lento", "Lento"], ["normal", "Normal"], ["rapido", "Rápido"]], "vel", reiniciarVelocidad);
    $("#play").addEventListener("click", reproducir);
    $("#deslizador").addEventListener("input", (ev) => { parar(); ir(Number(ev.target.value)); });
    $("#ir-fecha").addEventListener("change", (ev) => {
      const v = ev.target.value;
      if (!v) return;
      const j = claves().indexOf(v);
      if (j >= 0) { parar(); ir(j); }
    });
    let ancho = 0;
    new ResizeObserver(() => {
      const w = $("#g-evo").clientWidth;
      if (w && w !== ancho) { ancho = w; dibujarGrafico(); moverCursor(); }
    }).observe($("#g-evo"));
    crearMapa();
    cambiarEscala();
  }

  fetch("analisis/evolucion.json")
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => { D = d; iniciar(); })
    .catch(() => { $("#nota-evo").textContent = "No se han podido cargar los datos."; });
})();
