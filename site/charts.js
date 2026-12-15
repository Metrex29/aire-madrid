/* Gráfico de líneas en SVG, sin dependencias.
   Líneas de 2 px, rejilla discreta, cruz con tooltip al pasar el ratón o el dedo,
   corte de línea donde faltan datos. */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function pasoBonito(maximo, huecos) {
    const bruto = maximo / huecos || 1;
    const pot = Math.pow(10, Math.floor(Math.log10(bruto)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * pot >= bruto) return m * pot;
    return 10 * pot;
  }

  /* cfg: { series:[{nombre,color,puntos:[{x,y}]}], tipoX:'fecha'|'hora', unidad, ref:{valor,etiqueta},
            altura, maxHueco (ms, solo fecha), etiquetasFinales, aria, formatoValor } */
  function lineChart(host, cfg) {
    host.querySelectorAll("svg, .tooltip").forEach((n) => n.remove());
    const W = Math.max(host.clientWidth - 16, 280);
    const H = cfg.altura || 260;
    const m = { t: 14, r: cfg.etiquetasFinales ? 100 : 18, b: 30, l: 42 };
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": cfg.aria || "Gráfico" }, host);

    const pts = cfg.series.flatMap((s) => s.puntos.filter((p) => p.y != null));
    if (!pts.length) {
      el("text", { x: W / 2, y: H / 2, "text-anchor": "middle" }, svg).textContent = "Sin datos todavía";
      return;
    }
    const xs = pts.map((p) => p.x);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const refs = cfg.refs || (cfg.ref ? [cfg.ref] : []);
    const ymaxDatos = Math.max(...pts.map((p) => p.y), ...refs.map((r) => r.valor));
    const yminDatos = cfg.yMin != null ? cfg.yMin : 0;
    const paso = pasoBonito((ymaxDatos - yminDatos) * 1.05, 4);
    const y0 = Math.floor(yminDatos / paso) * paso;
    const y1 = Math.ceil((ymaxDatos * 1.02) / paso) * paso;
    const sx = (x) => m.l + ((x - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);
    const sy = (y) => H - m.b - ((y - y0) / (y1 - y0)) * (H - m.t - m.b);
    const fmt = cfg.formatoValor || ((v) => v.toLocaleString("es-ES", { maximumFractionDigits: 1 }));

    // rejilla y eje Y
    for (let v = y0; v <= y1 + 1e-9; v += paso) {
      el("line", { x1: m.l, x2: W - m.r, y1: sy(v), y2: sy(v), stroke: css("--rejilla"), "stroke-width": 1 }, svg);
      el("text", { x: m.l - 8, y: sy(v) + 4, "text-anchor": "end" }, svg).textContent = v.toLocaleString("es-ES");
    }
    // eje X
    const etiquetaX = (x) =>
      cfg.tipoX === "hora" ? String(x).padStart(2, "0") + "h"
      : cfg.tipoX === "ano" ? String(x)
      : cfg.tipoX === "mes" ? new Date(x).toLocaleDateString("es-ES", { month: "short", year: "numeric", timeZone: "UTC" })
      : new Date(x).toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
    const nTicks = cfg.tipoX === "hora" ? 8 : cfg.tipoX === "ano" ? Math.min(x1 - x0, Math.max(3, Math.floor((W - m.l - m.r) / 70))) : Math.max(3, Math.min(7, Math.floor((W - m.l - m.r) / 90)));
    for (let i = 0; i <= nTicks; i++) {
      let x = x0 + ((x1 - x0) * i) / nTicks;
      if (cfg.tipoX === "hora" || cfg.tipoX === "ano") x = Math.round(x);
      const t = el("text", { x: sx(x), y: H - 8, "text-anchor": i === 0 ? "start" : i === nTicks ? "end" : "middle" }, svg);
      t.textContent = etiquetaX(x);
    }

    // líneas de referencia horizontales y marcas verticales de eventos
    refs.forEach((r) => {
      el("line", { x1: m.l, x2: W - m.r, y1: sy(r.valor), y2: sy(r.valor), stroke: css("--texto-2"), "stroke-width": 1, "stroke-dasharray": "4 4" }, svg);
      el("text", { x: m.l + 6, y: sy(r.valor) - 5 }, svg).textContent = r.etiqueta;
    });
    (cfg.marcas || []).forEach((mk, i) => {
      if (mk.x < x0 || mk.x > x1) return;
      el("line", { x1: sx(mk.x), x2: sx(mk.x), y1: m.t, y2: H - m.b, stroke: css("--texto-2"), "stroke-width": 1, "stroke-dasharray": "2 3" }, svg);
      const t = el("text", { x: sx(mk.x) + 5, y: m.t + 11 + (i % 2) * 14 }, svg);
      t.textContent = mk.etiqueta;
    });

    // series, cortadas donde falta un dato o hay un hueco largo
    const etiquetas = [];
    cfg.series.forEach((s) => {
      const validos = s.puntos.filter((p) => p.y != null);
      let d = "", previo = null;
      validos.forEach((p) => {
        const corte = previo === null || (cfg.maxHueco && p.x - previo > cfg.maxHueco);
        d += (corte ? "M" : "L") + sx(p.x).toFixed(1) + " " + sy(p.y).toFixed(1) + " ";
        previo = p.x;
      });
      el("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      // un día aislado no dibuja línea: se marca con un punto
      validos.forEach((p, i) => {
        const solo = (!validos[i - 1] || (cfg.maxHueco && p.x - validos[i - 1].x > cfg.maxHueco)) &&
                     (!validos[i + 1] || (cfg.maxHueco && validos[i + 1].x - p.x > cfg.maxHueco));
        if (solo) el("circle", { cx: sx(p.x), cy: sy(p.y), r: 3, fill: s.color }, svg);
      });
      if (cfg.etiquetasFinales && validos.length) {
        const u = validos[validos.length - 1];
        etiquetas.push({ x: sx(u.x) + 8, y: sy(u.y) + 4, texto: s.nombre });
      }
    });
    // etiquetas al final de cada línea, separadas para que no se pisen
    etiquetas.sort((a, b) => a.y - b.y);
    etiquetas.forEach((e, i) => { if (i && e.y - etiquetas[i - 1].y < 15) e.y = etiquetas[i - 1].y + 15; });
    etiquetas.forEach((e) => { el("text", { x: e.x, y: e.y, class: "etiqueta-serie" }, svg).textContent = e.texto; });

    // hover: cruz + tooltip
    const cruz = el("line", { y1: m.t, y2: H - m.b, stroke: css("--texto-2"), "stroke-width": 1, visibility: "hidden" }, svg);
    const puntosHover = cfg.series.map((s) =>
      el("circle", { r: 5, fill: s.color, stroke: css("--surface"), "stroke-width": 2, visibility: "hidden" }, svg));
    const tip = document.createElement("div");
    tip.className = "tooltip";
    tip.style.display = "none";
    host.appendChild(tip);
    const todosX = [...new Set(xs)].sort((a, b) => a - b);

    const capa = el("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "transparent", style: "touch-action:pan-y" }, svg);
    function mover(ev) {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const xv = x0 + ((px - m.l) / (W - m.l - m.r)) * (x1 - x0);
      let mejor = todosX[0];
      for (const x of todosX) if (Math.abs(x - xv) < Math.abs(mejor - xv)) mejor = x;
      cruz.setAttribute("x1", sx(mejor)); cruz.setAttribute("x2", sx(mejor)); cruz.setAttribute("visibility", "visible");
      const filas = [];
      cfg.series.forEach((s, i) => {
        const p = s.puntos.find((q) => q.x === mejor && q.y != null);
        if (p) {
          puntosHover[i].setAttribute("cx", sx(mejor)); puntosHover[i].setAttribute("cy", sy(p.y));
          puntosHover[i].setAttribute("visibility", "visible");
          filas.push(`<div class="fila"><i style="background:${s.color}"></i>${s.nombre}<span class="v">${fmt(p.y)} ${cfg.unidad || ""}</span></div>`);
        } else puntosHover[i].setAttribute("visibility", "hidden");
      });
      const cab = cfg.tipoX === "hora" ? `${String(mejor).padStart(2, "0")}:00`
        : cfg.tipoX === "ano" ? String(mejor)
        : cfg.tipoX === "mes" ? new Date(mejor).toLocaleDateString("es-ES", { month: "long", year: "numeric", timeZone: "UTC" })
        : new Date(mejor).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
      tip.innerHTML = `<div class="cab">${cab}</div>${filas.join("") || "Sin dato"}`;
      tip.style.display = "block";
      const ancho = tip.offsetWidth;
      const izq = sx(mejor) + 8 + ancho > W ? sx(mejor) - ancho - 8 : sx(mejor) + 8;
      tip.style.left = izq + 8 + "px";
      tip.style.top = m.t + 12 + "px";
    }
    function salir() {
      cruz.setAttribute("visibility", "hidden");
      puntosHover.forEach((p) => p.setAttribute("visibility", "hidden"));
      tip.style.display = "none";
    }
    capa.addEventListener("pointermove", mover);
    capa.addEventListener("pointerdown", mover);
    capa.addEventListener("pointerleave", salir);
  }

  window.lineChart = lineChart;
})();
