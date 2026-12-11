// Page helpers with no DOM: drawing geometry (molfile coords <-> engine SVG
// coords), hit-testing, selection (chip range / atom rectangle), undo
// history, export text (molfile name line, SDF record, colour resolution),
// file-type dispatch. Used by app.js and the node tests.
// Works as a <script> (sets window.PeptideUI) and as require() in node.
(function (root) {
  // ---- engine SVG geometry ---------------------------------------------------

  // Points of an SVG path "d" ("M 1.5,2 L 3,4" or "M 1.5 2 L 3 4 Q ...").
  function pathPoints(d) {
    const nums = String(d || "").match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [];
    const pts = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([+nums[i], +nums[i + 1]]);
    return pts;
  }

  // The engine (RDKit MolDraw2D) draws molfile coordinates with one uniform
  // scale, a translation, and y flipped (screen y grows downwards). Fit
  // svg = (s·x + tx, ±s·y + ty) by least squares on bond midpoints.
  // atoms: [{x, y, el}] from the drawn molfile; paths: [{cls, d}] for the SVG's
  // <path> elements. A bond between two carbons drawn as one straight segment
  // is centred on the true bond midpoint (no label shortening, no wedge, no
  // double-bond offset); other bonds are a fallback when too few such bonds
  // exist. Returns { s, tx, ty, flip, rms, toSvg(x, y) } or null.
  function fitDrawing(atoms, paths) {
    const byBond = new Map();
    for (const p of paths) {
      const m = /\bbond-(\d+)\b/.exec(p.cls || "");
      if (!m) continue;
      const ends = [...String(p.cls).matchAll(/\batom-(\d+)\b/g)].map((x) => +x[1]);
      if (ends.length !== 2 || !atoms[ends[0]] || !atoms[ends[1]]) continue;
      let e = byBond.get(m[1]);
      if (!e) byBond.set(m[1], (e = { ends, segs: [] }));
      e.segs.push(pathPoints(p.d));
    }
    const clean = [], loose = [];
    for (const { ends, segs } of byBond.values()) {
      const [a, b] = ends.map((i) => atoms[i]);
      const mol = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const pts = segs.flat();
      if (!pts.length) continue;
      const svg = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
      if (segs.length === 1 && segs[0].length === 2 && a.el === "C" && b.el === "C") clean.push({ mol, svg });
      else loose.push({ mol, svg });
    }
    const pairs = clean.length >= 2 ? clean : clean.concat(loose);
    if (pairs.length < 2) return null;
    let best = null;
    for (const flip of [-1, 1]) {
      const f = fitPairs(pairs, flip);
      if (f && (!best || f.rms < best.rms)) best = f;
    }
    if (!best) return null;
    // One refit without outliers: a bond the engine shortened at one end (a
    // carbon that carries a label, a wedge join) has an off-centre midpoint.
    const res = pairs.map((p) => { const q = best.toSvg(p.mol[0], p.mol[1]); return Math.hypot(q[0] - p.svg[0], q[1] - p.svg[1]); });
    const med = res.slice().sort((a, b) => a - b)[res.length >> 1];
    const keep = pairs.filter((_, i) => res[i] <= Math.max(3 * med, 0.05 * best.s));
    if (keep.length >= 2 && keep.length < pairs.length) best = fitPairs(keep, best.flip) || best;
    return best;
  }

  function fitPairs(pairs, flip) {
    const n = pairs.length;
    const mx = pairs.reduce((s, p) => s + p.mol[0], 0) / n, my = pairs.reduce((s, p) => s + p.mol[1], 0) / n;
    const X = pairs.reduce((s, p) => s + p.svg[0], 0) / n, Y = pairs.reduce((s, p) => s + p.svg[1], 0) / n;
    let num = 0, den = 0;
    for (const p of pairs) {
      const dx = p.mol[0] - mx, dy = p.mol[1] - my;
      num += dx * (p.svg[0] - X) + flip * dy * (p.svg[1] - Y);
      den += dx * dx + dy * dy;
    }
    if (!(den > 0)) return null;
    const s = num / den;
    if (!(s > 0)) return null;
    const tx = X - s * mx, ty = Y - flip * s * my;
    const toSvg = (x, y) => [s * x + tx, flip * s * y + ty];
    let err = 0;
    for (const p of pairs) {
      const q = toSvg(p.mol[0], p.mol[1]);
      err += (q[0] - p.svg[0]) ** 2 + (q[1] - p.svg[1]) ** 2;
    }
    return { s, tx, ty, flip, rms: Math.sqrt(err / n), toSvg };
  }

  // Bounding box {x, y, w, h} of points [[x, y]], grown by `pad` on each side.
  function bbox(points, pad) {
    if (!points.length) return null;
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const p = pad || 0;
    const x = Math.min(...xs) - p, y = Math.min(...ys) - p;
    return { x, y, w: Math.max(...xs) + p - x, h: Math.max(...ys) + p - y };
  }

  // Focus box: the selected atoms' box padded by `padBonds` bond lengths
  // (1.5 molfile units each, the engine's depiction bond length), never smaller
  // than `minBonds` bond lengths across, so one atom does not fill the screen.
  function focusBox(points, fit, padBonds, minBonds) {
    if (!points.length || !fit) return null;
    const L = 1.5 * fit.s;
    const b = bbox(points, (padBonds == null ? 1.5 : padBonds) * L);
    const min = (minBonds == null ? 6 : minBonds) * L;
    if (b.w < min) { b.x -= (min - b.w) / 2; b.w = min; }
    if (b.h < min) { b.y -= (min - b.h) / 2; b.h = min; }
    return b;
  }

  // Parse / format an SVG viewBox.
  function parseViewBox(s) {
    const v = String(s || "").trim().split(/[\s,]+/).map(Number);
    return v.length === 4 && v.every(isFinite) ? { x: v[0], y: v[1], w: v[2], h: v[3] } : null;
  }
  const formatViewBox = (b) => [b.x, b.y, b.w, b.h].map((n) => +n.toFixed(2)).join(" ");
  // Linear interpolation between two boxes (t in 0..1).
  const lerpBox = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

  // ---- 2D zoom and pan -------------------------------------------------------
  // Zoom view box `b` by `factor` (> 1 zooms in) keeping SVG point `p` fixed
  // on screen (the cursor), or the centre when `p` is null. The width stays in
  // [minW, maxW]; the aspect ratio is kept.
  function zoomBox(b, factor, p, minW, maxW) {
    if (!(factor > 0)) return b;
    let w = b.w / factor;
    if (minW) w = Math.max(minW, w);
    if (maxW) w = Math.min(maxW, w);
    const k = w / b.w;
    const [px, py] = p || [b.x + b.w / 2, b.y + b.h / 2];
    return { x: px - (px - b.x) * k, y: py - (py - b.y) * k, w, h: b.h * k };
  }
  // Move view box `b` by (dx, dy) SVG units (dragging right shows what is left).
  const panBox = (b, dx, dy) => ({ x: b.x - dx, y: b.y - dy, w: b.w, h: b.h });
  // Wheel event -> zoom factor. Mouse wheels step ~100 per notch (≈ 1.2×);
  // trackpad pinch arrives as ctrl+wheel with small deltas, so it is scaled
  // up; deltaMode 1 (lines) counts ~33 px a line.
  function wheelFactor(deltaY, deltaMode, ctrlKey) {
    const px = deltaY * (deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1);
    return Math.exp(-px * (ctrlKey ? 0.01 : 0.0018));
  }
  // Zoom percentage of view box `b` against the whole drawing `full`.
  const zoomPercent = (b, full) => Math.round((full.w / b.w) * 100);

  function distToSegment(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }

  // What is under SVG point `p`: the nearest atom within 0.35 bond lengths,
  // else the nearest bond within 0.25 bond lengths, else null.
  // pts: atom SVG positions; bonds: [{a, b}]; bondLen: one bond in SVG units.
  function hitTest(p, pts, bonds, bondLen, wide) {
    const ar = wide ? 0.45 : 0.35, br = wide ? 0.3 : 0.25; // the drawing tools get a little more room
    let best = null;
    pts.forEach((q, i) => {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d <= ar * bondLen && (!best || d < best.d)) best = { kind: "atom", index: i, d };
    });
    if (best) return { kind: best.kind, index: best.index };
    bonds.forEach((b, i) => {
      const d = distToSegment(p, pts[b.a], pts[b.b]);
      if (d <= br * bondLen && (!best || d < best.d)) best = { kind: "bond", index: i, d };
    });
    return best ? { kind: best.kind, index: best.index } : null;
  }

  // Atom indices whose SVG point lies in rect {x, y, w, h}.
  function atomsInRect(pts, r) {
    const out = [];
    pts.forEach((q, i) => { if (q[0] >= r.x && q[0] <= r.x + r.w && q[1] >= r.y && q[1] <= r.y + r.h) out.push(i); });
    return out;
  }

  // ---- selection -----------------------------------------------------------

  // Chip click: a new one-chip range anchored there; shift-click: from the
  // anchor to `pos`. sel = { kind: "chips", anchor, from, to }.
  function chipClick(sel, pos, shift) {
    if (shift && sel && sel.kind === "chips") {
      return { kind: "chips", anchor: sel.anchor, from: Math.min(sel.anchor, pos), to: Math.max(sel.anchor, pos) };
    }
    return { kind: "chips", anchor: pos, from: pos, to: pos };
  }

  // Atoms of a selection on view `v` (graph g = parsed v.molblock).
  // chips: the chips' atoms, plus atoms in no chip reached from them through
  // other no-chip atoms (a thioacetal CH2 linker, an Ac cap); atoms: as given.
  function selectionAtoms(v, g, sel) {
    if (!sel) return [];
    if (sel.kind === "atoms") return sel.atoms.slice().sort((a, b) => a - b);
    const inChip = new Set();
    v.chips.forEach((c) => c.atoms.forEach((a) => inChip.add(a)));
    const set = new Set();
    for (const c of v.chips) if (c.pos >= sel.from && c.pos <= sel.to) c.atoms.forEach((a) => set.add(a));
    const nb = g.atoms.map(() => []);
    for (const b of g.bonds) { nb[b.a].push(b.b); nb[b.b].push(b.a); }
    const stack = [...set];
    while (stack.length) {
      const a = stack.pop();
      for (const j of nb[a]) if (!inChip.has(j) && !set.has(j)) { set.add(j); stack.push(j); }
    }
    return [...set].sort((a, b) => a - b);
  }

  // 3D view (Task 13): the 3D molfile from lib/conformer.js keeps the 2D atom
  // indices for the drawn atoms and puts the added H after them, so a 2D
  // selection carries over as is; the H bonded to a selected atom join it.
  function atoms3d(g3, atoms) {
    const n = g3.atoms.length;
    const set = new Set(atoms.filter((i) => i >= 0 && i < n));
    for (const b of g3.bonds) {
      if (set.has(b.a) && g3.atoms[b.b].el === "H") set.add(b.b);
      else if (set.has(b.b) && g3.atoms[b.a].el === "H") set.add(b.a);
    }
    return [...set].sort((a, b) => a - b);
  }

  // Bond indices with both atoms in the set.
  function bondsWithin(g, atoms) {
    const s = new Set(atoms);
    const out = [];
    g.bonds.forEach((b, i) => { if (s.has(b.a) && s.has(b.b)) out.push(i); });
    return out;
  }

  // Side-panel text for a selection: residue range and the bridges touching it.
  // -> { from, to, residues: "Ser2–Cys7", count, bridges: [{type, a, b, inside}], atoms }
  function selectionInfo(v, sel, atoms) {
    if (!sel || !v) return null;
    let from = null, to = null;
    if (sel.kind === "chips") { from = sel.from; to = sel.to; } else {
      const s = new Set(atoms);
      for (const c of v.chips || []) if (c.atoms.some((a) => s.has(a))) {
        from = from === null ? c.pos : Math.min(from, c.pos);
        to = to === null ? c.pos : Math.max(to, c.pos);
      }
    }
    const name = (p) => { const c = v.chips[p - 1]; return c ? (c.d ? "D-" : "") + c.label + p : String(p); };
    const residues = from === null ? null : from === to ? name(from) : `${name(from)}–${name(to)}`;
    const bridges = from === null ? [] : ((v.model && v.model.bridges) || [])
      .filter((b) => (b.a >= from && b.a <= to) || (b.b >= from && b.b <= to))
      .map((b) => ({ type: b.type, a: b.a, b: b.b, inside: b.a >= from && b.b <= to }));
    return { from, to, residues, count: from === null ? 0 : to - from + 1, bridges, atoms: atoms.length };
  }

  // ---- edits -------------------------------------------------------------------

  // Bond click cycles the order 1 -> 2 -> 3 -> 1 (Task 12 brief).
  const nextOrder = (o) => (o >= 1 && o < 3 ? o + 1 : 1);

  // Undo/redo of whole snapshots ({ molblock, chipLabels, source }), at most
  // `limit` (50, Task 12 brief) each way.
  function createHistory(limit) {
    return { undo: [], redo: [], limit: limit || 50 };
  }
  function push(stack, x, limit) {
    stack.push(x);
    while (stack.length > limit) stack.shift();
  }
  // A new change: `prev` (the state before it) becomes undoable; redo clears.
  function record(h, prev) {
    if (!prev) return;
    push(h.undo, prev, h.limit);
    h.redo.length = 0;
  }
  // Step back: returns the snapshot to restore (or null); `current` goes to redo.
  function undo(h, current) {
    if (!h.undo.length) return null;
    const t = h.undo.pop();
    push(h.redo, current, h.limit);
    return t;
  }
  function redo(h, current) {
    if (!h.redo.length) return null;
    const t = h.redo.pop();
    push(h.undo, current, h.limit);
    return t;
  }
  // Custom-chip names that still apply: only positions whose chip is custom
  // (the worker names nothing else), so a stale name is neither saved nor
  // brought back by a later edit.
  function pruneChipLabels(labels, chips) {
    const out = {};
    for (const c of chips || []) {
      const name = labels && labels[String(c.pos)];
      if (c.kind === "custom" && typeof name === "string" && name.trim()) out[String(c.pos)] = name;
    }
    return out;
  }

  // ---- export text -----------------------------------------------------------

  // InChI export text: the free peptide's standard InChI and key, then (only
  // when counterions or other components were drawn with it) the as-pasted
  // pair, each line labelled.
  function inchiText(v) {
    const lines = [
      `Free peptide InChI: ${v.inchi || ""}`,
      `Free peptide InChIKey: ${v.inchiKey || ""}`,
    ];
    if (v.pastedInchiKey) {
      lines.push(`As pasted InChI: ${v.pastedInchi || ""}`, `As pasted InChIKey: ${v.pastedInchiKey}`);
    }
    return lines.join("\n") + "\n";
  }

  // A CSS colour ("#rgb", "#rrggbb", "rgb(r, g, b)") as [r, g, b] in 0-1
  // (RDKit MolDrawOptions colour form), or null.
  function parseColor(s) {
    const t = String(s || "").trim();
    let m = /^#([0-9a-f]{3})$/i.exec(t);
    if (m) return [...m[1]].map((c) => parseInt(c + c, 16) / 255);
    m = /^#([0-9a-f]{6})$/i.exec(t);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
    m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(t);
    if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255];
    return null;
  }

  // Molfile with `name` on its first (name) line; the CTfile spec allows up to
  // 80 characters there and no line breaks.
  function molfileWithName(molblock, name) {
    const lines = String(molblock).split(/\r?\n/);
    lines[0] = String(name || "").replace(/[\r\n]+/g, " ").slice(0, 80);
    return lines.join("\n");
  }

  // One SDF record: the molfile, then data items NAME and FORMULA (CTfile spec:
  // "> <field>" header, value line, blank line), then "$$$$".
  function sdfRecord(molblock, name, formula) {
    let mb = molfileWithName(molblock, name).replace(/\s+$/, "");
    if (!/M {2}END$/.test(mb)) mb += "\nM  END";
    const one = (s) => String(s == null ? "" : s).replace(/[\r\n]+/g, " ");
    return `${mb}\n> <NAME>\n${one(name)}\n\n> <FORMULA>\n${one(formula)}\n\n$$$$\n`;
  }

  // The first molfile of an SD file (through "M  END").
  function firstRecord(text) {
    const s = String(text).replace(/\r\n?/g, "\n");
    const m = /\nM {2}END[^\n]*/.exec(s);
    return m ? s.slice(0, m.index + m[0].length) + "\n" : s;
  }

  // Every molfile of an SD file, each through "M  END".
  function sdfRecords(text) {
    const s = String(text).replace(/\r\n?/g, "\n");
    const out = [];
    for (const chunk of s.split(/^\$\$\$\$[^\n]*$/m)) {
      const m = /\nM {2}END[^\n]*/.exec(chunk);
      if (m) out.push(chunk.slice(0, m.index + m[0].length).replace(/^\n+/, "") + "\n");
    }
    return out;
  }

  // Replace every CSS var(--x[, fallback]) with lookup("--x") (or the fallback),
  // so an exported SVG carries plain colours.
  // A fallback may hold parentheses (rgb(...)) or another var(); an unknown
  // token with no fallback becomes currentColor.
  function resolveCssVars(text, lookup) {
    const s = String(text);
    let out = "", i = 0;
    for (;;) {
      const at = s.indexOf("var(", i);
      if (at < 0) return out + s.slice(i);
      out += s.slice(i, at);
      // the matching ")" and the first top-level comma
      let depth = 0, comma = -1, end = -1;
      for (let k = at + 3; k < s.length; k++) {
        const c = s[k];
        if (c === "(") depth++;
        else if (c === ")") { depth--; if (depth === 0) { end = k; break; } } else if (c === "," && depth === 1 && comma < 0) comma = k;
      }
      if (end < 0) return out + s.slice(at); // unbalanced: leave as is
      const name = s.slice(at + 4, comma < 0 ? end : comma).trim();
      const v = lookup(name);
      out += v != null && v !== "" ? v : comma >= 0 ? resolveCssVars(s.slice(comma + 1, end).trim(), lookup) : "currentColor";
      i = end + 1;
    }
  }

  // A safe file name stem from free text.
  function fileStem(name) {
    const s = String(name || "").replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    return s || "peptide";
  }

  // What a dropped or picked file is, by name.
  // ---- poster export ---------------------------------------------------------

  // Square view box for a poster `inches` a side: the drawing's box `vb`
  // centred, with `margin` inches clear at each edge.
  function posterBox(vb, inches, margin) {
    const side = Math.max(vb.w, vb.h) * inches / (inches - 2 * margin);
    return { x: vb.x - (side - vb.w) / 2, y: vb.y - (side - vb.h) / 2, w: side, h: side };
  }

  // PNG bytes with a pHYs chunk (PNG spec 11.3.5.3: pixels per metre, unit 1)
  // for `dpi`, so printing software opens it at its true size. Any pHYs
  // already there is replaced; the chunk goes right after IHDR.
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function pngWithDpi(png, dpi) {
    const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    const sig = [137, 80, 78, 71, 13, 10, 26, 10];
    if (png.length < 33 || sig.some((v, i) => png[i] !== v)) throw new Error("not a PNG");
    const ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, 9);
    chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
    dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
    dv.setUint32(17, crc32(chunk.subarray(4, 17)));
    const parts = [png.subarray(0, 8)];
    let o = 8;
    while (o + 8 <= png.length) {
      const len = u32(png, o), type = String.fromCharCode(png[o + 4], png[o + 5], png[o + 6], png[o + 7]);
      const end = o + 12 + len;
      if (type !== "pHYs") parts.push(png.subarray(o, end));
      if (type === "IHDR") parts.push(chunk);
      o = end;
    }
    const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
    let w = 0;
    for (const p of parts) { out.set(p, w); w += p.length; }
    return out;
  }

  function fileKind(name) {
    const n = String(name || "").toLowerCase();
    if (n.endsWith(".peptide.json") || n.endsWith(".json")) return "project";
    if (n.endsWith(".mol")) return "mol";
    if (n.endsWith(".sdf") || n.endsWith(".sd")) return "sdf";
    if (n.endsWith(".cdxml")) return "cdxml";
    if (n.endsWith(".cdx")) return "cdx"; // binary ChemDraw (lib/cdxml.js readCdx)
    if (n.endsWith(".zip")) return "bruker"; // a zipped Bruker experiment folder (lib/bruker.js), shown in the NMR panel
    return null;
  }

  // SVG matrix(a b c d e f): the engine drawing's coordinates -> page pixels
  // (molfile x*PX, -y*PX). fit = fitDrawing's { s, tx, ty, flip }; with no fit,
  // fallback = { viewBox: {x,y,w,h}, centroid: [x, y] } centres the viewBox on
  // the structure's page point at scale 1.
  function structureMatrix(fit, PX, fallback) {
    if (fit) return [PX / fit.s, 0, 0, -fit.flip * PX / fit.s, -fit.tx * PX / fit.s, fit.flip * fit.ty * PX / fit.s];
    if (fallback && fallback.viewBox && fallback.centroid) {
      const vb = fallback.viewBox, [cx, cy] = fallback.centroid;
      return [1, 0, 0, 1, cx * PX - (vb.x + vb.w / 2), -cy * PX - (vb.y + vb.h / 2)];
    }
    return [1, 0, 0, 1, 0, 0];
  }

  // Methylene carbons bonded to sulfur get an explicit "CH2" label in the
  // drawing (the S-CH2-S bridge and Cys beta carbons read better that way).
  // A carbon qualifies when it is neutral, has a sulfur neighbour and exactly
  // two implicit hydrogens (4 minus its bond orders, explicit H counted as
  // bonds, so a drawing that already shows the H atoms gets no label).
  // Returns { atomIndex: label } for RDKit's atomLabels draw option.
  function methyleneLabels(g) {
    const out = {};
    const val = new Array(g.atoms.length).fill(0), nearS = new Array(g.atoms.length).fill(false);
    for (const b of g.bonds) {
      const o = b.order >= 1 && b.order <= 3 ? b.order : 1;
      val[b.a] += o; val[b.b] += o;
      if (g.atoms[b.b] && g.atoms[b.b].el === "S") nearS[b.a] = true;
      if (g.atoms[b.a] && g.atoms[b.a].el === "S") nearS[b.b] = true;
    }
    g.atoms.forEach((a, i) => {
      if (a.el === "C" && !a.charge && nearS[i] && 4 - val[i] === 2) out[i] = "CH<sub>2</sub>";
    });
    return out;
  }

  const api = {
    methyleneLabels, structureMatrix, pathPoints, fitDrawing, bbox, focusBox, parseViewBox, formatViewBox, lerpBox, zoomBox, panBox, wheelFactor, zoomPercent, hitTest, atomsInRect,
    posterBox, pngWithDpi, crc32,
    chipClick, selectionAtoms, atoms3d, bondsWithin, selectionInfo, nextOrder,
    createHistory, record, undo, redo, pruneChipLabels, parseColor, inchiText,
    molfileWithName, sdfRecord, firstRecord, sdfRecords, resolveCssVars, fileStem, fileKind,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideUI = api;
})(typeof window !== "undefined" ? window : globalThis);
