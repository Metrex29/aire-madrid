(function () {
  const COLORES = ["#2fb36b", "#a3cf3c", "#f0e641", "#f47230", "#d7263d"];
  const TINTA = ["#111", "#111", "#111", "#111", "#fff"];
  const NOMBRE = { NO2: "NO₂", PM10: "PM10", "PM2.5": "PM2.5", O3: "O₃" };
  // unidades de tiempo (meses o días) que avanza cada segundo
  const VELOCIDAD = { mensual: { lento: 6, normal: 14, rapido: 36 }, diario: { lento: 25, normal: 60, rapido: 140 } };
  const SIN_MOVIMIENTO = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s) => document.querySelector(s);
  const n0 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 0 }));
  const n1 = (v) => (v == null ? "–" : Number(v).toLocaleString("es-ES", { maximumFractionDigits: 1 }));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const css = (v) => getComputedStyle($("#g-evo")).getPropertyValue(v).trim();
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
      // en la vista de humo, las estaciones sin dato no se dibujan: en 2006 la mitad aún no existía
      return k == null ? '<span class="marca marca-punto oculto" aria-hidden="true"></span>'
        : `<span class="marca marca-punto" style="background:${COLORES[k]}" aria-label="${n0(v)} µg/m³"></span>`;
    }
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

  function partesFecha(clave) {
    if (estado.modo === "mensual") {
      return { ano: clave.slice(0, 4), mes: new Date(clave + "-01T00:00:00Z").toLocaleDateString("es-ES", { month: "long", timeZone: "UTC" }) };
    }
    const f = new Date(clave + "T00:00:00Z");
    return { ano: String(f.getUTCFullYear()), mes: f.toLocaleDateString("es-ES", { day: "numeric", month: "long", timeZone: "UTC" }) };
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
    mapa = L.map("mapa", { scrollWheelZoom: false, zoomControl: false, attributionControl: false, dragging: !L.Browser.mobile, touchZoom: !L.Browser.mobile, doubleClickZoom: !L.Browser.mobile })
      .setView([40.42, -3.69], L.Browser.mobile ? 10 : 11);
    L.control.attribution({ position: "topleft", prefix: false }).addTo(mapa);
    L.control.zoom({ position: "topright", zoomInTitle: "Acercar", zoomOutTitle: "Alejar" }).addTo(mapa);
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

    const f = partesFecha(claves()[i]);
    $("#ano").textContent = f.ano;
    $("#mes").textContent = f.mes;
    $("#deslizador").value = i;
    $("#ir-fecha").value = claves()[i];

    const con = valores.filter((x) => x.v != null);
    const media = con.length ? con.reduce((a, x) => a + x.v, 0) / con.length : null;
    const limite = cortes()[3];
    const sobre = con.filter((x) => x.v > limite).length;
    $("#frase").textContent = con.length
      ? `Media de Madrid: ${n1(media)} µg/m³ de ${NOMBRE[estado.cont]}. ${sobre === 0 ? `Ninguna estación pasa de ${n0(limite)}.` : `${sobre} de ${con.length} estaciones pasan de ${n0(limite)}.`}`
      : `Sin datos de ${NOMBRE[estado.cont]} en esta fecha.`;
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
    const W = Math.max(host.clientWidth, 280), H = Math.max(host.clientHeight, 84), m = { t: 6, r: 0, b: 20, l: 0 };
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, "aria-hidden": "true" }, host);
    const y = mediaCiudad();
    const n = y.length;
    const limite = cortes()[3];
    const ymax = Math.max(limite, ...y.filter((v) => v != null)) * 1.05;
    const X = (i) => m.l + (i / (n - 1)) * (W - m.l - m.r);
    const Y = (v) => H - m.b - (v / ymax) * (H - m.t - m.b);

    // línea del límite europeo, sin eje: el valor concreto sale en la frase de arriba
    el("line", { x1: 0, x2: W, y1: Y(limite), y2: Y(limite), stroke: css("--serie-2"), "stroke-width": 1, "stroke-dasharray": "4 4", opacity: 0.8 }, svg);
    el("text", { x: W - 2, y: Y(limite) - 5, "text-anchor": "end" }, svg).textContent =
      estado.cont === "O3" ? `${limite} µg/m³` : `Límite UE ${limite}`;

    claves().forEach((k, i) => {
      const ok = estado.modo === "mensual" ? k.endsWith("-01") && Number(k.slice(0, 4)) % 5 === 1 : k.endsWith("-01") || k.endsWith("-04") || k.endsWith("-07") || k.endsWith("-10");
      if (!ok) return;
      const t = el("text", { x: Math.min(Math.max(X(i), 14), W - 14), y: H - 4, "text-anchor": "middle" }, svg);
      t.textContent = estado.modo === "mensual" ? k.slice(0, 4) : new Date(k.slice(0, 7) + "-01T00:00:00Z").toLocaleDateString("es-ES", { month: "short", timeZone: "UTC" });
    });

    // la media de Madrid como área suave bajo la línea, cortada donde faltan datos
    let d = "", area = "", abierto = false, ultimo = 0;
    y.forEach((v, i) => {
      if (v == null) { if (abierto) area += `L${X(ultimo).toFixed(1)},${Y(0)}Z`; abierto = false; return; }
      if (!abierto) area += `M${X(i).toFixed(1)},${Y(0)}`;
      d += `${abierto ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
      area += `L${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
      abierto = true; ultimo = i;
    });
    if (abierto) area += `L${X(ultimo).toFixed(1)},${Y(0)}Z`;
    el("path", { d: area, fill: css("--serie-1"), opacity: 0.16 }, svg);
    el("path", { d, fill: "none", stroke: css("--serie-1"), "stroke-width": 1.75, "stroke-linejoin": "round" }, svg);

    const linea = el("line", { y1: m.t, y2: H - m.b, stroke: css("--texto"), "stroke-width": 1.5 }, svg);
    const punto = el("circle", { r: 4.5, fill: css("--texto"), stroke: css("--surface"), "stroke-width": 2 }, svg);
    grafico = { y, X, Y, linea, punto };
  }

  function moverCursor() {
    if (!grafico) return;
    const { y, X, Y, linea, punto } = grafico;
    const x = X(estado.p);
    linea.setAttribute("x1", x); linea.setAttribute("x2", x);
    const v = y[estado.i];
    if (v == null) punto.setAttribute("visibility", "hidden");
    else { punto.setAttribute("visibility", "visible"); punto.setAttribute("cx", x); punto.setAttribute("cy", Y(v)); }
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
      if (i !== estado.i) { estado.i = i; $("#deslizador").value = i; pintar(); } else { dibujarHumo(); moverCursor(); } // el humo y el cursor se mueven en cada fotograma, el resto solo al cambiar de mes o día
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
    cambiarContaminante();
  }

  function cambiarContaminante() {
    leyenda();
    dibujarGrafico();
    pintar();
  }

  function iniciar() {
    segmentado($("#sel-cont"), Object.entries(NOMBRE), "cont", cambiarContaminante);
    segmentado($("#sel-modo"), [["mensual", "Desde 2001"], ["diario", "Último año"]], "modo", cambiarEscala);
    segmentado($("#sel-vista"), [["humo", "Humo"], ["estaciones", "Puntos"]], "vista", () => pintar());
    segmentado($("#sel-vel"), [["lento", "Lenta"], ["normal", "Normal"], ["rapido", "Rápida"]], "vel", reiniciarVelocidad);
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
    hallazgo();
    // un solo movimiento al entrar: el aire de 2001 a hoy, una vez. Quien pide menos movimiento lo arranca él.
    if (!SIN_MOVIMIENTO) setTimeout(() => { if (!animacion && estado.i === 0 && estado.modo === "mensual") reproducir(); }, 900);
  }

  // la frase de la portada sale del análisis, para que se actualice sola con cada recálculo
  function hallazgo() {
    fetch("analisis/anual.json").then((r) => r.json()).then((a) => {
      const f = (c) => { const s = a[c].serie; return { p: s[0], u: s[s.length - 1], cambio: (s[s.length - 1].media / s[0].media - 1) * 100 }; };
      const no2 = f("NO2"), o3 = f("O3");
      const pct = (v) => Math.abs(Math.round(v)).toLocaleString("es-ES");
      $("#hallazgo").textContent =
        `Entre ${no2.p.ano} y ${no2.u.ano} el NO₂ medio de las estaciones que miden desde el principio ha pasado de ${n1(no2.p.media)} a ${n1(no2.u.media)} µg/m³, un ${pct(no2.cambio)} % ${no2.cambio < 0 ? "menos" : "más"}. ` +
        `El ozono ha ido en sentido contrario: ${o3.cambio > 0 ? "sube" : "baja"} un ${pct(o3.cambio)} %.`;
    }).catch(() => { $("#hallazgo").remove(); });
  }

  fetch("analisis/evolucion.json")
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => { D = d; iniciar(); })
    .catch(() => { $("#frase").textContent = "No se han podido cargar los datos del mapa."; });
})();
