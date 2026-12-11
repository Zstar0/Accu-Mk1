// Peptide Draw page: DOM only. The pipeline (lib/view.js) runs in worker.js;
// this file keeps one `state` object and a `render()` that draws the page
// from it, plus a light engine on the main thread that only draws the SVG.
// Geometry, selection, history and export text live in lib/ui.js (no DOM).
// The page (lib/page.js) holds several structures and annotations; one
// structure is active, and state.view is its view. Build, hand edit, residue
// swap, rename and open are worker requests whose result replaces the target
// structure (or adds one); every other page change goes through commitPage,
// and views of structures not yet analysed come from one "views" request.
// Undo/redo restore page snapshots without the worker. The 3D view asks
// worker3d.js for a conformer of state.view.molblock and draws it with
// 3Dmol.js; the focus selection carries over by atom index.
// Untrusted input: the DOM is built with createElement/textContent only; the
// engine's SVG goes in through DOMParser (image/svg+xml), never innerHTML.
(function (root) {
  const M = {
    F: root.PeptideFormula, G: root.PeptideMolGraph, V: root.PeptideView, U: root.PeptideUI, P: root.PeptideProject, C: root.PeptideCdxml,
    A: root.PeptideAnnotate, PG: root.PeptidePage,
  };
  const U = M.U, PG = M.PG, A = M.A, PE = root.PeptideEdit;
  const PX = PG.PX; // page pixels per molfile unit (one bond = 1.5 units = 30 px)
  const PAGE_FIT = { s: PX }; // the "fit" of page points for U.focusBox
  const { CHARGES, C13_SPACING } = M.V;
  const NS = "http://www.w3.org/2000/svg";

  const SETTINGS_DEFAULT = { showCIP: false, oneLetterMode: "X" };
  // Largest file Open accepts: a 4.5 kDa peptide molfile is ~40 kB; 20 MB
  // leaves room for big SD files and stops a mistaken drop of a huge file.
  const MAX_FILE = 20 * 1024 * 1024;

  // The single app state. render() draws the page from it.
  const state = {
    engine: null,         // main-thread engine: drawing only
    ready: false,         // engine loaded and worker initialised
    library: [],          // data/library.json entries
    residues: [],         // data/residues.json (swap picker)
    loading: "Loading the structure engine…",
    busy: null,           // "Building…" while the worker runs
    // The page: structures { id, molblock, chipLabels, source, name } and
    // annotations; one structure is active. view, source and chipLabels
    // (getters below) are the active structure's.
    page: PG.createPage(),
    views: new Map(),     // viewKey(structure) -> view from the worker (at most VIEWS_MAX)
    refit: true,          // the next canvas render resets the view box (fresh build, undo)
    error: null,          // { name, message, token, position, text } of the last failure
    name: null,           // project name (from an opened file), else from the source
    settings: Object.assign({}, SETTINGS_DEFAULT),
    dirty: false,         // the page changed since the last save/open
    crossOpen: false,
    cross: null,          // { same, positions, notes } | { error } | { pending }; written only by setCross()
    degradantZ: 1,
    // { kind: "chips", anchor, from, to } | { kind: "atoms", atoms } (both on
    // the active structure) | { kind: "objects", ids } (structures, annotations)
    selection: null,
    mode: "view",         // "view" | "edit"
    tool: "select",       // icon strip: "select" | "bond" | "chain" | "atom" | "erase" | "text" | "arrow" | "pan"
    selectShape: "marquee", // Select flyout: "marquee" | "lasso"
    arrowKind: "reaction",  // Arrow flyout: the last kind used
    atomKind: "N",          // Atom flyout: an element symbol, "+" or "-" (charge)
    ringKind: "benzene",    // Ring flyout: "benzene" | "cyclohexane" | "cyclopentane" | ...
    bondKind: "single",     // Bond flyout: "single" | "double" | "triple" | "wedge" | "hash"
    textStyle: { size: 12, align: "left", color: "currentColor" }, // Text tool: the last caption style used
    attach: null,         // "Make salt with…" waiting for a target: { id, atom }
    dim: "2d",            // "2d" | "3d": canvas or 3D viewer (Task 13)
    showH3d: false,       // 3D: draw the explicit H the conformer adds
    history: U.createHistory(50), // undo/redo: PG.snapshotPage snapshots (Task 12 brief: 50)
  };
  root.PeptideAppState = state;

  // ---- page state: structures, the active one, views cached by chemistry -----
  const VIEWS_MAX = 64;
  // Bounded memo: the oldest entry is dropped past `max`.
  function remember(map, key, value, max) {
    map.delete(key);
    map.set(key, value);
    while (map.size > max) map.delete(map.keys().next().value);
    return value;
  }
  const memoOf = (fn, max) => {
    const m = new Map();
    return (k) => (m.has(k) ? m.get(k) : remember(m, k, fn(k), max));
  };
  // Per molblock, so a render or pointer move parses nothing it has seen.
  const chemKeyOf = memoOf(PG.chemKey, 256);
  const shapeKeyOf = memoOf(PG.shapeKey, 256);
  // molblock -> { g (parsed), pts (page pixels), c (centroid, molfile units) }
  const geomOf = memoOf((mb) => ({ g: M.G.parseMolblock(mb), pts: PG.pagePoints(mb), c: PG.centroid(mb) }), 256);

  const viewKey = (s) => chemKeyOf(s.molblock) + "|" + JSON.stringify(s.chipLabels || {});
  const viewFailed = new Map(); // viewKey -> error message (a failed analysis is not retried)
  function cacheView(key, view) {
    viewFailed.delete(key);
    remember(state.views, key, view, VIEWS_MAX);
  }
  const structureView = (s) => state.views.get(viewKey(s)) || null;
  const byId = (id) => state.page.structures.find((s) => s.id === id) || null;
  function activeStructure() {
    return state.page.active == null ? null : byId(state.page.active);
  }
  // The active structure's cached view with the structure's own molblock (so
  // positions are current), or null.
  let derived = null;
  function activeView() {
    const s = activeStructure();
    const v = s && structureView(s);
    if (!v) return null;
    if (!derived || derived.base !== v || derived.molblock !== s.molblock) {
      derived = { base: v, molblock: s.molblock, view: Object.assign({}, v, { molblock: s.molblock }) };
    }
    return derived.view;
  }
  Object.defineProperties(state, {
    view: { get: activeView, enumerable: true },
    source: { get: () => { const s = activeStructure(); return s ? s.source : null; }, enumerable: true },
    chipLabels: { get: () => { const s = activeStructure(); return (s && s.chipLabels) || {}; }, enumerable: true },
  });

  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k of Object.keys(attrs)) {
      if (k === "class") e.className = attrs[k];
      else if (k === "text") e.textContent = attrs[k];
      else if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    }
    for (const c of kids.flat()) if (c != null) e.append(typeof c === "string" ? document.createTextNode(c) : c);
    return e;
  }
  const fmt = (x, d) => (x == null || !isFinite(x) ? "—" : x.toFixed(d));

  // "C34H56N12O10S2" -> text with <sub> digits; an isotope label "[13C]2"
  // -> superscript mass number.
  function formulaNode(hill) {
    const span = h("span", { class: "formula" });
    for (const m of String(hill).matchAll(/(?:\[(\d+)([A-Z][a-z]?)\]|([A-Z][a-z]?))(\d*)/g)) {
      if (m[1]) span.append(h("sup", { text: m[1] }), m[2]);
      else span.append(m[3]);
      if (m[4]) span.append(h("sub", { text: m[4] }));
    }
    return span;
  }
  function ionNode(z) {
    return h("span", { class: "ion" }, `[M+${z === 1 ? "" : z}H]`, h("sup", { text: (z === 1 ? "" : z) + "+" }));
  }
  const kv = (label, value, cls) => h("div", { class: "kv" + (cls ? " " + cls : "") }, h("span", { class: "k" }, label), h("span", { class: "v" }, value));

  // ---- engine work in worker.js, with a visible busy state ------------------
  // One request in flight. A new request while busy replaces any queued one;
  // when the in-flight result arrives it is dropped if a newer one is queued,
  // and the newer one is sent (latest wins, by request id). Hand edits, undo,
  // swap, rename and open wait for an idle worker (they act on state.view);
  // only Build supersedes.
  let worker = null, workerData = null, restarts = 0;
  let reqSeq = 0, inflight = null, queued = null, crossReq = 0;
  // Bumped by every page replacement (Open, undo/redo, a build that replaces
  // the page): a build result asked for on an older page is dropped, since
  // its target id may now name another structure.
  let pageGen = 0;

  // req options: target (structure id the result replaces, or "new"; default
  // the active structure, "new" on an empty page), source (the structure's
  // source after success), chipLabels, record (push the page before it on the
  // undo stack), keepSelection, keepView (the drawing tools: no refit), after(view, structure) (runs on success), xcheck.
  function request(op, opts) {
    if (!state.ready) return false;
    const req = Object.assign({
      id: ++reqSeq, op, chipLabels: state.chipLabels, record: true,
      target: activeStructure() ? state.page.active : "new",
    }, opts || {}, { gen: pageGen });
    if (op.kind === "text") req.crossId = ++crossReq; // a text build owns the cross-check result
    if (inflight) queued = req;
    else send(req);
    state.busy = op.kind === "text" || op.kind === "swap" ? "Building…" : "Updating…";
    state.attach = null;
    closePopover();
    render();
    return true;
  }

  function send(req) {
    inflight = req;
    worker.postMessage({ type: "build", id: req.id, op: req.op, chipLabels: req.chipLabels, xcheck: req.xcheck || null });
  }

  // Build replaces the active structure (or creates the first); target "new"
  // (the New structure button) adds one to the right of the others.
  function build(text, source, target, clean) {
    const x = $("xcheck").value.trim();
    const opts = { source: source || null, chipLabels: {}, xcheck: state.crossOpen && x ? x : null, clean: !!clean };
    if (target) opts.target = target;
    request({ kind: "text", text: String(text) }, opts);
  }

  const pageEmpty = (page) => !page.structures.length && !page.annotations.length;

  // A new structure's molblock placed 4 bond lengths (6 units) right of the
  // page's bounding box, vertically centred on it (as is on an empty page).
  function placeRight(page, molblock) {
    if (pageEmpty(page)) return molblock;
    const b = PG.objectsBBox(page, [...page.structures.map((s) => s.id), ...page.annotations.map((a) => a.id)]);
    const m = PG.bbox(molblock);
    return PG.translate(molblock, b.x + b.w + 6 - m.x, b.y + b.h / 2 - (m.y + m.h / 2));
  }

  function onBuildResult(msg) {
    if (!inflight || msg.id !== inflight.id) return; // stale
    const req = inflight;
    inflight = null;
    if (queued) { const next = queued; queued = null; send(next); if (req.done) req.done(false); return; } // superseded
    state.busy = null;
    if (req.gen !== pageGen || (req.target !== "new" && !req.replacePage && !byId(req.target))) {
      // The page was replaced, or the target structure deleted, meanwhile.
      console.info("[peptide-draw] build result dropped: its page or structure is gone");
      pendingDraw = null;
      if (req.crossId) setCross(req.crossId, null);
      if (req.done) req.done(false);
      render();
      return;
    }
    if (msg.error) {
      state.error = Object.assign({}, msg.error, { text: req.op.kind === "text" ? req.op.text : "" });
      if (req.crossId) setCross(req.crossId, null);
    } else {
      const view = msg.view;
      view.id = req.id;
      let page = state.page;
      const oldSel = state.selection, wasActive = page.active;
      // The first build on an empty page is not undoable (as before pages).
      if (req.record && !pageEmpty(page)) {
        const snap = PG.snapshotPage(page);
        if (req.keepView) snap.pageOp = true; // undoing a drawing-tool edit keeps the view box (R12)
        U.record(state.history, snap);
      }
      if (req.replacePage) { page = state.page = PG.createPage(); pageGen++; } // Open: the old page is one undo step away
      state.dirty = !req.clean;
      let s = req.target === "new" ? null : byId(req.target);
      let molblock = view.molblock;
      if (s && (req.op.kind === "text" || req.op.kind === "swap")) {
        // A new layout lands where the structure it replaces was.
        const [ox, oy] = PG.centroid(s.molblock), [nx, ny] = PG.centroid(molblock);
        molblock = PG.translate(molblock, ox - nx, oy - ny);
      } else if (!s) molblock = placeRight(page, molblock);
      const source = req.source || { kind: view.source === "sequence" ? "sequence" : "smiles", text: view.source === "sequence" ? view.input : view.canonical };
      const fields = {
        molblock, source,
        chipLabels: U.pruneChipLabels(req.chipLabels, view.chips),
        name: (req.source && req.source.name) || null,
      };
      if (s) Object.assign(s, fields);
      else s = PG.addStructure(page, fields);
      page.active = s.id;
      cacheView(viewKey(s), view);
      state.error = null;
      if (!req.keepView) state.refit = true;
      state.selection = req.keepSelection && wasActive === s.id && oldSel && oldSel.kind === "chips" && oldSel.to <= view.chips.length ? oldSel : null;
      if (req.crossId) setCross(req.crossId, msg.cross || null);
      if (req.after) req.after(view, s);
      ensureViews();
    }
    if (req.done) req.done(!msg.error);
    render();
    flushDraw();
  }

  // A drawing-tool click that arrives while an edit is in flight waits here (one
  // slot, the latest) and runs against the page its predecessor produced.
  let pendingDraw = null;
  function flushDraw() {
    const p = pendingDraw;
    pendingDraw = null;
    if (p && p.gen === pageGen && byId(p.id)) editOnStructure(p.id, p.e);
  }

  // ---- views of page structures (independent of the build queue) -------------
  // One "views" request for every structure whose view is not cached, failed
  // or already asked for. Results for keys no longer on the page are cached too.
  let viewSeq = 0;
  const viewReqs = new Map();    // request id -> { keys, after }
  const viewPending = new Set(); // keys asked for
  function ensureViews(after) {
    const items = [];
    if (state.ready && worker) {
      for (const s of state.page.structures) {
        const key = viewKey(s);
        if (state.views.has(key) || viewFailed.has(key) || viewPending.has(key) || items.some((i) => i.key === key)) continue;
        items.push({ key, molblock: s.molblock, chipLabels: s.chipLabels || {} });
      }
    }
    if (!items.length) { if (after) after(); return; }
    const id = ++viewSeq;
    for (const i of items) viewPending.add(i.key);
    viewReqs.set(id, { keys: items.map((i) => i.key), after });
    worker.postMessage({ type: "views", id, items });
  }

  function onViewsResult(msg) {
    const r = viewReqs.get(msg.id);
    if (!r) return;
    viewReqs.delete(msg.id);
    const results = msg.results || {};
    for (const key of r.keys) {
      viewPending.delete(key);
      const res = results[key];
      if (res && res.view) { res.view.id = "v" + msg.id + ":" + r.keys.indexOf(key); cacheView(key, res.view); }
      else viewFailed.set(key, (res && res.error && res.error.message) || "no result from the worker");
    }
    while (viewFailed.size > VIEWS_MAX) viewFailed.delete(viewFailed.keys().next().value);
    if (r.after) r.after();
    render();
  }

  // Which pieces are counterions (worker "classify"): a promise of [bool].
  let classifySeq = 0;
  const classifyReqs = new Map(); // request id -> { resolve, reject }
  function classifyPieces(pieces) {
    if (!pieces.length) return Promise.resolve([]);
    if (!worker) return Promise.reject(new Error("the build worker is not running"));
    return new Promise((resolve, reject) => {
      const id = ++classifySeq;
      classifyReqs.set(id, { resolve, reject });
      worker.postMessage({ type: "classify", id, pieces });
    });
  }

  // Every page change goes through here: undo snapshot, change, views, render.
  // These are page-only changes (no worker layout), so the view box stays
  // (ruling R12); the snapshot is tagged so its undo/redo keeps it too.
  function commitPage(mutator, opts) {
    const record = !opts || opts.record !== false;
    if (record) {
      const snap = PG.snapshotPage(state.page);
      snap.pageOp = true;
      U.record(state.history, snap);
    }
    const out = mutator(state.page);
    if (record) state.dirty = true;
    if (state.attach && !byId(state.attach.id)) state.attach = null;
    const sel = state.selection;
    if (sel && sel.kind === "objects") { // objects that are gone leave the selection
      const live = new Set([...state.page.structures.map((s) => s.id), ...state.page.annotations.map((a) => a.id)]);
      const ids = sel.ids.filter((id) => live.has(id));
      state.selection = ids.length ? { kind: "objects", ids } : null;
    }
    ensureViews();
    render();
    return out;
  }

  // Make structure `id` active: chips, input box, side panel and 3D follow it.
  // keepSelection: the Select tool selects an object and makes it active.
  function setActive(id, keepSelection) {
    if (id === state.page.active || !byId(id)) return;
    closePopover();
    if (!keepSelection) state.selection = null;
    commitPage((p) => { p.active = id; }, { record: false });
    syncInput();
  }

  // The one writer of state.cross: only the latest cross-check request (a
  // Compare click or a text build) may set it.
  function setCross(id, value) {
    if (id !== crossReq) return;
    state.cross = value;
  }

  function runCrossCheck(seqText, smilesText) {
    if (!state.ready) return;
    const id = ++crossReq;
    worker.postMessage({ type: "cross", id, seq: String(seqText), smiles: smilesText });
    setCross(id, { pending: true });
    render();
  }

  // Resolves once the worker has its library and engine. A worker that dies
  // (onerror) fails its request and is replaced, up to 3 times per page load.
  function startWorker(data) {
    workerData = data;
    return new Promise((resolve, reject) => {
      const w = new Worker("worker.js");
      worker = w;
      w.onmessage = (ev) => {
        if (w !== worker) return;
        const msg = ev.data || {};
        if (msg.type === "ready") resolve();
        else if (msg.type === "init-error") reject(new Error(msg.error.message));
        else if (msg.type === "build") onBuildResult(msg);
        else if (msg.type === "views") onViewsResult(msg);
        else if (msg.type === "cross") { setCross(msg.id, msg.cross); render(); }
        else if (msg.type === "classify") { const r = classifyReqs.get(msg.id); if (r) { classifyReqs.delete(msg.id); r.resolve(msg.ions || []); } }
      };
      w.onerror = (ev) => {
        if (w !== worker) return;
        if (ev && ev.preventDefault) ev.preventDefault();
        const message = "The build worker failed: " + ((ev && ev.message) || "unknown error");
        console.error("[peptide-draw]", message);
        reject(new Error(message));
        w.terminate();
        worker = null;
        const failed = inflight;
        inflight = null; queued = null; pendingDraw = null; state.busy = null;
        viewReqs.clear(); viewPending.clear(); // asked again once a worker is back
        for (const r of classifyReqs.values()) r.reject(new Error(message));
        classifyReqs.clear();
        if (failed) state.error = { message, token: null, position: null, text: failed.op.kind === "text" ? failed.op.text : "" };
        setCross(crossReq, null);
        if (state.ready && restarts < 3) {
          restarts++;
          state.ready = false;
          state.loading = "Restarting the build worker…";
          startWorker(workerData).then(() => {
            state.ready = true; state.loading = null; ensureViews(); render();
          }, (e) => {
            state.loading = "Could not restart the build worker: " + e.message + ". Reload the page."; render();
          });
        } else if (state.ready) {
          // Out of restarts: no worker is left to send to.
          state.ready = false;
          state.loading = "The build worker stopped; reload the page.";
        }
        render();
      };
      w.postMessage({ type: "init", data });
    });
  }

  // ---- theme colours -------------------------------------------------------
  // A theme token as the browser resolves it ("rgb(r, g, b)"), or null.
  function cssColor(name) {
    const probe = h("span", { style: `color: var(${name})` });
    probe.style.display = "none";
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c || null;
  }
  // Read a theme token as [r, g, b] in 0-1 (RDKit MolDrawOptions colour form).
  function tokenRGB(name) {
    const c = cssColor(name);
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(c || "");
    if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255];
    // Mid grey reads on both light and dark backgrounds.
    console.warn("[peptide-draw] could not read theme colour", name, JSON.stringify(c));
    return [0.5, 0.5, 0.5];
  }
  const tokenRGBNow = tokenRGB;

  // A token's light-theme value (ruling: SVG/PNG exports always use the
  // light palette on white, so they paste cleanly into documents). Read from
  // the top-level ":root" rule of theme.css (the light block; the dark ones
  // sit in a media query or on :root[data-theme="dark"]). Null if not found.
  let lightCache = null;
  function lightToken(name) {
    if (!lightCache) {
      lightCache = {};
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch (e) { continue; }
        for (const r of rules) {
          if (r.selectorText !== ":root" || !r.style) continue;
          // Later sheets win, as in CSS (app.css overrides theme.css tokens).
          for (const p of r.style) if (p.startsWith("--")) lightCache[p] = r.style.getPropertyValue(p).trim();
        }
      }
    }
    const v = lightCache[name];
    return v ? U.resolveCssVars(v, (n) => lightCache[n] || null) : null;
  }
  function lightRGB(name) {
    return U.parseColor(lightToken(name)) || tokenRGB(name);
  }

  // rgb: token name -> [r, g, b] (on screen: the current theme).
  function drawOptions(v, w, hgt, rgb) {
    const tokenRGB = rgb || tokenRGBNow;
    const ink = tokenRGB("--ink");
    return {
      width: w, height: hgt,
      bondLineWidth: 1.5,
      useMolBlockWedging: true, // draw the molfile's wedges and hashes as they are (also on a non-stereocentre)
      addStereoAnnotation: state.settings.showCIP,
      // atomic number -> colour: C and H in --ink, heteroatoms from the theme.
      atomColourPalette: {
        1: ink, 6: ink,
        7: tokenRGB("--atom-n"), 8: tokenRGB("--atom-o"), 16: tokenRGB("--atom-s"),
      },
      backgroundColour: [0, 0, 0, 0],
      ...(v.fixedBond ? { fixedBondLength: v.fixedBond } : {}), // a one-bond structure: a known px per unit
      clearBackground: false,
      // Every bond is drawn in --ink (bridges included; recoloured after
      // drawing in engineSvg); heteroatom labels keep their colours.
      continuousHighlight: false,
      circleAtoms: false,
      // CH2 next to S drawn as "CH2" (memoised parse of the drawn molblock).
      atomLabels: U.methyleneLabels(geomOf(v.molblock).g),
    };
  }

  // Drawing size from the layout's extent, ~30 px per bond, so the engine's
  // font-to-bond ratio stays the same for small and large molecules.
  function naturalSize(g) {
    const xs = g.atoms.map((a) => a.x), ys = g.atoms.map((a) => a.y);
    const L = 1.5; // engine bond length (RDKit depiction default)
    const px = 30 / L;
    const w = (Math.max(...xs) - Math.min(...xs) + 3 * L) * px;
    const hh = (Math.max(...ys) - Math.min(...ys) + 3 * L) * px;
    return { w: Math.round(Math.max(240, w)), h: Math.round(Math.max(160, hh)) };
  }

  // ---- canvas ----------------------------------------------------------------
  // One page <svg> (viewBox in page pixels: X = x*PX, Y = -y*PX). Each
  // structure is a <g data-id> holding its engine drawing under a matrix that
  // maps the drawing onto the page; annotations are drawn above them.
  // drawn: { svg, layers (id -> { el, dKey, mb }), structs, anns, overlay,
  // annKey, full (page box + margin), fit (PAGE_FIT), pts / g (the active
  // structure's page points and graph), bondLen, size, focusKey, zoomKey }.
  let drawn = null;
  let emptyKey = null;
  const DRAW_MAX = 64;
  // Engine drawings by shape (centroid-relative coordinates) + R/S + theme +
  // view known: a move reuses the drawing, only the matrix
  // changes. -> { g (template), fit, vb, c } or null (failed).
  const drawCache = new Map();

  function svgNode(tag, attrs) {
    const e = document.createElementNS(NS, tag);
    for (const k of Object.keys(attrs || {})) e.setAttribute(k, String(attrs[k]));
    return e;
  }
  // A plain descriptor from A.annotationElements -> SVG element.
  function svgFrom(d) {
    const e = svgNode(d.tag, d.attrs);
    if (d.text != null) e.textContent = d.text;
    for (const c of d.children || []) e.append(svgFrom(c));
    return e;
  }

  // The engine's drawing of structure s (colours from rgb) as a <g> plus the
  // geometry to place it, or null.
  // fitDrawing needs two bonds; a structure of one bond (the Bond tool's first
  // stroke) is drawn at a fixed scale (SINGLE_PX engine px per molfile unit, so
  // no label or wedge changes it) and placed from the drawn bond's extent: the
  // end with a plain carbon is exact (the others are shortened by a label gap,
  // or start inside a hash), so anchor there; with none, centre the segment.
  const SINGLE_PX = 20;
  function singleBondFit(g, paths) {
    if (g.bonds.length !== 1) return null;
    // every bond-0 element: one line, two or three (double, triple), a wedge
    // polygon, or ~18 hatch strokes (two halves for a coloured hetero bond)
    const pts = paths.filter((q) => /\bbond-0\b/.test(q.cls || "")).flatMap((q) => U.pathPoints(q.d));
    if (pts.length < 2) return null;
    const a = g.atoms[g.bonds[0].a], b = g.atoms[g.bonds[0].b];
    const vx = b.x - a.x, vy = b.y - a.y, len = Math.hypot(vx, vy);
    if (!(len > 0)) return null;
    const ux = vx / len, uy = -vy / len; // the bond's direction on screen (y flipped)
    let lo = Infinity, hi = -Infinity, plo = Infinity, phi = -Infinity;
    for (const p of pts) {
      const t = p[0] * ux + p[1] * uy, o = -p[0] * uy + p[1] * ux;
      lo = Math.min(lo, t); hi = Math.max(hi, t); plo = Math.min(plo, o); phi = Math.max(phi, o);
    }
    if (!(hi > lo)) return null;
    const plain = (at) => at.el === "C" && !at.charge;
    const half = SINGLE_PX * len / 2;
    const tc = plain(a) && !plain(b) ? lo + half : plain(b) && !plain(a) ? hi - half : (lo + hi) / 2;
    const oc = (plo + phi) / 2; // the bond's centre line (a double bond's two lines are symmetric about it)
    const cx = tc * ux - oc * uy, cy = tc * uy + oc * ux; // the bond's midpoint in the drawing
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    return { s: SINGLE_PX, flip: -1, tx: cx - SINGLE_PX * mx, ty: cy + SINGLE_PX * my, rms: 0 };
  }
  // No bonds (a lone atom or ion): drawn at the same fixed scale as a one-bond
  // structure and placed by atom 0's label centre, so a lone CH4 or Na+ is the
  // size of any other label instead of filling the canvas.
  function lonesFit(g, paths) {
    if (g.bonds.length !== 0 || !g.atoms.length) return null;
    const pts = paths.filter((q) => /\batom-0\b/.test(q.cls || "")).flatMap((q) => U.pathPoints(q.d));
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const a = g.atoms[0];
    return { s: SINGLE_PX, flip: -1, tx: cx - SINGLE_PX * a.x, ty: cy + SINGLE_PX * a.y, rms: 0 };
  }
  function drawStructure(s, rgb) {
    const geo = geomOf(s.molblock);
    if (!geo.g.atoms.length) return null;
    const fixed = geo.g.bonds.length <= 1;
    const svg = engineSvg({ molblock: s.molblock, fixedBond: fixed ? SINGLE_PX : 0 }, naturalSize(geo.g), rgb);
    if (!svg) return null;
    const paths = [...svg.querySelectorAll("path[class]")].map((p) => ({ cls: p.getAttribute("class"), d: p.getAttribute("d") }));
    const fit = U.fitDrawing(geo.g.atoms, paths) || singleBondFit(geo.g, paths) || lonesFit(geo.g, paths);
    if (!fit) console.warn("[peptide-draw] drawing geometry not found for a structure: placed by its centre");
    const g = svgNode("g");
    g.append(...svg.childNodes);
    return { g, fit, vb: U.parseViewBox(svg.getAttribute("viewBox")), c: geo.c };
  }
  // Matrix placing drawing d (made for a molblock with centroid d.c) on the
  // page for molblock mb (same shape, possibly moved).
  function placeMatrix(d, mb) {
    const m = U.structureMatrix(d.fit, PX, { viewBox: d.vb, centroid: d.c });
    const c = geomOf(mb).c;
    m[4] += (c[0] - d.c[0]) * PX;
    m[5] -= (c[1] - d.c[1]) * PX;
    return "matrix(" + m.map((n) => +n.toFixed(4)).join(" ") + ")";
  }
  function drawKeyOf(s) {
    return [shapeKeyOf(s.molblock), state.settings.showCIP, themeKey(), structureView(s) ? "v" : "p"].join("|");
  }

  function pageBox(only) {
    const xs = [], ys = [];
    for (const s of state.page.structures) if (!only || only.has(s.id)) for (const p of geomOf(s.molblock).pts) { xs.push(p[0]); ys.push(p[1]); }
    for (const a of state.page.annotations) {
      if (only && !only.has(a.id)) continue;
      const b = A.annotationBBox(a);
      xs.push(b.x * PX, (b.x + b.w) * PX); ys.push(-b.y * PX, -(b.y + b.h) * PX);
    }
    if (!xs.length) return null;
    const m = 2 * 1.5 * PX; // 2 bond lengths
    const x = Math.min(...xs) - m, y = Math.min(...ys) - m;
    return { x, y, w: Math.max(...xs) + m - x, h: Math.max(...ys) + m - y };
  }

  function newDrawn(host) {
    const svg = svgNode("svg", { preserveAspectRatio: "xMidYMid meet", role: "img", "aria-label": "2D structures" });
    const structs = svgNode("g", { class: "structures" });
    const anns = svgNode("g", { class: "annotations", style: "color: var(--ink)" });
    const overlay = svgNode("g", { class: "overlay" });
    const cmpG = svgNode("g", { class: "cmp-boxes", "pointer-events": "none" });
    const activeG = svgNode("g"), selG = svgNode("g"), lassoG = svgNode("g"), hoverG = svgNode("g", { class: "hover", "pointer-events": "none" });
    const numG = svgNode("g", { class: "atom-numbers", "pointer-events": "none" });
    overlay.append(cmpG, activeG, selG, numG, hoverG, lassoG);
    svg.append(structs, anns, overlay);
    host.replaceChildren(svg, rubber, selbar, ...(ed ? [ed.box, ed.bar] : []));
    // the selection bar and the caption editor follow pan and zoom
    new MutationObserver(() => { placeSelbar(); placeEditor(); }).observe(svg, { attributes: true, attributeFilter: ["viewBox"] });
    return { svg, structs, anns, overlay, cmpG, cmpKey: "", activeG, selG, lassoG, hoverG, numG, numKey: "", selKey: null, layers: new Map(), annKey: null, order: "", full: null, fit: PAGE_FIT,
      pts: [], g: { atoms: [], bonds: [] }, bondLen: 1.5 * PX, size: null, focusKey: null, zoomKey: null };
  }

  function renderCanvas() {
    const host = $("drawing");
    const page = state.page;
    if (pageEmpty(page) || !state.engine) {
      const key = "empty|" + state.loading;
      if (drawn || key !== emptyKey) {
        drawn = null;
        host.replaceChildren(h("p", { class: "empty muted", text: state.loading || "Type a sequence or paste a SMILES, then Build." }));
        emptyKey = key;
      }
    } else {
      emptyKey = null;
      if (!drawn) { drawn = newDrawn(host); state.refit = true; }
      composePage();
    }
    host.classList.toggle("editing", state.mode === "edit");
    host.classList.toggle("pantool", state.tool === "pan");
    for (const t of ["erase", "text", "arrow", "bond", "chain", "ring", "atom"]) host.classList.toggle("tool-" + t, state.mode !== "edit" && state.tool === t);
    host.classList.toggle("attaching", !!state.attach);
    $("zoombar").hidden = !drawn || state.dim === "3d";
    renderStrip();
    renderFocus();
    renderSelection();
    zoomLabel();
  }

  // Bring the page svg in line with state.page: redraw a structure only when
  // its drawing key changed, else just move it (transform).
  function composePage() {
    const page = state.page, D = drawn;
    let changed = false;
    const live = new Set();
    for (const s of page.structures) {
      live.add(s.id);
      let L = D.layers.get(s.id);
      if (!L) { L = { el: svgNode("g", { "data-id": s.id }), dKey: null, d: null, mb: null }; D.layers.set(s.id, L); }
      const dKey = drawKeyOf(s);
      if (L.dKey !== dKey) {
        let d = drawCache.get(dKey);
        if (d === undefined) {
          try { d = drawStructure(s); } catch (e) { console.error("[peptide-draw] drawing failed", e); d = null; }
          remember(drawCache, dKey, d, DRAW_MAX); // a failure is not retried on every render
        }
        L.el.replaceChildren(...(d ? [d.g.cloneNode(true)] : []));
        L.dKey = dKey; L.d = d; L.mb = null;
        D.focusKey = null; // re-mark the selection on the new drawing
      }
      if (L.mb !== s.molblock) {
        L.tf = L.d ? placeMatrix(L.d, s.molblock) : "";
        if (L.tf) L.el.setAttribute("transform", L.tf); else L.el.removeAttribute("transform");
        L.mb = s.molblock;
        changed = true;
      }
    }
    for (const id of [...D.layers.keys()]) if (!live.has(id)) { D.layers.get(id).el.remove(); D.layers.delete(id); changed = true; }
    const order = page.structures.map((s) => s.id).join(" ");
    if (order !== D.order) { D.structs.append(...page.structures.map((s) => D.layers.get(s.id).el)); D.order = order; changed = true; }

    const annKey = JSON.stringify(page.annotations);
    if (annKey !== D.annKey) {
      D.anns.replaceChildren(...page.annotations.map((a) => {
        const g = svgNode("g", { "data-id": a.id });
        try { g.append(...A.annotationElements(a, PX).map(svgFrom)); } catch (e) { console.error("[peptide-draw] annotation", a.id, e); }
        return g;
      }));
      D.annKey = annKey;
      changed = true;
    }
    if (ed && ed.id) for (const g of D.anns.children) if (g.getAttribute("data-id") === ed.id) g.setAttribute("visibility", "hidden");

    // The active structure: its page points for focus and edit mode, and a
    // faint outline when the page has more than one structure.
    const act = activeStructure();
    const geo = act ? geomOf(act.molblock) : null;
    D.pts = geo ? geo.pts : [];
    D.g = geo ? geo.g : { atoms: [], bonds: [] };
    const outline = act && page.structures.length > 1 ? U.bbox(geo.pts, 0.5 * 1.5 * PX) : null;
    const boxKey = outline ? U.formatViewBox(outline) : "";
    if (boxKey !== D.boxKey) {
      D.activeG.replaceChildren(...(outline ? [svgNode("rect", { class: "active-box", x: outline.x, y: outline.y, width: outline.w, height: outline.h })] : []));
      D.boxKey = boxKey;
    }
    // structures compared in the NMR panel: a box in each one's spectrum colour
    const cmpList = nmr && nmr.compared ? nmr.compared().filter((c) => byId(c.id)) : [];
    const cmpKey = cmpList.map((c) => c.id + ":" + c.cls + ":" + byId(c.id).molblock.length).join("|");
    if (cmpKey !== D.cmpKey) {
      D.cmpKey = cmpKey;
      D.cmpG.replaceChildren(...cmpList.map((c) => {
        const b = U.bbox(geomOf(byId(c.id).molblock).pts, 0.5 * 1.5 * PX);
        return svgNode("rect", { class: "cmp-box " + c.cls, "data-id": c.id, x: b.x, y: b.y, width: b.w, height: b.h, rx: 6 });
      }));
    }

    // atom numbers (1-based index, as in the labels of the predicted NMR) while the NMR panel is open
    const numId = nmr ? nmr.numberedId() : null;
    const numS = numId ? page.structures.find((s) => s.id === numId) : null;
    const numKey = numS ? numS.id + "|" + numS.molblock : "";
    if (numKey !== D.numKey) {
      D.numKey = numKey;
      if (!numS) D.numG.replaceChildren();
      else {
        const ng = geomOf(numS.molblock);
        // each number sits in the widest gap between the atom's bonds (outside a ring,
        // off a chain), clear of the atom's own label
        const nbr = ng.g.atoms.map(() => []);
        for (const b of ng.g.bonds) { nbr[b.a].push(b.b); nbr[b.b].push(b.a); }
        const place = (i) => {
          const [x0, y0] = ng.pts[i];
          const angs = nbr[i].map((j) => Math.atan2(ng.pts[j][1] - y0, ng.pts[j][0] - x0)).sort((p, q) => p - q);
          let dir = -Math.PI / 4; // no bonds: upper right
          if (angs.length === 1) dir = angs[0] + Math.PI;
          else if (angs.length > 1) {
            let best = -1;
            angs.forEach((t, k) => {
              const next = k + 1 < angs.length ? angs[k + 1] : angs[0] + 2 * Math.PI, gap = next - t;
              if (gap > best) { best = gap; dir = t + gap / 2; }
            });
          }
          const a = ng.g.atoms[i], labelled = a.el !== "C" || a.charge || a.iso;
          const r = labelled ? 17 : 11;
          return { x: x0 + r * Math.cos(dir), y: y0 + r * Math.sin(dir) };
        };
        D.numG.replaceChildren(...ng.g.atoms.map((a, i) => (a.el === "H" ? null : Object.assign(svgNode("text", Object.assign({ class: "atom-num", "text-anchor": "middle", "dominant-baseline": "central" }, place(i))), { textContent: String(i + 1) }))).filter(Boolean));
      }
    }

    if (changed || !D.full) {
      D.full = pageBox() || { x: 0, y: 0, w: 240, h: 160 };
      D.size = { w: Math.round(D.full.w), h: Math.round(D.full.h) };
    }
    if (state.refit) {
      state.refit = false;
      D.svg.style.removeProperty("width");
      D.zoomKey = null; // renderFocus jumps (no animation) to the focus or the page
    }
  }

  // The engine's SVG for view `v` at `size`, colours from `rgb` (token ->
  // [r, g, b]), parsed through DOMParser; an <svg> element or null.
  function engineSvg(v, size, rgb) {
    const m = state.engine.mol(v.molblock);
    if (!m) return null;
    let svgText;
    try { svgText = state.engine.svg(m, drawOptions(v, size.w, size.h, rgb)); } finally { state.engine.free(m); }
    const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
    const src = doc.documentElement;
    if (src.nodeName !== "svg" || doc.getElementsByTagName("parsererror").length) return null;
    // All bonds in --ink: the engine splits a C-N bond into a black and a blue
    // half; repaint every bond element's stroke/fill (wedges are filled).
    const ink = (rgb || tokenRGBNow)("--ink");
    const inkCss = "rgb(" + ink.map((c) => Math.round((c <= 1 ? c * 255 : c))).join(",") + ")";
    for (const el of src.querySelectorAll("[class*='bond-']")) {
      const st = el.getAttribute("style");
      if (st) el.setAttribute("style", st.replace(/(stroke|fill):\s*#[0-9A-Fa-f]{6}/g, "$1:" + inkCss));
      if (el.getAttribute("fill") && el.getAttribute("fill") !== "none") el.setAttribute("fill", inkCss);
      if (el.getAttribute("stroke") && el.getAttribute("stroke") !== "none") el.setAttribute("stroke", inkCss);
    }
    return document.importNode(src, true);
  }

  function themeKey() {
    const dark = document.documentElement.dataset.theme
      || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    return dark;
  }

  // ---- focus: highlight the selection, fade the rest, zoom to it -------------
  // Chip and atom selections are on the active structure only.
  let anim = 0;
  function selectionAtomList() {
    if (!state.view || !drawn || !state.selection || state.selection.kind === "objects") return [];
    const n = drawn.pts.length;
    return U.selectionAtoms(state.view, drawn.g, state.selection).filter((i) => i < n);
  }
  // Fit target: the selected atoms when there are any, else the whole page.
  function focusTarget(atoms) {
    return atoms.length ? U.focusBox(atoms.map((i) => drawn.pts[i]), PAGE_FIT) : drawn.full;
  }

  function renderFocus() {
    if (!drawn) return;
    const selKey = JSON.stringify(state.selection);
    const markKey = selKey + "|" + state.page.active;
    const atoms = selectionAtomList();
    if (markKey !== drawn.focusKey) {
      drawn.focusKey = markKey;
      for (const [id, L] of drawn.layers) markSelection(L.el, id === state.page.active ? atoms : []);
    }
    // Only chip and atom selections move the view box (and clearing them);
    // selecting objects never does (ruling R12).
    const focusKey = atoms.length ? selKey : "none";
    if (focusKey === drawn.zoomKey) return;
    const animate = drawn.zoomKey !== null; // a fresh build or undo jumps straight to its focus
    drawn.zoomKey = focusKey;
    if (animate && state.selection && state.selection.kind === "objects") return;
    const box = focusTarget(atoms);
    if (box) setViewBox(drawn.svg, box, animate);
  }

  // Class the selected atoms/bonds "sel" inside one structure's drawing and
  // that drawing "focused" (app.css fades the rest of it).
  function markSelection(scope, atoms) {
    const aSet = new Set(atoms), bSet = new Set(atoms.length ? U.bondsWithin(drawn.g, atoms) : []);
    for (const el of scope.querySelectorAll("[class]")) {
      const cls = el.getAttribute("class");
      const b = /\bbond-(\d+)\b/.exec(cls), a = /\batom-(\d+)\b/.exec(cls);
      const on = b ? bSet.has(+b[1]) : a ? aSet.has(+a[1]) : false;
      el.classList.toggle("sel", on);
    }
    scope.classList.toggle("focused", atoms.length > 0);
  }

  function setViewBox(svg, to, animate) {
    cancelAnimationFrame(anim);
    const from = U.parseViewBox(svg.getAttribute("viewBox"));
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || !from || still) { svg.setAttribute("viewBox", U.formatViewBox(to)); zoomLabel(); return; }
    const t0 = performance.now(), dur = 300;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); // ease-out cubic
      svg.setAttribute("viewBox", U.formatViewBox(U.lerpBox(from, to, e)));
      zoomLabel();
      if (k < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }

  // ---- 2D zoom and pan ----------------------------------------------------------
  // Wheel / trackpad pinch zoom at the cursor; + / − / Fit buttons and keys
  // (+, −, 0); pan by dragging with the middle button, with Space held, or in
  // Pan mode. Zoom runs from the whole drawing ×4 out to ~2.5 bonds across.
  let spaceDown = false, overCanvas = false;
  const viewBoxNow = () => drawn && U.parseViewBox(drawn.svg.getAttribute("viewBox"));
  function zoomLimits() {
    const full = drawn.full;
    return [drawn.bondLen ? drawn.bondLen * 2.5 : full.w / 40, Math.max(full.w, full.h) * 4];
  }
  function zoomBy(factor, cx, cy) {
    const vb = viewBoxNow();
    if (!vb || !drawn.full) return;
    const p = cx == null ? null : svgPoint(cx, cy);
    const [minW, maxW] = zoomLimits();
    setViewBox(drawn.svg, U.zoomBox(vb, factor, p, minW, maxW), false);
  }
  // Fit: the selected atoms when something is selected, else the whole page.
  function zoomFit() {
    if (!drawn) return;
    const box = focusTarget(selectionAtomList());
    if (box) setViewBox(drawn.svg, box, true);
  }
  function zoomLabel() {
    const el = $("zoomlevel"), vb = viewBoxNow();
    if (el && vb && drawn && drawn.full) el.textContent = U.zoomPercent(vb, drawn.full) + "%";
  }
  function onWheel(ev) {
    if (!drawn || !drawn.full) return;
    ev.preventDefault(); // the wheel zooms the drawing instead of scrolling the page
    zoomBy(U.wheelFactor(ev.deltaY, ev.deltaMode, ev.ctrlKey), ev.clientX, ev.clientY);
  }
  // Pan tool: pressing on an object grabs and moves that object (as the Select
  // tool would); pressing on empty page pans the view. Middle button or Space
  // always pans.
  const panOverObject = (ev) => {
    if (state.tool !== "pan" || ev.button !== 0 || spaceDown || state.mode === "edit") return false;
    const p = svgPoint(ev.clientX, ev.clientY);
    return !!(p && pageHit(p));
  };
  const panning = (ev) => ev.button === 1 || (ev.button === 0 && (spaceDown || (state.tool === "pan" && !panOverObject(ev))));

  // ---- 3D view (Task 13): conformer in worker3d.js, drawn by 3Dmol.js --------
  // The 3D molfile is cached per chemistry (chemKey: atoms, bonds, stereo;
  // not position), so 2D <-> 3D toggles, moving a structure and undo back to a
  // seen structure are instant. One conformer request at a time: a
  // request for another structure terminates the running worker (the
  // generator cannot be interrupted) and starts a fresh one.
  const CACHE3D = 8; // structures kept (an eloralintide 3D molfile is ~60 kB)
  const cache3d = new Map(); // chemKey of the 2D molblock -> 3D molblock
  const failed3d = new Map(); // chemKey of the 2D molblock -> error message
  let w3 = null, job3 = null, seq3 = 0;

  function startWorker3d() {
    const w = new Worker("worker3d.js");
    w.onmessage = (ev) => {
      const msg = ev.data || {};
      if (w !== w3 || !job3 || msg.id !== job3.id) return; // stale
      const key = job3.key;
      job3 = null;
      if (msg.error) failed3d.set(key, msg.error.message);
      else {
        cache3d.set(key, msg.molblock3d);
        while (cache3d.size > CACHE3D) cache3d.delete(cache3d.keys().next().value);
      }
      render();
    };
    w.onerror = (ev) => {
      if (w !== w3) return;
      if (ev && ev.preventDefault) ev.preventDefault();
      const message = "The 3D worker failed: " + ((ev && ev.message) || "unknown error");
      console.error("[peptide-draw]", message);
      w.terminate();
      w3 = null;
      if (job3) failed3d.set(job3.key, message);
      job3 = null;
      render();
    };
    return w;
  }

  // Ask for the 3D geometry of the current structure if it is not cached,
  // failed or already being computed.
  function want3d() {
    if (state.dim !== "3d" || !state.view) return;
    const key = chemKeyOf(state.view.molblock);
    if (cache3d.has(key) || failed3d.has(key) || (job3 && job3.key === key)) return;
    if (job3 && w3) { w3.terminate(); w3 = null; } // stale request: drop it
    if (!w3) w3 = startWorker3d();
    job3 = { id: ++seq3, key };
    w3.postMessage({ type: "conformer3d", id: job3.id, molblock: state.view.molblock });
  }
  const computing3d = () => state.dim === "3d" && !!job3 && !!state.view && job3.key === chemKeyOf(state.view.molblock);

  // Theme token -> 0xRRGGBB for 3Dmol.
  const tokenHex = (name) => tokenRGB(name).reduce((n, c) => n * 256 + Math.round(c * 255), 0);

  // shown: { viewer, key (structure|selection|H|theme), mol (3D molblock), g3 }
  let shown3d = null;
  function render3d() {
    const host = $("view3d");
    const on = state.dim === "3d";
    host.hidden = !on;
    $("drawing").hidden = on;
    $("stage").hidden = on; // the icon strip is 2D only
    if (!on) return;
    want3d();
    const v = state.view;
    const k3 = v ? chemKeyOf(v.molblock) : null;
    const mol = v ? cache3d.get(k3) : null;
    const fail = v ? failed3d.get(k3) : null;
    // "Computing 3D…" sits in the viewer, not in the canvas busy overlay, so
    // the 2D button stays usable during a long conformer.
    const working = computing3d();
    const msg = !v ? state.loading || "Type a sequence or paste a SMILES, then Build."
      : working ? "Computing 3D…"
      : fail ? "No 3D view: " + fail
      : typeof $3Dmol === "undefined" ? "The 3D viewer (vendor/3Dmol-min.js) did not load."
      : null;
    $("msg3d").hidden = !msg;
    $("spin3d").hidden = !working;
    $("msg3d-text").textContent = msg || "";
    $("mol3d").hidden = !mol || !!msg;
    if (!mol || msg) return;

    if (!shown3d) shown3d = { viewer: $3Dmol.createViewer($("mol3d"), { backgroundAlpha: 0 }), key: null, mol: null, g3: null };
    const S = shown3d;
    // The 2D molblock itself is compared too, so two structures can never
    // share a key (isomers of equal molblock length, a shared view id).
    const key = [v.molblock.length, v.id, JSON.stringify(state.selection), state.showH3d, themeKey()].join("|");
    if (key === S.key && v.molblock === S.mb2) return;
    const newMol = S.mol !== mol;
    const oldSel = S.key && S.key.split("|")[2];
    S.key = key;
    S.mb2 = v.molblock;
    if (newMol) { S.mol = mol; S.g3 = M.G.parseMolblock(mol); }
    paint3d(S, v);
    const refocus = newMol || oldSel !== JSON.stringify(state.selection);
    if (refocus) zoom3d(S, newMol);
  }

  // Selected atoms opaque, the rest at 0.2 opacity. 3Dmol allows one stick
  // opacity per model, so a selection draws the molecule twice: every atom at
  // 0.2, then the selected atoms opaque with slightly thicker sticks over them.
  const STICK = 0.16; // Å, stick radius
  function paint3d(S, v) {
    const viewer = S.viewer;
    viewer.removeAllModels();
    const g2 = M.G.parseMolblock(v.molblock);
    const sel = new Set(U.atoms3d(S.g3, U.selectionAtoms(v, g2, state.selection)));
    S.sel = sel;
    const ink = tokenHex("--ink");
    const colors = { C: ink, H: ink, N: tokenHex("--atom-n"), O: tokenHex("--atom-o"), S: tokenHex("--atom-s") };
    const other = tokenHex("--muted");
    const colorfunc = (a) => (a.elem in colors ? colors[a.elem] : other);
    const visible = (a) => state.showH3d || a.elem !== "H";
    const opaque = viewer.addModel(S.mol, "sdf", { keepH: true });
    if (sel.size) {
      const faded = viewer.addModel(S.mol, "sdf", { keepH: true });
      faded.setStyle({ predicate: visible }, { stick: { radius: STICK, colorfunc, opacity: 0.2 } });
      opaque.setStyle({ predicate: (a) => visible(a) && sel.has(a.index) }, { stick: { radius: STICK * 1.15, colorfunc } });
    } else {
      opaque.setStyle({ predicate: visible }, { stick: { radius: STICK, colorfunc } });
    }
    viewer.render();
  }

  function zoom3d(S, jump) {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sel = S.sel && S.sel.size ? { predicate: (a) => S.sel.has(a.index) } : {};
    S.viewer.zoomTo(sel, jump || still ? 0 : 300);
  }

  function setDim(dim) {
    if (dim === state.dim) return;
    state.dim = dim;
    if (dim === "3d") { state.mode = "view"; closePopover(); failed3d.clear(); } // a failed structure is tried again
    render();
    // The viewer was created or sized while hidden: fit it to its box now.
    if (dim === "3d" && shown3d) { shown3d.viewer.resize(); shown3d.viewer.render(); }
  }

  function setSelection(sel) {
    state.selection = sel;
    // one structure selected (box, lasso, click): it becomes the active one, so the
    // info panel and the predicted NMR describe what is selected
    const one = sel && sel.kind === "objects" ? sel.ids.filter(isStructure) : [];
    if (one.length === 1) setActive(one[0], true);
    render();
  }
  const selIds = () => (state.selection && state.selection.kind === "objects" ? state.selection.ids : []);
  const isStructure = (id) => !!byId(id);
  const byIdIn = (pg, id) => pg.structures.find((s) => s.id === id);

  // ---- icon strip: tools, flyouts ---------------------------------------------
  // Closed n-gon path in the 24x24 icon box; first vertex at `deg` (screen angle).
  function polyPath(n, deg) {
    const r = n === 3 ? 9 : 8.5;
    return "M" + Array.from({ length: n }, (_, k) => {
      const t = (deg + 360 * k / n) * Math.PI / 180;
      return (12 + r * Math.cos(t)).toFixed(2) + " " + (12 + r * Math.sin(t) + (n === 3 ? 1.5 : 0)).toFixed(2);
    }).join("L") + "Z";
  }
  const ICON = {
    select: "M6 3l0 15 4-3.8 3 6.3 2.8-1.4-3-6.1 5.2-.3z",
    erase: ["M20 20H9L4.5 15.5a2 2 0 0 1 0-2.8L13.2 4a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L12 19", "M7.5 11.5l5 5"],
    text: ["M5 7V5h14v2", "M12 5v14", "M9 19h6"],
    pan: ["M8 13V6.5a1.5 1.5 0 0 1 3 0V11", "M11 11V4.5a1.5 1.5 0 0 1 3 0V11", "M14 11V6.5a1.5 1.5 0 0 1 3 0V15c0 3.5-2.5 6-6 6-2.5 0-4-1-5.2-3L3.5 13.5a1.5 1.5 0 0 1 2.5-1.5L8 14.5"],
    marquee: "M4 6h16v12H4z",
    lasso: ["M12 5c4.5 0 8 1.6 8 4s-3.5 4-8 4-8-1.6-8-4 3.5-4 8-4z", "M8 14c-1 2 0 5 3 5"],
    reaction: ["M3 12h16", "M14 7l5 5-5 5"],
    equilibrium: ["M3 9h17", "M16 5.5L20 9", "M21 15H4", "M8 18.5L4 15"],
    retro: ["M3 10h12", "M3 14h12", "M13 6l6 6-6 6"],
    resonance: ["M3 12h18", "M7 8l-4 4 4 4", "M17 8l4 4-4 4"],
    curved: ["M5 18C5 10 10 6 18 7", "M14 3l4 4-4 4"],
    rotate: ["M20 12a8 8 0 1 1-2.6-5.9", "M20 4v5h-5"],
    flipH: ["M12 3v18", "M8.5 7L3.5 17h5z", "M15.5 7l5 10h-5z"],
    flipV: ["M3 12h18", "M7 8.5h10L12 3.5z", "M7 15.5h10L12 20.5z"],
    duplicate: ["M9 9h11v11H9z", "M5 15V4h11"],
    alignL: ["M4 6h16", "M4 10h10", "M4 14h16", "M4 18h10"],
    alignC: ["M4 6h16", "M7 10h10", "M4 14h16", "M7 18h10"],
    alignR: ["M4 6h16", "M10 10h10", "M4 14h16", "M10 18h10"],
    single: ["M5 19L19 5"],
    double: ["M4 15L15 4", "M9 20L20 9"],
    triple: ["M3 13L13 3", "M7.5 17.5L17.5 7.5", "M11 21L21 11"],
    wedge: ["M5 19L16 4.5 19.5 8z"],
    hash: ["M6 16l2 2", "M8.5 12.5l3 3", "M10.9 8.9l4.2 4.2", "M13.2 5.2l5.6 5.6"],
    chain: ["M3 16l4.5-8 4.5 8 4.5-8 3.5 6"],
    benzene: [polyPath(6, 0), "M7.5 12a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0"],
    cyclohexane: [polyPath(6, 0)],
    cyclopentane: [polyPath(5, -90)],
    cyclopropane: [polyPath(3, -90)],
    cyclobutane: [polyPath(4, -45)],
    cycloheptane: [polyPath(7, -90)],
    atom: [], // drawn as the current symbol (see icon)
    trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"],
  };
  // "atom:N" etc. draw the symbol itself (the Atom tool and its flyout).
  function icon(name) {
    const s = svgNode("svg", { class: "ico", viewBox: "0 0 24 24", "aria-hidden": "true" });
    if (name.startsWith("atom:")) {
      const t = svgNode("text", { x: 12, y: 17, "text-anchor": "middle", class: "sym" });
      t.textContent = name.slice(5) === "-" ? "\u2212" : name.slice(5);
      s.append(t);
      return s;
    }
    for (const d of [].concat(ICON[name])) s.append(svgNode("path", { d }));
    return s;
  }
  const ARROW_KINDS = [
    ["reaction", "Reaction arrow →"], ["equilibrium", "Equilibrium ⇌"], ["retro", "Retrosynthetic ⇒"],
    ["resonance", "Resonance ↔"], ["curved", "Curved arrow"],
  ];
  const BOND_KINDS = [
    ["single", "Single bond"], ["double", "Double bond"], ["triple", "Triple bond"],
    ["wedge", "Wedge (up)"], ["hash", "Hash (down)"],
  ];
  const RING_KINDS = [
    ["benzene", "Benzene"], ["cyclohexane", "Cyclohexane"], ["cyclopentane", "Cyclopentane"],
    ["cyclopropane", "Cyclopropane"], ["cyclobutane", "Cyclobutane"], ["cycloheptane", "Cycloheptane"],
  ];
  const RING_SPEC = { benzene: [6, true], cyclohexane: [6, false], cyclopentane: [5, false], cyclopropane: [3, false], cyclobutane: [4, false], cycloheptane: [7, false] };
  const ATOM_KINDS = [
    ...["C", "H", "N", "O", "S", "P", "F", "Cl", "Br", "I"].map((e) => [e, e]),
    ["+", "Charge +1"], ["-", "Charge \u22121"],
  ];
  const SELECT_SHAPES = [["marquee", "Marquee (rectangle)"], ["lasso", "Lasso (freehand)"]];

  let flyout = null, flyoutFor = null, stripArrow = null, stripBond = null, stripAtom = null, stripRing = null;
  // refocus: give focus back to the button that opened it
  function closeFlyout(refocus) {
    if (!flyout) return;
    flyout.remove();
    flyout = null;
    flyoutFor.setAttribute("aria-expanded", "false");
    if (refocus) flyoutFor.focus();
  }
  function openFlyout(which, anchor) {
    closeFlyout();
    const items = which === "select" ? SELECT_SHAPES : which === "bond" ? BOND_KINDS : which === "ring" ? RING_KINDS : which === "atom" ? ATOM_KINDS : ARROW_KINDS;
    const cur = which === "select" ? state.selectShape : which === "bond" ? state.bondKind : which === "ring" ? state.ringKind : which === "atom" ? state.atomKind : state.arrowKind;
    flyout = h("div", { class: "flyout", role: "menu", "aria-label": which === "select" ? "Select shape" : which === "bond" ? "Bond type" : which === "ring" ? "Ring" : which === "atom" ? "Atom" : "Arrow kind" },
      items.map(([val, label]) => {
        const b = h("button", { type: "button", role: "menuitemradio", "aria-checked": String(val === cur) }, icon(which === "atom" ? "atom:" + val : val), label);
        b.addEventListener("click", () => {
          if (which === "select") state.selectShape = val; else if (which === "bond") state.bondKind = val; else if (which === "ring") state.ringKind = val; else if (which === "atom") state.atomKind = val; else state.arrowKind = val;
          setTool(which);
        });
        return b;
      }));
    flyout.style.top = anchor.offsetTop + "px";
    flyout.addEventListener("keydown", (e) => {
      const btns = [...flyout.querySelectorAll("button")], i = btns.indexOf(document.activeElement);
      const to = e.key === "ArrowDown" ? (i + 1) % btns.length : e.key === "ArrowUp" ? (i - 1 + btns.length) % btns.length
        : e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : -1;
      if (to >= 0) { e.preventDefault(); btns[to].focus(); }
    });
    $("stage").append(flyout);
    flyoutFor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    (flyout.querySelector('[aria-checked="true"]') || flyout.querySelector("button")).focus();
  }

  function setTool(t) {
    if (drag) cancelDrag(); // a live drag belongs to the old tool
    state.tool = t;
    state.attach = null;
    clearHover();
    closeFlyout(true);
    render();
  }

  function initStrip() {
    for (const b of $("toolstrip").querySelectorAll(".tool")) {
      const t = b.dataset.tool;
      b.prepend(icon(t === "arrow" ? state.arrowKind : t === "bond" ? state.bondKind : t === "ring" ? state.ringKind : t === "atom" ? "atom:" + state.atomKind : t));
      if (t === "arrow") stripArrow = state.arrowKind;
      if (t === "bond") stripBond = state.bondKind;
      if (t === "ring") stripRing = state.ringKind;
      if (t === "atom") stripAtom = state.atomKind;
      let hold = null, held = false;
      if (b.dataset.flyout) {
        // press and hold opens the flyout too
        b.setAttribute("aria-haspopup", "menu");
        b.setAttribute("aria-expanded", "false");
        b.addEventListener("pointerdown", () => { held = false; hold = setTimeout(() => { held = true; openFlyout(t, b); }, 450); });
        b.addEventListener("pointerup", () => clearTimeout(hold));
        for (const ev of ["pointerleave", "pointercancel"]) b.addEventListener(ev, () => { clearTimeout(hold); held = false; });
        b.addEventListener("keydown", (e) => { if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); openFlyout(t, b); } });
      }
      b.addEventListener("click", (e) => {
        if (held) { held = false; return; }
        if (e.target.closest(".flymark")) { openFlyout(t, b); return; }
        setTool(t);
      });
    }
    document.addEventListener("pointerdown", (e) => { if (flyout && !flyout.contains(e.target) && !e.target.closest(".flymark")) closeFlyout(); }, true);
  }

  function renderStrip() {
    for (const b of $("toolstrip").querySelectorAll(".tool")) b.setAttribute("aria-pressed", String(b.dataset.tool === state.tool));
    if (stripArrow !== state.arrowKind) {
      $("toolstrip").querySelector('[data-tool="arrow"] .ico').replaceWith(icon(state.arrowKind));
      stripArrow = state.arrowKind;
    }
    if (stripBond !== state.bondKind) {
      $("toolstrip").querySelector('[data-tool="bond"] .ico').replaceWith(icon(state.bondKind));
      stripBond = state.bondKind;
    }
    if (stripRing !== state.ringKind) {
      $("toolstrip").querySelector('[data-tool="ring"] .ico').replaceWith(icon(state.ringKind));
      stripRing = state.ringKind;
    }
    if (stripAtom !== state.atomKind) {
      $("toolstrip").querySelector('[data-tool="atom"] .ico').replaceWith(icon("atom:" + state.atomKind));
      stripAtom = state.atomKind;
    }
    const hint = $("toolhint");
    hint.hidden = !state.attach;
    hint.textContent = state.attach ? "Make salt with…: click the structure to attach this piece to. Esc cancels." : "";
  }

  // ---- canvas pointer ------------------------------------------------------------
  // Select tool: click or drag a box/lasso to select, drag a selection to move
  // it (transforms only until release), the selection bar rotates/flips/copies.
  // Edit mode keeps today's clicks on the active structure (it overrides Select).
  const rubber = h("div", { class: "rubber", hidden: "" });
  const selbar = h("div", { class: "selbar", role: "toolbar", "aria-label": "Selection", hidden: "" });
  let drag = null;
  let arrowBar = null, nogoBtn = null, kindSel = null; // the selection bar's extras for one arrow
  let ed = null; // the open caption editor (below)

  function svgPoint(cx, cy) {
    const m = drawn && drawn.svg.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return [p.x, p.y];
  }
  function hitAt(cx, cy) {
    if (!drawn || !drawn.fit) return null;
    const p = svgPoint(cx, cy);
    return p ? U.hitTest(p, drawn.pts, drawn.g.bonds, drawn.bondLen) : null;
  }
  // What is under page point p (click or drag time; memoised geometry, no molblock parse for one already seen): the same rule as PG.hitPage,
  // with the memoised geometry, so a click parses nothing it has seen.
  function pageHit(p) {
    const page = state.page, bondLen = 1.5 * PX, wide = HOVER_TOOLS.has(state.tool) && state.mode !== "edit";
    for (let k = page.annotations.length - 1; k >= 0; k--) {
      if (A.hitAnnotation(page.annotations[k], p, 0.25 * bondLen, PX)) return { kind: "annotation", id: page.annotations[k].id };
    }
    for (let k = page.structures.length - 1; k >= 0; k--) {
      const s = page.structures[k], geo = geomOf(s.molblock), hit = U.hitTest(p, geo.pts, geo.g.bonds, bondLen, wide);
      if (hit) return { kind: hit.kind, id: s.id, index: hit.index };
    }
    return null;
  }

  // Live preview while dragging: a transform in front of each selected
  // object's own; nothing else changes until release.
  function setLive(ids, prefix) {
    const set = new Set(ids);
    for (const [id, L] of drawn.layers) if (set.has(id)) L.el.setAttribute("transform", prefix + (L.tf ? " " + L.tf : ""));
    for (const g of drawn.anns.children) if (set.has(g.getAttribute("data-id"))) g.setAttribute("transform", prefix);
    drawn.selG.setAttribute("transform", prefix);
    if (set.has(state.page.active)) drawn.activeG.setAttribute("transform", prefix);
    selbar.hidden = true;
  }
  function clearLive() {
    if (!drawn) return;
    for (const L of drawn.layers.values()) { if (L.tf) L.el.setAttribute("transform", L.tf); else L.el.removeAttribute("transform"); }
    for (const g of drawn.anns.children) g.removeAttribute("transform");
    drawn.selG.removeAttribute("transform");
    drawn.activeG.removeAttribute("transform");
  }
  const liveOn = () => !!(drag && drag.moved && (drag.move || drag.rotate));

  // Bond or Chain on a page with nothing on it (no drawing to point into): a
  // click starts the first structure at the page origin.
  function emptyPageClick(ev) {
    if (drawn || ev.button !== 0 || !state.engine || !state.ready || !pageEmpty(state.page) || state.mode === "edit") return false;
    if (state.tool !== "bond" && state.tool !== "chain" && state.tool !== "ring" && state.tool !== "atom") return false;
    if (!$("drawing").contains(ev.target)) return false;
    const [order, stereo] = state.tool === "chain" ? [1, 0] : BOND_ORDER[state.bondKind];
    const [rsize, rarom] = RING_SPEC[state.ringKind];
    const molblock = state.tool === "atom" ? loneAtomMolblock([0, 0]) : state.tool === "ring" ? PE.newRingMolblock(rsize, rarom, [0, 0])
      : PE.newStructureMolblock([{ el: "C", x: 0, y: 0 }, { el: "C", x: r4(1.5 * Math.cos(Math.PI / 6)), y: r4(1.5 * Math.sin(Math.PI / 6)) }], [{ a: 0, b: 1, order, stereo }]);
    commitPage((p) => { p.active = PG.addStructure(p, { molblock, chipLabels: {}, source: null, name: null }).id; state.selection = null; state.error = null; });
    syncInput();
    ev.preventDefault();
    return true;
  }

  function onPointerDown(ev) {
    clearHover();
    if (emptyPageClick(ev)) return;
    if (!drawn || !drawn.fit) return;
    if (ed && (ed.box.contains(ev.target) || ed.bar.contains(ev.target))) return; // the caption editor's own clicks
    if (!drawn.svg.contains(ev.target) && ev.target !== $("drawing")) return;
    if (ed) commitEditor(); // a click outside commits the caption
    if (panning(ev)) {
      closePopover();
      const m = drawn.svg.getScreenCTM();
      drag = { pan: true, x: ev.clientX, y: ev.clientY, vb: viewBoxNow(), scale: m ? m.a : 1 };
      $("drawing").classList.add("panning");
      $("drawing").setPointerCapture(ev.pointerId);
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0) return;
    closePopover();
    if (state.attach) { attachClick(ev); ev.preventDefault(); return; }
    if (state.mode === "edit") {
      const hit = hitAt(ev.clientX, ev.clientY);
      drag = { x: ev.clientX, y: ev.clientY, moved: false, hit, shift: ev.shiftKey };
    } else if (state.tool === "select" || state.tool === "pan") {
      selectDown(ev);
      if (!drag) return;
    } else if (state.tool === "erase") eraseDown(ev);
    else if (state.tool === "arrow") arrowDown(ev);
    else if (state.tool === "text") textDown(ev);
    else if (state.tool === "bond" || state.tool === "chain") bondDown(ev);
    else if (state.tool === "ring") ringDown(ev);
    else if (state.tool === "atom") atomDown(ev);
    else return;
    if (!drag) return;
    $("drawing").setPointerCapture(ev.pointerId);
    ev.preventDefault();
  }

  function selectDown(ev) {
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) return;
    const handle = ev.target.closest && ev.target.closest("[data-handle]");
    if (handle && handleDown(ev, handle.getAttribute("data-handle"))) return;
    const hit = pageHit(p), ids = selIds();
    drag = { x: ev.clientX, y: ev.clientY, p0: p, moved: false, hit, shift: ev.shiftKey, select: true, move: null, shape: null, wasSelected: !!hit && ids.includes(hit.id) };
    if (hit) {
      if (drag.wasSelected) drag.move = ids.slice();
      else {
        // pressing an unselected object selects it (shift: adds it), and a drag moves it
        const next = ev.shiftKey ? [...ids, hit.id] : [hit.id];
        if (isStructure(hit.id) && hit.id !== state.page.active) setActive(hit.id, true);
        state.selection = { kind: "objects", ids: next };
        render();
        drag.move = next;
      }
    } else {
      drag.shape = state.selectShape;
      if (drag.shape === "lasso") drag.pts = [p];
    }
  }

  function onPointerMove(ev) {
    if (!drag) { hoverMove(ev); return; }
    if (drag.pan) {
      const dx = (ev.clientX - drag.x) / drag.scale, dy = (ev.clientY - drag.y) / drag.scale;
      drawn.svg.setAttribute("viewBox", U.formatViewBox(U.panBox(drag.vb, dx, dy)));
      return;
    }
    if (drag.erase) { eraseMove(ev); return; }
    if (drag.arrow) { arrowMove(ev); return; }
    if (drag.bondTool) { bondMove(ev); return; }
    if (drag.ringTool) { ringMove(ev); return; }
    if (drag.handleDrag) { handleMove(ev); return; }
    if (drag.textClick) { if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 4) drag.moved = true; return; }
    if (drag.rotate) {
      const r = drag.rotate, q = svgPoint(ev.clientX, ev.clientY);
      if (!q) return;
      let deg = (Math.atan2(q[1] - r.cp[1], q[0] - r.cp[0]) - r.a0) * 180 / Math.PI;
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15; // 15° steps
      deg = ((((deg + 180) % 360) + 360) % 360) - 180;
      r.deg = deg;
      if (Math.abs(deg) > 0.5) drag.moved = true;
      if (drag.moved) setLive(r.ids, `rotate(${+deg.toFixed(3)} ${r.cp[0]} ${r.cp[1]})`);
      return;
    }
    if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.move) {
      const q = svgPoint(ev.clientX, ev.clientY);
      if (!q) return;
      drag.d = [q[0] - drag.p0[0], q[1] - drag.p0[1]];
      setLive(drag.move, `translate(${+drag.d[0].toFixed(3)} ${+drag.d[1].toFixed(3)})`);
      return;
    }
    if (drag.shape === "lasso") {
      const q = svgPoint(ev.clientX, ev.clientY);
      if (!q) return;
      drag.pts.push(q);
      drawn.lassoG.replaceChildren(svgNode("path", { class: "lasso", d: "M" + drag.pts.map((r) => r[0].toFixed(1) + " " + r[1].toFixed(1)).join(" L") + " Z" }));
      return;
    }
    const host = $("drawing").getBoundingClientRect();
    const x = Math.min(drag.x, ev.clientX), y = Math.min(drag.y, ev.clientY);
    rubber.hidden = false;
    rubber.classList.toggle("bond", !!(drag.hit && drag.hit.kind === "atom" && !drag.select));
    rubber.style.left = x - host.left + "px";
    rubber.style.top = y - host.top + "px";
    rubber.style.width = Math.abs(ev.clientX - drag.x) + "px";
    rubber.style.height = Math.abs(ev.clientY - drag.y) + "px";
  }

  function cancelDrag() {
    const d = drag;
    drag = null;
    rubber.hidden = true;
    if (drawn) { drawn.lassoG.replaceChildren(); clearLive(); }
    if (d && d.handleDrag && drawn) { drawn.annKey = null; render(); return; } // redraw the arrow as it was
    $("drawing").classList.remove("panning");
    renderSelection();
  }

  function onPointerUp(ev) {
    if (!drag) return;
    const d = drag;
    drag = null;
    rubber.hidden = true;
    if (d.pan) { $("drawing").classList.remove("panning"); return; }
    if (d.rotate) {
      clearLive();
      const r = d.rotate;
      if (d.moved && Math.abs(r.deg) > 0.01) commitPage((p) => PG.rotateObjects(p, r.ids, -r.deg * Math.PI / 180, r.c));
      else renderSelection();
      return;
    }
    if (d.erase) { eraseUp(d); return; }
    if (d.arrow) { arrowUp(d); return; }
    if (d.bondTool) { bondUp(d, ev); return; }
    if (d.ringTool) { ringUp(d, ev); return; }
    if (d.atomTool) { atomUp(d, ev); return; }
    if (d.handleDrag) { handleUp(d); return; }
    if (d.textClick) { if (!d.moved) openTextAt(d.p0); return; }
    if (d.select) { selectUp(d, ev); return; }
    const startAtom = d.hit && d.hit.kind === "atom" ? d.hit.index : null;
    if (d.moved && startAtom !== null) {
      // Edit mode: drag from one atom to another adds a single bond.
      const end = hitAt(ev.clientX, ev.clientY);
      if (end && end.kind === "atom" && end.index !== startAtom) edit({ op: "addBond", a: startAtom, b: end.index, order: 1 });
      return;
    }
    if (d.moved) {
      // Rectangle: select the atoms inside it.
      const p = svgPoint(d.x, d.y), q = svgPoint(ev.clientX, ev.clientY);
      if (!p || !q) return;
      const atoms = U.atomsInRect(drawn.pts, { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]), h: Math.abs(p[1] - q[1]) });
      setSelection(atoms.length ? { kind: "atoms", atoms } : null);
      return;
    }
    if (!d.hit) {
      // A click on another structure's atom or bond makes it active.
      const p = svgPoint(ev.clientX, ev.clientY);
      const hp = p && pageHit(p);
      if (hp && (hp.kind === "atom" || hp.kind === "bond") && hp.id !== state.page.active) { setActive(hp.id); return; }
    }
    if (state.mode !== "edit" || !d.hit) return;
    if (d.hit.kind === "atom") atomPopover(d.hit.index, ev.clientX, ev.clientY);
    else if (d.shift) edit({ op: "removeBond", bond: d.hit.index });
    else edit({ op: "setBondOrder", bond: d.hit.index, order: U.nextOrder(drawn.g.bonds[d.hit.index].order) });
  }

  function selectUp(d, ev) {
    clearLive();
    drawn.lassoG.replaceChildren();
    const ids = selIds();
    if (d.move && d.moved) {
      const dx = d.d[0] / PX, dy = -d.d[1] / PX; // page pixels (y down) -> molfile units
      if (dx || dy) commitPage((p) => PG.moveObjects(p, d.move, dx, dy)); else renderSelection();
      return;
    }
    if (d.shape && d.moved) { finishShape(d, ev); return; }
    if (d.hit) {
      if (!d.wasSelected) { renderSelection(); return; } // pressing it already selected it
      if (!d.shift && isStructure(d.hit.id)) setActive(d.hit.id, true); // clicking one of several selected
      if (d.shift) selectObjects(ids.filter((i) => i !== d.hit.id));
      else if (d.hit.kind === "atom" && ids.length === 1 && isStructure(d.hit.id)) {
        // a second click on the same atom selects that atom (selection masses)
        setSelection({ kind: "atoms", atoms: [d.hit.index] });
      } else renderSelection();
      return;
    }
    if (!d.shift && state.selection) setSelection(null);
  }

  function selectObjects(ids) {
    setSelection(ids.length ? { kind: "objects", ids } : null);
  }

  // Marquee or lasso released: objects wholly inside are selected; a shape
  // that covers only part of one structure selects those atoms (today's
  // rectangle).
  function finishShape(d, ev) {
    let inside;
    if (d.shape === "lasso") {
      if (d.pts.length < 3) { if (!d.shift) setSelection(null); return; }
      inside = PG.pointInPolygon(d.pts);
    } else {
      const q = svgPoint(ev.clientX, ev.clientY);
      if (!q) return;
      const x0 = Math.min(d.p0[0], q[0]), x1 = Math.max(d.p0[0], q[0]), y0 = Math.min(d.p0[1], q[1]), y1 = Math.max(d.p0[1], q[1]);
      inside = ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    }
    const r = PG.objectsInShape(state.page, inside), prev = d.shift ? selIds() : [];
    if (r.ids.length) { selectObjects([...new Set([...prev, ...r.ids])]); return; }
    const partial = Object.keys(r.atoms);
    if (partial.length === 1 && !prev.length) {
      setActive(partial[0], true);
      setSelection({ kind: "atoms", atoms: r.atoms[partial[0]] });
      return;
    }
    if (!d.shift) setSelection(null);
  }

  // ---- selection: boxes, bar, rotate / flip / duplicate / delete ----------------
  const boxOfObject = (id) => {
    const s = byId(id);
    if (s) return U.bbox(geomOf(s.molblock).pts, 6);
    const a = state.page.annotations.find((x) => x.id === id);
    if (!a) return null;
    const b = A.annotationBBox(a);
    return { x: b.x * PX - 4, y: -(b.y + b.h) * PX - 4, w: b.w * PX + 8, h: b.h * PX + 8 };
  };

  function renderSelection() {
    const D = drawn;
    if (!D) { selbar.hidden = true; return; }
    const boxes = selIds().map(boxOfObject).filter(Boolean);
    D.selG.replaceChildren(...boxes.map((b) => svgNode("rect", { class: "selbox", x: b.x, y: b.y, width: b.w, height: b.h })));
    const arr = selectedArrow();
    arrowBar.hidden = !arr;
    if (arr) {
      nogoBtn.setAttribute("aria-pressed", String(arr.nogo === "cross"));
      kindSel.value = arr.kind;
      if (state.tool === "select" && state.mode !== "edit") D.selG.append(...arrowHandles(arr));
    }
    if (!boxes.length || state.dim === "3d") { D.selBox = null; selbar.hidden = true; return; }
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
    D.selBox = { x: x0, y: y0, w: Math.max(...boxes.map((b) => b.x + b.w)) - x0, h: Math.max(...boxes.map((b) => b.y + b.h)) - y0 };
    placeSelbar();
  }

  // The bar floats above the selection's box (below it when there is no room).
  function placeSelbar() {
    const D = drawn;
    if (liveOn()) return;
    if (!D || !D.selBox) { selbar.hidden = true; return; }
    const m = D.svg.getScreenCTM();
    if (!m) return;
    const host = $("drawing").getBoundingClientRect(), b = D.selBox;
    const tl = new DOMPoint(b.x, b.y).matrixTransform(m), br = new DOMPoint(b.x + b.w, b.y + b.h).matrixTransform(m);
    selbar.hidden = false;
    const w = selbar.offsetWidth, hh = selbar.offsetHeight;
    const left = Math.max(4, Math.min((tl.x + br.x) / 2 - host.left - w / 2, host.width - w - 4));
    let top = tl.y - host.top - hh - 8;
    if (top < 4) top = Math.min(br.y - host.top + 8, host.height - hh - 4);
    selbar.style.left = left + "px";
    selbar.style.top = Math.max(4, top) + "px";
  }

  // The selection's box centre, molfile units.
  function selectionCentre(ids) {
    const b = PG.objectsBBox(state.page, ids);
    return [b.x + b.w / 2, b.y + b.h / 2];
  }
  function flipSelection(axis) {
    const ids = selIds();
    if (!ids.length) return;
    const c = selectionCentre(ids);
    commitPage((p) => PG.flipObjects(p, ids, axis, c));
  }
  function deleteSelection() {
    const ids = selIds();
    if (!ids.length) return;
    commitPage((p) => { PG.removeObjects(p, ids); state.selection = null; });
    syncInput();
  }
  // Add copies of `payload` (offset by n steps); they become the selection.
  function pastePage(payload, n) {
    const probe = PG.createPage(), probeIds = PG.pastePayload(probe, payload, [0, 0]);
    if (!probeIds.length) return false; // not ours
    // the n-th copy goes beside the original, clear of it (its width plus two
    // bond lengths to the right each time), so the copy and the original never
    // overlap and a press can only grab the copy
    const bb = PG.objectsBBox(probe, probeIds), off = n * (bb.w + 3);
    commitPage((p) => {
      const ids = PG.pastePayload(p, payload, [off, 0]);
      const first = ids.find((id) => p.structures.some((s) => s.id === id));
      if (first) p.active = first;
      state.selection = { kind: "objects", ids };
    });
    syncInput();
    // the copy is selected so it can be dragged away: only the Select tool drags
    // objects (Pan would move the whole view, copy and original together)
    if (state.tool !== "select") setTool("select");
    // bring the copy into view, keeping what was on screen
    const vb = viewBoxNow(), pts = state.selection ? state.selection.ids.filter(isStructure).flatMap((id) => geomOf(byId(id).molblock).pts) : [];
    if (vb && pts.length && state.dim === "2d") {
      const b = U.bbox(pts, 1.5 * PX);
      if (b.x < vb.x || b.y < vb.y || b.x + b.w > vb.x + vb.w || b.y + b.h > vb.y + vb.h) {
        const x0 = Math.min(vb.x, b.x), y0 = Math.min(vb.y, b.y);
        setViewBox(drawn.svg, { x: x0, y: y0, w: Math.max(vb.x + vb.w, b.x + b.w) - x0, h: Math.max(vb.y + vb.h, b.y + b.h) - y0 }, true);
      }
    }
    return true;
  }
  let clip = null, pasteN = 0; // the in-page clipboard (writeText may be refused)
  function copySelection() {
    const ids = selIds();
    if (!ids.length) return false;
    clip = PG.copyPayload(state.page, ids);
    pasteN = 0;
    const pinId = ids.find(isStructure);
    if (pinId && nmr) nmr.pin(pinId); // copying a structure pins it as the NMR subject
    try {
      const pr = navigator.clipboard && navigator.clipboard.writeText(clip);
      if (pr && pr.catch) pr.catch(() => {});
    } catch (e) { /* the in-page copy stays */ }
    return true;
  }
  function duplicateSelection() {
    const ids = selIds();
    if (ids.length) pastePage(PG.copyPayload(state.page, ids), 1);
  }
  const isPayload = (text) => { try { return JSON.parse(text).kind === "peptide-draw-objects"; } catch (e) { return false; } };

  function buildSelbar() {
    const mk = (name, label, fn, cls) => {
      const b = h("button", { type: "button", title: label, "aria-label": label, class: cls || null }, icon(name));
      if (fn) b.addEventListener("click", fn);
      return b;
    };
    const rot = mk("rotate", "Rotate: drag (Shift: 15° steps)", null, "rotate");
    rot.addEventListener("pointerdown", (ev) => {
      const ids = selIds();
      if (ev.button !== 0 || !ids.length || !drawn) return;
      const c = selectionCentre(ids), cp = [c[0] * PX, -c[1] * PX], p0 = svgPoint(ev.clientX, ev.clientY);
      if (!p0) return;
      closePopover();
      drag = { x: ev.clientX, y: ev.clientY, moved: false, rotate: { ids, c, cp, a0: Math.atan2(p0[1] - cp[1], p0[0] - cp[0]), deg: 0 } };
      rot.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    // keyboard: Enter / Space turns the selection 15° anticlockwise
    rot.addEventListener("click", (ev) => {
      const ids = selIds();
      if (ev.detail === 0 && ids.length) { const c = selectionCentre(ids); commitPage((p) => PG.rotateObjects(p, ids, Math.PI / 12, c)); }
    });
    nogoBtn = h("button", { type: "button", class: "nogo", "aria-pressed": "false", title: "No-go: cross out the arrow" }, "No-go");
    nogoBtn.addEventListener("click", () => editArrow((a) => { if (a.nogo === "cross") delete a.nogo; else a.nogo = "cross"; }));
    kindSel = h("select", { "aria-label": "Arrow kind", title: "Arrow kind" }, ARROW_KINDS.map(([v, label]) => h("option", { value: v }, label)));
    kindSel.addEventListener("change", () => editArrow((a) => {
      a.kind = kindSel.value; // the ends stay; a curved arrow needs some bend to look curved
      if (a.kind === "curved" && !a.bend) a.bend = defaultBend(a.tail, a.head);
    }));
    arrowBar = h("span", { class: "arrowbar", hidden: "" }, nogoBtn, kindSel);
    selbar.replaceChildren(rot,
      mk("flipH", "Flip horizontal", () => flipSelection("h")),
      mk("flipV", "Flip vertical", () => flipSelection("v")),
      mk("duplicate", "Duplicate (Ctrl+D)", duplicateSelection),
      mk("trash", "Delete (Delete)", deleteSelection, "danger"),
      arrowBar);
  }

  // ---- Eraser ---------------------------------------------------------------------
  // Press on an atom, bond or annotation to mark it; dragging marks everything
  // the pointer passes over (nothing changes yet); release erases it all in one
  // commitPage. Marking uses pageHit (memoised geometry), never a molblock parse
  // that was not already cached.
  const ERASE_STEP = 6; // page px between probes along a fast drag
  function eraseDown(ev) {
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) return;
    drag = { erase: true, last: p, hits: new Map(), x: ev.clientX, y: ev.clientY };
    eraseProbe(p);
  }
  function eraseProbe(p) {
    const hit = pageHit(p);
    if (!hit) return;
    const key = hit.kind === "annotation" ? "a:" + hit.id : hit.kind + ":" + hit.id + ":" + hit.index;
    if (drag.hits.has(key)) return;
    drag.hits.set(key, hit);
    let mark;
    if (hit.kind === "annotation") {
      const b = boxOfObject(hit.id);
      if (b) mark = svgNode("rect", { class: "erasemark", x: b.x, y: b.y, width: b.w, height: b.h });
    } else {
      const geo = geomOf(byId(hit.id).molblock);
      if (hit.kind === "atom") {
        const q = geo.pts[hit.index];
        mark = svgNode("circle", { class: "erasemark", cx: q[0], cy: q[1], r: 0.3 * 1.5 * PX });
      } else {
        const b = geo.g.bonds[hit.index], P = geo.pts[b.a], Q = geo.pts[b.b];
        mark = svgNode("line", { class: "erasemark bondmark", x1: P[0], y1: P[1], x2: Q[0], y2: Q[1] });
      }
    }
    if (mark) drawn.lassoG.append(mark);
  }
  function eraseMove(ev) {
    const q = svgPoint(ev.clientX, ev.clientY);
    if (!q) return;
    const a = drag.last, n = Math.max(1, Math.ceil(Math.hypot(q[0] - a[0], q[1] - a[1]) / ERASE_STEP));
    for (let i = 1; i <= n; i++) eraseProbe([a[0] + (q[0] - a[0]) * i / n, a[1] + (q[1] - a[1]) * i / n]);
    drag.last = q;
  }
  function eraseUp(d) {
    if (drawn) drawn.lassoG.replaceChildren();
    if (!d.hits.size) return;
    const atoms = new Map(), bonds = new Map(), gone = [];
    for (const hit of d.hits.values()) {
      if (hit.kind === "annotation") { gone.push(hit.id); continue; }
      const into = hit.kind === "atom" ? atoms : bonds;
      if (!into.has(hit.id)) into.set(hit.id, []);
      into.get(hit.id).push(hit.index);
    }
    commitPage((p) => {
      for (const id of new Set([...atoms.keys(), ...bonds.keys()])) {
        const s = byIdIn(p, id);
        if (!s) continue;
        const r = PG.eraseFromStructure(s.molblock, { atoms: atoms.get(id) || [], bonds: bonds.get(id) || [] });
        if (!r.keep) { gone.push(id); continue; }
        s.molblock = r.keep;
        s.source = null; // no longer what the sequence builds
        for (const mb of r.split) PG.addStructure(p, { molblock: mb });
      }
      if (gone.length) PG.removeObjects(p, gone);
      if (state.selection && state.selection.kind !== "objects") state.selection = null; // chip and atom indices no longer fit
    });
    syncInput();
  }

  // ---- Arrows ---------------------------------------------------------------------
  const ARROW_MIN = 1.5 * PX; // one bond length, page px
  const SNAP = Math.PI / 12;  // 15°
  const r4 = (n) => Math.round(n * 1e4) / 1e4;
  const toUnits = (p) => [r4(p[0] / PX), r4(-p[1] / PX)];
  const toPx = (u) => [u[0] * PX, -u[1] * PX];
  const defaultBend = (t, hd) => r4(0.3 * Math.hypot(hd[0] - t[0], hd[1] - t[1]));

  // The moved end of an arrow whose other end stays at `fixed` (page px): the
  // pointer q, with the angle snapped to 15° unless Alt is held.
  function snapEnd(fixed, q, alt) {
    const dx = q[0] - fixed[0], dy = q[1] - fixed[1], len = Math.hypot(dx, dy);
    if (alt || !len) return q;
    const a = Math.round(Math.atan2(dy, dx) / SNAP) * SNAP;
    return [fixed[0] + len * Math.cos(a), fixed[1] + len * Math.sin(a)];
  }
  const selectedArrow = () => {
    const ids = selIds();
    const a = ids.length === 1 ? state.page.annotations.find((x) => x.id === ids[0]) : null;
    return a && a.type === "arrow" ? a : null;
  };
  function editArrow(fn) {
    const a = selectedArrow();
    if (!a) return;
    const id = a.id;
    commitPage((p) => { const t = p.annotations.find((x) => x.id === id); if (t) fn(t); });
  }
  function arrowPreview(draft) {
    const g = svgNode("g", { class: "arrowpreview", style: "color: var(--accent)" });
    g.append(...A.annotationElements(draft, PX).map(svgFrom));
    drawn.lassoG.replaceChildren(g);
  }
  function arrowDown(ev) {
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) return;
    drag = { arrow: true, p0: p, kind: state.arrowKind, draft: null, x: ev.clientX, y: ev.clientY };
  }
  function arrowMove(ev) {
    const q = svgPoint(ev.clientX, ev.clientY);
    if (!q) return;
    const head = snapEnd(drag.p0, q, ev.altKey);
    if (Math.hypot(head[0] - drag.p0[0], head[1] - drag.p0[1]) < ARROW_MIN) { drag.draft = null; drawn.lassoG.replaceChildren(); return; }
    const d = { type: "arrow", kind: drag.kind, tail: toUnits(drag.p0), head: toUnits(head) };
    if (d.kind === "curved") d.bend = defaultBend(d.tail, d.head);
    drag.draft = d;
    arrowPreview(d);
  }
  function arrowUp(d) {
    drawn.lassoG.replaceChildren();
    const draft = d.draft;
    if (!draft) return; // shorter than one bond: ignored
    commitPage((p) => {
      const id = PG.newId(p, "a");
      p.annotations.push({ id, ...draft });
      state.selection = { kind: "objects", ids: [id] };
    });
  }

  // ---- Bond and Chain tools ----------------------------------------------------
  // Bond: click empty page = new two-carbon structure; click an atom = extend it;
  // drag from an atom = snapped bond (onto another atom of the same structure:
  // a ring-closing bond); click a bond = change it. Chain: drag a zig-zag.
  // Edits go to the structure that was pressed (made active first).
  let lastBondClick = null; // for double-click on a bond with the Bond tool
  const BOND_ORDER = { single: [1, 0], double: [2, 0], triple: [3, 0], wedge: [1, 1], hash: [1, 6] };
  function bondDown(ev) {
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) return;
    const chain = state.tool === "chain";
    const hit = pageHit(p);
    if (hit && hit.kind === "annotation") return;
    if (hit && hit.kind === "bond" && chain) return;
    const geo = hit ? geomOf(byId(hit.id).molblock) : null;
    const startPx = hit && hit.kind === "atom" ? geo.pts[hit.index] : p;
    drag = { bondTool: true, chain, p0: p, hit, geo, startU: toUnits(startPx), startPx, x: ev.clientX, y: ev.clientY, moved: false, target: null };
  }
  // The preview and the release share this: where the bond (or chain) goes.
  function bondTarget(d, q) {
    if (d.chain) {
      const pts = PE.chainPoints(d.startU, toUnits(q)).map((u) => u.map(r4));
      return { pts, count: pts.length };
    }
    const h = d.hit && d.hit.kind === "atom" ? pageHit(q) : null;
    if (h && h.kind === "atom" && h.id === d.hit.id && h.index !== d.hit.index) return { atom: h.index, pts: [toUnits(d.geo.pts[h.index])] };
    return { pts: [PE.snapAngle(d.startU, toUnits(q)).map(r4)] };
  }
  function bondMove(ev) {
    if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 4) drag.moved = true;
    if (!drag.moved || (drag.hit && drag.hit.kind === "bond")) return;
    const q = svgPoint(ev.clientX, ev.clientY);
    if (!q) return;
    const t = drag.target = bondTarget(drag, q);
    const px = [drag.startPx, ...t.pts.map(toPx)];
    const g = svgNode("g", { class: "bondpreview" });
    g.append(svgNode("polyline", { points: px.map((r) => r[0].toFixed(1) + "," + r[1].toFixed(1)).join(" ") }));
    if (drag.chain) {
      const label = svgNode("text", { x: q[0] + 12, y: q[1] - 8 });
      label.textContent = String(t.count + (drag.hit ? 0 : 1)); // atoms in the chain, the empty-page start included
      g.append(label);
    }
    drawn.lassoG.replaceChildren(g);
  }
  // The end of the clicked bond where a wedge or hash begins: the end clicked
  // (outer thirds); on the middle, the end with more neighbours (a tie keeps the
  // bond as it is: undefined).
  function stereoStart(d) {
    const bi = d.hit.index, b = d.geo.g.bonds[bi];
    const A_ = d.geo.pts[b.a], B_ = d.geo.pts[b.b];
    const vx = B_[0] - A_[0], vy = B_[1] - A_[1];
    const t = ((d.p0[0] - A_[0]) * vx + (d.p0[1] - A_[1]) * vy) / (vx * vx + vy * vy || 1);
    if (t < 1 / 3) return b.a;
    if (t > 2 / 3) return b.b;
    const deg = (i) => d.geo.g.bonds.filter((x) => x.a === i || x.b === i).length;
    return deg(b.a) > deg(b.b) ? b.a : deg(b.b) > deg(b.a) ? b.b : undefined;
  }
  function bondUp(d, ev) {
    drawn.lassoG.replaceChildren();
    const [order, stereo] = BOND_ORDER[state.bondKind];
    if (d.hit && d.hit.kind === "bond") {
      if (d.moved) return;
      if (stereo) { editOnStructure(d.hit.id, { op: "setBondStereo", bond: d.hit.index, stereo, from: stereoStart(d) }); return; }
      // Single tool on a single bond: make it double. A second click on the same
      // bond within 500 ms (a double-click) toggles from the order before the
      // first click: single -> double, anything else -> single.
      const was = d.geo.g.bonds[d.hit.index].order, now = performance.now(), prev = lastBondClick;
      let to = order === 1 && was === 1 ? 2 : order;
      if (prev && prev.id === d.hit.id && prev.index === d.hit.index && now - prev.t < 500) { to = prev.was === 1 ? 2 : 1; lastBondClick = null; }
      else lastBondClick = { id: d.hit.id, index: d.hit.index, t: now, was };
      editOnStructure(d.hit.id, { op: "setBondOrder", bond: d.hit.index, order: to });
      return;
    }
    let t = d.target;
    if (!t && (d.moved || d.chain)) { const q = svgPoint(ev.clientX, ev.clientY); t = q && bondTarget(d, q); }
    if (d.hit) { // an atom
      const to = d.hit.index;
      let e;
      if (d.chain) e = { op: "addChain", from: to, points: t ? t.pts : PE.chainPoints(d.startU, d.startU) };
      else if (!d.moved || !t) e = { op: "addAtom", to, el: "C", order, stereo };
      else if (t.atom !== undefined) e = { op: "addBond", a: to, b: t.atom, order, stereo };
      else e = { op: "addAtom", to, el: "C", order, stereo, at: t.pts[0] };
      editOnStructure(d.hit.id, e);
      return;
    }
    // empty page: always a new structure, never an attachment
    if (state.busy) return;
    const s0 = d.startU;
    let pts;
    if (d.chain) pts = t ? t.pts : PE.chainPoints(s0, s0);
    else pts = [d.moved && t ? t.pts[0] : [r4(s0[0] + 1.5 * Math.cos(Math.PI / 6)), r4(s0[1] + 1.5 * Math.sin(Math.PI / 6))]];
    const atoms = [{ el: "C", x: s0[0], y: s0[1] }, ...pts.map((u) => ({ el: "C", x: u[0], y: u[1] }))];
    const bonds = pts.map((_, k) => ({ a: k, b: k + 1, order: d.chain ? 1 : order, stereo: d.chain ? 0 : stereo }));
    const molblock = PE.newStructureMolblock(atoms, bonds);
    commitPage((p) => {
      const s = PG.addStructure(p, { molblock, chipLabels: {}, source: null, name: null });
      p.active = s.id;
      state.selection = null;
      state.error = null;
    });
    syncInput();
  }
  // One edit op on structure `id`: it becomes active, then the worker applies it.
  function editOnStructure(id, e) {
    const s = byId(id);
    if (!s) return;
    if (state.busy) { pendingDraw = { gen: pageGen, id, e }; return; }
    if (id !== state.page.active) setActive(id);
    request({ kind: "edit", molblock: s.molblock, edit: e }, { target: id, keepSelection: true, keepView: true, chipLabels: s.chipLabels || {}, source: null });
  }

  // ---- Hover targeting and the Ring tool -----------------------------------------
  // With a drawing tool the thing a click would act on is lit as the cursor moves
  // (the same memoised hit test as a click, with the larger radii).
  const HOVER_TOOLS = new Set(["bond", "chain", "ring", "atom", "erase"]);
  let hoverKey = "";
  function clearHover() {
    hoverKey = "";
    if (drawn && drawn.hoverG && drawn.hoverG.firstChild) drawn.hoverG.replaceChildren();
  }
  function ringSpec(hit, p, dirU) {
    const [size, aromatic] = RING_SPEC[state.ringKind];
    const e = { op: "addRing", size, aromatic };
    if (hit && hit.kind === "atom") e.atom = hit.index; else if (hit && hit.kind === "bond") e.bond = hit.index; else e.at = toUnits(p);
    if (dirU !== undefined) e.dir = dirU;
    return e;
  }
  const ringGraph = (hit) => (hit ? geomOf(byId(hit.id).molblock).g : { atoms: [], bonds: [] });
  function ringOutline(pts) {
    return svgNode("polygon", { class: "ringpreview", points: pts.map((u) => toPx(u).map((v) => v.toFixed(1)).join(",")).join(" ") });
  }
  function hoverMove(ev) {
    if (!drawn || !drawn.fit || state.mode === "edit" || state.attach || !HOVER_TOOLS.has(state.tool) || !state.ready || ev.buttons) { clearHover(); return; }
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) { clearHover(); return; }
    let hit = pageHit(p);
    if (hit && hit.kind === "annotation") hit = null;
    if (hit && (state.tool === "chain" || state.tool === "atom") && hit.kind === "bond") hit = null;
    const ring = state.tool === "ring";
    const key = ring ? "r" + toUnits(p).join(",") : hit ? hit.kind + hit.id + ":" + hit.index : "";
    if (key === hoverKey) return;
    hoverKey = key;
    const parts = [];
    if (ring) {
      try { parts.push(ringOutline(PE.ringVertices(ringGraph(hit), ringSpec(hit, p)).pts)); } catch (e) { /* nothing to show */ }
    }
    if (hit) {
      const geo = geomOf(byId(hit.id).molblock);
      if (hit.kind === "atom") {
        const q = geo.pts[hit.index];
        parts.push(svgNode("circle", { class: "hovermark", cx: q[0], cy: q[1], r: 0.3 * 1.5 * PX }));
      } else {
        const b = geo.g.bonds[hit.index], P = geo.pts[b.a], Q = geo.pts[b.b];
        parts.push(svgNode("line", { class: "hovermark bondmark", x1: P[0], y1: P[1], x2: Q[0], y2: Q[1] }));
      }
    }
    drawn.hoverG.replaceChildren(...parts);
  }
  // Ring tool: click empty page = a ring; an atom = hang a ring from it; a bond =
  // fuse onto it. Dragging sets the direction (snapped to 30 degrees).
  function ringDown(ev) {
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) return;
    const hit = pageHit(p);
    if (hit && hit.kind === "annotation") return;
    const geo = hit ? geomOf(byId(hit.id).molblock) : null;
    let startPx = p;
    if (hit && hit.kind === "atom") startPx = geo.pts[hit.index];
    else if (hit) { const b = geo.g.bonds[hit.index], P = geo.pts[b.a], Q = geo.pts[b.b]; startPx = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2]; }
    drag = { ringTool: true, p0: p, hit, startPx, x: ev.clientX, y: ev.clientY, moved: false };
  }
  function ringDir(d, q) {
    const s = toUnits(d.startPx), u = toUnits(q), step = Math.PI / 6;
    return Math.round(Math.atan2(u[1] - s[1], u[0] - s[0]) / step) * step;
  }
  function ringMove(ev) {
    if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 4) drag.moved = true;
    if (!drag.moved) return;
    const q = svgPoint(ev.clientX, ev.clientY);
    if (!q) return;
    const g = svgNode("g", { class: "bondpreview" });
    try { g.append(ringOutline(PE.ringVertices(ringGraph(drag.hit), ringSpec(drag.hit, drag.p0, ringDir(drag, q))).pts)); } catch (e) { /* nothing to show */ }
    drawn.lassoG.replaceChildren(g);
  }
  function ringUp(d, ev) {
    drawn.lassoG.replaceChildren();
    let dir;
    if (d.moved) { const q = svgPoint(ev.clientX, ev.clientY); if (q) dir = ringDir(d, q); }
    const e = ringSpec(d.hit, d.p0, dir);
    if (d.hit) { editOnStructure(d.hit.id, e); return; }
    if (state.busy) return;
    const molblock = PE.newRingMolblock(e.size, e.aromatic, e.at, e.dir);
    commitPage((p) => {
      const s = PG.addStructure(p, { molblock, chipLabels: {}, source: null, name: null });
      p.active = s.id;
      state.selection = null;
      state.error = null;
    });
    syncInput();
  }

  // ---- Atom tool -----------------------------------------------------------------
  // Click an atom: set its element (or charge +1 / -1); click empty page: a new
  // structure of one atom. Same structure-first rules as the Bond tool.
  function loneAtomMolblock(u) {
    const sym = state.atomKind;
    const el = sym === "+" || sym === "-" ? "C" : sym;
    return PE.newStructureMolblock([{ el, x: u[0], y: u[1], charge: sym === "+" ? 1 : sym === "-" ? -1 : 0 }], []);
  }
  function atomDown(ev) {
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) return;
    const hit = pageHit(p);
    if (hit && (hit.kind === "annotation" || hit.kind === "bond")) return;
    drag = { atomTool: true, hit, p0: p, x: ev.clientX, y: ev.clientY };
  }
  function atomUp(d, ev) {
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) return;
    const sym = state.atomKind;
    if (d.hit && d.hit.kind === "atom") {
      const s = byId(d.hit.id);
      if (!s) return;
      let e;
      if (sym === "+" || sym === "-") {
        const cur = geomOf(s.molblock).g.atoms[d.hit.index].charge || 0;
        e = { op: "setCharge", atom: d.hit.index, charge: cur + (sym === "+" ? 1 : -1) };
      } else e = { op: "setElement", atom: d.hit.index, el: sym };
      editOnStructure(d.hit.id, e);
      return;
    }
    if (d.hit || state.busy) return;
    const molblock = loneAtomMolblock(toUnits(d.p0).map(r4));
    commitPage((p) => {
      const s = PG.addStructure(p, { molblock, chipLabels: {}, source: null, name: null });
      p.active = s.id;
      state.selection = null;
      state.error = null;
    });
    syncInput();
  }

  // End handles (and a bend handle on a curved arrow) of the selected arrow.
  function arrowHandles(a) {
    const mk = (which, at, cls) => {
      const c = svgNode("circle", { class: "handle " + cls, "data-handle": which, cx: at[0], cy: at[1], r: 6 });
      c.append(svgNode("title", {}));
      c.firstChild.textContent = which === "bend" ? "Bend" : which === "tail" ? "Move the tail" : "Move the head";
      return c;
    };
    const out = [mk("tail", toPx(a.tail), "endhandle"), mk("head", toPx(a.head), "endhandle")];
    if (a.kind === "curved") {
      const dx = a.head[0] - a.tail[0], dy = a.head[1] - a.tail[1], len = Math.hypot(dx, dy) || 1, b = a.bend || 0;
      out.push(mk("bend", toPx([(a.tail[0] + a.head[0]) / 2 - dy * b / len, (a.tail[1] + a.head[1]) / 2 + dx * b / len]), "bendhandle"));
    }
    return out;
  }
  function handleDown(ev, which) {
    const a = selectedArrow();
    if (!a || ev.button !== 0) return false;
    drag = { handleDrag: true, which, id: a.id, ann: JSON.parse(JSON.stringify(a)), draft: null, x: ev.clientX, y: ev.clientY };
    $("drawing").setPointerCapture(ev.pointerId);
    ev.preventDefault();
    return true;
  }
  function handleMove(ev) {
    const q = svgPoint(ev.clientX, ev.clientY), a = drag.ann;
    if (!q) return;
    const d = JSON.parse(JSON.stringify(a));
    if (drag.which === "bend") {
      const dx = a.head[0] - a.tail[0], dy = a.head[1] - a.tail[1], len = Math.hypot(dx, dy) || 1;
      const u = toUnits(q), mx = (a.tail[0] + a.head[0]) / 2, my = (a.tail[1] + a.head[1]) / 2;
      d.bend = r4(((u[0] - mx) * -dy + (u[1] - my) * dx) / len);
    } else {
      const fixed = toPx(drag.which === "tail" ? a.head : a.tail), moved = snapEnd(fixed, q, ev.altKey);
      if (Math.hypot(moved[0] - fixed[0], moved[1] - fixed[1]) < ARROW_MIN) return; // keep the last good length
      d[drag.which] = toUnits(moved);
    }
    drag.draft = d;
    // live: redraw this arrow and its handles; the page changes on release
    const g = [...drawn.anns.children].find((x) => x.getAttribute("data-id") === drag.id);
    if (g) g.replaceChildren(...A.annotationElements(d, PX).map(svgFrom));
    for (const c of [...drawn.selG.querySelectorAll("[data-handle]")]) c.remove();
    drawn.selG.append(...arrowHandles(d));
    selbar.hidden = true;
  }
  function handleUp(d) {
    if (!d.draft) { renderSelection(); return; }
    const draft = d.draft;
    commitPage((p) => {
      const i = p.annotations.findIndex((x) => x.id === d.id);
      if (i >= 0) p.annotations[i] = draft;
    });
  }

  // ---- Text captions ---------------------------------------------------------------
  // A real contenteditable box over the page, one <div class="ln"> per line and
  // <span class="b i sub sup"> per run (built with DOM calls only). The box is
  // parsed back into runs (lines of {text, bold, italic, sub, sup}) on commit
  // and when a format is applied to the selection. Click outside, blur or
  // Ctrl+Enter commit; Esc cancels; empty text means no annotation.
  const TEXT_SIZES = [8, 10, 12, 14, 18, 24];
  const TEXT_COLORS = [["currentColor", "Black"], ["#6e6062", "Grey"], ["#b3121c", "Red"], ["#2457c5", "Blue"], ["#a37d00", "Gold"], ["#1f8a4c", "Green"]];
  const CAPTION_PT = 14.4; // points per bond length: the page font size is size * 1.5*PX / CAPTION_PT

  function textDown(ev) {
    const p = svgPoint(ev.clientX, ev.clientY);
    if (!p) return;
    drag = { textClick: true, p0: p, moved: false, x: ev.clientX, y: ev.clientY };
  }
  function openTextAt(p) {
    const page = state.page, bondLen = 1.5 * PX;
    for (let k = page.annotations.length - 1; k >= 0; k--) {
      const a = page.annotations[k];
      if (a.type === "text" && A.hitAnnotation(a, p, 0.25 * bondLen, PX)) { openEditor(a); return; }
    }
    const st = state.textStyle, fs = st.size * bondLen / CAPTION_PT;
    // the click is where the first line's top-left sits (baseline a little lower)
    openEditor({ type: "text", at: toUnits([p[0], p[1] + 0.8 * fs]), size: st.size, align: st.align, color: st.color, lines: [[]] }, true);
  }

  const sameFlags = (a, b) => !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.sub === !!b.sub && !!a.sup === !!b.sup;
  const isBlock = (n) => n.nodeName === "DIV" || n.nodeName === "P";
  // The box's runs, plus the (line, ch) of each requested DOM point {node, offset}.
  function parseEditor(rootEl, marks) {
    const lines = [[]], out = marks.map(() => null);
    let fresh = true;
    const cur = () => lines[lines.length - 1];
    const chars = () => cur().reduce((n, r) => n + r.text.length, 0);
    const check = (node, off) => marks.forEach((m, k) => { if (!out[k] && m.node === node && m.offset === off) out[k] = { line: lines.length - 1, ch: chars() }; });
    const trailing = (br) => {
      for (let n = br; n.parentNode && n !== rootEl;) {
        if (n.nextSibling) return false;
        n = n.parentNode;
        if (n === rootEl) return false;
        if (isBlock(n)) return true;
      }
      return false;
    };
    const walk = (n, fl) => {
      if (n.nodeType === 3) {
        marks.forEach((m, k) => { if (!out[k] && m.node === n) out[k] = { line: lines.length - 1, ch: chars() + m.offset }; });
        const text = n.nodeValue;
        if (text) {
          const ln = cur(), last = ln[ln.length - 1], run = { text };
          for (const f of ["bold", "italic", "sub", "sup"]) if (fl[f]) run[f] = true;
          if (last && sameFlags(last, run)) last.text += text; else ln.push(run);
        }
        fresh = false;
        return;
      }
      if (n.nodeType !== 1) return;
      if (n.nodeName === "BR") { if (!trailing(n)) lines.push([]); return; }
      if (n !== rootEl && isBlock(n)) { if (fresh) fresh = false; else lines.push([]); }
      const cs = n.style || {}, cl = n.classList;
      const f2 = Object.assign({}, fl);
      if (n.nodeName === "B" || n.nodeName === "STRONG" || cl.contains("b") || cs.fontWeight === "bold" || +cs.fontWeight >= 600) f2.bold = true;
      if (n.nodeName === "I" || n.nodeName === "EM" || cl.contains("i") || cs.fontStyle === "italic") f2.italic = true;
      if (n.nodeName === "SUB" || cl.contains("sub")) { f2.sub = true; f2.sup = false; }
      if (n.nodeName === "SUP" || cl.contains("sup")) { f2.sup = true; f2.sub = false; }
      const kids = n.childNodes;
      for (let i = 0; i <= kids.length; i++) { check(n, i); if (i < kids.length) walk(kids[i], f2); }
    };
    walk(rootEl, {});
    return { lines, pos: out };
  }
  const trimLines = (lines) => {
    const out = lines.map((l) => l.map((r) => Object.assign({}, r)));
    while (out.length > 1 && !out[out.length - 1].length) out.pop();
    return out;
  };

  function renderEditorLines(lines) {
    ed.box.replaceChildren(...lines.map((line) => {
      const div = h("div", { class: "ln" });
      if (!line.length) div.append(document.createElement("br"));
      const short = { bold: "b", italic: "i", sub: "sub", sup: "sup" };
      for (const r of line) div.append(h("span", { class: Object.keys(short).filter((f) => r[f]).map((f) => short[f]).join(" ") }, r.text));
      return div;
    }));
  }
  function domPoint(pos) { // (line, ch) -> { node, offset } in the rendered box
    const ln = ed.box.children[Math.min(pos.line, ed.box.children.length - 1)];
    let acc = 0;
    for (const span of ln.children) {
      if (span.nodeName !== "SPAN") continue;
      const t = span.firstChild;
      if (!t) continue;
      const n = t.nodeValue.length;
      if (pos.ch <= acc + n) return { node: t, offset: pos.ch - acc };
      acc += n;
    }
    return { node: ln, offset: 0 };
  }
  function setEditorSel(s, e) {
    const a = domPoint(s), b = domPoint(e), sel = getSelection(), r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  const lineLen = (l) => l.reduce((n, r) => n + r.text.length, 0);

  function openEditor(ann, isNew) {
    if (!drawn) return;
    if (ed) commitEditor();
    const box = h("div", { class: "textbox", contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Caption text", spellcheck: "false" });
    const bar = h("div", { class: "textbar", role: "toolbar", "aria-label": "Caption format" });
    ed = { id: isNew ? null : ann.id, at: ann.at.slice(), size: ann.size, align: ann.align, color: ann.color, box, bar };
    renderEditorLines(ann.lines.length ? ann.lines : [[]]);
    buildTextbar();
    $("drawing").append(box, bar);
    syncEditorStyle();
    if (drawn) { drawn.annKey = null; render(); } // hides the caption being edited
    box.focus();
    const last = ann.lines.length ? ann.lines.length - 1 : 0, at = { line: last, ch: ann.lines.length ? lineLen(ann.lines[last]) : 0 };
    setEditorSel(at, at);

    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelEditor(); return; }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); commitEditor(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "b" || k === "i") { e.preventDefault(); applyFormat(k === "b" ? "bold" : "italic"); } else if (k === "u") e.preventDefault();
      }
    });
    box.addEventListener("paste", (e) => { // plain text only
      e.preventDefault();
      const text = ((e.clipboardData && e.clipboardData.getData("text/plain")) || "").replace(/\r\n?/g, "\n");
      text.split("\n").forEach((part, i) => {
        if (i) document.execCommand("insertParagraph");
        if (part) document.execCommand("insertText", false, part);
      });
    });
    box.addEventListener("drop", (e) => e.preventDefault());
    const out = (e) => {
      const to = e.relatedTarget;
      if (ed && ed.box === box && !(to && (box.contains(to) || bar.contains(to)))) commitEditor();
    };
    box.addEventListener("focusout", out);
    bar.addEventListener("focusout", out);
  }

  function buildTextbar() {
    const { bar } = ed;
    const keep = (b) => { b.addEventListener("mousedown", (e) => e.preventDefault()); return b; }; // keep the selection in the box
    const btn = (label, title, fn, attrs) => {
      const b = keep(h("button", Object.assign({ type: "button", title, "aria-label": title }, attrs), label));
      b.addEventListener("click", fn);
      return b;
    };
    const size = h("select", { "aria-label": "Size (pt)", title: "Size (pt)" }, TEXT_SIZES.map((n) => h("option", { value: String(n) }, n + " pt")));
    size.value = String(ed.size);
    size.addEventListener("change", () => { ed.size = +size.value; syncEditorStyle(); ed.box.focus(); });
    const aligns = [["left", "alignL", "Align left"], ["center", "alignC", "Align centre"], ["right", "alignR", "Align right"]].map(([v, ic, label]) => {
      const b = btn(icon(ic), label, () => { ed.align = v; syncEditorStyle(); }, { "aria-pressed": "false", "data-align": v });
      return b;
    });
    const fmt1 = [["B", "Bold (Ctrl+B)", "bold", "fbold"], ["I", "Italic (Ctrl+I)", "italic", "fitalic"], ["x₂", "Subscript", "sub", ""], ["x²", "Superscript", "sup", ""],
      ["H₂O", "Formula: subscript the digits and superscript the charge of the selected text", "formula", ""]]
      .map(([label, title, kind, cls]) => btn(label, title, () => applyFormat(kind), { class: cls }));
    const colors = TEXT_COLORS.map(([v, name]) => {
      const b = btn("", name, () => { ed.color = v; syncEditorStyle(); }, { class: "swatch", "aria-pressed": "false", "data-color": v });
      b.style.background = v === "currentColor" ? "var(--ink)" : v;
      return b;
    });
    bar.replaceChildren(size, ...aligns, h("span", { class: "sep" }), ...fmt1, h("span", { class: "sep" }), ...colors);
    bar.addEventListener("mousedown", (e) => { if (!e.target.closest("select")) e.preventDefault(); });
  }

  // Size, alignment and colour belong to the whole caption: show them, place the box.
  function syncEditorStyle() {
    if (!ed) return;
    const { box, bar } = ed;
    box.style.color = ed.color === "currentColor" ? "var(--ink)" : ed.color;
    box.style.textAlign = ed.align;
    for (const b of bar.querySelectorAll("[data-align]")) b.setAttribute("aria-pressed", String(b.dataset.align === ed.align));
    for (const b of bar.querySelectorAll("[data-color]")) b.setAttribute("aria-pressed", String(b.dataset.color === ed.color));
    placeEditor();
  }
  function placeEditor() {
    if (!ed || !drawn) return;
    const m = drawn.svg.getScreenCTM();
    if (!m) return;
    const host = $("drawing").getBoundingClientRect(), P = new DOMPoint(ed.at[0] * PX, -ed.at[1] * PX).matrixTransform(m);
    const fs = ed.size * 1.5 * PX / CAPTION_PT * m.a, box = ed.box;
    box.style.fontSize = fs + "px";
    box.style.left = P.x - host.left + "px";
    box.style.top = P.y - host.top - 0.9465 * fs + "px"; // the first baseline sits on `at`
    box.style.transform = ed.align === "center" ? "translateX(-50%)" : ed.align === "right" ? "translateX(-100%)" : "none";
    const r = box.getBoundingClientRect(), bar = ed.bar, w = bar.offsetWidth, hh = bar.offsetHeight;
    let top = r.top - host.top - hh - 8;
    if (top < 4) top = r.bottom - host.top + 8;
    bar.style.left = Math.max(4, Math.min(r.left - host.left, host.width - w - 4)) + "px";
    bar.style.top = top + "px";
  }

  // Apply a run format to the selected text (no selection: the caret's line).
  function applyFormat(kind) {
    if (!ed) return;
    const box = ed.box, sel = getSelection();
    if (!sel.rangeCount) { box.focus(); return; }
    const rg = sel.getRangeAt(0);
    if (!box.contains(rg.startContainer) || !box.contains(rg.endContainer)) { box.focus(); return; }
    const parsed = parseEditor(box, [{ node: rg.startContainer, offset: rg.startOffset }, { node: rg.endContainer, offset: rg.endOffset }]);
    if (!parsed.pos[0] || !parsed.pos[1]) return;
    const before = (a, b) => a.line < b.line || (a.line === b.line && a.ch <= b.ch);
    let [s, e] = before(parsed.pos[0], parsed.pos[1]) ? parsed.pos : [parsed.pos[1], parsed.pos[0]];
    const orig = [s, e], lines = parsed.lines;
    if (s.line === e.line && s.ch === e.ch) { s = { line: s.line, ch: 0 }; e = { line: s.line, ch: lineLen(lines[s.line]) }; }
    const cl = lines.map((l) => l.flatMap((r) => r.text.split("").map((c) => ({ c, bold: !!r.bold, italic: !!r.italic, sub: !!r.sub, sup: !!r.sup }))));
    const segs = [];
    for (let li = s.line; li <= e.line; li++) segs.push(cl[li].slice(li === s.line ? s.ch : 0, li === e.line ? e.ch : cl[li].length));
    const all = segs.flat();
    if (!all.length) return;
    if (kind === "bold" || kind === "italic") {
      const on = !all.every((c) => c[kind]);
      for (const c of all) c[kind] = on;
    } else if (kind === "sub" || kind === "sup") {
      const on = !all.every((c) => c[kind]);
      for (const c of all) { c.sub = false; c.sup = false; if (on) c[kind] = true; }
    } else if (kind === "formula") {
      for (const seg of segs) {
        let k = 0;
        for (const run of A.formulaRuns(seg.map((c) => c.c).join(""))) {
          for (let j = 0; j < run.text.length && k < seg.length; j++, k++) { seg[k].sub = !!run.sub; seg[k].sup = !!run.sup; }
        }
      }
    }
    const out = cl.map((l) => {
      const runs = [];
      for (const c of l) {
        const last = runs[runs.length - 1];
        if (last && sameFlags(last, c)) last.text += c.c;
        else { const r = { text: c.c }; for (const f of ["bold", "italic", "sub", "sup"]) if (c[f]) r[f] = true; runs.push(r); }
      }
      return runs;
    });
    renderEditorLines(out);
    box.focus();
    setEditorSel(orig[0], orig[1]);
    placeEditor();
  }

  function closeEditor() {
    const e = ed;
    ed = null;
    if (e) { e.box.remove(); e.bar.remove(); }
    if (drawn) drawn.annKey = null; // show the caption again
  }
  function cancelEditor() { closeEditor(); render(); }
  function commitEditor() {
    if (!ed) return;
    const e = ed, lines = trimLines(parseEditor(e.box, []).lines);
    closeEditor();
    state.textStyle = { size: e.size, align: e.align, color: e.color };
    if (!lines.some((l) => lineLen(l) && l.some((r) => r.text.trim()))) { // empty text: no annotation
      if (e.id) commitPage((p) => { PG.removeObjects(p, [e.id]); }); else render();
      return;
    }
    const next = { type: "text", at: e.at, size: e.size, align: e.align, color: e.color, lines };
    if (e.id) {
      const cur = state.page.annotations.find((a) => a.id === e.id);
      if (cur && ["at", "size", "align", "color", "lines"].every((k) => JSON.stringify(cur[k]) === JSON.stringify(next[k]))) { render(); return; }
      commitPage((p) => {
        const i = p.annotations.findIndex((a) => a.id === e.id);
        if (i >= 0) p.annotations[i] = Object.assign({ id: e.id }, next);
        state.selection = { kind: "objects", ids: [e.id] };
      });
    } else {
      commitPage((p) => {
        const id = PG.newId(p, "a");
        p.annotations.push(Object.assign({ id }, next));
        state.selection = { kind: "objects", ids: [id] };
      });
    }
  }

  // ---- "Make salt with…" and the piece menu ------------------------------------
  function syncInput() {
    const s = activeStructure();
    if (s && s.source && s.source.text != null) { $("input").value = s.source.text; grow($("input")); }
  }
  const pieceCount = (s) => M.G.components(geomOf(s.molblock).g).length;

  function attachClick(ev) {
    const p = svgPoint(ev.clientX, ev.clientY), hit = p && pageHit(p);
    if (!hit || !isStructure(hit.id) || hit.id === state.attach.id) return; // keep waiting
    if (!byId(state.attach.id)) { state.attach = null; render(); return; }
    const { id, atom } = state.attach, to = hit.id;
    state.attach = null;
    commitPage((pg) => {
      const from = pieceCount(byIdIn(pg, id)) > 1 ? PG.separatePiece(pg, id, atom) : id;
      PG.attachPiece(pg, from, to);
      state.selection = null;
    });
    syncInput();
  }

  function pieceMenu(hit, x, y) {
    const s = byId(hit.id);
    if (!s) return;
    const g = geomOf(s.molblock).g, atom = hit.kind === "atom" ? hit.index : g.bonds[hit.index].a;
    const items = [];
    if (pieceCount(s) > 1) {
      items.push(btn("Separate structure", () => {
        closePopover();
        commitPage((pg) => { PG.separatePiece(pg, s.id, atom); state.selection = null; });
      }, { class: "secondary small menuitem", title: "Make this piece its own structure" }));
    }
    if (nmr) {
      items.push(btn("Predict NMR", () => {
        closePopover();
        nmr.pin(s.id);
        nmr.open();
        render();
      }, { class: "secondary small menuitem", title: "Pin this structure as the subject of the NMR panel and show it" }));
    }
    if (state.page.structures.length > 1) {
      items.push(btn("Make salt with…", () => {
        closePopover();
        state.attach = { id: s.id, atom };
        render();
      }, { class: "secondary small menuitem", title: "Then click the structure to attach this piece to" }));
    }
    if (!items.length) items.push(h("p", { class: "muted small", text: "One piece. Add another structure to make a salt." }));
    openPopover(x, y, h("p", { class: "pop-title", text: "Structure" }), h("div", { class: "pop-col" }, ...items));
  }

  // ---- edits -----------------------------------------------------------------
  function edit(e) {
    if (state.busy || !state.view) return;
    request({ kind: "edit", molblock: state.view.molblock, edit: e }, { keepSelection: true, chipLabels: state.chipLabels, source: null });
  }

  // Undo/redo restore a page snapshot: no worker layout, only views that are
  // not cached are asked for. A chip selection stays if it still fits.
  function restore(dir) {
    if (state.busy) return;
    if (ed) cancelEditor();
    const cur = PG.snapshotPage(state.page);
    const t = U[dir](state.history, cur);
    if (!t) return;
    // The step between t and cur is the same change either way: tag cur like t.
    const pageOp = !!t.pageOp;
    if (pageOp) cur.pageOp = true;
    const oldSel = state.selection, wasActive = state.page.active;
    state.page = PG.restorePage(t);
    pageGen++;
    delete state.page.pageOp;
    state.dirty = true;
    closePopover();
    state.attach = null;
    const v = state.view;
    if (oldSel && oldSel.kind === "objects") {
      const live = new Set([...state.page.structures.map((s) => s.id), ...state.page.annotations.map((a) => a.id)]);
      const ids = oldSel.ids.filter((id) => live.has(id));
      state.selection = ids.length ? { kind: "objects", ids } : null;
    } else if (oldSel && oldSel.kind === "atoms" && pageOp && wasActive === state.page.active && activeStructure()) {
      const n = geomOf(activeStructure().molblock).pts.length;
      state.selection = oldSel.atoms.every((i) => i < n) ? oldSel : null;
    } else {
      state.selection = oldSel && oldSel.kind === "chips" && v && wasActive === state.page.active && oldSel.to <= v.chips.length ? oldSel : null;
    }
    // Undoing a build resets the view box; a page-only change keeps it (R12).
    if (!pageOp) state.refit = true;
    syncInput();
    ensureViews();
    render();
  }

  function swapResidue(pos, code) {
    if (state.busy || !state.view) return;
    const labels = Object.assign({}, state.chipLabels);
    delete labels[String(pos)];
    request({ kind: "swap", model: state.view.model, pos, code }, { chipLabels: labels, source: null, keepSelection: true });
  }

  function renameChip(pos, name) {
    if (state.busy || !state.view) return;
    const labels = Object.assign({}, state.chipLabels);
    const t = String(name).trim();
    if (t) labels[String(pos)] = t; else delete labels[String(pos)];
    request({ kind: "molblock", molblock: state.view.molblock }, { chipLabels: labels, source: state.source, keepSelection: true });
  }

  // ---- popovers (atom edit, chip menu, swap picker, rename) -------------------
  let pop = null;
  function closePopover() {
    if (pop) { pop.remove(); pop = null; }
  }
  function openPopover(x, y, ...kids) {
    closePopover();
    pop = h("div", { class: "popover", role: "dialog" }, ...kids);
    document.body.append(pop);
    // Keep it on screen.
    const r = pop.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
    pop.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
    const first = pop.querySelector("input, select, button");
    if (first) first.focus();
    return pop;
  }
  const btn = (text, fn, attrs) => {
    const b = h("button", Object.assign({ type: "button", class: "secondary small" }, attrs || {}), text);
    b.addEventListener("click", fn);
    return b;
  };

  function atomPopover(i, x, y) {
    const a = drawn.g.atoms[i];
    const els = ["C", "N", "O", "S", "H", "R"].map((el) => btn(el, () => edit({ op: "setElement", atom: i, el }),
      { class: "secondary small el" + (a.el === el ? " current" : ""), title: el === "R" ? "Change to an R group (truncation point; left out of masses)" : `Change to ${el}` }));
    openPopover(x + 8, y + 8,
      h("p", { class: "pop-title", text: `Atom ${i + 1} · ${a.el}` }),
      h("div", { class: "pop-row" }, ...els),
      h("div", { class: "pop-row" },
        btn("Add atom", () => edit({ op: "addAtom", to: i, el: "C" }), { title: "Add a carbon bonded to this atom" }),
        btn("Delete", () => edit({ op: "removeAtom", atom: i }), { class: "secondary small danger" })));
  }

  function chipMenu(pos, x, y) {
    const c = state.view && state.view.chips[pos - 1];
    if (!c) return;
    const items = [btn("Swap residue…", () => swapPicker(pos, x, y), { class: "secondary small menuitem" })];
    if (c.kind === "custom") items.push(btn("Rename", () => renamePicker(pos, x, y), { class: "secondary small menuitem" }));
    openPopover(x, y, h("p", { class: "pop-title", text: `Residue ${pos}: ${c.label}` }), h("div", { class: "pop-col" }, ...items));
  }

  function swapPicker(pos, x, y) {
    const sel = h("select", { "aria-label": "New residue" },
      state.residues.map((r) => h("option", { value: r.code, text: `${r.code} — ${r.name}` })));
    const cur = state.view.chips[pos - 1];
    if (cur && state.residues.some((r) => r.code === cur.label)) sel.value = cur.label;
    const go = () => swapResidue(pos, sel.value);
    sel.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    openPopover(x, y, h("p", { class: "pop-title", text: `Swap residue ${pos}` }),
      h("div", { class: "pop-row" }, sel, btn("Swap", go, { class: "small" })));
  }

  function renamePicker(pos, x, y) {
    const c = state.view.chips[pos - 1];
    const input = h("input", { type: "text", value: c.label, "aria-label": "Chip name", maxlength: "40", spellcheck: "false" });
    const go = () => renameChip(pos, input.value);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    openPopover(x, y, h("p", { class: "pop-title", text: `Name residue ${pos}` }),
      h("div", { class: "pop-row" }, input, btn("Rename", go, { class: "small" })),
      h("p", { class: "muted small", text: "Empty name: back to the formula label." }));
    input.select();
  }

  // ---- chips -----------------------------------------------------------------
  function renderChips() {
    const strip = $("chips");
    const row = $("chip-row");
    const v = state.view;
    if (!v || !v.hasResidues) {
      row.replaceChildren(v ? h("span", { class: "muted small", text: "No residues: drawn as a plain structure." }) : "");
      $("chip-arcs").replaceChildren();
      strip.classList.toggle("has-bridges", false);
      return;
    }
    const sel = state.selection;
    const inSel = (p) => sel && sel.kind === "chips" && p >= sel.from && p <= sel.to;
    const kids = v.chips.map((c) => {
      const cls = ["rchip", c.kind, c.d ? "d" : "", c.mod ? "mod" : "", inSel(c.pos) ? "selected" : ""].filter(Boolean).join(" ");
      const name = (c.d ? "D-" : "") + c.label;
      const title = `Residue ${c.pos}: ${c.mod ? (c.d ? "D-" : "") + c.mod : name}` +
        (c.kind === "custom" ? " (custom: not in the residue library)" : c.kind === "nonstandard" ? " (non-standard)" : "") +
        ". Click to focus, shift-click to extend, right-click for more.";
      const label = h("span", { class: "lbl" }, name);
      if (c.mod) label.append(h("small", { text: c.mod.slice(c.mod.indexOf("(")) }));
      return h("button", { class: cls, type: "button", title, "data-pos": String(c.pos), "aria-pressed": String(!!inSel(c.pos)) },
        h("span", { class: "pos", text: String(c.pos) }), label);
    });
    for (const ion of v.counterions) kids.push(h("span", { class: "salt", title: "Counterion: " + M.F.hill(ion.formula) }, "· " + ion.name));
    for (const o of v.others) kids.push(h("span", { class: "salt", title: "Other component" }, "· " + M.F.hill(o.formula)));
    row.replaceChildren(...kids);
    strip.classList.toggle("has-bridges", v.model.bridges.length > 0);
    requestAnimationFrame(drawArcs);
  }

  // Bridges as arcs between chips, in --bridge (an SVG over the chip row).
  function drawArcs() {
    const svg = $("chip-arcs");
    const v = state.view;
    svg.replaceChildren();
    if (!v || !v.hasResidues || !v.model.bridges.length) return;
    const row = $("chip-row");
    const rowBox = row.getBoundingClientRect();
    svg.setAttribute("width", row.scrollWidth);
    svg.setAttribute("height", 16);
    for (const b of v.model.bridges) {
      const ca = row.querySelector(`[data-pos="${b.a}"]`), cb = row.querySelector(`[data-pos="${b.b}"]`);
      if (!ca || !cb) continue;
      const x = (el) => { const r = el.getBoundingClientRect(); return r.left - rowBox.left + r.width / 2; };
      const x1 = x(ca), x2 = x(cb);
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", `M ${x1} 16 C ${x1} 2, ${x2} 2, ${x2} 16`);
      p.setAttribute("class", "arc");
      const t = document.createElementNS(NS, "title");
      t.textContent = `${b.type} bridge ${b.a}–${b.b}`;
      p.append(t);
      svg.append(p);
    }
  }

  // ---- error under the input bar ---------------------------------------------
  function renderError() {
    const box = $("error");
    const e = state.error;
    if (!e) { box.hidden = true; box.replaceChildren(); return; }
    const kids = [h("p", { class: "msg", text: e.message })];
    if (e.token && e.text) {
      const i = M.V.locateToken(e.text, e.token, e.position);
      if (i >= 0) {
        const max = 140; // keep long SMILES readable: show the region around the token
        const a = Math.max(0, i - max / 2), b = Math.min(e.text.length, i + e.token.length + max / 2);
        kids.push(h("p", { class: "echo" },
          a > 0 ? "…" : "", e.text.slice(a, i),
          h("mark", { text: e.token }),
          e.text.slice(i + e.token.length, b), b < e.text.length ? "…" : "",
          e.position ? h("span", { class: "where", text: ` position ${e.position}` }) : null));
      }
    }
    // An export failure changed nothing, so it gets no "previous structure" note.
    if (state.view && !e.export) kids.push(h("p", { class: "muted small", text: "The previous structure is still shown." }));
    box.replaceChildren(...kids);
    box.hidden = false;
  }

  // ---- side panel ------------------------------------------------------------
  function section(title, ...kids) {
    return h("section", { class: "block" }, h("h4", { text: title }), ...kids);
  }

  function selectionBlock(v) {
    if (state.selection && state.selection.kind === "objects") return null;
    const info = U.selectionInfo(v, state.selection, selectionAtomList());
    if (!info) return null;
    const kids = [];
    if (info.residues) kids.push(kv(info.count === 1 ? "Residue" : `Residues (${info.count})`, info.residues));
    else kids.push(h("p", { class: "muted small", text: "No residues in the selection." }));
    if (state.selection.kind === "atoms") kids.push(kv("Atoms", String(info.atoms)));
    for (const b of info.bridges) {
      kids.push(kv("Bridge", `${b.type} ${b.a}–${b.b}` + (b.inside ? "" : " (one end outside)")));
    }
    if (!info.bridges.length && info.residues) kids.push(kv("Bridge", "none"));
    // Formula and molecular weight of the highlighted atoms: every bond cut by
    // the selection (and every R drawn in it) is an R group, left out of the
    // masses; "R = H" caps each R with a hydrogen.
    const fm = M.V.fragmentMasses(v, selectionAtomList());
    if (fm) {
      const rTxt = fm.rCount ? ` + ${fm.rCount} R` : "";
      kids.push(kv("Formula", h("span", null, formulaNode(fm.hill), rTxt)));
      kids.push(kv(h("span", null, "MW ", h("em", { text: "avg" })), fmt(fm.avg, 2)));
      kids.push(kv(h("span", null, "Mass ", h("em", { text: "mono" })), fmt(fm.mono, 4)));
      if (fm.rCount) {
        kids.push(kv(h("span", null, "With R = H ", h("em", { text: "avg" })), fmt(fm.avgH, 2), "sub"));
        kids.push(kv(h("span", null, "With R = H ", h("em", { text: "mono" })), fmt(fm.monoH, 4), "sub"));
        const why = fm.cut ? `${fm.cut} bond${fm.cut > 1 ? "s" : ""} cut by the selection` : "";
        const drawnR = fm.rCount - fm.cut;
        const parts = [why, drawnR ? `${drawnR} R drawn` : ""].filter(Boolean).join(", ");
        kids.push(h("p", { class: "muted small", text: `R groups (${parts}) are not counted in MW or mass.` }));
      }
    }
    const show = btn("Show all", () => setSelection(null), { class: "link" });
    kids.push(h("p", { class: "small" }, show, h("span", { class: "muted", text: " · or press Esc" })));
    return h("section", { class: "block selblock" }, h("h4", { text: "Selection" }), ...kids);
  }

  // Page block (2+ structures): one row per structure; click to make it active.
  function pageBlock() {
    const list = state.page.structures;
    if (list.length < 2) return null;
    const rows = list.map((s, i) => {
      const v = structureView(s), failed = viewFailed.get(viewKey(s));
      const on = s.id === state.page.active;
      const label = s.name || (v && v.one && v.one.text) || (v && v.free && v.free.hill) || `Structure ${i + 1}`;
      const kids = [h("span", { class: "pname", text: label, title: label })];
      if (v && v.free) kids.push(h("span", { class: "pformula" }, formulaNode(v.free.hill)), h("span", { class: "pmw", text: fmt(v.free.avg, 2) }));
      else kids.push(h("span", { class: "pnote muted small", text: failed ? "could not be analysed: " + failed : "analysing…" }));
      const b = h("button", { type: "button", class: "pagerow" + (on ? " active" : ""), "aria-current": on ? "true" : null,
        title: on ? "The active structure" : "Make this the active structure" }, ...kids);
      b.addEventListener("click", () => setActive(s.id));
      return b;
    });
    return h("section", { class: "block pageblock" },
      h("h4", null, "Page ", h("span", { class: "muted small", text: "· formula · MW avg" })), ...rows);
  }

  // ---- NMR panel (lib/nmrpanel.js; prediction runs in workernmr.js) -----------------
  const structLabel = (s, i) => {
    const v = structureView(s);
    return s.name || (v && v.one && v.one.text) || (v && v.free && v.free.hill) || `Structure ${i + 1}`;
  };
  const nmr = window.PeptideNmrPanel ? window.PeptideNmrPanel.create({
    root: $("nmr"),
    structures: () => state.page.structures.map((s, i) => {
      const v = structureView(s);
      return { id: s.id, name: structLabel(s, i), key: viewKey(s), view: v ? Object.assign({}, v, { molblock: s.molblock }) : null };
    }),
    activeId: () => state.page.active,
    select(id, atoms) {
      if (id !== state.page.active) setActive(id, true);
      setSelection(atoms && atoms.length ? { kind: "atoms", atoms: atoms.slice() } : null);
    },
    onHide: () => { nmr.close(); render(); },
    onNumbers: () => render(),
  }) : null;

  function renderSide() {
    const side = $("side");
    const v = state.view;
    const pb = pageBlock();
    if (!v) {
      const s = activeStructure(), failed = s && viewFailed.get(viewKey(s));
      const text = !s ? "Numbers appear here once a structure is built."
        : failed ? "This structure could not be analysed: " + failed : "Analysing…";
      side.replaceChildren(...[pb, h("p", { class: "muted small", text })].filter(Boolean));
      return;
    }
    const f = v.free;
    const blocks = [];
    if (pb) blocks.push(pb);

    const selBlock = selectionBlock(v);
    if (selBlock) blocks.push(selBlock);

    // Molecule: formula and masses, free peptide and (if different) as pasted.
    const mol = [
      kv(v.rGroups ? "Formula · without R" : v.hasResidues ? "Formula · free peptide" : "Formula", formulaNode(f.hill)),
      kv(h("span", null, "Mass ", h("em", { text: "mono" })), fmt(f.mono, 4)),
      kv(h("span", null, "Mass ", h("em", { text: "avg" })), fmt(f.avg, 2)),
    ];
    if (f.labelNote) mol.push(h("p", { class: "muted small", text: f.labelNote }));
    if (v.rGroups) {
      mol.push(h("p", { class: "muted small", text: `This structure has ${v.rGroups} R group${v.rGroups > 1 ? "s" : ""} (truncation point${v.rGroups > 1 ? "s" : ""}); the formula and masses leave ${v.rGroups > 1 ? "them" : "it"} out. Residue names next to an R may not be meaningful.` }));
      const whole = M.V.fragmentMasses(v, v.peptideAtoms || M.G.parseMolblock(v.molblock).atoms.map((_, i) => i));
      if (whole) {
        mol.push(kv(h("span", null, "With R = H ", h("em", { text: "avg" })), fmt(whole.avgH, 2), "sub"));
        mol.push(kv(h("span", null, "With R = H ", h("em", { text: "mono" })), fmt(whole.monoH, 4), "sub"));
      }
    }
    if (v.pasted) {
      mol.push(kv("Formula · as pasted", formulaNode(v.pasted.hill), "sub"));
      mol.push(kv(h("span", null, "As pasted ", h("em", { text: "mono" })), fmt(v.pasted.mono, 4), "sub"));
      mol.push(kv(h("span", null, "As pasted ", h("em", { text: "avg" })), fmt(v.pasted.avg, 2), "sub"));
      const parts = [...v.counterions.map((c) => `${c.name} (${M.F.hill(c.formula)})`), ...v.others.map((o) => `other: ${M.F.hill(o.formula)}`)];
      if (parts.length) mol.push(h("p", { class: "muted small", text: "Also in the paste: " + parts.join(", ") }));
      if (v.pasted.mono == null) mol.push(h("p", { class: "muted small", text: "As-pasted masses need elements outside the handoff §4.5 table." }));
    }
    // Free-peptide key first (what the cross-check compares); the as-pasted key
    // (counterions included) only when it differs, like the formula rows.
    if (v.inchiKey) {
      mol.push(kv(h("span", { title: "Standard InChIKey of the peptide component, counterions left out" },
        v.hasResidues ? "InChIKey · free peptide" : "InChIKey"), h("span", { class: "key", text: v.inchiKey })));
    }
    if (v.pastedInchiKey) {
      mol.push(kv(h("span", { title: "Standard InChIKey of everything drawn, counterions included" }, "InChIKey · as pasted"),
        h("span", { class: "key", text: v.pastedInchiKey }), "sub"));
    }
    blocks.push(section("Molecule", ...mol));

    // Two-path check.
    if (v.hasResidues) {
      const p = v.paths;
      let check;
      if (p.agree) {
        check = h("div", { class: "check good" }, h("span", { class: "chip pass", text: "Path 1 = Path 2" }),
          h("span", { class: "muted small", text: " sequence sum and drawn atoms agree" }));
      } else {
        check = h("div", { class: "check bad" },
          h("span", { class: "chip fail", text: "Path 1 ≠ Path 2" }),
          kv("Path 1 · sequence", p.path1 ? formulaNode(M.F.hill(p.path1)) : (p.path1Error || "—")),
          kv("Path 2 · drawn atoms", formulaNode(M.F.hill(p.path2))));
      }
      blocks.push(check);
    }

    // Charge states.
    if (f.ions.length) {
      const k = f.mostAbundant;
      const head = h("tr", null, h("th", { text: "Ion" }), h("th", { class: "num" }, "m/z ", h("em", { text: "mono" })),
        h("th", { class: "num" }, "m/z ", h("em", { text: "avg" })), h("th", { class: "num", title: "Most abundant isotope peak, mono basis" }, `M+${k}`));
      const rows = f.ions.map((r) => h("tr", null, h("td", null, ionNode(r.z)), h("td", { class: "num", text: fmt(r.mono, 4) }),
        h("td", { class: "num", text: fmt(r.avg, 2) }), h("td", { class: "num", text: fmt(r.top, 4) })));
      blocks.push(section("Charge states",
        h("div", { class: "table-wrap" }, h("table", { class: "mz" }, h("thead", null, head), h("tbody", null, rows))),
        kv(`Most abundant isotope (M+${k}) [M+H]+`, fmt(f.ions[0].top, 4))));
    }

    // Isotope envelope M+0 ... M+8.
    if (f.iso) {
      const bars = f.iso.map((b) => h("div", { class: "iso" + (b.k === f.mostAbundant ? " top" : "") },
        h("span", { class: "k", text: "M+" + b.k }),
        h("span", { class: "bar" }, h("span", { style: `width:${(b.rel * 100).toFixed(1)}%` })),
        h("span", { class: "v", text: fmt(b.frac, 4) }),
        h("span", { class: "v rel", text: fmt(b.rel * 100, 1) + "%" })));
      const kids = [h("p", { class: "muted small", text: "Fraction of total · % of most abundant" }), ...bars];
      if (f.warning) kids.push(h("p", { class: "warnbox", text: f.warning }));
      blocks.push(section("Isotope distribution", ...kids));
    } else if (f.labelNote) {
      blocks.push(section("Isotope distribution",
        h("p", { class: "muted small", text: "Not available: the structure carries isotope labels." })));
    }

    // Warnings from perception or the sequence read-back.
    if (v.warnings.length) blocks.push(section("Warnings", ...v.warnings.map((w) => h("p", { class: "warnbox", text: w }))));

    // Sequence forms.
    if (v.three) {
      const kids = [h("p", { class: "label", text: "Three-letter" }), h("p", { class: "seqtext", text: v.three })];
      if (v.one) {
        kids.push(h("p", { class: "label", text: "One-letter" }), h("p", { class: "seqtext", text: v.one.text }));
        if (v.one.legend.length) {
          kids.push(h("ul", { class: "legend" }, v.one.legend.map((l) => h("li", null,
            h("span", { class: "x", text: `X${l.pos}` }), ` ${l.code} — ${l.name}`))));
        }
      }
      blocks.push(section("Sequence", ...kids));
    }

    // Degradants (collapsible).
    if (v.degradants.length) {
      const z = state.degradantZ;
      const sel = h("select", { id: "deg-z", "aria-label": "Charge state for the degradant m/z column" },
        CHARGES.map((c) => { const o = h("option", { value: String(c), text: `z = ${c}` }); if (c === z) o.selected = true; return o; }));
      const rows = v.degradants.map((d) => h("tr", { class: d.massNeutral ? "neutral" : null },
        h("td", { class: "wrap" }, d.species, h("span", { class: "muted small", text: " · " + d.ring })),
        h("td", { class: "num", text: d.massNeutral ? "0 (neutral)" : (d.delta >= 0 ? "+" : "−") + Math.abs(d.delta).toFixed(4) }),
        h("td", { class: "num", text: fmt(d.mz[z], 4) })));
      const det = h("details", { class: "deg" },
        h("summary", null, `Degradants and derivatives (${v.degradants.length})`),
        h("div", { class: "degbar" }, h("span", { class: "muted small", text: "m/z mono at " }), sel),
        h("div", { class: "table-wrap" }, h("table", null,
          h("thead", null, h("tr", null, h("th", { text: "Species" }), h("th", { class: "num" }, "Δ ", h("em", { text: "mono" })), h("th", { class: "num", text: "m/z" }))),
          h("tbody", null, rows))),
        h("p", { class: "muted small", text: "Mass-neutral rows cannot be told apart by intact mass (handoff §6)." }));
      det.open = !!state.degOpen;
      det.addEventListener("toggle", () => { state.degOpen = det.open; });
      sel.addEventListener("change", () => { state.degradantZ = +sel.value; render(); });
      blocks.push(det);
    }

    // Footer: element table and proton mass.
    const E = root.PeptideElements;
    blocks.push(h("footer", { class: "basis muted small" },
      h("p", { text: "mono = monoisotopic, avg = average. Monoisotopic masses: handoff §4.5." }),
      h("p", { text: "Average masses: " + E.AVG_SOURCE + "." }),
      h("p", { text: `Proton mass ${E.PROTON} u (handoff §4.5); m/z = (M + z × proton)/z.` }),
      h("p", { text: `Most-abundant m/z: mono + k × ${C13_SPACING} Da (13C − 12C).` })));

    side.replaceChildren(...blocks);
  }

  function renderCross() {
    const box = $("xresult");
    const c = state.cross;
    if (!c) { box.replaceChildren(); return; }
    if (c.pending) { box.replaceChildren(h("span", { class: "muted", text: "Comparing…" })); return; }
    if (c.error) { box.replaceChildren(h("span", { class: "chip fail", text: "Cannot compare" }), " ", c.error); return; }
    if (c.same) { box.replaceChildren(h("span", { class: "chip pass", text: "Same molecule" }), h("span", { class: "muted small", text: " (standard InChI key of the peptide)" })); return; }
    const where = c.positions.length ? "differs at position(s) " + c.positions.join(", ") : "no residue-level difference found (stereo or atoms outside the residues?)";
    box.replaceChildren(h("span", { class: "chip fail", text: "Different" }), " ", where + (c.notes.length ? "; " + c.notes.join("; ") : ""));
  }

  // ---- export ------------------------------------------------------------------
  function projectName() {
    return U.fileStem(state.name || (state.source && state.source.name) || (state.view && state.view.hasResidues ? "peptide" : "structure"));
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: filename });
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const textBlob = (s, type) => new Blob([s], { type: type || "text/plain" });

  function exportFailed(what, e) {
    console.error("[peptide-draw] export", what, e);
    state.error = { message: `Could not export ${what}: ${e && e.message ? e.message : e}`, text: "", export: true };
    render();
  }

  // The canvas as a standalone SVG for documents (ruling: always the light
  // palette on white, even from dark mode). The engine redraws the structure
  // with light-theme colours; the current view box and focus fading are kept
  // (fading as opacity attributes); no CSS variables remain. -> { text, w, h } or null.
  // Poster export (SVG, PNG, ChemDraw): a square page this many inches a side,
  // the drawing centred with 1 in clear at each edge; PNG at POSTER.dpi.
  const POSTER = { inches: 40, dpi: 150 };
  const posterOn = () => !!($("poster") && $("poster").checked);

  // poster: square page POSTER.inches a side; raster: width/height in pixels
  // (for the PNG) instead of inches.
  // The page (every structure and annotation, or the selected objects) redrawn
  // in the light palette; the active outline is left out. With atoms or chips
  // focused the on-screen view box and fading are kept on the active structure.
  const selectedIds = () => (state.selection && state.selection.kind === "objects" ? new Set(state.selection.ids) : null);
  function exportSvg(poster, raster) {
    if (!drawn) return null;
    const svg = svgNode("svg");
    const atoms = selectionAtomList();
    const only = atoms.length ? null : selectedIds();
    const vb = atoms.length ? (U.parseViewBox(drawn.svg.getAttribute("viewBox")) || drawn.full) : (only && pageBox(only)) || drawn.full;
    let active = null;
    for (const s of state.page.structures) {
      if (only && !only.has(s.id)) continue;
      const d = drawStructure(s, lightRGB);
      if (!d) continue;
      d.g.setAttribute("transform", placeMatrix(d, s.molblock));
      if (s.id === state.page.active) { active = d.g; markSelection(d.g, atoms); }
      svg.append(d.g);
    }
    // Annotations: the theme ink (currentColor) is written as the light palette's ink.
    const ink = lightToken("--ink") || "#000000";
    const anns = svgNode("g", { color: ink });
    for (const a of state.page.annotations) {
      if (only && !only.has(a.id)) continue;
      try { anns.append(...A.annotationElements(a, PX).map(svgFrom)); } catch (e) { console.error("[peptide-draw] annotation", a.id, e); }
    }
    for (const el of anns.querySelectorAll("*")) {
      for (const at of ["fill", "stroke", "color"]) if (el.getAttribute(at) === "currentColor") el.setAttribute(at, ink);
    }
    if (anns.childNodes.length) svg.append(anns);
    const focused = atoms.length > 0;
    // The engine ignores annotationColour for R/S labels (they come out black);
    // on screen app.css recolours them, here the light --muted is written in.
    const cip = lightToken("--muted");
    for (const el of svg.querySelectorAll("*")) {
      if (focused && active && active.contains(el)) {
        const cls = el.getAttribute("class");
        // same rule as app.css .focused: unselected atoms/bonds, bond-join caps, R/S labels
        const fade = cls
          ? (/\b(atom|bond)-\d+\b/.test(cls) && !el.classList.contains("sel")) || el.classList.contains("CIP_Code")
          : el.localName === "path";
        if (fade) el.setAttribute("opacity", "0.25");
      }
      if (el.classList.contains("CIP_Code") && cip) {
        el.setAttribute("fill", cip);
        if (el.style) el.style.removeProperty("fill");
      }
      el.classList.remove("sel", "focused");
      if (el.getAttribute("class") === "") el.removeAttribute("class");
    }
    let w = only ? Math.max(1, Math.round(vb.w)) : drawn.size.w, hh = Math.max(1, Math.round(w * vb.h / vb.w));
    let box = vb;
    if (poster) {
      box = U.posterBox(vb, POSTER.inches, 1);
      w = hh = POSTER.inches * POSTER.dpi;
      svg.setAttribute("width", raster ? String(w) : POSTER.inches + "in");
      svg.setAttribute("height", raster ? String(hh) : POSTER.inches + "in");
    } else {
      svg.setAttribute("width", String(w));
      svg.setAttribute("height", String(hh));
    }
    svg.setAttribute("viewBox", U.formatViewBox(box));
    const bg = document.createElementNS(NS, "rect");
    bg.setAttribute("x", String(box.x)); bg.setAttribute("y", String(box.y));
    bg.setAttribute("width", String(box.w)); bg.setAttribute("height", String(box.h));
    bg.setAttribute("fill", "#ffffff");
    svg.insertBefore(bg, svg.firstChild);
    const text = U.resolveCssVars(new XMLSerializer().serializeToString(svg), lightToken);
    return { text, w, h: hh };
  }

  async function exportAs(kind) {
    const v = state.view;
    const pageKinds = ["svg", "png", "cdxml", "sdfall"];
    if (pageKinds.includes(kind) ? pageEmpty(state.page) : !v) return;
    // Page exports draw chips and residue labels from the
    // views: wait for any still being analysed (a failed one does not block).
    if (pageKinds.includes(kind)) {
      const sel = kind === "sdfall" ? null : selectedIds(); // .sdf (all) writes every structure
      const pending = state.page.structures.some((st) => {
        if (sel && !sel.has(st.id)) return false;
        const k = viewKey(st);
        return !state.views.has(k) && !viewFailed.has(k);
      });
      if (pending) { $("export").open = false; fileNotice("Still analysing — try again in a moment."); return; }
    }
    const poster = posterOn() && (kind === "svg" || kind === "png" || kind === "cdxml");
    const name = projectName() + (poster ? `_poster_${POSTER.inches}x${POSTER.inches}in` : "");
    $("export").open = false;
    try {
      if (kind === "mol") download(textBlob(U.molfileWithName(v.molblock, name), "chemical/x-mdl-molfile"), name + ".mol");
      else if (kind === "sdf") {
        const whole = v.pasted ? v.pasted.hill : v.free.hill;
        download(textBlob(U.sdfRecord(v.molblock, name, whole), "chemical/x-mdl-sdfile"), name + ".sdf");
      } else if (kind === "sdfall") {
        const parts = [];
        state.page.structures.forEach((st, i) => {
          const sv = structureView(st);
          if (!sv) throw new Error("structure " + (i + 1) + " has not been analysed yet");
          parts.push(U.sdfRecord(st.molblock, name + "_" + (i + 1), sv.pasted ? sv.pasted.hill : sv.free.hill));
        });
        download(textBlob(parts.join(""), "chemical/x-mdl-sdfile"), name + ".sdf");
      } else if (kind === "cdxml") {
        // the whole page, or the selected objects
        const viewsById = {};
        for (const st of state.page.structures) { const sv = structureView(st); if (sv) viewsById[st.id] = sv; }
        const sel = selectedIds();
        const opts = {};
        if (sel) opts.ids = [...sel];
        if (poster) opts.poster = { width: POSTER.inches, height: POSTER.inches };
        download(textBlob(M.C.writePage(state.page, viewsById, opts), "chemical/x-cdxml"), name + ".cdxml");
      } else if (kind === "smi") {
        if (!v.canonical) throw new Error("the engine gave no SMILES");
        download(textBlob(`${v.canonical} ${name}\n`), name + ".smi");
      } else if (kind === "inchi") {
        if (!v.inchi) throw new Error("the engine gave no InChI");
        download(textBlob(U.inchiText(v)), name + ".inchi.txt");
      } else if (kind === "svg") {
        const s = exportSvg(poster, false);
        if (!s) throw new Error("nothing is drawn");
        download(textBlob(s.text, "image/svg+xml"), name + ".svg");
      } else if (kind === "png") {
        const s = exportSvg(poster, true);
        if (!s) throw new Error("nothing is drawn");
        let png = await svgToPng(s, poster ? 1 : 2);
        // record the print resolution so the poster opens at 40 × 40 in
        if (poster) png = new Blob([U.pngWithDpi(new Uint8Array(await png.arrayBuffer()), POSTER.dpi)], { type: "image/png" });
        download(png, name + ".png");
      }
    } catch (e) {
      exportFailed(kind.toUpperCase(), e);
    }
  }

  // SVG -> PNG at `scale`× (an <img> of the SVG drawn on a canvas).
  function svgToPng(s, scale) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(textBlob(s.text, "image/svg+xml"));
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = s.w * scale; c.height = s.h * scale;
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url);
          c.toBlob((b) => (b ? resolve(b) : reject(new Error("the canvas gave no image"))), "image/png");
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("the drawing could not be rasterised")); };
      img.src = url;
    });
  }

  // ---- save / open -------------------------------------------------------------
  function save() {
    if (pageEmpty(state.page)) return;
    const text = M.P.serializeProject({ page: state.page, settings: state.settings });
    download(textBlob(text, "application/json"), projectName() + ".peptide.json");
    state.dirty = false;
  }

  function fileError(message) {
    state.error = { name: "ProjectError", message, text: "" };
    render();
  }
  // A non-fatal note in the error area (the open itself went through).
  function fileNotice(message) {
    state.error = { name: "Notice", message, text: "", export: true };
    render();
  }

  // "2 objects not imported: orbital, table" / "1 structure not imported: <why>".
  function skippedNote(skipped) {
    const out = [];
    const st = (skipped || []).filter((k) => k.what === "structure"), ot = (skipped || []).filter((k) => k.what !== "structure");
    if (st.length) out.push(`${st.length} structure${st.length > 1 ? "s" : ""} not imported: ${[...new Set(st.map((k) => k.why))].join("; ")}`);
    if (ot.length) out.push(`${ot.length} object${ot.length > 1 ? "s" : ""} not imported: ${[...new Set(ot.map((k) => k.what))].join(", ")}`);
    return out.join(". ");
  }

  // Put structures ({ molblock, chipLabels, source, name }) and annotations
  // (no ids) on the page. replace: a new page (one undo step restores the old
  // one); else they go as a block to the right of the page and are selected.
  // The largest new structure becomes active; the view box fits the page.
  function applyLoaded(structs, anns, { replace, name }) {
    const old = state.page;
    if (!pageEmpty(old)) U.record(state.history, PG.snapshotPage(old));
    const page = replace ? PG.createPage() : old;
    const ob = !replace && !pageEmpty(old) ? PG.objectsBBox(old, [...old.structures.map((x) => x.id), ...old.annotations.map((a) => a.id)]) : null;
    const ids = [];
    let best = null, bestN = -1;
    for (const f of structs) {
      const st = PG.addStructure(page, { molblock: f.molblock, chipLabels: f.chipLabels || {}, source: f.source || null, name: f.name || null });
      ids.push(st.id);
      const n = geomOf(st.molblock).pts.length;
      if (n > bestN) { best = st; bestN = n; }
    }
    for (const a of anns) {
      const id = PG.newId(page, "a");
      page.annotations.push(Object.assign({}, a, { id }));
      ids.push(id);
    }
    if (ob) {
      const nb = PG.objectsBBox(page, ids);
      PG.moveObjects(page, ids, ob.x + ob.w + 6 - nb.x, ob.y + ob.h / 2 - (nb.y + nb.h / 2));
    }
    if (best) page.active = best.id;
    if (page !== state.page) pageGen++;
    state.page = page;
    closePopover();
    state.attach = null;
    state.selection = replace ? null : { kind: "objects", ids };
    if (replace && name != null) state.name = name;
    state.dirty = !replace;
    state.error = null;
    state.refit = true;
    syncInput();
    ensureViews();
    render();
  }

  // Pieces (molblocks at their drawn positions) -> structures: counterions
  // join the nearest structure as one structure (salts), no new layout.
  async function loadPieces(pieces, annotations, opts) {
    const ions = await classifyPieces(pieces);
    const groups = PG.groupSalts(pieces.map((m) => ({ molblock: m })), (i) => !!ions[i]);
    const structs = groups.map((g) => ({
      molblock: g.slice(1).reduce((acc, i) => PG.mergeMolblocks(acc, pieces[i]), pieces[g[0]]),
    }));
    applyLoaded(structs, annotations || [], opts);
  }

  let addMode = false; // the file picker was opened by "Add to page"
  const REPLACE_ASK = "Replace the current page? Unsaved changes will be lost (Undo brings them back).";

  // Busy from the first await on, so no build or edit starts while the file is
  // read; a build the open starts (.mol, .sdf) takes the busy state over.
  async function openFile(file, add) {
    if (!file) return;
    if (!state.ready) return;
    if (state.busy) { fileError("Wait for the current build to finish, then open the file."); return; }
    state.busy = "Opening…";
    render();
    try {
      await openFileBusy(file, add);
    } finally {
      if (state.busy === "Opening…") { state.busy = null; render(); }
    }
  }
  async function openFileBusy(file, add) {
    const kind = U.fileKind(file.name);
    if (kind === "bruker") { // NMR data, not a structure: the NMR panel opens it
      if (!nmr) { fileError("The NMR panel is not available."); return; }
      nmr.openBruker([file]); render();
      return;
    }
    if (!kind) { fileError(`"${file.name}" is not a project (.peptide.json), molfile (.mol), SD file (.sdf), ChemDraw file (.cdx, .cdxml) or zipped Bruker NMR experiment (.zip).`); return; }
    if (file.size > MAX_FILE) { fileError(`"${file.name}" is larger than 20 MB.`); return; }
    let text, bytes;
    try {
      if (kind === "cdx") bytes = new Uint8Array(await file.arrayBuffer()); // binary ChemDraw
      else text = await file.text();
    } catch (e) { fileError(`"${file.name}" could not be read.`); return; }
    const stem = String(file.name).replace(/\.peptide\.json$|\.json$|\.mol$|\.sdf?$|\.cdxml$|\.cdx$/i, "");
    const replace = !add;
    // Open replaces the page: ask first when it has unsaved changes.
    const proceed = () => !replace || !state.dirty || pageEmpty(state.page) || confirm(REPLACE_ASK);
    if (kind === "project") {
      let p;
      try {
        p = M.P.parseProject(text);
      } catch (e) {
        // ProjectError: shown inline; the current work stays.
        fileError(e && e.name === "ProjectError" ? e.message : "This isn't a valid project file.");
        return;
      }
      if (!proceed()) return;
      if (replace) {
        if (!pageEmpty(state.page)) U.record(state.history, PG.snapshotPage(state.page));
        state.page = PG.restorePage(p.page);
        pageGen++;
        state.settings = Object.assign({}, SETTINGS_DEFAULT, p.settings);
        state.name = stem;
        state.selection = null; state.attach = null; closePopover();
        state.dirty = false; state.error = null; state.refit = true;
        syncInput();
        ensureViews();
        render();
      } else {
        applyLoaded(p.page.structures, p.page.annotations, { replace: false });
      }
    } else if (kind === "cdx" || kind === "cdxml") {
      let r;
      try { r = kind === "cdx" ? M.C.readCdxPage(bytes) : M.C.readPage(text); } catch (e) {
        console.error("[peptide-draw] ChemDraw file", e);
        fileError(e && e.name === "CdxmlError" ? `"${file.name}": ${e.message}` : `"${file.name}" could not be read as a ChemDraw file.`);
        return;
      }
      if (!r.pieces.length && !r.annotations.length) {
        fileError(`"${file.name}" has nothing the tool can draw.` + (r.skipped.length ? " " + skippedNote(r.skipped) + "." : ""));
        return;
      }
      if (!proceed()) return;
      try { await loadPieces(r.pieces, r.annotations, { replace, name: stem }); } catch (e) {
        console.error("[peptide-draw] open", e);
        state.busy = null;
        fileError(`"${file.name}" could not be opened: ${e && e.message ? e.message : e}`);
        return;
      }
      state.busy = null;
      const note = skippedNote(r.skipped);
      if (note) fileNotice(note); else render();
    } else if (kind === "mol") {
      if (!proceed()) return;
      request({ kind: "text", text }, {
        chipLabels: {}, source: null, target: "new", replacePage: replace, clean: replace,
        after: (view, s) => {
          s.source = { kind: "smiles", text: view.canonical, ref: file.name };
          if (replace) state.name = stem; else state.selection = { kind: "objects", ids: [s.id] };
          syncInput();
        },
      });
    } else { // sdf: every record, left to right
      const recs = U.sdfRecords(text);
      if (!recs.length) { fileError(`"${file.name}" has no molfile records.`); return; }
      if (!proceed()) return;
      const bad = [], ids = [];
      let first = true;
      for (let i = 0; i < recs.length; i++) {
        const err = await new Promise((resolve) => {
          const sent = request({ kind: "text", text: recs[i] }, {
            chipLabels: {}, source: null, target: "new", replacePage: replace && first, record: first, clean: replace,
            after: (view, s) => { s.source = { kind: "smiles", text: view.canonical, ref: file.name + " #" + (i + 1) }; ids.push(s.id); syncInput(); },
            done: (ok) => resolve(ok ? null : (state.error && state.error.message) || "could not be built"),
          });
          if (!sent) resolve("could not be built");
        });
        if (err) bad.push(`#${i + 1} (${err})`); else first = false;
      }
      if (first) return; // nothing built; the last error stays shown
      if (replace) state.name = stem; else state.selection = { kind: "objects", ids };
      state.refit = true;
      if (bad.length) fileNotice(`${bad.length} record${bad.length > 1 ? "s" : ""} not imported: ${bad.join("; ")}`); else render();
    }
  }

  // ---- render ----------------------------------------------------------------
  // Each region renders on its own: a failure in one is logged and does not
  // leave the others half-updated.
  function region(name, fn) {
    try { fn(); } catch (e) { console.error(`[peptide-draw] render ${name} failed`, e); }
  }
  function render() {
    clearHover();
    region("3d request", want3d);
    region("controls", () => {
      const busy = state.busy || (state.ready ? null : state.loading);
      $("busy").hidden = !busy;
      $("busy-text").textContent = busy || "";
      // Build stays enabled while busy: a new Build supersedes the running one.
      $("build").disabled = !state.ready;
      $("newstruct").disabled = !state.ready;
      $("library").disabled = !state.ready || !state.library.length;
      $("cip").checked = state.settings.showCIP;
      $("xwrap").hidden = !state.crossOpen;
      $("xtoggle").setAttribute("aria-expanded", String(state.crossOpen));
      const src = state.source && state.source.ref;
      $("source").hidden = !src;
      $("source").textContent = src ? "Source: " + src : "";
      const has = !!state.view, idle = state.ready && !state.busy;
      $("showall").hidden = !state.selection;
      $("editmode").setAttribute("aria-pressed", String(state.mode === "edit"));
      $("editmode").disabled = !has || state.dim === "3d";
      $("dim2").setAttribute("aria-pressed", String(state.dim === "2d"));
      $("dim3").setAttribute("aria-pressed", String(state.dim === "3d"));
      $("cipwrap").hidden = state.dim === "3d";
      $("h3wrap").hidden = state.dim !== "3d";
      $("h3").checked = state.showH3d;
      $("edithint").hidden = state.mode !== "edit";
      $("undo").disabled = !idle || !state.history.undo.length;
      $("redo").disabled = !idle || !state.history.redo.length;
      $("export-btn").setAttribute("aria-disabled", String(!has));
      if (!has) $("export").open = false;
      $("save").disabled = pageEmpty(state.page);
      $("open").disabled = !state.ready;
      $("addpage").disabled = !state.ready;
      $("nmrbtn").setAttribute("aria-pressed", String(!!nmr && nmr.isOpen()));
      $("nmrbtn").disabled = !nmr || !state.page.structures.length;
    });
    region("error", renderError);
    region("chips", renderChips);
    region("canvas", renderCanvas);
    region("canvas3d", render3d);
    region("side", renderSide);
    region("cross", renderCross);
    region("nmr", () => { if (nmr) nmr.refresh(); });
  }

  // ---- wiring ------------------------------------------------------------------
  function grow(ta) {
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + 2 + "px";
  }
  // Delete and tool letters act only from the page body, the drawing or the strip.
  const onCanvasFocus = (el) => el === document.body || el === document.documentElement || $("drawing").contains(el) || $("toolstrip").contains(el);
  const typing = (el) => el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT" || el.isContentEditable);

  async function init() {
    const ta = $("input");
    ta.addEventListener("input", () => grow(ta));
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); state.name = null; build(ta.value); }
    });
    $("build").addEventListener("click", () => { state.name = null; build(ta.value); });
    $("newstruct").addEventListener("click", () => { state.name = null; build(ta.value, null, "new"); });
    $("library").addEventListener("change", (e) => {
      const v = e.target.value;
      e.target.value = "";
      const ex = EXAMPLE_FILES.find((x) => "file:" + x.path === v);
      if (ex) { openExample(ex.path); return; }
      const entry = state.library[+v];
      if (!entry) return;
      ta.value = entry.text;
      grow(ta);
      state.name = null;
      build(entry.text, { kind: "library", text: entry.text, name: entry.name, ref: entry.source });
    });
    $("cip").addEventListener("change", (e) => { state.settings.showCIP = e.target.checked; render(); });
    $("xtoggle").addEventListener("click", () => { state.crossOpen = !state.crossOpen; render(); if (state.crossOpen) $("xcheck").focus(); });
    $("xrun").addEventListener("click", () => {
      const x = $("xcheck").value.trim();
      if (!x) return;
      runCrossCheck(ta.value, x);
    });

    // Focus and editing.
    $("chip-row").addEventListener("click", (e) => {
      const chip = e.target.closest(".rchip");
      if (!chip) return;
      setSelection(U.chipClick(state.selection, +chip.dataset.pos, e.shiftKey));
    });
    $("chip-row").addEventListener("contextmenu", (e) => {
      const chip = e.target.closest(".rchip");
      if (!chip || !state.view) return;
      e.preventDefault();
      chipMenu(+chip.dataset.pos, e.clientX, e.clientY);
    });
    $("showall").addEventListener("click", () => setSelection(null));
    $("dim2").addEventListener("click", () => setDim("2d"));
    $("dim3").addEventListener("click", () => setDim("3d"));
    $("h3").addEventListener("change", (e) => { state.showH3d = e.target.checked; render(); });
    $("editmode").addEventListener("click", () => { state.mode = state.mode === "edit" ? "view" : "edit"; closePopover(); render(); });
    $("undo").addEventListener("click", () => restore("undo"));
    $("redo").addEventListener("click", () => restore("redo"));
    const host = $("drawing");
    host.addEventListener("pointerdown", onPointerDown);
    host.addEventListener("pointermove", onPointerMove);
    host.addEventListener("pointerup", onPointerUp);
    host.addEventListener("pointercancel", cancelDrag);
    host.addEventListener("pointerleave", clearHover);
    // Double-click a bond (Select or Pan tool): single -> double; double or
    // triple -> single. The drawing tools act on each click, so they skip it.
    host.addEventListener("dblclick", (ev) => {
      if (!drawn || state.mode === "edit" || state.attach || !["select", "pan"].includes(state.tool)) return;
      const p = svgPoint(ev.clientX, ev.clientY), hit = p && pageHit(p);
      if (!hit || hit.kind !== "bond") return;
      const b = geomOf(byId(hit.id).molblock).g.bonds[hit.index];
      if (!b) return;
      ev.preventDefault();
      editOnStructure(hit.id, { op: "setBondOrder", bond: hit.index, order: b.order === 1 ? 2 : 1 });
    });
    host.addEventListener("contextmenu", (e) => {
      if (!drawn || drag || state.mode === "edit" || state.attach) return;
      const p = svgPoint(e.clientX, e.clientY), hit = p && pageHit(p);
      if (!hit || hit.kind === "annotation") return; // the browser's own menu
      e.preventDefault();
      pieceMenu(hit, e.clientX, e.clientY);
    });
    initStrip();
    buildSelbar();
    host.addEventListener("wheel", onWheel, { passive: false });
    host.addEventListener("pointerenter", () => { overCanvas = true; });
    host.addEventListener("pointerleave", () => { overCanvas = false; });
    host.addEventListener("auxclick", (e) => { if (e.button === 1) e.preventDefault(); }); // no middle-click autoscroll/paste
    $("nmrbtn").addEventListener("click", () => { if (nmr) { nmr.toggle(); render(); } });
    $("zoomin").addEventListener("click", () => zoomBy(1.25));
    $("zoomout").addEventListener("click", () => zoomBy(1 / 1.25));
    $("zoomfit").addEventListener("click", zoomFit);
    document.addEventListener("keyup", (e) => { if (e.key === " ") { spaceDown = false; host.classList.remove("grab"); } });
    window.addEventListener("blur", () => { spaceDown = false; host.classList.remove("grab"); });
    document.addEventListener("pointerdown", (e) => { if (pop && !pop.contains(e.target)) closePopover(); }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        clearHover();
        if (drag) { cancelDrag(); return; }
        if (state.attach) { state.attach = null; render(); return; }
        if (flyout) { closeFlyout(true); return; }
        if (pop) { closePopover(); return; }
        if ($("export").open) { $("export").open = false; return; }
        if (!typing(e.target) && (state.selection || state.tool !== "select")) {
          state.tool = "select"; // Esc returns to Select
          state.selection = null;
          render();
        }
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !typing(e.target) && onCanvasFocus(e.target) && state.dim === "2d" && selIds().length) { e.preventDefault(); deleteSelection(); return; }
      // Zoom keys and Space-to-pan, while the 2D drawing is shown.
      if (!typing(e.target) && !$("drawing").hidden && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tool = { v: "select", b: "bond", c: "chain", r: "ring", l: "atom", e: "erase", t: "text", a: "arrow", h: "pan" }[e.key.toLowerCase()];
        if (tool && onCanvasFocus(e.target)) { e.preventDefault(); setTool(tool); return; }
      }
      if (!typing(e.target) && drawn && !$("drawing").hidden && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === " " && overCanvas) { e.preventDefault(); if (!spaceDown) { spaceDown = true; $("drawing").classList.add("grab"); } return; }
        if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomBy(1.25); return; }
        if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomBy(1 / 1.25); return; }
        if (e.key === "0") { e.preventDefault(); zoomFit(); return; }
      }
      if (typing(e.target) || !(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (state.dim === "2d" && selIds().length && !(window.getSelection && String(window.getSelection()))) {
        if (k === "c") { e.preventDefault(); copySelection(); return; }
        if (k === "d") { e.preventDefault(); duplicateSelection(); return; }
      }
      if (k === "z" && !e.shiftKey) { e.preventDefault(); restore("undo"); } else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); restore("redo"); }
    });

    // Paste: copied objects (the clipboard's text if it is ours, else the in-page copy).
    document.addEventListener("paste", (e) => {
      if (typing(e.target) || state.dim !== "2d" || !state.ready) return;
      const text = e.clipboardData && e.clipboardData.getData("text/plain");
      const payload = text && isPayload(text) ? text : clip;
      if (payload && pastePage(payload, pasteN + 1)) { pasteN++; e.preventDefault(); }
    });

    // Export, save, open (file picker or drop anywhere on the page).
    for (const b of document.querySelectorAll("[data-export]")) b.addEventListener("click", () => exportAs(b.dataset.export));
    document.addEventListener("click", (e) => { if ($("export").open && !$("export").contains(e.target)) $("export").open = false; });
    $("save").addEventListener("click", save);
    $("open").addEventListener("click", () => { addMode = false; $("file").click(); });
    $("addpage").addEventListener("click", () => { addMode = true; $("file").click(); });
    $("file").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; openFile(f, addMode); });
    document.addEventListener("dragover", (e) => {
      if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); document.body.classList.add("dropping"); }
    });
    document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
    document.addEventListener("drop", (e) => {
      document.body.classList.remove("dropping");
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      openFile(e.dataTransfer.files[0]);
    });

    // Redraw the engine SVG when the theme changes (its colours are baked in).
    new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => render());
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => drawArcs()).observe($("chip-row"));
      new ResizeObserver(() => { placeSelbar(); placeEditor(); }).observe($("drawing"));
      new ResizeObserver(() => { if (shown3d && state.dim === "3d") { shown3d.viewer.resize(); shown3d.viewer.render(); } }).observe($("view3d"));
    }

    render();
    try {
      const get = (f) => fetch("data/" + f).then((r) => { if (!r.ok) throw new Error(`data/${f}: HTTP ${r.status}`); return r.json(); });
      const [residues, modifications, bridges, counterions, library] = await Promise.all([
        get("residues.json"), get("modifications.json"), get("bridges.json"), get("counterions.json"), get("library.json"),
      ]);
      // The worker builds; the main-thread engine only draws.
      const workerReady = startWorker({ residues, modifications, bridges, counterions });
      const [engine] = await Promise.all([loadEngine(), workerReady]);
      state.library = library;
      state.residues = residues;
      $("library").replaceChildren(h("option", { value: "", text: "Library…" }),
        ...library.map((e, i) => h("option", { value: String(i), text: e.name })),
        h("optgroup", { label: "ChemDraw files" }, ...EXAMPLE_FILES.map((x) => h("option", { value: "file:" + x.path, text: x.name }))));
      state.engine = engine;
      state.ready = true;
      state.loading = null;
    } catch (e) {
      // Opened straight from disk (file://): browsers block the data and
      // engine downloads, so say how to open it instead of "Failed to fetch".
      state.loading = location.protocol === "file:"
        ? "This page was opened as a file, so the browser blocks the files it needs. Run \"node serve.js\" in the tools-josh folder, then open http://localhost:8765/tools/accumol/"
        : "Could not start: " + (e && e.message ? e.message : String(e));
      render();
      return;
    }
    render();
    // Start on a blank page; examples are in the Library menu.
  }
  // ChemDraw pages offered at the end of the Library menu
  const EXAMPLE_FILES = [{ name: "Eloralintide and Δ0 products (ChemDraw page)", path: "examples/eloralintide-delta0.cdx" }];
  async function openExample(path) {
    try {
      const res = await fetch(path);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const buf = await res.arrayBuffer();
      await openFile(new File([buf], path.split("/").pop()));
    } catch (e) {
      state.error = "Could not open " + path.split("/").pop() + ": " + (e && e.message ? e.message : String(e));
      render();
    }
  }

  root.PeptideAppRender = render;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
