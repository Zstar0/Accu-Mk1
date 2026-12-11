// The NMR panel under the drawing (browser only). Prediction runs in
// workernmr.js; this file asks for it (one structure at a time, results kept per
// structure and solvent, newest wish first), draws the plots as SVG and builds
// the tables. All text goes in through textContent. Colours come from CSS
// classes in app.css (tokens), never from here.
//
//   PeptideNmrPanel.create({ root, structures(), activeId(), select(id, atoms) }) -> { toggle, open, close, isOpen, pin, unpin, pinned, refresh, openBruker(files) }
//     structures() -> [{ id, name, key, view|null }]  (key: chemistry + labels; view: lib/view.js view)
//     select(id, atoms)  makes the structure active and selects the atoms in the drawing
(function (root) {
  const SP = root.PeptideNmrSpectra, PL = root.PeptideNmrPlot, BV = root.PeptideBrukerView;
  const SVGNS = "http://www.w3.org/2000/svg";

  const EXPS = [
    { id: "1H", name: "1H", long: "1H", kind: "1d", el: "H", ax: ["H"] },
    { id: "13C", name: "13C", long: "13C", kind: "1d", el: "C", ax: ["C"] },
    { id: "HSQC", name: "HSQC", long: "1H-13C HSQC", kind: "2d", ax: ["H", "C"] },
    { id: "HSQC15N", name: "HSQC 15N", long: "1H-15N HSQC", kind: "2d", ax: ["H", "N"] },
    { id: "COSY", name: "COSY", long: "COSY", kind: "2d", ax: ["H", "H"] },
    { id: "TOCSY", name: "TOCSY", long: "TOCSY", kind: "2d", ax: ["H", "H"] },
    { id: "HMBC", name: "HMBC", long: "HMBC", kind: "2d", ax: ["H", "C"] },
  ];
  const EXP = Object.fromEntries(EXPS.map((e) => [e.id, e]));
  const MAX_CMP = 4;
  const MULT_WORD = { s: "singlet", d: "doublet", t: "triplet", q: "quartet", quint: "quintet", sext: "sextet", sept: "septet", m: "multiplet" };
  const WORKER_TIMEOUT_MS = 60000;
  const SRC_WORD = { potenci: "POTENCI random coil", bmrb: "BMRB side-chain average", hose: "HOSE code", none: "no data" };
  const NUC_NAME = { H: "1H", C: "13C", N: "15N" };
  const FAST_NOTE = "not observed (fast exchange)";
  const SOLVENTS = ["H2O", "D2O", "CDCl3", "DMSO-d6"];
  const SOLVENT_NOTE = {
    H2O: "Water with NH visible.",
    D2O: "Exchangeable NH, OH and SH drop out in D2O.",
    CDCl3: "Backbone and side-chain shifts are tabulated for water; organic-solvent values may differ.",
    "DMSO-d6": "Backbone and side-chain shifts are tabulated for water; organic-solvent values may differ.",
  };
  const rangeText = (n) => n.range ? n.range[0].toFixed(1) + "–" + n.range[1].toFixed(1) + (n.rangeNote ? ", " + n.rangeNote : "") : "";
  // The sources dialog. Text is the README "Predicted NMR" section (test/nmr-panel-sources.test.js
  // checks that every string below is still in it).
  const SOURCES = {
    rows: [
      { use: "Backbone N, HN, HA, CA, CB, C of interior residues of standard residues (random coil, neighbour, pH and temperature corrections)",
        source: "POTENCI, Nielsen and Mulder, J Biomol NMR 2018, github.com/protein-nmr/POTENCI @ c9a6e83 (298 K, pH 7.0)", licence: "MIT" },
      { use: "Side-chain atoms of the 20 standard residues",
        source: "BMRB filtered chemical shift statistics (folded proteins), mean and sd", licence: "BMRB data are freely available (BMRB data policy)" },
      { use: "Everything else (non-standard residues, caps, linkers, lipid): HOSE-code lookup, deepest sphere found",
        source: "cheminfo-js/spectra `nmr-predictor` data @ c1a4b6e, compiled from NMRShiftDB2",
        licence: "repo MIT; NMRShiftDB2 is published under an open content licence, **exact licence not verified by the build**, check before redistributing the data" },
    ],
    notes: [
      "Priority per atom: POTENCI, then BMRB, then HOSE, then \"no data\" (shown as a dash,\nnever a default).",
      "The cheminfo `nmr-processing` predictor is CC-BY-NC-SA and is\nnot used. 15N comes from POTENCI and BMRB only; there is no HOSE table for 15N.",
      "The combined 1H-15N shift difference uses the 0.14 weight of Hobbs, Drant and\nWilliamson, J Biomol NMR 2022; no verified 13C weight exists, so 1H-13C\nexperiments list the 1H and 13C differences separately.",
      "In CDCl3 and DMSO-d6 the exchangeable H are broad singlets at the centre of the typical range\ncited in the NMR notes of H. J. Reich (organicchemistrydata.org); a group with no cited range is \"not predicted\".\nResidual solvent and water peaks are from Gottlieb, Kotlyar and Nudelman, J Org Chem 1997.",
    ],
  };
  const flat = (t) => t.replace(/\*\*/g, "").replace(/`/g, "").replace(/\s*\n\s*/g, " ");
  // half widths (ppm) of the cross-peak footprint, outermost contour
  const FOOT = { H: 0.02, C: 0.4, N: 0.5 };

  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    if (attrs) for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null) e.append(typeof c === "string" ? document.createTextNode(c) : c);
    return e;
  };
  const sv = (tag, attrs, parent) => {
    const e = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k of Object.keys(attrs)) { const v = attrs[k]; if (v == null) continue; if (k === "text") e.textContent = v; else e.setAttribute(k, v); }
    if (parent) parent.appendChild(e);
    return e;
  };
  const f = (x, d) => (x == null || !isFinite(x) ? "—" : x.toFixed(d));
  const fsd = (x) => (x == null || !isFinite(x) ? "—" : "±" + x.toFixed(x < 1 ? 2 : 1));
  const short = (t, n) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
  let uid = 0;

  function create(opts) {
    const rootEl = opts.root;
    const st = {
      open: false, pinned: null, solvent: "H2O", atomNumbers: true, exps: new Set(["1H"]), cmp: new Set(),
      zoom: {}, sel: null, // sel: Set of tokens "molId:thing"
    };
    const results = new Map(); // resultKey -> predictShifts result
    const failed = new Map();  // resultKey -> message
    const derived = new WeakMap(); // result -> { peaks2D: {kind: []}, ids: Map }
    const rankCache = new Map();
    let numSubj = null, timer = null, worker = null, job = null, seq = 0, lastSig = "", cards = [], tokenAtoms = new Map(), mols = [];
    let ui = null, bruk = null;

    // ---- prediction requests ------------------------------------------------------
    const rkey = (s) => s.key + "|" + st.solvent;
    function trimView(v) {
      return { molblock: v.molblock, peptideAtoms: v.peptideAtoms, model: { residues: v.model && v.model.residues }, chips: v.chips };
    }
    // Every label carries the number drawn beside its atom on the structure
    // ("Asn3 HA (C17)"); a non-standard residue shows as X<pos> as in the
    // one-letter sequence; the source (HOSE, BMRB...) stays in the table.
    function withAtomNumbers(res) {
      const heavy = res.heavy || (res.graph && res.graph.atoms) || [];
      for (const n of res.nuclei || []) {
        const i = n.atoms && n.atoms[0], at = heavy[i];
        if (i == null || !at) continue;
        const num = at.el + (i + 1);
        let lab = String(n.label).replace(/ \(HOSE\)/, "");
        if (n.resCode && n.resCode[0] === "?" && n.pos != null) lab = lab.replace(n.resCode + n.pos + " ", "X" + n.pos + " ");
        const nodata = / \(no data\)$/.test(lab);
        lab = lab.replace(/ \(no data\)$/, "");
        if (!lab.includes("(" + num + ")") && !lab.includes("(" + num + ",") && !new RegExp("\\(" + num + "[a-z][,)]").test(lab)) lab += " (" + num + ")";
        n.label = lab + (nodata ? " (no data)" : "");
      }
      return res;
    }
    function startWorker() {
      const w = new Worker("workernmr.js");
      w.onmessage = (ev) => {
        const m = ev.data || {};
        if (w !== worker || !job || m.id !== job.id) return;
        const j = job; job = null; clearTimeout(timer);
        if (m.error) failed.set(j.key, m.error.message); else {
          results.set(j.key, withAtomNumbers(m.result));
          failed.delete(j.key);
          trim();
        }
        pump(); refresh(true);
      };
      w.onerror = (ev) => {
        if (w !== worker) return;
        if (ev && ev.preventDefault) ev.preventDefault();
        if (job) failed.set(job.key, "The NMR worker failed: " + ((ev && ev.message) || "unknown error"));
        job = null; clearTimeout(timer); w.terminate(); worker = null;
        refresh(true);
      };
      return w;
    }
    function wanted() {
      const out = [];
      const subj = subject();
      if (subj) out.push(subj);
      for (const s of comparedStructs()) out.push(s);
      return out;
    }
    // The next missing result, subject first. One request in flight; when it
    // returns the page asks again for whatever is wanted now, so a newer wish
    // (another structure, the other solvent) always wins over an older one.
    function pump() {
      if (job || !st.open) return;
      for (const s of wanted()) {
        if (!s.view) continue;
        const k = rkey(s);
        if (results.has(k) || failed.has(k)) continue;
        if (!worker) worker = startWorker();
        job = { id: ++seq, key: k };
        clearTimeout(timer);
        const jid = job.id;
        timer = setTimeout(() => { // a stuck worker: drop it and offer Retry
          if (!job || job.id !== jid) return;
          failed.set(job.key, "The prediction took longer than " + WORKER_TIMEOUT_MS / 1000 + " s and was stopped.");
          job = null; if (worker) worker.terminate(); worker = null;
          refresh(true);
        }, WORKER_TIMEOUT_MS);
        worker.postMessage({ type: "predict", id: job.id, view: trimView(s.view), solvent: st.solvent });
        return;
      }
    }
    function trim() {
      const keep = new Set(wanted().map(rkey));
      while (results.size > 16) {
        const k = Array.from(results.keys()).find((x) => !keep.has(x));
        if (!k) break;
        results.delete(k);
      }
    }

    // ---- who is who -----------------------------------------------------------------
    const structs = () => opts.structures();
    function subject() {
      const list = structs();
      if (st.pinned && list.some((s) => s.id === st.pinned)) return list.find((s) => s.id === st.pinned);
      const a = opts.activeId();
      return list.find((s) => s.id === a) || null;
    }
    function comparedStructs() {
      const subj = subject();
      return structs().filter((s) => st.cmp.has(s.id) && (!subj || s.id !== subj.id)).slice(0, MAX_CMP);
    }

    // ---- public ---------------------------------------------------------------------
    function clearFailed() { failed.clear(); if (worker && job) { worker.terminate(); worker = null; job = null; } clearTimeout(timer); }
    function open() { st.open = true; failed.clear(); refresh(true); }
    function close() { st.open = false; refresh(true); }
    function toggle() { if (st.open) close(); else open(); return st.open; }
    function pin(id) { if (st.pinned !== id) { st.pinned = id; refresh(true); } }
    function unpin() { st.pinned = null; refresh(true); }

    function signature() {
      const subj = subject();
      return JSON.stringify([
        st.open, subj && subj.id, st.pinned, st.solvent, st.atomNumbers, Array.from(st.exps), Array.from(st.cmp),
        structs().map((s) => [s.id, s.name, s.key, !!s.view]),
        Array.from(results.keys()), Array.from(failed.keys()), !!job,
      ]);
    }

    function refresh(force) {
      rootEl.hidden = !st.open;
      if (!st.open) { lastSig = ""; return; }
      if (!ui) buildSkeleton();
      const sig = signature();
      if (sig === lastSig && !force) return;
      const molSig = JSON.stringify([subject() && subject().id, comparedStructs().map((s) => s.id), st.solvent]);
      if (ui.molSig !== molSig) { st.zoom = {}; st.sel = null; ui.molSig = molSig; }
      lastSig = sig;
      pump();
      render();
    }

    // ---- sources dialog (in the panel; Escape, the Close button or a click outside closes it) ----
    function buildSourcesDialog() {
      const close = el("button", { type: "button", class: "secondary small", text: "Close" });
      const dlg = el("dialog", { class: "nmr-sources", "aria-labelledby": "nmr-sources-title" },
        el("h3", { id: "nmr-sources-title", text: "Where the numbers come from" }),
        el("p", { class: "small muted", text: "Every value is from a pinned public source. Predicted for an unstructured peptide: estimates only." }),
        el("ul", { class: "nmr-sources-list" }, SOURCES.rows.map((r) => el("li", null,
          el("strong", { text: flat(r.use) }), el("div", { text: flat(r.source) }), el("div", { class: "muted small", text: "Licence: " + flat(r.licence) })))),
        SOURCES.notes.map((t) => el("p", { class: "small", text: flat(t) })),
        el("div", { class: "nmr-sources-actions" }, close));
      close.addEventListener("click", () => { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); });
      dlg.addEventListener("click", (e) => { if (e.target === dlg) close.click(); });
      return dlg;
    }

    // ---- skeleton ---------------------------------------------------------------------
    function buildSkeleton() {
      rootEl.replaceChildren();
      ui = {
        molSig: "",
        head: el("div", { class: "nmr-head" }),
        banner: el("p", { class: "nmr-banner" }),
        controls: el("div", { class: "nmr-controls" }),
        ranking: el("div", { class: "nmr-ranking" }),
        status: el("p", { class: "nmr-status small", role: "status" }),
        plots: el("div", { class: "nmr-plots" }),
        bruker: el("section", { class: "nmr-bruker", "aria-label": "Experimental Bruker spectrum" }),
      };
      ui.sources = buildSourcesDialog();
      const link = el("button", { type: "button", class: "nmr-link", title: "Where the numbers come from", text: "Sources" });
      link.addEventListener("click", () => { if (ui.sources.showModal) { if (!ui.sources.open) ui.sources.showModal(); } else ui.sources.setAttribute("open", ""); });
      ui.bannerNote = el("span", { class: "nmr-banner-note" });
      ui.banner.append(el("span", { class: "nmr-banner-mark", "aria-hidden": "true" }), "Predicted, unstructured peptide, estimates only. ", ui.bannerNote, link);
      rootEl.append(ui.head, ui.banner, ui.controls, ui.ranking, ui.status, ui.plots, ui.bruker, ui.sources);
      if (BV) bruk = BV.create({ root: ui.bruker, predicted: brukerPredicted });
      if (window.ResizeObserver) {
        let t = null, w0 = 0;
        new ResizeObserver(() => {
          const w = rootEl.clientWidth;
          if (!w || Math.abs(w - w0) < 2) return;
          w0 = w;
          clearTimeout(t);
          t = setTimeout(() => cards.forEach((c) => c.redraw()), 80);
        }).observe(rootEl);
      }
    }

    function render() {
      const subj = subject();
      const nid = numberedId();
      const cmps = comparedStructs();
      const ck = nid + "|" + (st.open ? cmps.map((s) => s.id).join(",") : "");
      if (ck !== numSubj) { numSubj = ck; if (opts.onNumbers) opts.onNumbers(); }
      renderHead(subj);
      renderControls(subj);
      ui.bannerNote.textContent = st.solvent === "CDCl3" || st.solvent === "DMSO-d6" ? SOLVENT_NOTE[st.solvent] + " " : "";
      mols = [];
      tokenAtoms = new Map();
      const subjRes = subj && results.get(rkey(subj));
      if (subj && subjRes) mols.push({ id: subj.id, name: subj.name, cls: "m-sub", res: subjRes, key: subj.key, role: "subject" });
      cmps.forEach((s, i) => {
        const r = results.get(rkey(s));
        if (r) mols.push({ id: s.id, name: s.name, cls: "m-" + i, res: r, key: s.key, role: "cmp" });
      });
      // status line
      const msgs = [];
      if (!subj) msgs.push("Build or select a structure to predict its NMR.");
      else if (!subj.view) msgs.push("Analysing the structure…");
      else if (failed.has(rkey(subj))) msgs.push("Could not predict " + subj.name + ": " + failed.get(rkey(subj)));
      else if (!subjRes) msgs.push("Predicting " + subj.name + (job ? "… (runs in the background; the page stays usable)" : "…"));
      for (const s of cmps) {
        if (failed.has(rkey(s))) msgs.push("Could not predict " + s.name + ": " + failed.get(rkey(s)));
        else if (s.view && !results.has(rkey(s))) msgs.push("Predicting " + s.name + "…");
      }
      if (subjRes && subjRes.warnings && subjRes.warnings.length) msgs.push(...subjRes.warnings.slice(0, 3));
      const retry = el("button", { type: "button", class: "secondary small", text: "Retry", title: "Predict again" });
      retry.addEventListener("click", () => { clearFailed(); refresh(true); });
      const anyFailed = (subj && failed.has(rkey(subj))) || cmps.some((s) => failed.has(rkey(s)));
      ui.status.replaceChildren(...msgs.map((m, i) => el("span", { class: "nmr-msg", text: m })), ...(anyFailed ? [retry] : []));
      ui.status.hidden = !msgs.length;

      renderRanking(subj, subjRes);
      renderPlots(subjRes);
      if (bruk) bruk.refresh();
    }

    // Predicted peaks of the subject for the experimental spectrum: 2D cross peaks, or the 1H / 13C shifts.
    function brukerPredicted(kind) {
      const subj = subject(), res = subj && results.get(rkey(subj));
      if (!res) return null;
      if (kind === "HSQC" || kind === "HMBC") return { name: subj.name, items: peaks2(res, kind).map((p) => ({ x: p.x, y: p.y, h: p.h })) };
      if (kind === "1H" || kind === "13C") {
        const sp = SP.spectrum1D(res.nuclei, kind === "1H" ? "H" : "C");
        const list = kind === "1H" ? sp.merged : sp.peaks;
        return { name: subj.name, items: list.filter((p) => p.shift != null).map((p) => ({ x: { shift: p.shift, label: p.label }, y: null, h: p.nH || 1 })) };
      }
      return null;
    }
    function openBruker(files) { open(); if (!ui) buildSkeleton(); if (bruk) bruk.openFiles(files); }

    function renderHead(subj) {
      const pinned = st.pinned && structs().some((s) => s.id === st.pinned);
      const pinBtn = pinned
        ? el("button", { type: "button", class: "secondary small", title: "Let the subject follow the structure you click again", text: "Unpin" })
        : el("button", { type: "button", class: "secondary small", title: "Keep this structure as the subject while you click others (also Ctrl+C on a selected structure)", text: "Pin", disabled: subj ? null : true });
      pinBtn.addEventListener("click", () => { if (pinned) unpin(); else if (subj) pin(subj.id); });
      const sel = el("select", { class: "small nmr-solvent", "aria-label": "Solvent", title: SOLVENT_NOTE[st.solvent] },
        ...SOLVENTS.map((v) => { const o = el("option", { value: v, text: v }); if (v === st.solvent) o.selected = true; return o; }));
      sel.addEventListener("change", () => { if (st.solvent !== sel.value) { st.solvent = sel.value; failed.clear(); refresh(true); } });
      const solv = el("label", { class: "nmr-tick", title: "Solvent" }, el("span", { class: "muted small", text: "Solvent" }), sel);
      const num = el("input", { type: "checkbox", "data-k": "atomnum" });
      num.checked = st.atomNumbers;
      num.addEventListener("change", () => { st.atomNumbers = num.checked; if (opts.onNumbers) opts.onNumbers(); });
      const numLab = el("label", { class: "nmr-tick", title: "Number the atoms in the drawing with the numbers used in the labels" }, num, el("span", { text: "Atom numbers" }));
      const close = el("button", { type: "button", class: "secondary small", text: "Hide", title: "Hide the NMR panel" });
      close.addEventListener("click", () => opts.onHide && opts.onHide());
      ui.head.replaceChildren(
        el("h2", { class: "nmr-title", text: "Predicted NMR" }),
        el("span", { class: "nmr-subject" },
          el("span", { class: "sw m-sub", "aria-hidden": "true" }),
          el("span", { class: "nmr-subject-name", text: subj ? subj.name : "no structure", title: subj ? subj.name : "" }),
          el("span", { class: "muted small", text: pinned ? "pinned" : "follows the clicked structure" }),
          pinBtn),
        el("span", { class: "nmr-head-end" }, numLab, solv, el("span", { class: "muted small", text: "600 MHz, J = 7 Hz" }), close));
    }

    function renderControls(subj) {
      const act = document.activeElement;
      const focusId = act && rootEl.contains(act) ? act.getAttribute("data-k") : null;
      const expBox = el("fieldset", { class: "nmr-group" }, el("legend", { text: "Experiments" }),
        ...EXPS.map((e) => {
          const cb = el("input", { type: "checkbox", "data-k": "e:" + e.id });
          cb.checked = st.exps.has(e.id);
          cb.addEventListener("change", () => { if (cb.checked) st.exps.add(e.id); else st.exps.delete(e.id); refresh(true); });
          return el("label", { class: "nmr-tick", title: e.long }, cb, el("span", { text: e.name }));
        }));
      const others = structs().filter((s) => !subj || s.id !== subj.id);
      let cmpBox;
      if (!others.length) {
        cmpBox = el("fieldset", { class: "nmr-group" }, el("legend", { text: "Compare with" }),
          el("span", { class: "muted small", text: "Add another structure to the page to compare spectra." }));
      } else {
        let n = 0;
        const order = comparedStructs().map((s) => s.id);
        cmpBox = el("fieldset", { class: "nmr-group" }, el("legend", { text: "Compare with" }),
          ...others.map((s) => {
            const on = st.cmp.has(s.id);
            const idx = order.indexOf(s.id);
            const cb = el("input", { type: "checkbox", "data-k": "c:" + s.id });
            cb.checked = on;
            if (!on && st.cmp.size >= MAX_CMP) cb.disabled = true;
            cb.addEventListener("change", () => { if (cb.checked) st.cmp.add(s.id); else st.cmp.delete(s.id); refresh(true); });
            n++;
            return el("label", { class: "nmr-tick cmp", title: s.name }, cb,
              el("span", { class: "sw " + (on && idx >= 0 ? "m-" + idx : "m-off"), "aria-hidden": "true" }),
              el("span", { class: "nmr-cmp-name", text: s.name }));
          }));
      }
      ui.controls.replaceChildren(expBox, cmpBox);
      if (focusId) { const t = ui.controls.querySelector('[data-k="' + focusId + '"]'); if (t) t.focus({ preventScroll: true }); }
    }

    // ---- derived data -----------------------------------------------------------------
    function dataOf(res) {
      let d = derived.get(res);
      if (!d) {
        d = { p2: {}, byId: new Map(res.nuclei.map((n) => [n.id, n])) };
        derived.set(res, d);
      }
      return d;
    }
    const peaks2 = (res, kind) => { const d = dataOf(res); return d.p2[kind] || (d.p2[kind] = SP.peaks2D(res.nuclei, res.graph, kind)); };
    const tok = (molId, thing) => molId + ":" + thing;

    // ---- ranking: which experiment tells them apart -----------------------------------
    function renderRanking(subj, subjRes) {
      const cmps = comparedStructs().filter((s) => results.has(rkey(s)));
      if (!subjRes || !cmps.length) { ui.ranking.replaceChildren(); ui.ranking.hidden = true; return; }
      ui.ranking.hidden = false;
      const blocks = cmps.map((s, i) => {
        const k = rkey(subj) + "~" + rkey(s);
        const box = el("div", { class: "nmr-rank m-" + i });
        const rank = rankCache.get(k);
        box.append(el("p", { class: "nmr-rank-title" },
          el("span", { class: "sw", "aria-hidden": "true" }), el("strong", { text: s.name }), " vs ", el("strong", { text: subj.name })));
        if (!rank) {
          box.append(el("p", { class: "muted small", text: "Which experiment tells them apart…" }));
          setTimeout(() => {
            if (rankCache.has(k)) return;
            try { rankCache.set(k, SP.experimentRanking(subjRes, results.get(rkey(s)))); } catch (e) { rankCache.set(k, []); }
            while (rankCache.size > 24) rankCache.delete(rankCache.keys().next().value);
            if (st.open) renderRanking(subject(), results.get(rkey(subject())));
          }, 30);
          return box;
        }
        const best = rank[0];
        box.append(el("p", { class: "nmr-rank-best small", text: best && best.distinguishing ? "Tells them apart best: " + EXP[best.experiment].long + " (" + best.distinguishing + " of " + best.total + " peaks differ)." : "No experiment tells them apart: every predicted peak matches." }));
        const order = EXPS.map((e) => e.id);
        const list = el("div", { class: "nmr-rank-list" });
        for (const r of rank.slice().sort((a, b) => order.indexOf(a.experiment) - order.indexOf(b.experiment))) {
          const frac = r.total ? r.distinguishing / r.total : 0;
          const row = el("button", { type: "button", class: "nmr-rank-row" + (st.exps.has(r.experiment) ? " on" : "") + (best && r.experiment === best.experiment && r.distinguishing ? " best" : ""),
            title: "Show " + EXP[r.experiment].long + " (" + r.shifted + " shifted, " + r.onlyA + " only in " + subj.name + ", " + r.onlyB + " only in " + s.name + ")" },
            el("span", { class: "nr-name", text: EXP[r.experiment].name }),
            el("span", { class: "nr-track" }, el("span", { class: "nr-fill", style: "width:" + (frac * 100).toFixed(1) + "%" })),
            el("span", { class: "nr-num", text: r.distinguishing + " / " + r.total }));
          row.addEventListener("click", () => { if (st.exps.has(r.experiment)) st.exps.delete(r.experiment); else st.exps.add(r.experiment); refresh(true); });
          list.append(row);
        }
        box.append(list);
        return box;
      });
      ui.ranking.replaceChildren(el("p", { class: "nmr-rank-head muted small", text: "Peaks that differ, per experiment (click one to show it)" }), el("div", { class: "nmr-rank-grid" }, ...blocks));
    }

    // ---- plots --------------------------------------------------------------------------
    function renderPlots(subjRes) {
      cards = [];
      const exps = EXPS.filter((e) => st.exps.has(e.id));
      if (!exps.length) { ui.plots.replaceChildren(el("p", { class: "muted small nmr-empty", text: "Tick an experiment above to draw its spectrum." })); return; }
      if (!subjRes) { ui.plots.replaceChildren(); return; }
      const kids = exps.map((e) => buildCard(e));
      ui.plots.replaceChildren(...kids.map((k) => k.node));
      kids.forEach((k) => k.redraw());
      cards = kids;
      applySel();
    }

    function buildCard(exp) {
      const node = el("section", { class: "nmr-exp", "data-exp": exp.id });
      const legend = el("span", { class: "nmr-legend" },
        ...mols.map((m) => el("span", { class: "nmr-leg " + m.cls }, el("span", { class: "sw", "aria-hidden": "true" }), el("span", { text: m.name }))));
      if (mols.length > 1) legend.append(el("span", { class: "nmr-leg ring", title: "A peak that differs from the subject (shifted, or absent in the other structure)" }, el("span", { class: "sw ringsw", "aria-hidden": "true" }), el("span", { text: "differs" })));
      const reset = el("button", { type: "button", class: "link small nmr-reset", text: "Reset zoom", hidden: true });
      reset.addEventListener("click", () => { delete st.zoom[exp.id]; card.redraw(); });
      node.append(el("header", { class: "nmr-exp-head" }, el("h3", { text: exp.long }), legend, el("span", { class: "nmr-hint muted small", text: "drag to zoom, double-click to reset" }), reset));
      const host = el("div", { class: "nmr-plot" });
      const tip = el("div", { class: "nmr-tip", hidden: true, role: "tooltip" });
      host.append(tip);
      const tables = el("div", { class: "nmr-tables" });
      node.append(host, tables);
      const card = { node, exp, redraw() {
        reset.hidden = !st.zoom[exp.id];
        const W = Math.max(320, Math.floor(host.clientWidth || node.clientWidth || 800));
        const old = host.querySelector("svg");
        const svg = exp.kind === "1d" ? draw1D(exp, W, host, tip) : draw2D(exp, W, host, tip);
        if (old) old.remove();
        host.insertBefore(svg, tip);
        tables.replaceChildren(...(exp.kind === "1d" ? tables1D(exp) : tables2D(exp)));
        applySel();
      } };
      return card;
    }

    // -- shared svg pieces --
    function defs(svg, id) {
      const d = sv("defs", null, svg);
      const g = sv("linearGradient", { id: "nbg" + id, x1: "0", y1: "0", x2: "0", y2: "1" }, d);
      sv("stop", { offset: "0", class: "nmr-stop-a" }, g); sv("stop", { offset: "1", class: "nmr-stop-b" }, g);
      const r = sv("radialGradient", { id: "nglow" + id, cx: "0.5", cy: "0", r: "0.9" }, d);
      sv("stop", { offset: "0", class: "nmr-stop-glow", "stop-opacity": "0.07" }, r); sv("stop", { offset: "1", class: "nmr-stop-glow", "stop-opacity": "0" }, r);
      return d;
    }
    function plotBack(svg, id, x, y, w, h) {
      sv("rect", { x, y, width: w, height: h, rx: 6, fill: "url(#nbg" + id + ")", class: "nmr-bg" }, svg);
      sv("rect", { x, y, width: w, height: h, rx: 6, fill: "url(#nglow" + id + ")" }, svg);
    }
    function axisX(svg, xs, y, ticks, title, nuc, up) {
      const g = sv("g", { class: "nmr-axis" }, svg);
      sv("line", { x1: xs.px0, x2: xs.px1, y1: y, y2: y, class: "nmr-axis-line" }, g);
      for (const v of ticks.minor) sv("line", { x1: xs.toPx(v), x2: xs.toPx(v), y1: y, y2: y + 3, class: "nmr-tick-minor" }, g);
      for (const v of ticks.major) {
        const x = xs.toPx(v);
        sv("line", { x1: x, x2: x, y1: y, y2: y + 6, class: "nmr-tick-major" }, g);
        sv("text", { x, y: y + 19, "text-anchor": "middle", class: "nmr-ticklabel", text: PL.tickText(v, ticks.decimals) }, g);
      }
      axisTitle(g, (xs.px0 + xs.px1) / 2, y + 36, nuc);
    }
    function axisTitle(g, x, y, nuc, rotate) {
      const t = sv("text", { x, y, "text-anchor": "middle", class: "nmr-axis-title" }, g);
      if (rotate) t.setAttribute("transform", "rotate(90 " + x + " " + y + ")");
      const num = nuc.replace(/[A-Z]/g, ""), sym = nuc.replace(/\d/g, "");
      t.appendChild(document.createTextNode("δ "));
      const sup = sv("tspan", { class: "nmr-sup", "baseline-shift": "super", text: num }, t);
      sup.setAttribute("dy", "-3"); // raise
      const rest = sv("tspan", { text: sym + " (ppm)" }, t);
      rest.setAttribute("dy", "3");
    }
    function gridX(svg, xs, y0, y1, ticks) {
      const g = sv("g", { class: "nmr-grid" }, svg);
      for (const v of ticks.minor) sv("line", { x1: xs.toPx(v), x2: xs.toPx(v), y1: y0, y2: y1, class: "minor" }, g);
      for (const v of ticks.major) sv("line", { x1: xs.toPx(v), x2: xs.toPx(v), y1: y0, y2: y1, class: "major" }, g);
    }
    function tipShow(tip, host, lines, mx, my) {
      tip.replaceChildren(...lines);
      tip.hidden = false;
      const hw = host.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
      let x = mx + 14, y = my - th - 10;
      if (x + tw > hw - 4) x = mx - tw - 14;
      if (y < 2) y = my + 18;
      tip.style.left = Math.max(2, x) + "px"; tip.style.top = y + "px";
    }
    function tipLines(m, n, extra) {
      const lines = [el("div", { class: "tip-title " + m.cls }, el("span", { class: "sw", "aria-hidden": "true" }), el("strong", { text: n.label.replace(/ \(no data\)$/, "") }), el("span", { class: "muted", text: " " + m.name }))];
      lines.push(el("div", { class: "tip-row" }, el("span", { class: "k", text: "δ " + NUC_NAME[n.el] }), el("span", { class: "v", text: f(n.shift, n.el === "H" ? 3 : 2) + " ppm" + (n.sd != null ? " " + fsd(n.sd) : "") })));
      lines.push(el("div", { class: "tip-row" }, el("span", { class: "k", text: "source" }), el("span", { class: "v", text: (SRC_WORD[n.source] || n.source) + (n.source === "hose" && n.sphere != null ? ", sphere " + n.sphere : "") + (n.lowConfidence ? ", low confidence" : "") })));
      if (extra) lines.push(...extra);
      return lines;
    }

    // Pointer handling shared by 1D and 2D: drag a box to zoom, double-click to
    // reset, click a peak, hover a peak.
    function interact(svg, host, tip, area, o) {
      const ov = sv("rect", { x: area.x, y: area.y, width: area.w, height: area.h, class: "nmr-overlay" }, svg);
      const rub = sv("rect", { class: "nmr-rubber", visibility: "hidden" }, svg);
      let start = null, drag = false;
      const pos = (ev) => { const r = svg.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
      ov.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        start = pos(ev); drag = false;
        ov.setPointerCapture(ev.pointerId);
        tip.hidden = true;
      });
      ov.addEventListener("pointermove", (ev) => {
        const p = pos(ev);
        if (start) {
          if (!drag && (Math.abs(p[0] - start[0]) > 5 || (o.box2d && Math.abs(p[1] - start[1]) > 5))) drag = true;
          if (drag) {
            const x0 = Math.max(area.x, Math.min(start[0], p[0])), x1 = Math.min(area.x + area.w, Math.max(start[0], p[0]));
            const y0 = o.box2d ? Math.max(area.y, Math.min(start[1], p[1])) : area.y, y1 = o.box2d ? Math.min(area.y + area.h, Math.max(start[1], p[1])) : area.y + area.h;
            rub.setAttribute("x", x0); rub.setAttribute("y", y0); rub.setAttribute("width", Math.max(0, x1 - x0)); rub.setAttribute("height", Math.max(0, y1 - y0));
            rub.setAttribute("visibility", "visible");
          }
          return;
        }
        const hit = o.hit(p[0], p[1]);
        o.hover(hit);
        if (hit) { tipShow(tip, host, hit.tip(), p[0], p[1]); ov.style.cursor = "pointer"; } else { tip.hidden = true; ov.style.cursor = ""; }
      });
      const end = (ev) => {
        if (!start) return;
        const p = pos(ev), s = start; start = null;
        rub.setAttribute("visibility", "hidden");
        if (drag) {
          drag = false;
          const x0 = Math.max(area.x, Math.min(s[0], p[0])), x1 = Math.min(area.x + area.w, Math.max(s[0], p[0]));
          const y0 = Math.max(area.y, Math.min(s[1], p[1])), y1 = Math.min(area.y + area.h, Math.max(s[1], p[1]));
          if (x1 - x0 > 6 && (!o.box2d || y1 - y0 > 6)) o.zoom(x0, x1, y0, y1);
          return;
        }
        const hit = o.hit(p[0], p[1]);
        if (hit) o.click(hit, ev);
      };
      ov.addEventListener("pointerup", end);
      ov.addEventListener("pointercancel", () => { start = null; drag = false; rub.setAttribute("visibility", "hidden"); });
      ov.addEventListener("pointerleave", () => { tip.hidden = true; o.hover(null); });
      ov.addEventListener("dblclick", () => o.reset());
    }

    // ---- 1D -----------------------------------------------------------------------------
    function draw1D(exp, W, host, tip) {
      const elm = exp.el;
      const id = ++uid;
      const H = elm === "H" ? 366 : 300, m = { l: 18, r: 18, t: elm === "H" ? 128 : 62, b: 50 };
      const pw = W - m.l - m.r, ph = H - m.t - m.b;
      const svg = sv("svg", { class: "nmr-svg", width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": exp.long + " predicted spectrum" });
      defs(svg, id);
      sv("rect", { x: 0, y: 0, width: W, height: H, fill: "none" }, svg);
      plotBack(svg, id, m.l, 14, pw, H - 14 - m.b + 2);

      // window
      const shifts = [];
      for (const mo of mols) for (const n of mo.res.nuclei) if (n.el === elm && n.shift != null) shifts.push(n.shift);
      if (!shifts.length) {
        sv("text", { x: W / 2, y: H / 2, "text-anchor": "middle", class: "nmr-none", text: "No " + NUC_NAME[elm] + " peaks predicted for this structure." }, svg);
        return svg;
      }
      const subjMol = mols.find((x) => x.role === "subject") || mols[0];
      const markers = elm === "H" && subjMol && subjMol.res.markers ? subjMol.res.markers : [];
      let [lo, hi] = PL.paddedRange(shifts.concat(markers.map((k) => k.shift)), elm === "H" ? 0.3 : 6, elm === "H" ? 1 : 20);
      const gran = elm === "H" ? 0.5 : 10;
      lo = Math.floor(lo / gran) * gran; hi = Math.ceil(hi / gran) * gran;
      const z = st.zoom[exp.id];
      if (z) { hi = z.x[0]; lo = z.x[1]; }
      const xs = PL.makeScale(hi, lo, m.l + 6, m.l + pw - 6);
      const ticks = PL.niceTicks(lo, hi, Math.max(4, pw / 80));
      const base = H - m.b;
      gridX(svg, xs, 14, base, ticks);
      // horizontal guides
      const gh = sv("g", { class: "nmr-grid" }, svg);
      for (let k = 1; k <= 4; k++) sv("line", { x1: m.l, x2: m.l + pw, y1: base - (k * (base - m.t)) / 4.4, y2: base - (k * (base - m.t)) / 4.4, class: "minor" }, gh);

      // traces
      const step = PL.windowStep(elm, lo, hi);
      const rng = [lo - 3 * step, hi + 3 * step];
      const traces = mols.map((mo) => {
        const r = SP.spectrum1D(mo.res.nuclei, elm, { range: rng, step });
        const dec = PL.decimate(r.trace.x, r.trace.y, lo, hi, Math.ceil(pw));
        return { mo, r, dec };
      });
      let ymax = 0;
      for (const t of traces) ymax = Math.max(ymax, t.dec.ymax);
      ymax = ymax || 1;
      const top = base - (base - m.t) * 0.94;
      const yOf = (v) => base - (v / ymax) * (base - top);
      const clipId = "nclip" + id;
      sv("clipPath", { id: clipId }, svg.querySelector("defs")).appendChild(sv("rect", { x: m.l, y: 0, width: pw, height: H }));
      const gt = sv("g", { "clip-path": "url(#" + clipId + ")" }, svg);
      // subject first (its area fill), compared lines on top so identical peaks still show both
      const draw = traces.slice().sort((a, b) => (b.mo.role === "subject" ? 1 : 0) - (a.mo.role === "subject" ? 1 : 0));
      for (const t of draw) {
        const pts = t.dec.pts;
        if (!pts.length) continue;
        let d = "";
        pts.forEach((p, i) => { d += (i ? "L" : "M") + xs.toPx(p[0]).toFixed(1) + " " + yOf(p[1]).toFixed(1); });
        const wrap = sv("g", { class: t.mo.cls + " nmr-trace" + (t.mo.role === "subject" ? " subj" : "") }, gt);
        sv("path", { d: d + "L" + xs.toPx(pts[pts.length - 1][0]).toFixed(1) + " " + base + "L" + xs.toPx(pts[0][0]).toFixed(1) + " " + base + "Z", class: "nmr-area" }, wrap);
        sv("path", { d, class: "nmr-line" }, wrap);
      }
      sv("line", { x1: m.l, x2: m.l + pw, y1: base, y2: base, class: "nmr-baseline" }, svg);

      // peaks of every molecule: heights from the trace, distinguishing marks
      const diffIds = new Map(); // molId -> Set(nucleusId)
      const subj = mols.find((x) => x.role === "subject");
      for (const t of traces) diffIds.set(t.mo.id, new Set());
      for (const c of mols) {
        if (c.role !== "cmp" || !subj) continue;
        const d = diff1D(subj, c, elm);
        d.subIds.forEach((x) => diffIds.get(subj.id).add(x));
        d.cmpIds.forEach((x) => diffIds.get(c.id).add(x));
      }
      const peaksAll = [];
      for (const t of traces) {
        const x = t.r.trace.x, y = t.r.trace.y, s0 = x[0], dx = x.length > 1 ? x[1] - x[0] : 1;
        const nd = dataOf(t.mo.res).byId;
        for (const p of t.r.merged) {
          if (p.shift < lo || p.shift > hi) continue;
          const half = (p.nVic * 7) / 2 / 600 + 0.003;
          const i0 = Math.max(0, Math.floor((p.shift - half - s0) / dx)), i1 = Math.min(y.length - 1, Math.ceil((p.shift + half - s0) / dx));
          let hmax = 0;
          for (let i = i0; i <= i1; i++) if (y[i] > hmax) hmax = y[i];
          const nucs = p.nucleusIds.map((id) => nd.get(id));
          const tokens = p.nucleusIds.map((id) => tok(t.mo.id, id));
          nucs.forEach((n, i) => tokenAtoms.set(tokens[i], { molId: t.mo.id, atoms: n.atoms }));
          // a merged peak shows as one pseudo-nucleus: the label and mean shift of the group, the data of the first
          const nuc = p.count > 1 ? Object.assign({}, nucs[0], { label: p.label, shift: p.shift }) : nucs[0];
          peaksAll.push({ mo: t.mo, p, nuc, nucs, px: xs.toPx(p.shift), ytop: yOf(hmax), h: hmax, tokens, token: tokens.join(" "), diff: p.nucleusIds.some((id) => diffIds.get(t.mo.id).has(id)) });
        }
      }
      // hit lines (carry the selection state), glow bands, rings
      const gp = sv("g", { class: "nmr-peaks" }, svg);
      for (const q of peaksAll) {
        const wrap = sv("g", { class: q.mo.cls + " pk", "data-n": q.token }, gp);
        sv("line", { x1: q.px, x2: q.px, y1: q.ytop, y2: base, class: "pk-line" }, wrap);
        if (q.diff) {
          sv("rect", { x: q.px - 3.5, y: q.ytop, width: 7, height: Math.max(0, base - q.ytop), class: "pk-glow", rx: 3 }, wrap);
          sv("circle", { cx: q.px, cy: q.ytop - 7, r: 3.6, class: "pk-ring" }, wrap);
        }
      }
      // labels over the tallest subject peaks, spaced out; the rest on hover
      const subjPeaks = peaksAll.filter((q) => q.mo.role === "subject");
      // one label per (merged) peak, the biggest first; a label that collides with a bigger one is dropped and
      // counted as "+n" on the nearest label that was kept
      const kept = PL.pickLabels(subjPeaks.map((q) => ({ px: q.px, h: q.h })), 17, Math.floor(pw / 19));
      const hidden = new Map(kept.map((i) => [i, 0]));
      subjPeaks.forEach((q, i) => {
        if (hidden.has(i)) return;
        let bi = kept[0];
        for (const k of kept) if (Math.abs(subjPeaks[k].px - q.px) < Math.abs(subjPeaks[bi].px - q.px)) bi = k;
        if (bi != null) hidden.set(bi, hidden.get(bi) + 1);
      });
      const gl = sv("g", { class: "nmr-labels" }, svg);
      const maxCh = elm === "H" ? 26 : 11;
      for (const i of kept) {
        const q = subjPeaks[i];
        const y = q.ytop - (q.diff ? 15 : 7);
        const extra = hidden.get(i) ? " +" + hidden.get(i) : "";
        sv("text", { x: q.px + 4.5, y, transform: "rotate(-90 " + (q.px + 4.5) + " " + y + ")", class: "nmr-peaklabel", text: short(q.nuc.label.replace(/ \(no data\)$/, ""), maxCh - extra.length) + extra }, gl);
      }
      // residual solvent and water peaks (Gottlieb 1997): grey dashed, labelled, not in the integrals
      const gm = sv("g", { class: "nmr-markers" }, svg);
      for (const k of markers) {
        if (k.shift < lo || k.shift > hi) continue;
        const px = xs.toPx(k.shift);
        sv("line", { x1: px, x2: px, y1: 14, y2: base, class: "nmr-marker" }, gm);
        sv("text", { x: px + 3, y: 25, class: "nmr-markerlabel", text: k.label + " " + k.shift.toFixed(2) }, gm);
      }
      const hov = sv("line", { class: "nmr-hover", visibility: "hidden", y1: 14, y2: base }, svg);
      axisX(svg, xs, base + 2, ticks, "", NUC_NAME[elm]);

      interact(svg, host, tip, { x: m.l, y: 14, w: pw, h: H - 14 - m.b }, {
        hit(px, py) {
          let best = null, bd = 7;
          for (const q of peaksAll) {
            const d = Math.abs(q.px - px);
            if (d < bd || (d === bd && best && q.h > best.h)) { bd = d; best = q; }
          }
          if (!best) return null;
          return { q: best, tip: () => tipLines(best.mo, best.nuc, [
            el("div", { class: "tip-row" }, el("span", { class: "k", text: "multiplet" }), el("span", { class: "v", text: (best.p.broad ? "broad singlet" : MULT_WORD[best.p.mult] || best.p.mult) + (elm === "H" ? ", " + best.p.nH + " H" : (best.nuc.nH ? ", " + best.nuc.nH + " H attached" : "")) })),
            ...(best.nuc.range ? [el("div", { class: "tip-row" }, el("span", { class: "k", text: "typical range" }), el("span", { class: "v", text: rangeText(best.nuc) }))] : []),
          ]) };
        },
        hover(hit) { if (hit) { hov.setAttribute("x1", hit.q.px); hov.setAttribute("x2", hit.q.px); hov.setAttribute("visibility", "visible"); } else hov.setAttribute("visibility", "hidden"); },
        click(hit) { selectTokens(hit.q.tokens); },
        zoom(x0, x1) { st.zoom[exp.id] = { x: [xs.toPpm(x0), xs.toPpm(x1)] }; redrawCard(exp.id); },
        reset() { delete st.zoom[exp.id]; redrawCard(exp.id); },
      });
      return svg;
    }

    function diff1D(a, b, elm) {
      const keys = SP.keyNuclei(a.res.nuclei, b.res.nuclei);
      const inv = (m) => { const r = new Map(); m.forEach((k, id) => { if (!r.has(k)) r.set(k, []); r.get(k).push(id); }); return r; };
      const ia = inv(keys.a), ib = inv(keys.b);
      const rows = SP.compareNuclei(a.res.nuclei, b.res.nuclei).filter((r) => r.el === elm);
      const subIds = new Set(), cmpIds = new Set();
      for (const r of rows) {
        if (r.status === "same") continue;
        if (r.status !== "onlyB") for (const id of ia.get(r.key)) subIds.add(id);
        if (r.status !== "onlyA") for (const id of ib.get(r.key)) cmpIds.add(id);
      }
      return { rows, subIds, cmpIds, ia, ib };
    }

    // ---- 2D -----------------------------------------------------------------------------
    function key2D(p, km, homo) {
      const kx = km.get(p.x.nucleusId), ky = km.get(p.y.nucleusId);
      return homo && kx > ky ? ky + "||" + kx : kx + "||" + ky;
    }
    function diff2D(a, b, exp) {
      const keys = SP.keyNuclei(a.res.nuclei, b.res.nuclei);
      const homo = exp.ax[0] === exp.ax[1];
      const pa = peaks2(a.res, exp.id), pb = peaks2(b.res, exp.id);
      const mk = (peaks, km) => { const m = new Map(); peaks.forEach((p, i) => { const k = key2D(p, km, homo); if (!m.has(k)) m.set(k, i); }); return m; };
      const ma = mk(pa, keys.a), mb = mk(pb, keys.b);
      const rows = SP.compare2D(pa, pb, exp.id, { nucleiA: a.res.nuclei, nucleiB: b.res.nuclei });
      const subIdx = new Set(), cmpIdx = new Set();
      for (const r of rows) {
        if (r.status === "same") continue;
        if (r.status !== "onlyB" && ma.has(r.key)) subIdx.add(ma.get(r.key));
        if (r.status !== "onlyA" && mb.has(r.key)) cmpIdx.add(mb.get(r.key));
      }
      return { rows, subIdx, cmpIdx, ma, mb };
    }

    function draw2D(exp, W, host, tip) {
      const id = ++uid;
      const [axN, ayN] = exp.ax;
      const homo = axN === ayN;
      const projW = 58, projH = 54, gap = 6, mr = 62, mb = 46, pad = 8;
      const x0 = pad + projW + gap, y0 = pad + projH + gap;
      const pw = Math.max(200, W - x0 - mr);
      const ph = Math.round(Math.min(460, Math.max(300, pw * 0.62)));
      const H = y0 + ph + mb;
      const svg = sv("svg", { class: "nmr-svg", width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": exp.long + " predicted spectrum" });
      defs(svg, id);
      plotBack(svg, id, x0, y0, pw, ph);

      const pk = mols.map((mo) => ({ mo, peaks: peaks2(mo.res, exp.id) }));
      const xsv = [], ysv = [];
      for (const t of pk) for (const p of t.peaks) { xsv.push(p.x.shift); ysv.push(p.y.shift); }
      if (!xsv.length) {
        sv("text", { x: x0 + pw / 2, y: y0 + ph / 2, "text-anchor": "middle", class: "nmr-none", text: "No " + exp.long + " cross peaks for this structure" + (st.solvent === "D2O" && /N/.test(axN + ayN) ? " in D2O (N-H exchanges)." : ".") }, svg);
        return svg;
      }
      const padOf = (n) => (n === "H" ? 0.3 : n === "C" ? 8 : 6);
      let xr = PL.paddedRange(xsv, padOf(axN), axN === "H" ? 0.8 : 20);
      let yr = PL.paddedRange(ysv, padOf(ayN), ayN === "H" ? 0.8 : 20);
      if (homo) { const u = [Math.min(xr[0], yr[0]), Math.max(xr[1], yr[1])]; xr = u; yr = u; }
      const rnd = (r, n) => { const g = n === "H" ? 0.5 : 10; return [Math.floor(r[0] / g) * g, Math.ceil(r[1] / g) * g]; };
      xr = rnd(xr, axN); yr = rnd(yr, ayN);
      const z = st.zoom[exp.id];
      let xhi = xr[1], xlo = xr[0], yhi = yr[1], ylo = yr[0];
      if (z) { xhi = z.x[0]; xlo = z.x[1]; yhi = z.y[0]; ylo = z.y[1]; }
      const xs = PL.makeScale(xhi, xlo, x0 + 4, x0 + pw - 4);
      const ys = PL.makeScale(yhi, ylo, y0 + 4, y0 + ph - 4);
      const xt = PL.niceTicks(xlo, xhi, Math.max(4, pw / 85)), yt = PL.niceTicks(ylo, yhi, Math.max(4, ph / 48));
      // grid
      gridX(svg, xs, y0, y0 + ph, xt);
      const gy = sv("g", { class: "nmr-grid" }, svg);
      for (const v of yt.minor) sv("line", { x1: x0, x2: x0 + pw, y1: ys.toPx(v), y2: ys.toPx(v), class: "minor" }, gy);
      for (const v of yt.major) sv("line", { x1: x0, x2: x0 + pw, y1: ys.toPx(v), y2: ys.toPx(v), class: "major" }, gy);
      const clipId = "nclip" + id;
      sv("clipPath", { id: clipId }, svg.querySelector("defs")).appendChild(sv("rect", { x: x0, y: y0, width: pw, height: ph, rx: 6 }));
      const gc = sv("g", { "clip-path": "url(#" + clipId + ")" }, svg);
      if (homo) {
        const a = Math.max(xlo, ylo), b = Math.min(xhi, yhi);
        if (b > a) sv("line", { x1: xs.toPx(b), y1: ys.toPx(b), x2: xs.toPx(a), y2: ys.toPx(a), class: "nmr-diagonal" }, gc);
      }

      // differences
      const subj = mols.find((x) => x.role === "subject");
      const diffIdx = new Map(pk.map((t) => [t.mo.id, new Set()]));
      for (const c of mols) {
        if (c.role !== "cmp" || !subj) continue;
        const d = diff2D(subj, c, exp);
        d.subIdx.forEach((i) => diffIdx.get(subj.id).add(i));
        d.cmpIdx.forEach((i) => diffIdx.get(c.id).add(i));
      }

      // contours: compared behind, subject in front
      const order = pk.slice().sort((a, b) => (a.mo.role === "subject" ? 1 : 0) - (b.mo.role === "subject" ? 1 : 0));
      const total = pk.reduce((t, x) => t + x.peaks.length, 0);
      const nLev = total > 2400 ? 2 : total > 900 ? 3 : 4;
      const fx = (FOOT[axN] || 0.1) * xs.pxPerPpm, fy = (FOOT[ayN] || 0.1) * ys.pxPerPpm;
      const minR = 4.2;
      const hits = [];
      for (const t of order) {
        const g = sv("g", { class: t.mo.cls + " nmr-contours" }, gc);
        t.peaks.forEach((p, i) => {
          const cx = xs.toPx(p.x.shift), cy = ys.toPx(p.y.shift);
          if (cx < x0 - 12 || cx > x0 + pw + 12 || cy < y0 - 12 || cy > y0 + ph + 12) return;
          const token = tok(t.mo.id, i);
          const nd = dataOf(t.mo.res).byId;
          const nx = nd.get(p.x.nucleusId), ny = nd.get(p.y.nucleusId);
          tokenAtoms.set(token, { molId: t.mo.id, atoms: Array.from(new Set([...nx.atoms, ...ny.atoms])) });
          const wrap = sv("g", { class: "xp", "data-n": token }, g);
          const lev = PL.contourLevels(p.h, nLev);
          let rmax = 0;
          for (const L of lev) {
            const rx = Math.max(minR, fx) * L.r, ry = Math.max(minR, fy) * L.r;
            rmax = Math.max(rmax, rx, ry);
            sv("ellipse", { cx, cy, rx, ry, class: "lv", "fill-opacity": (0.05 + 0.05 * L.a).toFixed(3), "stroke-opacity": L.a.toFixed(2) }, wrap);
          }
          const diff = diffIdx.get(t.mo.id).has(i);
          if (diff) sv("circle", { cx, cy, r: rmax + 3.5, class: "pk-ring ring2" }, wrap);
          hits.push({ t, p, i, cx, cy, token, nx, ny });
        });
      }
      // projections
      const projCols = Math.floor(pw);
      const gammaX = Math.max((FOOT[axN] || 0.1) * 0.5, 1.6 / xs.pxPerPpm), gammaY = Math.max((FOOT[ayN] || 0.1) * 0.5, 1.6 / ys.pxPerPpm);
      const projs = pk.map((t) => {
        const ux = new Map(), uy = new Map();
        for (const p of t.peaks) { ux.set(p.x.nucleusId, p.x.shift); uy.set(p.y.nucleusId, p.y.shift); }
        return { t, px: PL.lorentzProfile(Array.from(ux.values()), null, xlo, xhi, projCols, gammaX), py: PL.lorentzProfile(Array.from(uy.values()), null, ylo, yhi, Math.floor(ph), gammaY) };
      });
      const maxOf = (arr) => arr.reduce((m, v) => Math.max(m, v), 0) || 1;
      const mx = Math.max(...projs.map((p) => maxOf(p.px.y))), my = Math.max(...projs.map((p) => maxOf(p.py.y)));
      sv("rect", { x: x0, y: pad, width: pw, height: projH, rx: 4, class: "nmr-projbg" }, svg);
      sv("rect", { x: pad, y: y0, width: projW, height: ph, rx: 4, class: "nmr-projbg" }, svg);
      const gpj = sv("g", { class: "nmr-proj" }, svg);
      const projOrder = projs.slice().sort((a, b) => (a.t.mo.role === "subject" ? 1 : 0) - (b.t.mo.role === "subject" ? 1 : 0));
      for (const pr of projOrder) {
        const bx = pad + projH - 3;
        let d = "";
        for (let i = 0; i < pr.px.x.length; i++) d += (i ? "L" : "M") + xs.toPx(pr.px.x[i]).toFixed(1) + " " + (bx - (pr.px.y[i] / mx) * (projH - 8)).toFixed(1);
        const wr = sv("g", { class: pr.t.mo.cls }, gpj);
        sv("path", { d: d + "L" + xs.toPx(pr.px.x[pr.px.x.length - 1]).toFixed(1) + " " + bx + "L" + xs.toPx(pr.px.x[0]).toFixed(1) + " " + bx + "Z", class: "nmr-area" }, wr);
        sv("path", { d, class: "nmr-line" }, wr);
        const by = pad + projW - 3; // the left projection grows leftwards from the plot edge
        let e = "";
        const x1 = x0 - gap + 0.5;
        for (let i = 0; i < pr.py.x.length; i++) e += (i ? "L" : "M") + (x1 - (pr.py.y[i] / my) * (projW - 8)).toFixed(1) + " " + ys.toPx(pr.py.x[i]).toFixed(1);
        sv("path", { d: e + "L" + x1 + " " + ys.toPx(pr.py.x[pr.py.x.length - 1]).toFixed(1) + "L" + x1 + " " + ys.toPx(pr.py.x[0]).toFixed(1) + "Z", class: "nmr-area" }, wr);
        sv("path", { d: e, class: "nmr-line" }, wr);
        void by;
      }
      // axes: x below, y on the right
      axisX(svg, xs, y0 + ph + 2, xt, "", NUC_NAME[axN]);
      const gay = sv("g", { class: "nmr-axis" }, svg);
      const ax = x0 + pw + 2;
      sv("line", { x1: ax, x2: ax, y1: ys.px0, y2: ys.px1, class: "nmr-axis-line" }, gay);
      for (const v of yt.minor) sv("line", { x1: ax, x2: ax + 3, y1: ys.toPx(v), y2: ys.toPx(v), class: "nmr-tick-minor" }, gay);
      for (const v of yt.major) {
        const y = ys.toPx(v);
        sv("line", { x1: ax, x2: ax + 6, y1: y, y2: y, class: "nmr-tick-major" }, gay);
        sv("text", { x: ax + 9, y: y + 3.5, class: "nmr-ticklabel", text: PL.tickText(v, yt.decimals) }, gay);
      }
      axisTitle(gay, ax + 50, y0 + ph / 2, NUC_NAME[ayN], true);
      const hov = sv("circle", { r: 9, class: "nmr-hover-ring", visibility: "hidden" }, svg);

      interact(svg, host, tip, { x: x0, y: y0, w: pw, h: ph }, {
        box2d: true,
        hit(px, py) {
          let best = null, bd = 100;
          for (const q of hits) {
            const d = (q.cx - px) * (q.cx - px) + (q.cy - py) * (q.cy - py);
            if (d < bd || (d === bd && best && q.t.mo.role === "subject")) { bd = d; best = q; }
          }
          if (!best) return null;
          const q = best;
          return { q, tip: () => {
            const lines = [el("div", { class: "tip-title " + q.t.mo.cls }, el("span", { class: "sw", "aria-hidden": "true" }), el("strong", { text: q.p.x.label.replace(/ \(no data\)$/, "") + (homo || true ? " / " : "") + q.p.y.label.replace(/ \(no data\)$/, "") }), el("span", { class: "muted", text: " " + q.t.mo.name }))];
            for (const [n, ax2] of [[q.nx, "x"], [q.ny, "y"]]) {
              lines.push(el("div", { class: "tip-row" }, el("span", { class: "k", text: "δ " + NUC_NAME[n.el] }), el("span", { class: "v", text: f(n.shift, n.el === "H" ? 3 : 2) + " ppm" + (n.sd != null ? " " + fsd(n.sd) : "") + ", " + (SRC_WORD[n.source] || n.source).split(" ")[0] })));
            }
            lines.push(el("div", { class: "tip-row" }, el("span", { class: "k", text: "peak" }), el("span", { class: "v", text: q.p.h + " H" })));
            return lines;
          } };
        },
        hover(hit) { if (hit) { hov.setAttribute("cx", hit.q.cx); hov.setAttribute("cy", hit.q.cy); hov.setAttribute("visibility", "visible"); } else hov.setAttribute("visibility", "hidden"); },
        click(hit) { selectTokens([hit.q.token]); },
        zoom(a, b, c, d) { st.zoom[exp.id] = { x: [xs.toPpm(a), xs.toPpm(b)], y: [ys.toPpm(c), ys.toPpm(d)] }; redrawCard(exp.id); },
        reset() { delete st.zoom[exp.id]; redrawCard(exp.id); },
      });
      return svg;
    }

    function redrawCard(expId) { const c = cards.find((k) => k.exp.id === expId); if (c) c.redraw(); }

    // ---- selection (plots, rows, drawing) -----------------------------------------------
    function selectTokens(tokens) {
      st.sel = new Set(tokens);
      applySel();
      const first = tokens.map((x) => tokenAtoms.get(x)).find(Boolean);
      const t = first && { molId: first.molId, atoms: Array.from(new Set(tokens.map((x) => tokenAtoms.get(x)).filter((y) => y && y.molId === first.molId).flatMap((y) => y.atoms))) };
      if (t && opts.select) {
        const subj = mols.find((m) => m.role === "subject");
        if (t.molId !== (subj && subj.id) && !st.pinned && subj) st.pinned = subj.id; // keep the subject while the drawing jumps to the compared structure
        opts.select(t.molId, t.atoms);
      }
    }
    function applySel() {
      const s = st.sel;
      let firstRow = null;
      rootEl.querySelectorAll("[data-n]").forEach((e) => {
        const on = !!s && e.getAttribute("data-n").split(" ").some((t) => s.has(t));
        e.classList.toggle("sel", on);
        if (on && !firstRow && e.tagName === "TR") firstRow = e;
      });
      if (firstRow) {
        const sc = firstRow.closest(".nmr-scroll");
        if (sc) { const r = firstRow.getBoundingClientRect(), c = sc.getBoundingClientRect(); if (r.top < c.top + 28) sc.scrollTop -= c.top + 28 - r.top; else if (r.bottom > c.bottom) sc.scrollTop += r.bottom - c.bottom; }
      }
    }

    // ---- tables ------------------------------------------------------------------------------
    function table(cols, rows, caption) {
      const t = el("table", { class: "nmr-table" });
      t.append(el("thead", null, el("tr", null, ...cols.map((c) => el("th", { class: c.num ? "num" : null, text: c.h, title: c.title })))));
      const tb = el("tbody");
      for (const r of rows) {
        const tr = el("tr", { class: r.cls || null, "data-n": r.tokens ? r.tokens.join(" ") : null });
        cols.forEach((c, i) => tr.append(el("td", { class: (c.num ? "num " : "") + (r.cells[i] && r.cells[i].cls ? r.cells[i].cls : ""), text: r.cells[i] && r.cells[i].t != null ? r.cells[i].t : String(r.cells[i] != null ? r.cells[i] : "") })));
        if (r.tokens) tr.addEventListener("click", () => selectTokens(r.tokens));
        tb.append(tr);
      }
      t.append(tb);
      return el("div", { class: "nmr-tablewrap" }, caption, el("div", { class: "nmr-scroll" }, t));
    }
    const cap = (m, text, sub) => el("p", { class: "nmr-cap " + m.cls }, el("span", { class: "sw", "aria-hidden": "true" }), el("strong", { text }), sub ? el("span", { class: "muted small", text: " " + sub }) : null);

    function tables1D(exp) {
      const elm = exp.el;
      const out = [];
      const subj = mols.find((x) => x.role === "subject");
      if (!subj) return out;
      const decs = elm === "H" ? 3 : 2;
      const sp1 = SP.spectrum1D(subj.res.nuclei, elm);
      const pk = new Map(sp1.peaks.map((p) => [p.nucleusId, p]));
      const byId = dataOf(subj.res).byId;
      // coincident H of one group type are one merged row; every other nucleus keeps its own row
      const items = sp1.merged.filter((m) => m.count > 1).map((m) => ({ merged: m, shift: m.shift }));
      const inMerged = new Set(items.flatMap((x) => x.merged.nucleusIds));
      for (const n of subj.res.nuclei) if (n.el === elm && !inMerged.has(n.id)) items.push({ n, shift: n.shift });
      items.sort((a, b) => (b.shift == null ? -1e9 : b.shift) - (a.shift == null ? -1e9 : a.shift));
      out.push(table(
        [{ h: "Atom" }, { h: "δ (ppm)", num: true }, { h: "± sd", num: true, title: "Spread of the table the shift came from" }, { h: "Source" }, { h: elm === "H" ? "Multiplet" : "H" }, ...(elm === "H" ? [{ h: "Integral", num: true, title: "Relative area: the number of H in the peak" }] : [])],
        items.map((it) => {
          if (it.merged) {
            const m = it.merged, first = byId.get(m.nucleusIds[0]);
            return { tokens: m.nucleusIds.map((id) => tok(subj.id, id)), cls: null, cells: [m.label, f(m.shift, decs), fsd(first.sd), first.source + (first.source === "hose" && first.sphere != null ? " s" + first.sphere : ""), m.broad ? "br s" : m.mult, m.nH + "H"] };
          }
          const n = it.n;
          const p = pk.get(n.id);
          if (n.notPredicted) return { tokens: [tok(subj.id, n.id)], cls: "nodata", cells: [n.label, "—", "—", "not predicted", "—", "—"] };
          if (n.range) return { tokens: [tok(subj.id, n.id)], cls: null, cells: [n.label, rangeText(n), "—", "typical range (Reich), plotted at " + f(n.shift, 2), "br s", n.nH + "H"] };
          // fast-exchanging H (OH, NH3+, guanidinium...) are not observed in H2O: the shift stays, greyed
          if (n.fastExchange) return { tokens: [tok(subj.id, n.id)], cls: "fast", cells: [n.label.replace(/ \(no data\)$/, ""), f(n.shift, decs), fsd(n.sd), FAST_NOTE, "—", ...(elm === "H" ? ["—"] : [])] };
          return { tokens: [tok(subj.id, n.id)], cls: n.shift == null ? "nodata" : null, cells: [
            n.label.replace(/ \(no data\)$/, ""), f(n.shift, decs), fsd(n.sd), n.shift == null ? "no data" : (n.source + (n.source === "hose" && n.sphere != null ? " s" + n.sphere : "") + (n.lowConfidence ? ", low conf." : "")),
            elm === "H" ? (p ? p.mult : "—") : String(n.nH),
            ...(elm === "H" ? [p ? n.nH + "H" : "—"] : []),
          ] };
        }),
        cap(subj, subj.name, sp1.peaks.length + " " + NUC_NAME[elm] + " shifts"
          + (elm === "H" ? ", integral " + sp1.peaks.reduce((t, p) => t + p.nH, 0) + "H observed" : ""))));
      for (const c of mols.filter((x) => x.role === "cmp")) {
        const d = diff1D(subj, c, elm);
        const rank = { shifted: 1, onlyA: 2, onlyB: 3, same: 4 };
        const rowsD = d.rows.slice().sort((a, b) => rank[a.status] - rank[b.status] || (b.delta == null ? 0 : Math.abs(b.delta)) - (a.delta == null ? 0 : Math.abs(a.delta)));
        const nd = rowsD.filter((r) => r.status !== "same").length;
        out.push(table(
          [{ h: "Atom" }, { h: "δ subject", num: true, title: "δ in " + subj.name }, { h: "δ compared", num: true, title: "δ in " + c.name }, { h: "Δ", num: true, title: "compared minus subject" }, { h: "" }],
          rowsD.map((r) => {
            const tokens = [];
            if (r.status !== "onlyB") for (const id of d.ia.get(r.key) || []) tokens.push(tok(subj.id, id));
            if (r.status !== "onlyA") for (const id of d.ib.get(r.key) || []) tokens.push(tok(c.id, id));
            return { tokens, cls: r.status === "same" ? "same" : "diff", cells: [
              r.label.replace(/ \(no data\)$/, "") + (r.lowConfidence ? " (low conf.)" : ""), f(r.a, decs), f(r.b, decs), r.delta == null ? "—" : (r.delta > 0 ? "+" : "") + r.delta.toFixed(decs),
              { t: r.status === "same" ? "same" : r.status === "shifted" ? "shifted" : r.status === "onlyA" ? "subject only" : "compared only", cls: "st-" + r.status },
            ] };
          }),
          cap(c, c.name + " vs " + subj.name, nd + " of " + rowsD.length + " differ")));
      }
      return out;
    }

    function tables2D(exp) {
      const out = [];
      const subj = mols.find((x) => x.role === "subject");
      if (!subj) return out;
      const [axN, ayN] = exp.ax;
      const peaks = peaks2(subj.res, exp.id);
      const nd = dataOf(subj.res).byId;
      const dx = axN === "H" ? 3 : 2, dy = ayN === "H" ? 3 : 2;
      const idx = peaks.map((p, i) => i).sort((a, b) => peaks[b].x.shift - peaks[a].x.shift || peaks[b].y.shift - peaks[a].y.shift);
      out.push(table(
        [{ h: NUC_NAME[axN] + " atom" }, { h: NUC_NAME[ayN] + " atom" }, { h: "δ " + NUC_NAME[axN], num: true }, { h: "δ " + NUC_NAME[ayN], num: true }, { h: "Source" }],
        idx.map((i) => {
          const p = peaks[i], nx = nd.get(p.x.nucleusId), ny = nd.get(p.y.nucleusId);
          const src = nx.source === ny.source ? nx.source : nx.source + " / " + ny.source;
          return { tokens: [tok(subj.id, i)], cells: [p.x.label, p.y.label, f(p.x.shift, dx), f(p.y.shift, dy), src + (nx.lowConfidence || ny.lowConfidence ? ", low conf." : "")] };
        }),
        cap(subj, subj.name, peaks.length + " cross peaks")));
      for (const c of mols.filter((x) => x.role === "cmp")) {
        const d = diff2D(subj, c, exp);
        const rank = { shifted: 1, onlyA: 2, onlyB: 3, same: 4 };
        const mag = (r) => (r.dDelta != null ? r.dDelta : Math.hypot(r.dx || 0, r.dy || 0));
        const rowsD = d.rows.slice().sort((a, b) => rank[a.status] - rank[b.status] || mag(b) - mag(a));
        const ndiff = rowsD.filter((r) => r.status !== "same").length;
        const combo = exp.id === "HSQC15N" || exp.id === "COSY" || exp.id === "TOCSY";
        const cols = [{ h: "Peak" }, { h: "subject", num: true, title: "δ " + NUC_NAME[axN] + " / " + NUC_NAME[ayN] + " in " + subj.name }, { h: "compared", num: true, title: "δ " + NUC_NAME[axN] + " / " + NUC_NAME[ayN] + " in " + c.name },
          { h: "Δ" + NUC_NAME[axN], num: true }, { h: "Δ" + NUC_NAME[ayN], num: true }];
        if (combo) cols.push({ h: "Δδ", num: true, title: exp.id === "HSQC15N" ? "sqrt(dH^2 + (0.14 dN)^2), Hobbs, Drant and Williamson 2022" : "sqrt(dx^2 + dy^2)" });
        cols.push({ h: "" });
        const pair = (v) => (v ? f(v.x, dx) + " / " + f(v.y, dy) : "—");
        out.push(table(cols, rowsD.map((r) => {
          const tokens = [];
          if (r.status !== "onlyB" && d.ma.has(r.key)) tokens.push(tok(subj.id, d.ma.get(r.key)));
          if (r.status !== "onlyA" && d.mb.has(r.key)) tokens.push(tok(c.id, d.mb.get(r.key)));
          const cells = [r.labelX + " / " + r.labelY, pair(r.a), pair(r.b), r.dx == null ? "—" : (r.dx > 0 ? "+" : "") + r.dx.toFixed(dx), r.dy == null ? "—" : (r.dy > 0 ? "+" : "") + r.dy.toFixed(dy)];
          if (combo) cells.push(r.dDelta == null ? "—" : r.dDelta.toFixed(3));
          cells.push({ t: r.status === "same" ? "same" : r.status === "shifted" ? "shifted" : r.status === "onlyA" ? "subject only" : "compared only", cls: "st-" + r.status });
          return { tokens, cls: r.status === "same" ? "same" : "diff", cells };
        }), cap(c, c.name + " vs " + subj.name, ndiff + " of " + rowsD.length + " differ")));
      }
      return out;
    }

    // id of the structure whose atoms the drawing numbers (the 1-based heavy-atom index of the labels), or null
    const numberedId = () => { const s = st.open && st.atomNumbers ? subject() : null; return s ? s.id : null; };
    // compared structures and their spectrum colour (m-0, m-1...), for the boxes on the page
    const compared = () => (st.open ? comparedStructs().map((s, i) => ({ id: s.id, cls: "m-" + i })) : []);
    return { toggle, open, close, openBruker, numberedId, compared, isOpen: () => st.open, pin, unpin, pinned: () => st.pinned, refresh: () => refresh(false), state: st };
  }

  const api = { create, SOURCES };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PeptideNmrPanel = api;
})(typeof self !== "undefined" ? self : this);
