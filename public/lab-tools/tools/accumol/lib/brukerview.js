// Experimental Bruker spectrum viewer for the NMR panel (browser). lib/bruker.js reads and processes the data; this
// file draws it (1D trace, or a 2D contour map with positive and negative levels in two colours), lays the predicted
// peaks of the selected structure over it and handles hover and zoom. All text goes in through textContent; colours come
// from the CSS tokens in app.css. The pure helpers (contourSegments, levelsFor, pickExperiment) work under require() too.
//
//   PeptideBrukerView.create({ root, predicted(kind) }) -> { openFiles(fileList | [zip File]), load(source), refresh(), dataset() }
//     predicted(kind)  kind: "HSQC" | "HMBC" | "1H" | "13C"  ->  { name, items: [{ x: { shift, label }, y: { shift, label } | null, h }] } | null
(function (root) {
  const B = root.PeptideBruker || (typeof require === "function" ? require("./bruker.js") : null);
  const PL = root.PeptideNmrPlot || (typeof require === "function" ? require("./nmrplot.js") : null);

  // ---- pure helpers -------------------------------------------------------------------------------
  // Marching squares: line segments of the contour `level` of a row-major matrix over the cells r0..r1-1, c0..c1-1.
  // Returns [x1, y1, x2, y2, ...] in matrix coordinates (x = column, y = row).
  function contourSegments(d, n1, n2, level, r0, r1, c0, c1, active) {
    const out = [];
    const cell = (r, c) => {
      const a = d[r * n2 + c], b = d[r * n2 + c + 1], e = d[(r + 1) * n2 + c + 1], f = d[(r + 1) * n2 + c];
      const k = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (e >= level ? 4 : 0) | (f >= level ? 8 : 0);
      if (k === 0 || k === 15) return;
      const t = (u, v) => (level - u) / (v - u);
      const T = [c + t(a, b), r], R = [c + 1, r + t(b, e)], Bm = [c + t(f, e), r + 1], L = [c, r + t(a, f)];
      const seg = (p, q) => { out.push(p[0], p[1], q[0], q[1]); };
      switch (k) {
        case 1: case 14: seg(L, T); break;
        case 2: case 13: seg(T, R); break;
        case 3: case 12: seg(L, R); break;
        case 4: case 11: seg(R, Bm); break;
        case 6: case 9: seg(T, Bm); break;
        case 7: case 8: seg(L, Bm); break;
        case 5: case 10: { // saddle: the centre value decides which way the lines connect
          const mid = (a + b + e + f) / 4 >= level;
          if (k === 5) { if (mid) { seg(L, Bm); seg(T, R); } else { seg(L, T); seg(R, Bm); } }
          else if (mid) { seg(L, T); seg(R, Bm); } else { seg(L, Bm); seg(T, R); }
          break;
        }
        default: break;
      }
    };
    if (active) for (let q = 0; q < active.length; q++) { const i = active[q]; cell(Math.floor(i / n2), i % n2); }
    else for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) cell(r, c);
    return out;
  }
  // Cells (index r * n2 + c, r < n1 - 1, c < n2 - 1) where some corner reaches +-level: the only ones a contour can cross.
  function activeCells(d, n1, n2, level, r0, r1, c0, c1) {
    const out = [];
    for (let r = r0; r < Math.min(r1, n1 - 1); r++) for (let c = c0; c < Math.min(c1, n2 - 1); c++) {
      const i = r * n2 + c;
      if (Math.abs(d[i]) >= level || Math.abs(d[i + 1]) >= level || Math.abs(d[i + n2]) >= level || Math.abs(d[i + n2 + 1]) >= level) out.push(i);
    }
    return out;
  }
  // Log-spaced contour levels from `base` up to `max` (factor 1.6, at most 14).
  function levelsFor(base, max, factor) {
    const f = factor || 1.6, out = [];
    for (let v = base; v <= max && out.length < 14; v *= f) out.push(v);
    return out;
  }
  // Default contour threshold: 6 x the noise (median absolute value / 0.6745), kept within 0.3 % and 30 % of the maximum.
  function defaultBase(data) {
    const step = Math.max(1, Math.floor(data.length / 20000)), s = [];
    let max = 0;
    for (let i = 0; i < data.length; i++) { const a = Math.abs(data[i]); if (a > max) max = a; }
    for (let i = 0; i < data.length; i += step) s.push(Math.abs(data[i]));
    s.sort((a, b) => a - b);
    const noise = s[Math.floor(s.length / 2)] / 0.6745;
    return { max, base: Math.min(max * 0.3, Math.max(max * 0.003, 6 * noise)) };
  }
  function pickExperiment(ds) { return B.guessExperiment(ds); }
  // Edited HSQC sign check: at the predicted peaks CH and CH3 (h = 1, 3) should be positive and CH2 (h = 2) negative.
  // Returns the signed score (> 0: the data agree, < 0: turned over) and how many predicted peaks had signal.
  function hsqcSignScore(ds, items) {
    const [ax, ay] = ds.dims, n2 = ax.si;
    let score = 0, used = 0, tot = 0;
    for (const it of items) {
      if (!it.y) continue;
      const ci = Math.round(ax.index(it.x.shift)), ri = Math.round(ay.index(it.y.shift));
      const dc = Math.max(1, Math.round(0.06 / ax.step)), dr = Math.max(1, Math.round(1.5 / ay.step));
      let best = 0;
      for (let r = Math.max(0, ri - dr); r <= Math.min(ay.si - 1, ri + dr); r++) for (let c = Math.max(0, ci - dc); c <= Math.min(n2 - 1, ci + dc); c++) { const v = ds.data[r * n2 + c]; if (Math.abs(v) > Math.abs(best)) best = v; }
      tot += Math.abs(best); used++;
      score += (it.h === 2 ? -1 : 1) * best;
    }
    return { score, used, total: tot };
  }

  // ---- the viewer ---------------------------------------------------------------------------------------
  if (typeof document === "undefined") { const api = { contourSegments, activeCells, levelsFor, defaultBase, pickExperiment, hsqcSignScore }; if (typeof module !== "undefined" && module.exports) module.exports = api; return; }

  const SVGNS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    if (attrs) for (const k of Object.keys(attrs)) { const v = attrs[k]; if (v == null || v === false) continue; if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v === true ? "" : v); }
    for (const c of kids.flat()) if (c != null) e.append(typeof c === "string" ? document.createTextNode(c) : c);
    return e;
  };
  const sv = (tag, attrs, parent) => {
    const e = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k of Object.keys(attrs)) { const v = attrs[k]; if (v == null) continue; if (k === "text") e.textContent = v; else e.setAttribute(k, v); }
    if (parent) parent.appendChild(e);
    return e;
  };
  const short = (t, n) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
  const sci = (v) => (v === 0 ? "0" : Math.abs(v) >= 1e4 || Math.abs(v) < 0.01 ? v.toExponential(2) : v.toFixed(Math.abs(v) < 10 ? 3 : 1));
  const EXPERIMENTS = [["HSQC", "1H-13C HSQC"], ["HMBC", "1H-13C HMBC"], ["1H", "1H"], ["13C", "13C"], ["none", "none (no overlay)"]];
  let uid = 0;

  function create(opts) {
    const rootEl = opts.root;
    const st = { ds: null, src: null, exp: "none", level: null, zoom: null, overlay: true, busy: "", error: "", opts: {}, name: "", dir: null, pdata: "auto", w: 0 };
    let ui = null, cache = null, overlayDraw = null, pend = 0;

    function build() {
      const folder = el("input", { type: "file", webkitdirectory: true, multiple: true, hidden: true, "aria-label": "Bruker experiment folder" });
      const zip = el("input", { type: "file", accept: ".zip", hidden: true, "aria-label": "Bruker experiment zip file" });
      folder.addEventListener("change", () => { const l = Array.from(folder.files); folder.value = ""; if (l.length) openFiles(l); });
      zip.addEventListener("change", () => { const l = Array.from(zip.files); zip.value = ""; if (l.length) openFiles(l); });
      const b1 = el("button", { type: "button", class: "secondary small", text: "Open Bruker data…", title: "Open a Bruker experiment folder (the one holding acqus; processed pdata or raw fid/ser)" });
      const b2 = el("button", { type: "button", class: "secondary small", text: "from a .zip", title: "Open a zip of a Bruker experiment folder" });
      b1.addEventListener("click", () => folder.click());
      b2.addEventListener("click", () => zip.click());
      ui = {
        bar: el("div", { class: "nmr-bruker-bar" }, el("strong", { text: "Experimental spectrum" }), b1, b2, folder, zip),
        status: el("p", { class: "nmr-bruker-status small", role: "status" }),
        controls: el("div", { class: "nmr-bruker-controls" }),
        plot: el("div", { class: "nmr-bruker-plot", hidden: true }),
      };
      rootEl.replaceChildren(ui.bar, ui.status, ui.controls, ui.plot);
      if (window.ResizeObserver) {
        let t = null;
        new ResizeObserver(() => { const w = ui.plot.clientWidth; if (!w || Math.abs(w - st.w) < 2) return; clearTimeout(t); t = setTimeout(() => draw(), 80); }).observe(rootEl);
      }
      new MutationObserver(() => { cache = null; draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    }

    // ---- loading ---------------------------------------------------------------------------------------
    const tick = () => new Promise((r) => setTimeout(r, 20));
    async function openFiles(list) {
      if (!ui) build();
      try {
        st.busy = "Reading…"; st.error = ""; paintStatus();
        await tick();
        const one = list.length === 1 && /\.zip$/i.test(list[0].name) ? list[0] : null;
        if (!one && list.length === 1 && !list[0].webkitRelativePath && !/^(acqus|procs|1r|2rr|fid|ser)$/i.test(list[0].name)) throw new B.BrukerError("\"" + list[0].name + "\" is not a Bruker experiment: open the experiment folder, or a .zip of it.");
        const src = one ? await B.zipSource(await one.arrayBuffer()) : B.filesSource(list);
        st.name = one ? one.name : ((list[0].webkitRelativePath || "").split("/")[0] || list[0].name);
        await load(src, { fresh: true });
      } catch (e) { fail(e); }
    }
    function fail(e) {
      st.busy = ""; st.error = e && e.name === "BrukerError" ? e.message : "Could not read the Bruker data: " + (e && e.message ? e.message : e);
      if (!(e && e.name === "BrukerError")) console.error("[peptide-draw] bruker", e);
      paintStatus(); paintControls();
    }
    async function load(src, o) {
      if (!ui) build();
      try {
        if (o && o.fresh) { st.src = src; st.dir = null; st.pdata = "auto"; st.opts = {}; }
        st.busy = "Processing…"; st.error = ""; paintStatus(); await tick();
        const lo = { dir: st.dir };
        if (st.pdata === "raw") lo.raw = true;
        Object.assign(lo, st.opts);
        const ds = await B.loadBruker(st.src, lo);
        st.ds = ds; st.dir = ds.dir; st.zoom = null; cache = null; st.level = null;
        st.exp = B.guessExperiment(ds) === "unknown" ? "none" : B.guessExperiment(ds);
        st.busy = "";
        paintStatus(); paintControls(); draw();
      } catch (e) { fail(e); }
    }
    // Turn the processed spectrum over (F1 phase + 180 degrees), without reprocessing.
    function flip(note) {
      const ds = st.ds;
      for (let i = 0; i < ds.data.length; i++) ds.data[i] = -ds.data[i];
      if (ds.phases && ds.phases.f1) ds.phases.f1 = [((((ds.phases.f1[0] + 360) % 360) + 360) % 360) - 180, ds.phases.f1[1]];
      ds.flipped = !ds.flipped; cache = null; ds._base = null;
      if (note) ds.warnings = (ds.warnings || []).concat(note);
      paintStatus(); paintControls(); draw();
    }
    // Raw edited HSQC: the overall sign of a phased spectrum is not in the data, so it is set from the predicted structure
    // (CH and CH3 up, CH2 down); the Invert button undoes it.
    function autoSign(pred) {
      const ds = st.ds;
      if (!ds || ds._signDone || ds.kind !== "2d" || ds.origin !== "accumol" || ds.magnitude || !/hsqced/i.test(ds.pulprog || "") || st.exp !== "HSQC" || !pred) return;
      const r = hsqcSignScore(ds, pred.items);
      if (r.used < 3 || r.total <= 0) return;
      ds._signDone = true;
      if (r.score < 0) flip("Sign set from the predicted structure (CH and CH3 up, CH2 down); press Invert to undo.");
    }
    // re-run the raw processing with other phases / options (no re-reading of files)
    function reprocess(ov) {
      if (!st.ds || !st.ds.reprocess) return;
      st.busy = "Processing…"; paintStatus();
      setTimeout(() => {
        try {
          const keep = st.ds;
          const ds = keep.reprocess(ov);
          ds.experiments = keep.experiments;
          ds._signDone = ov && ov.phc0 && ov.phc0[1] != null; st.ds = ds; cache = null; st.busy = ""; st.error = "";
          paintStatus(); paintControls(); draw();
        } catch (e) { fail(e); }
      }, 20);
    }

    // ---- status and controls --------------------------------------------------------------------------------
    function paintStatus() {
      const ds = st.ds, kids = [];
      if (st.busy) kids.push(el("span", { class: "nmr-msg", text: st.busy }));
      if (st.error) kids.push(el("span", { class: "nmr-msg nmr-err", text: st.error }));
      if (ds && !st.error) {
        kids.push(el("span", { class: "nmr-bruker-origin " + ds.origin, text: ds.origin === "topspin" ? "TopSpin processed" : "processed in AccuMol" }));
        kids.push(el("span", { class: "muted small", text: (st.name ? st.name + " · " : "") + (ds.dir ? ds.dir + " · " : "") + (ds.pulprog || "no pulse program") + " · " + ds.note + (ds.title ? " · " + ds.title : "") }));
        for (const w of ds.warnings || []) kids.push(el("span", { class: "nmr-msg", text: w }));
      }
      if (!ds && !st.busy && !st.error) kids.push(el("span", { class: "muted small", text: "Open a Bruker experiment (processed pdata or raw fid/ser) to see it with the predicted peaks of the selected structure over it. Nothing is uploaded." }));
      ui.status.replaceChildren(...kids);
    }
    const num = (v, w, label, on) => {
      const i = el("input", { type: "number", step: "1", value: String(Math.round(v * 10) / 10), class: "nmr-bruker-num", "aria-label": label, title: label });
      i.style.width = w;
      i.addEventListener("change", () => on(Number(i.value)));
      return i;
    };
    function paintControls() {
      const ds = st.ds;
      if (!ds) { ui.controls.replaceChildren(); ui.plot.hidden = true; return; }
      const kids = [];
      const exps = ds.experiments || [];
      if (exps.length > 1) {
        const s = el("select", { class: "small", "aria-label": "Experiment folder" }, ...exps.map((e) => { const o = el("option", { value: e.dir, text: (e.dir || "(top)") + " — " + (e.pulprog || "?") + (e.dim === 2 ? " (2D)" : "") }); if (e.dir === ds.dir) o.selected = true; return o; }));
        s.addEventListener("change", () => { st.dir = s.value; load(st.src); });
        kids.push(el("label", { class: "nmr-tick" }, el("span", { class: "muted small", text: "Experiment" }), s));
      }
      const cur = exps.find((e) => e.dir === ds.dir);
      if (cur && cur.processed.length && cur.raw) {
        const s = el("select", { class: "small", "aria-label": "Data to show" },
          el("option", { value: "auto", text: "TopSpin processed (pdata)" }), el("option", { value: "raw", text: "Process the raw data here" }));
        s.value = st.pdata === "raw" ? "raw" : "auto";
        s.addEventListener("change", () => { st.pdata = s.value; load(st.src); });
        kids.push(el("label", { class: "nmr-tick" }, el("span", { class: "muted small", text: "Data" }), s));
      }
      const es = el("select", { class: "small", "aria-label": "Experiment type (which predicted peaks to overlay)" }, ...EXPERIMENTS.filter((x) => ds.kind === "2d" ? /HSQC|HMBC|none/.test(x[0]) : /^(1H|13C|none)$/.test(x[0])).map((x) => { const o = el("option", { value: x[0], text: x[1] }); if (x[0] === st.exp) o.selected = true; return o; }));
      es.addEventListener("change", () => { st.exp = es.value; drawOverlayOnly(); });
      kids.push(el("label", { class: "nmr-tick", title: "Chosen from the pulse program; change it if that is wrong" }, el("span", { class: "muted small", text: "Overlay" }), es));
      const ov = el("input", { type: "checkbox", "data-k": "bk-ov" });
      ov.checked = st.overlay;
      ov.addEventListener("change", () => { st.overlay = ov.checked; drawOverlayOnly(); });
      kids.push(el("label", { class: "nmr-tick" }, ov, el("span", { text: "Predicted peaks" })));
      if (ds.kind === "2d") {
        const rg = el("input", { type: "range", min: "0", max: "100", step: "1", class: "nmr-bruker-range", "aria-label": "Contour threshold" });
        const d = baseInfo();
        rg.value = String(st.level != null ? st.level : Math.round(100 * Math.log(d.base / d.min) / Math.log(d.max / d.min)));
        const lab = el("span", { class: "muted small nmr-bruker-thr" });
        const setLab = () => { lab.textContent = "threshold " + (100 * thresholdOf(Number(rg.value)) / d.maxAbs).toFixed(1) + " % of the largest peak"; };
        setLab();
        rg.addEventListener("input", () => { st.level = Number(rg.value); setLab(); cache = null; cancelAnimationFrame(pend); pend = requestAnimationFrame(() => draw()); });
        kids.push(el("label", { class: "nmr-tick" }, el("span", { class: "muted small", text: "Contours" }), rg, lab));
      }
      if (ds.reprocess) {
        const ph = ds.phases || {};
        const row = el("span", { class: "nmr-tick nmr-bruker-phase", title: "Raw data: phases (degrees) used by AccuMol; change a value to reprocess" }, el("span", { class: "muted small", text: "Phase " + (ph.source || "") }));
        const f2 = ph.f2 || [0, 0], f1 = ph.f1 || [0, 0];
        row.append(num(f2[0], "4.2rem", "F2 zero order (PHC0)", (v) => reprocess({ phc0: [v, ds.kind === "2d" ? f1[0] : undefined], phc1: [f2[1], f1[1]], phase: "manual" })),
          num(f2[1], "4.2rem", "F2 first order (PHC1)", (v) => reprocess({ phc0: [f2[0], ds.kind === "2d" ? f1[0] : undefined], phc1: [v, f1[1]], phase: "manual" })));
        if (ds.kind === "2d" && !ds.magnitude) row.append(el("span", { class: "muted small", text: "F1" }),
          num(f1[0], "4.2rem", "F1 zero order (PHC0)", (v) => reprocess({ phc0: [f2[0], v], phc1: [f2[1], f1[1]], phase: "manual" })),
          num(f1[1], "4.2rem", "F1 first order (PHC1)", (v) => reprocess({ phc0: [f2[0], f1[0]], phc1: [f2[1], v], phase: "manual" })));
        kids.push(row);
        const auto = el("button", { type: "button", class: "secondary small", text: "Auto phase", title: "Find the phases from the data (entropy minimisation)" });
        auto.addEventListener("click", () => reprocess({ phc0: [undefined, undefined], phc1: [undefined, undefined], phase: "auto" }));
        kids.push(auto);
        if (ds.kind === "2d") {
          const inv = el("button", { type: "button", class: "secondary small", text: "Invert", title: "Turn the spectrum over (edited HSQC: swaps CH/CH3 with CH2)" });
          inv.addEventListener("click", () => { ds._signDone = true; flip(); });
          const mir = el("input", { type: "checkbox", "data-k": "bk-mirror" });
          mir.checked = !!(ds.overrides && ds.overrides.mirrorF1);
          mir.addEventListener("change", () => reprocess({ mirrorF1: mir.checked }));
          const mag = el("input", { type: "checkbox", "data-k": "bk-mag" });
          mag.checked = !!ds.magnitude;
          mag.addEventListener("change", () => reprocess({ magnitude: mag.checked }));
          kids.push(inv,
            el("label", { class: "nmr-tick", title: "Mirror the F1 axis about its centre (if the peaks sit at the wrong 13C shift)" }, mir, el("span", { text: "Mirror F1" })),
            el("label", { class: "nmr-tick", title: "Magnitude mode: no phases, all peaks positive" }, mag, el("span", { text: "Magnitude" })));
        }
      }
      ui.controls.replaceChildren(...kids);
      ui.plot.hidden = false;
    }

    // ---- contour thresholds -----------------------------------------------------------------------------------------
    function baseInfo() {
      if (!st.ds._base) { const d = defaultBase(st.ds.data); st.ds._base = { max: d.max, base: d.base, min: d.max * 0.001 || 1, maxAbs: d.max || 1 }; }
      const b = st.ds._base;
      return { max: b.max * 0.6 || 1, min: b.min, base: b.base, maxAbs: b.maxAbs };
    }
    function thresholdOf(slider) { const b = baseInfo(); return b.min * Math.pow(b.max / b.min, slider / 100); }
    const curThreshold = () => { const b = baseInfo(); return st.level != null ? thresholdOf(st.level) : b.base; };

    // ---- drawing ---------------------------------------------------------------------------------------------------------
    const cssVar = (n) => getComputedStyle(ui.plot).getPropertyValue(n).trim() || "#888";
    function draw() {
      if (!st.ds || !ui) return;
      ui.plot.hidden = false;
      const W = Math.max(320, Math.floor(ui.plot.clientWidth || rootEl.clientWidth || 800));
      st.w = W;
      ui.plot.replaceChildren();
      if (st.ds.kind === "1d") draw1D(W); else draw2D(W);
    }
    function drawOverlayOnly() { if (overlayDraw) overlayDraw(); }

    const viewRange = (ax, z) => (z ? [z[0], z[1]] : [ax.ppm(0), ax.ppm(ax.si - 1)]);
    function overlayItems() {
      if (!st.overlay || st.exp === "none" || !opts.predicted) return null;
      return opts.predicted(st.exp);
    }
    function legendRow(pred) {
      const msg = !st.overlay || st.exp === "none" ? "" : pred ? "Markers: predicted " + st.exp + " peaks of " + pred.name + " (estimates only)." : "No predicted peaks yet: select a structure in the drawing.";
      return el("div", { class: "nmr-bruker-legend small muted" },
        st.ds.kind === "2d" ? [el("span", { class: "nmr-bruker-key pos" }, el("span", { class: "sw", "aria-hidden": "true" }), el("span", { text: "positive" })), el("span", { class: "nmr-bruker-key neg" }, el("span", { class: "sw", "aria-hidden": "true" }), el("span", { text: "negative" }))] : null,
        el("span", { class: "nmr-hint", text: "drag to zoom, double-click to reset" }), msg ? el("span", { class: "m-sub", text: msg }) : null,
        msg && st.outside && st.outside.length ? el("span", { class: "nmr-bruker-outside", text: st.outside.length + " predicted peak" + (st.outside.length > 1 ? "s fall" : " falls") + " outside the recorded spectral window, so not shown: "
          + st.outside.slice(0, 8).map((it) => it.x.label.replace(/ \(no data\)$/, "") + " " + it.x.shift.toFixed(2) + (it.y ? " / " + it.y.shift.toFixed(1) : "")).join("; ") + (st.outside.length > 8 ? "; …" : "") + "." }) : null);
    }

    function pointer(svg, host, area, tip, o) {
      const ov = sv("rect", { x: area.x, y: area.y, width: area.w, height: area.h, class: "nmr-overlay" }, svg);
      const rub = sv("rect", { class: "nmr-rubber", visibility: "hidden" }, svg);
      let start = null, drag = false;
      const pos = (ev) => { const r = svg.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
      ov.addEventListener("pointerdown", (ev) => { if (ev.button !== 0) return; start = pos(ev); drag = false; ov.setPointerCapture(ev.pointerId); tip.hidden = true; });
      ov.addEventListener("pointermove", (ev) => {
        const p = pos(ev);
        if (start) {
          if (!drag && (Math.abs(p[0] - start[0]) > 5 || (o.box2d && Math.abs(p[1] - start[1]) > 5))) drag = true;
          if (drag) {
            const x0 = Math.max(area.x, Math.min(start[0], p[0])), x1 = Math.min(area.x + area.w, Math.max(start[0], p[0]));
            const y0 = o.box2d ? Math.max(area.y, Math.min(start[1], p[1])) : area.y, y1 = o.box2d ? Math.min(area.y + area.h, Math.max(start[1], p[1])) : area.y + area.h;
            rub.setAttribute("x", x0); rub.setAttribute("y", y0); rub.setAttribute("width", Math.max(0, x1 - x0)); rub.setAttribute("height", Math.max(0, y1 - y0)); rub.setAttribute("visibility", "visible");
          }
          return;
        }
        const lines = o.hover(p[0], p[1]);
        if (lines) {
          tip.replaceChildren(...lines); tip.hidden = false;
          const hw = host.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
          let x = p[0] + 14, y = p[1] - th - 10;
          if (x + tw > hw - 4) x = p[0] - tw - 14;
          if (y < 2) y = p[1] + 18;
          tip.style.left = Math.max(2, x) + "px"; tip.style.top = y + "px";
        } else tip.hidden = true;
      });
      const end = (ev) => {
        if (!start) return;
        const p = pos(ev), s = start; start = null;
        rub.setAttribute("visibility", "hidden");
        if (!drag) return;
        drag = false;
        const x0 = Math.max(area.x, Math.min(s[0], p[0])), x1 = Math.min(area.x + area.w, Math.max(s[0], p[0]));
        const y0 = Math.max(area.y, Math.min(s[1], p[1])), y1 = Math.min(area.y + area.h, Math.max(s[1], p[1]));
        if (x1 - x0 > 6 && (!o.box2d || y1 - y0 > 6)) o.zoom(x0, x1, y0, y1);
      };
      ov.addEventListener("pointerup", end);
      ov.addEventListener("pointercancel", () => { start = null; drag = false; rub.setAttribute("visibility", "hidden"); });
      ov.addEventListener("pointerleave", () => { tip.hidden = true; });
      ov.addEventListener("dblclick", () => { st.zoom = null; cache = null; draw(); });
    }
    function axisTitle(g, x, y, nuc, rotate) {
      const t = sv("text", { x, y, "text-anchor": "middle", class: "nmr-axis-title" }, g);
      if (rotate) t.setAttribute("transform", "rotate(90 " + x + " " + y + ")");
      t.textContent = "δ " + nuc + " (ppm)";
    }
    function axisBottom(svg, xs, y, ticks, nuc) {
      const g = sv("g", { class: "nmr-axis" }, svg);
      sv("line", { x1: xs.px0, x2: xs.px1, y1: y, y2: y, class: "nmr-axis-line" }, g);
      for (const v of ticks.minor) sv("line", { x1: xs.toPx(v), x2: xs.toPx(v), y1: y, y2: y + 3, class: "nmr-tick-minor" }, g);
      for (const v of ticks.major) { const x = xs.toPx(v); sv("line", { x1: x, x2: x, y1: y, y2: y + 6, class: "nmr-tick-major" }, g); sv("text", { x, y: y + 19, "text-anchor": "middle", class: "nmr-ticklabel", text: PL.tickText(v, ticks.decimals) }, g); }
      axisTitle(g, (xs.px0 + xs.px1) / 2, y + 36, nuc);
    }
    function grid(svg, xs, ys, x0, y0, pw, ph, xt, yt) {
      const g = sv("g", { class: "nmr-grid" }, svg);
      for (const v of xt.major) sv("line", { x1: xs.toPx(v), x2: xs.toPx(v), y1: y0, y2: y0 + ph, class: "major" }, g);
      if (ys) for (const v of yt.major) sv("line", { x1: x0, x2: x0 + pw, y1: ys.toPx(v), y2: ys.toPx(v), class: "major" }, g);
    }

    // ---- 1D ---------------------------------------------------------------------------------------------------------------------
    function draw1D(W) {
      const ds = st.ds, ax = ds.dims[0], H = 330, m = { l: 18, r: 18, t: 20, b: 50 };
      const pw = W - m.l - m.r, base = H - m.b, top = m.t + 40;
      const host = ui.plot;
      const tip = el("div", { class: "nmr-tip", hidden: true, role: "tooltip" });
      const svg = sv("svg", { class: "nmr-svg", width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Experimental " + ax.nuc + " spectrum" });
      const [hi, lo] = viewRange(ax, st.zoom && st.zoom.x);
      const id = ++uid;
      const d = sv("defs", null, svg);
      const gr = sv("linearGradient", { id: "bbg" + id, x1: "0", y1: "0", x2: "0", y2: "1" }, d);
      sv("stop", { offset: "0", class: "nmr-stop-a" }, gr); sv("stop", { offset: "1", class: "nmr-stop-b" }, gr);
      sv("rect", { x: m.l, y: 14, width: pw, height: base - 14 + 2, rx: 6, fill: "url(#bbg" + id + ")", class: "nmr-bg" }, svg);
      const xs = PL.makeScale(hi, lo, m.l + 6, m.l + pw - 6), ticks = PL.niceTicks(lo, hi, Math.max(4, pw / 80));
      grid(svg, xs, null, m.l, 14, pw, base - 14, ticks);
      // trace: max-abs per pixel column over the visible window
      const i0 = Math.max(0, Math.floor(ax.index(hi))), i1 = Math.min(ax.si - 1, Math.ceil(ax.index(lo)));
      const cols = Math.max(1, Math.floor(pw)), per = Math.max(1, (i1 - i0 + 1) / cols);
      let ymax = 1e-30, ymin = 0;
      for (let i = i0; i <= i1; i++) { const v = ds.data[i]; if (v > ymax) ymax = v; if (v < ymin) ymin = v; }
      const span = ymax - ymin || 1, zero = base - ((0 - ymin) / span) * (base - top) * 0.97 - 0;
      const yOf = (v) => base - ((v - ymin) / span) * (base - top) * 0.97;
      const clip = "bclip" + id;
      sv("clipPath", { id: clip }, d).appendChild(sv("rect", { x: m.l, y: 0, width: pw, height: H }));
      const g = sv("g", { "clip-path": "url(#" + clip + ")", class: "nmr-bruker-trace m-pos" }, svg);
      let path = "";
      for (let c = 0; c < cols; c++) {
        const a = Math.floor(i0 + c * per), b = Math.min(i1, Math.floor(i0 + (c + 1) * per));
        let mx = -Infinity, mn = Infinity, mi = a;
        for (let i = a; i <= Math.max(a, b); i++) { const v = ds.data[i]; if (v > mx) mx = v; if (v < mn) mn = v; }
        void mi;
        const x = xs.toPx(ax.ppm(a)).toFixed(1);
        path += (c ? "L" : "M") + x + " " + yOf(mx).toFixed(1) + (per > 1 ? "L" + x + " " + yOf(mn).toFixed(1) : "");
      }
      sv("path", { d: path, class: "nmr-line", fill: "none" }, g);
      sv("line", { x1: m.l, x2: m.l + pw, y1: zero, y2: zero, class: "nmr-baseline" }, svg);
      axisBottom(svg, xs, base + 2, ticks, ax.nuc);
      const gm = sv("g", { class: "nmr-bruker-markers" }, svg);
      const hov = sv("line", { class: "nmr-hover", visibility: "hidden", y1: 14, y2: base }, svg);
      const markers = [];
      overlayDraw = () => {
        gm.replaceChildren(); markers.length = 0;
        const pred = overlayItems();
        const r1 = viewRange(ax, null);
        st.outside = pred ? pred.items.filter((it) => !(it.x.shift >= Math.min(r1[0], r1[1]) && it.x.shift <= Math.max(r1[0], r1[1]))) : [];
        paintLegend(pred);
        if (!pred) return;
        const items = pred.items.filter((it) => it.x.shift >= lo && it.x.shift <= hi).map((it) => ({ it, px: xs.toPx(it.x.shift) }));
        for (const q of items) { sv("line", { x1: q.px, x2: q.px, y1: 14, y2: base, class: "nmr-bruker-pred m-sub" }, gm); markers.push(q); }
        const kept = PL.pickLabels(items.map((q) => ({ px: q.px, h: q.it.h || 1 })), 17, Math.floor(pw / 19));
        for (const i of kept) { const q = items[i], y = 26 + 0; sv("text", { x: q.px + 4.5, y: top - 6 + 0 * y, transform: "rotate(-90 " + (q.px + 4.5) + " " + (top - 6) + ")", class: "nmr-peaklabel m-sub", text: short(q.it.x.label.replace(/ \(no data\)$/, ""), ds.nuc[0] === "1H" ? 26 : 11) }, gm); }
      };
      pointer(svg, host, { x: m.l, y: 14, w: pw, h: base - 14 }, tip, {
        hover(px) {
          const ppm = xs.toPpm(px), i = Math.round(ax.index(ppm));
          hov.setAttribute("x1", px); hov.setAttribute("x2", px); hov.setAttribute("visibility", "visible");
          if (i < 0 || i >= ax.si) return null;
          const lines = [el("div", { class: "tip-row" }, el("span", { class: "k", text: "δ " + ax.nuc }), el("span", { class: "v", text: ppm.toFixed(ax.nuc === "1H" ? 3 : 2) + " ppm" })), el("div", { class: "tip-row" }, el("span", { class: "k", text: "intensity" }), el("span", { class: "v", text: sci(ds.data[i]) }))];
          const near = markers.filter((q) => Math.abs(q.px - px) < 6).sort((a, b) => Math.abs(a.px - px) - Math.abs(b.px - px))[0];
          if (near) lines.unshift(el("div", { class: "tip-title m-sub" }, el("span", { class: "sw", "aria-hidden": "true" }), el("strong", { text: near.it.x.label.replace(/ \(no data\)$/, "") }), el("span", { class: "muted", text: " predicted " + near.it.x.shift.toFixed(2) })));
          return lines;
        },
        zoom(x0, x1) { st.zoom = { x: [xs.toPpm(x0), xs.toPpm(x1)] }; draw(); },
      });
      host.append(el("div", { class: "nmr-bruker-wrap" }, svg, tip));
      host.append(legendEl = legendRow(null));
      overlayDraw();
    }
    let legendEl = null;
    function paintLegend(pred) { if (legendEl) { const n = legendRow(pred); legendEl.replaceWith(n); legendEl = n; } }

    // ---- 2D ----------------------------------------------------------------------------------------------------------------------
    function draw2D(W) {
      const ds = st.ds, [ax, ay] = ds.dims, pad = 8, mr = 62, mb = 46, x0 = pad + 6, y0 = pad;
      const pw = Math.max(200, W - x0 - mr), ph = Math.round(Math.min(520, Math.max(320, pw * 0.62))), H = y0 + ph + mb;
      const host = ui.plot;
      const tip = el("div", { class: "nmr-tip", hidden: true, role: "tooltip" });
      const wrap = el("div", { class: "nmr-bruker-wrap", style: "height:" + H + "px" });
      const back = sv("svg", { class: "nmr-svg nmr-bruker-back", width: W, height: H, viewBox: "0 0 " + W + " " + H }), id = ++uid;
      const d = sv("defs", null, back), gr = sv("linearGradient", { id: "bbg" + id, x1: "0", y1: "0", x2: "0", y2: "1" }, d);
      sv("stop", { offset: "0", class: "nmr-stop-a" }, gr); sv("stop", { offset: "1", class: "nmr-stop-b" }, gr);
      sv("rect", { x: x0, y: y0, width: pw, height: ph, rx: 6, fill: "url(#bbg" + id + ")", class: "nmr-bg" }, back);
      const [xhi, xlo] = viewRange(ax, st.zoom && st.zoom.x), [yhi, ylo] = viewRange(ay, st.zoom && st.zoom.y);
      const xs = PL.makeScale(xhi, xlo, x0 + 4, x0 + pw - 4), ys = PL.makeScale(yhi, ylo, y0 + 4, y0 + ph - 4);
      const xt = PL.niceTicks(xlo, xhi, Math.max(4, pw / 85)), yt = PL.niceTicks(ylo, yhi, Math.max(4, ph / 48));
      grid(back, xs, ys, x0, y0, pw, ph, xt, yt);
      const dpr = window.devicePixelRatio || 1;
      const cv = el("canvas", { class: "nmr-bruker-canvas", width: Math.round(pw * dpr), height: Math.round(ph * dpr), "aria-hidden": "true" });
      cv.style.cssText = "position:absolute;left:" + x0 + "px;top:" + y0 + "px;width:" + pw + "px;height:" + ph + "px;border-radius:6px;pointer-events:none";
      paintContours(cv, dpr, { ax, ay, xs, ys, x0, y0, pw, ph, xlo, xhi, ylo, yhi });
      const svg = sv("svg", { class: "nmr-svg nmr-bruker-front", width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Experimental " + ax.nuc + "-" + ay.nuc + " spectrum" });
      svg.style.cssText = "position:absolute;left:0;top:0";
      axisBottom(svg, xs, y0 + ph + 2, xt, ax.nuc);
      const gay = sv("g", { class: "nmr-axis" }, svg), axx = x0 + pw + 2;
      sv("line", { x1: axx, x2: axx, y1: ys.px0, y2: ys.px1, class: "nmr-axis-line" }, gay);
      for (const v of yt.minor) sv("line", { x1: axx, x2: axx + 3, y1: ys.toPx(v), y2: ys.toPx(v), class: "nmr-tick-minor" }, gay);
      for (const v of yt.major) { const y = ys.toPx(v); sv("line", { x1: axx, x2: axx + 6, y1: y, y2: y, class: "nmr-tick-major" }, gay); sv("text", { x: axx + 9, y: y + 3.5, class: "nmr-ticklabel", text: PL.tickText(v, yt.decimals) }, gay); }
      axisTitle(gay, axx + 50, y0 + ph / 2, ay.nuc, true);
      const clip = "bclip" + id;
      sv("clipPath", { id: clip }, svg).appendChild(sv("rect", { x: x0, y: y0, width: pw, height: ph, rx: 6 }));
      const gm = sv("g", { "clip-path": "url(#" + clip + ")", class: "nmr-bruker-markers" }, svg);
      const hov = sv("circle", { r: 9, class: "nmr-hover-ring", visibility: "hidden" }, svg);
      const hits = [];
      overlayDraw = () => {
        gm.replaceChildren(); hits.length = 0;
        const pred = overlayItems();
        autoSign(pred);
        // predicted peaks the recorded window cannot show (e.g. 13C above the F1 range) are named in the legend
        const rx = viewRange(ax, null), ry = viewRange(ay, null), inR = (v, r) => v >= Math.min(r[0], r[1]) && v <= Math.max(r[0], r[1]);
        st.outside = pred ? pred.items.filter((it) => it.y && !(inR(it.x.shift, rx) && inR(it.y.shift, ry))) : [];
        paintLegend(pred);
        if (!pred) return;
        const labelled = [];
        for (const it of pred.items) {
          if (!it.y) continue;
          const cx = xs.toPx(it.x.shift), cy = ys.toPx(it.y.shift);
          if (cx < x0 - 8 || cx > x0 + pw + 8 || cy < y0 - 8 || cy > y0 + ph + 8) continue;
          sv("circle", { cx, cy, r: 5.5, class: "nmr-bruker-ring m-sub" }, gm);
          hits.push({ it, cx, cy }); labelled.push({ it, cx, cy });
        }
        // labels: biggest first, skipped where they would sit on a label already placed
        const placed = [];
        labelled.sort((a, b) => (b.it.h || 1) - (a.it.h || 1));
        for (const q of labelled) {
          const t = short(q.it.x.label.replace(/ \(no data\)$/, ""), 22), w = t.length * 6.6, bx = q.cx + 8, by = q.cy - 7;
          if (placed.some((p) => bx < p.x + p.w && bx + w > p.x && Math.abs(by - p.y) < 11) || bx + w > x0 + pw + 2) continue;
          placed.push({ x: bx, y: by, w });
          sv("text", { x: bx, y: by, class: "nmr-peaklabel m-sub", text: t }, gm);
        }
      };
      pointer(svg, host, { x: x0, y: y0, w: pw, h: ph }, tip, {
        box2d: true,
        hover(px, py) {
          const fx = xs.toPpm(px), fy = ys.toPpm(py), i = Math.round(ax.index(fx)), j = Math.round(ay.index(fy));
          let best = null, bd = 100;
          for (const q of hits) { const dd = (q.cx - px) ** 2 + (q.cy - py) ** 2; if (dd < bd) { bd = dd; best = q; } }
          if (best) { hov.setAttribute("cx", best.cx); hov.setAttribute("cy", best.cy); hov.setAttribute("visibility", "visible"); } else hov.setAttribute("visibility", "hidden");
          if (i < 0 || i >= ax.si || j < 0 || j >= ay.si) return null;
          const v = ds.data[j * ax.si + i];
          const lines = [
            el("div", { class: "tip-row" }, el("span", { class: "k", text: "δ " + ax.nuc }), el("span", { class: "v", text: fx.toFixed(3) + " ppm" })),
            el("div", { class: "tip-row" }, el("span", { class: "k", text: "δ " + ay.nuc }), el("span", { class: "v", text: fy.toFixed(2) + " ppm" })),
            el("div", { class: "tip-row" }, el("span", { class: "k", text: "intensity" }), el("span", { class: "v", text: sci(v) + (v < 0 ? " (negative)" : "") }))];
          if (best) lines.unshift(el("div", { class: "tip-title m-sub" }, el("span", { class: "sw", "aria-hidden": "true" }), el("strong", { text: best.it.x.label.replace(/ \(no data\)$/, "") + (best.it.y.label ? " / " + best.it.y.label.replace(/ \(no data\)$/, "") : "") }),
            el("span", { class: "muted", text: " predicted " + best.it.x.shift.toFixed(2) + " / " + best.it.y.shift.toFixed(1) })));
          return lines;
        },
        zoom(a, b, c, e) { st.zoom = { x: [xs.toPpm(a), xs.toPpm(b)], y: [ys.toPpm(c), ys.toPpm(e)] }; cache = null; draw(); },
      });
      wrap.append(back, cv, svg, tip);
      host.append(wrap, legendEl = legendRow(null));
      overlayDraw();
    }

    // Contour lines on a canvas: the visible window is cut out of the matrix and pooled to at most 2048 x 1024 cells.
    function paintContours(cv, dpr, g) {
      const ds = st.ds, { ax, ay, xs, ys, pw, ph } = g;
      const ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const r0 = Math.max(0, Math.floor(ay.index(g.yhi))), r1 = Math.min(ay.si - 1, Math.ceil(ay.index(g.ylo)));
      const c0 = Math.max(0, Math.floor(ax.index(g.xhi))), c1 = Math.min(ax.si - 1, Math.ceil(ax.index(g.xlo)));
      if (r1 <= r0 || c1 <= c0) return;
      const key = [r0, r1, c0, c1].join(",");
      if (!cache || cache.key !== key || cache.ds !== ds) {
        const n1 = r1 - r0 + 1, n2 = c1 - c0 + 1, sub = new Float32Array(n1 * n2);
        for (let r = 0; r < n1; r++) sub.set(ds.data.subarray((r0 + r) * ax.si + c0, (r0 + r) * ax.si + c0 + n2), r * n2);
        cache = { key, ds, dec: B.decimate2D(sub, n1, n2, 1024, 2048) };
      }
      const { dec } = cache, thr = curThreshold(), max = baseInfo().maxAbs;
      const levels = levelsFor(thr, max);
      const px = (fc) => xs.toPx(ax.ppm(c0 + fc * dec.f2 + (dec.f2 - 1) / 2)) - g.x0, py = (fr) => ys.toPx(ay.ppm(r0 + fr * dec.f1 + (dec.f1 - 1) / 2)) - g.y0;
      const A = px(0), Bx = px(1) - A, C = py(0), D = py(1) - C;
      const cells = activeCells(dec.data, dec.n1, dec.n2, thr, 0, dec.n1, 0, dec.n2);
      const neg = Float32Array.from(dec.data, (v) => -v);
      for (const [sign, colour] of [[1, cssVar("--atom-n")], [-1, cssVar("--atom-s")]]) {
        const data = sign > 0 ? dec.data : neg;
        ctx.strokeStyle = colour; ctx.lineWidth = 1;
        levels.forEach((L, k) => {
          const seg = contourSegments(data, dec.n1, dec.n2, L, 0, 0, 0, 0, cells);
          if (!seg.length) return;
          ctx.globalAlpha = 0.45 + 0.5 * (k / Math.max(1, levels.length - 1));
          ctx.beginPath();
          for (let i = 0; i < seg.length; i += 4) { ctx.moveTo(A + Bx * seg[i], C + D * seg[i + 1]); ctx.lineTo(A + Bx * seg[i + 2], C + D * seg[i + 3]); }
          ctx.stroke();
        });
      }
      ctx.globalAlpha = 1;
    }

    function refresh() { if (st.ds && ui) drawOverlayOnly(); }
    if (!ui) { build(); paintStatus(); }
    return { openFiles, load, refresh, dataset: () => st.ds, state: st };
  }

  const api = { create, contourSegments, activeCells, levelsFor, defaultBase, pickExperiment, hsqcSignScore };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PeptideBrukerView = api;
})(typeof self !== "undefined" ? self : this);
