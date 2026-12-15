(function () {
  const COLORES = ["#2fb36b", "#a3cf3c", "#f0e641", "#f47230", "#d7263d"];
  const TINTA = ["#111", "#111", "#111", "#111", "#fff"];
  const NOMBRE = { NO2: "NO₂", PM10: "PM10", "PM2.5": "PM2.5", O3: "O₃" };
  // unidades de tiempo (meses o días) que avanza cada segundo
  const VELOCIDAD = { mensual: { lento: 4, normal: 10, rapido: 30 }, diario: { lento: 20, normal: 50, rapido: 120 } };
  const $ = (s) => document.querySelector(s);
  const n0 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 0 }));
  const n1 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 1 }));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const NS = "http://www.w3.org/2000/svg";

  let D, mapa, marcas = {}, animacion = null, grafico = null, humo = null;
  const estado = { cont: "NO2", modo: "mensual", i: 0, p: 0, vel: "normal", vista: "humo" };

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
    if (estado.vista === "humo") {
      return k == null ? '<span class="marca marca-punto sin" aria-label="sin dato"></span>'
        : `<span class="marca marca-punto" style="background:${COLORES[k]}" aria-label="${n0(v)} µg/m³"></span>`;
    }
    if (k == null) return '<span class="marca marca-mapa sin" aria-label="sin dato">–</span>';
    return `<span class="marca marca-mapa" style="background:${COLORES[k]};color:${TINTA[k]}">${n0(v)}</span>`;
  }

  function marcaNumero(v) {
    const k = clase(v);
    return k == null ? '<span class="marca sin">–</span>' : `<span class="marca" style="background:${COLORES[k]};color:${TINTA[k]}">${n0(v)}</span>`;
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

  /* ---------- humo: valores de las estaciones repartidos por el mapa ---------- */
  function hex(c) { return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); }
  const RGB = COLORES.map(hex);

  function rampa(v) {
    const c = cortes();
    const paradas = [c[0] / 2, (c[0] + c[1]) / 2, (c[1] + c[2]) / 2, (c[2] + c[3]) / 2, c[3] * 1.1];
    if (v <= paradas[0]) return RGB[0];
    for (let k = 1; k < paradas.length; k++) {
      if (v <= paradas[k]) {
        const t = (v - paradas[k - 1]) / (paradas[k] - paradas[k - 1]);
        return RGB[k - 1].map((a, j) => a + (RGB[k][j] - a) * t);
      }
    }
    return RGB[4];
  }

  function valorEn(e, p) {
    const s = serie(e.id), a = s[Math.floor(p)], b = s[Math.min(Math.ceil(p), s.length - 1)];
    if (a == null) return b;
    if (b == null) return a;
    return a + (b - a) * (p - Math.floor(p));
  }

  function crearHumo() {
    const panel = mapa.createPane("humo");
    panel.style.zIndex = 350;
    panel.style.pointerEvents = "none";
    const lienzo = document.createElement("canvas");
    lienzo.className = "humo";
    panel.appendChild(lienzo);
    humo = { lienzo, chico: document.createElement("canvas"), pendiente: false };
    const pedir = () => { if (!humo.pendiente) { humo.pendiente = true; requestAnimationFrame(() => { humo.pendiente = false; dibujarHumo(); }); } };
    mapa.on("move zoom resize moveend zoomend", pedir);
  }

  function dibujarHumo() {
    if (!humo) return;
    const { lienzo, chico } = humo;
    lienzo.style.display = estado.vista === "humo" ? "block" : "none";
    if (estado.vista !== "humo") return;
    const tam = mapa.getSize(), f = 8;
    L.DomUtil.setPosition(lienzo, mapa.containerPointToLayerPoint([0, 0]));
    lienzo.width = tam.x; lienzo.height = tam.y;
    const w = Math.ceil(tam.x / f), h = Math.ceil(tam.y / f);
    chico.width = w; chico.height = h;

    const mpp = (40075016.686 * Math.cos((40.42 * Math.PI) / 180)) / (256 * Math.pow(2, mapa.getZoom()));
    const alcance = 5000 / mpp; // a partir de unos 5 km de la estación más cercana el humo se disipa
    const suave = (900 / mpp) ** 2;
    const pts = [];
    D.estaciones.forEach((e) => {
      const v = valorEn(e, estado.p);
      if (v == null) return;
      const q = mapa.latLngToContainerPoint([e.lat, e.lon]);
      pts.push({ x: q.x, y: q.y, v });
    });
    const ctx = chico.getContext("2d");
    const img = ctx.createImageData(w, h);
    if (pts.length) {
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const x = i * f + f / 2, y = j * f + f / 2;
          let num = 0, den = 0, dmin = Infinity;
          for (const p of pts) {
            const d2 = (x - p.x) ** 2 + (y - p.y) ** 2;
            const wt = 1 / (d2 + suave);
            num += wt * p.v; den += wt;
            if (d2 < dmin) dmin = d2;
          }
          const [r, g, b] = rampa(num / den);
          const alfa = Math.exp(-dmin / (alcance * alcance)) * 0.72;
          const o = (j * w + i) * 4;
          img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = alfa * 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    const c2 = lienzo.getContext("2d");
    c2.imageSmoothingEnabled = true; c2.imageSmoothingQuality = "high";
    c2.drawImage(chico, 0, 0, tam.x, tam.y);
  }

  /* ---------- un fotograma ---------- */
  function pintar() {
    const i = estado.i;
    const valores = D.estaciones.map((e) => ({ e, v: serie(e.id)[i] }));
    const tamano = estado.vista === "humo" ? 16 : 30;
    valores.forEach(({ e, v }) => marcas[e.id].setIcon(L.divIcon({ className: "", html: marca(v), iconSize: [tamano, tamano], iconAnchor: [tamano / 2, tamano / 2] })));
    dibujarHumo();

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
      .map(({ e, v }) => `<li tabindex="0" data-c="${e.id}">${marcaNumero(v)}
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
  function ir(i) {
    estado.i = Math.max(0, Math.min(claves().length - 1, i));
    estado.p = estado.i;
    pintar();
  }
  function parar() {
    if (animacion) cancelAnimationFrame(animacion);
    animacion = null;
    const b = $("#play"); b.textContent = "▶"; b.setAttribute("aria-label", "Reproducir");
  }
  function reproducir() {
    if (animacion) return parar();
    const ultimo = claves().length - 1;
    if (estado.p >= ultimo) ir(0);
    const b = $("#play"); b.textContent = "❚❚"; b.setAttribute("aria-label", "Pausar");
    let antes = performance.now();
    const paso = (ahora) => {
      const dt = Math.min((ahora - antes) / 1000, 0.1);
      antes = ahora;
      estado.p = Math.min(ultimo, estado.p + dt * VELOCIDAD[estado.modo][estado.vel]);
      const i = Math.round(estado.p);
      if (i !== estado.i) { estado.i = i; pintar(); } else dibujarHumo(); // el humo se mueve en cada fotograma, lo demás solo al cambiar de mes o día
      if (estado.p >= ultimo) return parar();
      animacion = requestAnimationFrame(paso);
    };
    animacion = requestAnimationFrame(paso);
  }
  function reiniciarVelocidad() { if (animacion) { parar(); reproducir(); } }

  function cambiarEscala() {
    parar();
    const campo = $("#ir-fecha");
    campo.type = estado.modo === "mensual" ? "month" : "date";
    campo.min = claves()[0]; campo.max = claves()[claves().length - 1];
    $("#deslizador").max = claves().length - 1;
    estado.i = estado.modo === "mensual" ? 0 : claves().length - 1;
    estado.p = estado.i;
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
    segmentado($("#sel-vista"), [["humo", "Humo"], ["estaciones", "Estaciones"]], "vista", () => pintar());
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
    crearHumo();
    cambiarEscala();
  }

  fetch("analisis/evolucion.json")
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => { D = d; iniciar(); })
    .catch(() => { $("#nota-evo").textContent = "No se han podido cargar los datos."; });
})();
