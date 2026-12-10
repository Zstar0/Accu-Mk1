// Predicted spectra and comparisons from the nuclei of lib/nmrpredict.js. No DOM,
// no fetch. Works as a <script>/importScripts global (PeptideNmrSpectra) and as
// require().
//
//   spectrum1D(nuclei, el, opts)      -> { peaks, merged, trace }  (el "H" or "C"; peaks: one per nucleus; merged: coincident
//                                         peaks of one group type, shift (0.005 ppm) and multiplicity joined, see mergePeaks;
//                                         broad nuclei (exchangeable H in CDCl3, DMSO-d6) are singlets of opts.lwBroad Hz, 20 by default)
//   peaks2D(nuclei, graph, kind)      -> cross peaks               (kind: HSQC, HSQC15N, COSY, TOCSY, HMBC)
//   compareNuclei(a, b, opts)         -> shift rows                (a, b = nuclei arrays)
//   compare2D(peaksA, peaksB, kind, opts) -> cross-peak rows
//   experimentRanking(a, b, opts)     -> experiments, best first   (a, b = predictShifts results)
//
// Everything here is a first-order picture of a prediction. It cannot show
// anything the shift prediction does not: structures that differ only in
// stereochemistry (D versus L residue) have identical predicted shifts from the
// random-coil and side-chain tables, and show zero distinguishing peaks.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;

  // 13C Larmor frequency relative to 1H, Xi(13C) = 25.145020 % (IUPAC recommendations 2001, Harris et al.).
  const XI_C = 0.25145020;
  const MULT = ["s", "d", "t", "q", "quint", "sext", "sept"];
  const EXPERIMENTS = ["1H", "13C", "HSQC", "HSQC15N", "COSY", "TOCSY", "HMBC"];
  const TWO_D = ["HSQC", "HSQC15N", "COSY", "TOCSY", "HMBC"];
  // 15N distinguishing tolerance (ppm). CLAUDE'S CALL, NOT LITERATURE: no source in
  // sources.md gives a 15N threshold; 0.5 ppm is a round number below the ~1 ppm 15N
  // RMSD that Prestegard 2013 report for their own random-coil predictor (a different
  // model; sources.md section 6). Callers can override with tolN.
  const TOL_N_PPM = 0.5;
  const DEFAULT_TOL = { H: 0.05, C: 0.5, N: TOL_N_PPM }; // 1H and 13C thresholds from the design spec

  // ---- 1D ----------------------------------------------------------------------
  function binom(n) {
    const r = [1];
    for (let k = 1; k <= n; k++) r.push((r[k - 1] * (n - k + 1)) / k);
    return r;
  }

  // Peaks (spectrum1D .peaks) of nuclei with the same group type (nucleus.group), the same multiplicity and shifts
  // within MERGE_TOL ppm of the first of the cluster, as one peak: { nucleusIds, count, shift (mean), mult, nH (sum), label,
  // group, broad, nVic, intensity }. Label "3 × OCH3 (C9, C12, C15)". Nuclei without a group (residue atoms) stay alone.
  const MERGE_TOL = 0.005;
  function mergePeaks(peaks, nuclei) {
    const byId = new Map(nuclei.map((n) => [n.id, n]));
    const out = [], buckets = new Map();
    for (const p of peaks) {
      const n = byId.get(p.nucleusId);
      if (!n || !n.group) { out.push(Object.assign({}, p, { nucleusIds: [p.nucleusId], count: 1, group: null, broad: !!(n && n.broad) })); continue; }
      const k = n.group + "|" + p.mult + "|" + (n.broad ? "b" : "");
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push({ p, n });
    }
    for (const list of buckets.values()) {
      list.sort((a, b) => a.p.shift - b.p.shift);
      let cl = null;
      const flush = () => {
        if (!cl) return;
        const f = cl[0];
        const nH = cl.reduce((t, x) => t + x.p.nH, 0);
        const tags = cl.map((x) => x.n.atomTag || "");
        out.push(Object.assign({}, f.p, {
          nucleusIds: cl.map((x) => x.p.nucleusId), count: cl.length, group: f.n.group, broad: !!f.n.broad,
          shift: cl.reduce((t, x) => t + x.p.shift, 0) / cl.length, nH, intensity: nH,
          label: cl.length > 1 ? cl.length + " × " + f.n.group + " (" + tags.join(", ") + ")" : f.p.label,
        }));
      };
      for (const x of list) {
        if (cl && x.p.shift - cl[0].p.shift <= MERGE_TOL + 1e-9) cl.push(x);
        else { flush(); cl = [x]; }
      }
      flush();
    }
    return out.sort((a, b) => a.shift - b.shift);
  }

  function spectrum1D(nuclei, el, options) {
    const o = options || {};
    const mhz = o.mhz == null ? 600 : o.mhz;
    const j = o.j == null ? 7 : o.j;
    const lw = o.lw == null ? (el === "H" ? 1.5 : 1) : o.lw; // Hz, from the design spec
    const lwBroad = o.lwBroad == null ? 20 : o.lwBroad; // Hz: exchangeable H in CDCl3 and DMSO-d6 (a design choice, 15-25 Hz)
    const freq = el === "H" ? mhz : mhz * XI_C;
    const list = nuclei.filter((n) => n.el === el && n.shift != null && !n.fastExchange);
    const peaks = list.map((n) => {
      const nv = el === "H" ? Math.max(0, n.nVic || 0) : 0;
      return { nucleusId: n.id, shift: n.shift, mult: nv < MULT.length ? MULT[nv] : "m", intensity: el === "H" ? n.nH : 1, nH: n.nH, label: n.label, nVic: nv, broad: !!n.broad };
    }).sort((a, b) => a.shift - b.shift);

    const shifts = list.map((n) => n.shift);
    const pad = el === "H" ? 0.5 : 5;
    const lo = o.range ? o.range[0] : (shifts.length ? Math.min(...shifts) - pad : 0);
    const hi = o.range ? o.range[1] : (shifts.length ? Math.max(...shifts) + pad : 10);
    const step = o.step || (el === "H" ? 0.0005 : 0.002);
    const N = Math.max(2, Math.round((hi - lo) / step) + 1);
    const x = new Float64Array(N), y = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = lo + i * step;
    const win0 = 100 * (lw / 2 / freq);
    for (const n of list) {
      const gamma = (n.broad ? lwBroad : lw) / 2 / freq; // half width at half height, ppm
      const win = n.broad ? 100 * gamma : win0;
      const nv = el === "H" ? Math.max(0, n.nVic || 0) : 0;
      const w = binom(nv), tot = Math.pow(2, nv);
      const area = el === "H" ? n.nH : 1;
      for (let k = 0; k <= nv; k++) {
        const c = n.shift + (k - nv / 2) * (j / freq);
        const a = (area * w[k]) / tot;
        const i0 = Math.max(0, Math.floor((c - win - lo) / step)), i1 = Math.min(N - 1, Math.ceil((c + win - lo) / step));
        for (let i = i0; i <= i1; i++) {
          const d = x[i] - c;
          y[i] += (a * gamma) / (Math.PI * (d * d + gamma * gamma));
        }
      }
    }
    return { peaks, merged: el === "H" ? mergePeaks(peaks, list) : peaks.map((p) => Object.assign({ nucleusIds: [p.nucleusId], count: 1, group: null }, p)), trace: { x, y } };
  }

  // ---- 2D ----------------------------------------------------------------------
  const isCarbonyl = (graph, a) => {
    const at = graph.atoms[a];
    return at.el === "C" && at.nbrs.some((b, i) => at.ords[i] === 2 && graph.atoms[b].el === "O");
  };
  // exchangeable H that couple in a peptide in water: amide-type N-H (one H on N)
  const couples = (nuc, graph) => !nuc.exchangeable || (nuc.el === "H" && graph.atoms[nuc.atoms[0]].el === "N" && graph.atoms[nuc.atoms[0]].nH === 1);

  function peaks2D(nuclei, graph, kind) {
    const byAtom = new Map();
    for (const n of nuclei) {
      if (n.shift == null || n.fastExchange) continue;
      if (!byAtom.has(n.atoms[0])) byAtom.set(n.atoms[0], []);
      byAtom.get(n.atoms[0]).push(n);
    }
    const at = (a) => graph.atoms[a];
    const hs = (a) => (byAtom.get(a) || []).filter((n) => n.el === "H" && couples(n, graph));
    const cs = (a) => (byAtom.get(a) || []).filter((n) => n.el === "C");
    const ns = (a) => (byAtom.get(a) || []).filter((n) => n.el === "N");
    const pt = (n) => ({ nucleusId: n.id, shift: n.shift, label: n.label });
    const out = [];
    const push = (X, Y, h) => out.push({ kind, h, x: pt(X), y: pt(Y) });
    const heavy = Array.from(byAtom.keys()).sort((p, q) => p - q);

    if (kind === "HSQC") {
      for (const a of heavy) for (const H of (byAtom.get(a) || []).filter((n) => n.el === "H" && at(a).el === "C")) for (const C of cs(a)) push(H, C, H.nH);
    } else if (kind === "HSQC15N") {
      for (const a of heavy) for (const H of (byAtom.get(a) || []).filter((n) => n.el === "H" && at(a).el === "N")) for (const N of ns(a)) push(H, N, H.nH);
    } else if (kind === "COSY") {
      // geminal H-H (2J): two separate nuclei on one carbon with different shifts
      for (const a of heavy) { const h = hs(a); for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) if (h[i].shift !== h[j].shift) push(h[i], h[j], Math.min(h[i].nH, h[j].nH)); }
      for (const a of heavy) for (const b of at(a).nbrs) {
        if (b === a || !byAtom.has(b)) continue;
        for (const X of hs(a)) for (const Y of hs(b)) if (X !== Y) push(X, Y, Math.min(X.nH, Y.nH));
      }
    } else if (kind === "TOCSY") {
      // Spin system: from the atom, walk bonds; an atom passes the walk on only if it is a
      // carbon with H that is not a carbonyl carbon (the start atom always does).
      const relay = (a) => at(a).el === "C" && hs(a).length > 0 && !isCarbonyl(graph, a);
      for (const a of heavy) {
        const starts = hs(a);
        if (!starts.length) continue;
        const seen = new Set([a]);
        const queue = [a];
        for (let i = 0; i < queue.length; i++) {
          const u = queue[i];
          if (u !== a && !relay(u)) continue;
          for (const b of at(u).nbrs) if (!seen.has(b) && byAtom.has(b)) { seen.add(b); queue.push(b); }
        }
        for (const b of seen) for (const Y of hs(b)) for (const X of starts) if (X !== Y) push(X, Y, Math.min(X.nH, Y.nH));
      }
    } else if (kind === "HMBC") {
      for (const a of heavy) {
        const H = hs(a);
        if (!H.length) continue;
        const dist = new Map([[a, 0]]);
        let frontier = [a];
        for (let d = 1; d <= 2; d++) {
          const next = [];
          for (const u of frontier) for (const b of at(u).nbrs) if (!dist.has(b)) { dist.set(b, d); next.push(b); }
          frontier = next;
        }
        for (const [c, d] of dist) {
          if (d < 1) continue; // d = 1: 2J(CH); d = 2: 3J(CH); the directly bonded C is HSQC
          for (const C of cs(c)) for (const X of H) push(X, C, X.nH);
        }
      }
    } else throw new Error("peaks2D: unknown kind " + kind);
    return out;
  }

  // ---- matching nuclei of two structures ------------------------------------------
  // The residue code a chip is compared under: a modified residue "Cys(+CH2S)" is a Cys.
  const baseCode = (code) => (code == null ? code : String(code).replace(/[(]\+.*[)]$/, ""));

  // Residue sequence of a nuclei list: [{ pos, code }] by position. Codes are the chip labels
  // (a standard residue's code, or "?formula" for a custom residue), modifications stripped.
  function residueList(nuclei) {
    const m = new Map();
    for (const n of nuclei) if (n.pos != null && !m.has(n.pos)) m.set(n.pos, baseCode(n.resCode));
    return Array.from(m.entries()).sort((p, q) => p[0] - q[0]).map(([pos, code]) => ({ pos, code }));
  }

  // Overlap (semi-global) alignment with affine gaps (Gotoh) of two residue-code sequences:
  // match +2, mismatch -1, gap of length k costs 3 + (k - 1); gaps before the first and after
  // the last aligned residue are free, so a fragment finds its place in a longer peptide, and
  // the gap costs make a run of matching residues stay one contiguous block. Ties are broken
  // toward the diagonal (contiguous) move. Returns columns [{ a: index|null, b: index|null }].
  const MATCH = 2, MISMATCH = -1, GAP_OPEN = -3, GAP_EXT = -1;
  function align(sa, sb) {
    const n = sa.length, m = sb.length, NEG = -1e9;
    const S = (i, j) => (sa[i] === sb[j] ? MATCH : MISMATCH);
    const mat = () => Array.from({ length: n + 1 }, () => new Array(m + 1).fill(NEG));
    const M = mat(), X = mat(), Y = mat(); // M: ends in a pair; X: ends with a of sa against a gap; Y: b against a gap
    for (let i = 0; i <= n; i++) M[i][0] = 0;
    for (let j = 0; j <= m; j++) M[0][j] = 0;
    for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
      M[i][j] = Math.max(M[i - 1][j - 1], X[i - 1][j - 1], Y[i - 1][j - 1]) + S(i - 1, j - 1);
      X[i][j] = Math.max(M[i - 1][j] + GAP_OPEN, X[i - 1][j] + GAP_EXT, Y[i - 1][j] + GAP_OPEN);
      Y[i][j] = Math.max(M[i][j - 1] + GAP_OPEN, Y[i][j - 1] + GAP_EXT, X[i][j - 1] + GAP_OPEN);
    }
    // best end on the last row or column (free trailing gaps); prefer the corner on ties
    let bi = n, bj = m, best = Math.max(M[n][m], X[n][m], Y[n][m]);
    for (let i = n; i >= 0; i--) if (M[i][m] > best) { best = M[i][m]; bi = i; bj = m; }
    for (let j = m; j >= 0; j--) if (M[n][j] > best) { best = M[n][j]; bi = n; bj = j; }
    const cols = [];
    for (let i = n; i > bi; i--) cols.push({ a: i - 1, b: null });
    for (let j = m; j > bj; j--) cols.push({ a: null, b: j - 1 });
    let i = bi, j = bj, st = M[i][j] >= Math.max(X[i][j], Y[i][j]) ? "M" : X[i][j] >= Y[i][j] ? "X" : "Y";
    while (i > 0 && j > 0) {
      if (st === "M") {
        const prev = M[i - 1][j - 1] - 0, v = M[i][j] - S(i - 1, j - 1);
        cols.push({ a: i - 1, b: j - 1 });
        st = prev === v ? "M" : X[i - 1][j - 1] === v ? "X" : "Y";
        i--; j--;
        if (i === 0 || j === 0) break;
      } else if (st === "X") {
        cols.push({ a: i - 1, b: null });
        const v = X[i][j];
        st = M[i - 1][j] + GAP_OPEN === v ? "M" : X[i - 1][j] + GAP_EXT === v ? "X" : "Y";
        i--;
      } else {
        cols.push({ a: null, b: j - 1 });
        const v = Y[i][j];
        st = M[i][j - 1] + GAP_OPEN === v ? "M" : Y[i][j - 1] + GAP_EXT === v ? "Y" : "X";
        j--;
      }
    }
    for (; i > 0; i--) cols.push({ a: i - 1, b: null });
    for (; j > 0; j--) cols.push({ a: null, b: j - 1 });
    return cols.reverse();
  }

  // Keys that identify "the same nucleus" in two structures. Residue nuclei: aligned residue
  // column + residue code + atom name. Everything else (non-standard residue atoms, caps,
  // linkers): deepest HOSE code, repeats numbered in order. Returns { a: Map(id -> key), b: Map }.
  function keyNuclei(na, nb) {
    const ra = residueList(na), rb = residueList(nb);
    const cols = align(ra.map((r) => r.code), rb.map((r) => r.code));
    const colA = new Map(), colB = new Map();
    cols.forEach((c, k) => { if (c.a != null) colA.set(ra[c.a].pos, k); if (c.b != null) colB.set(rb[c.b].pos, k); });
    // H nuclei are keyed by the heavy atom they sit on (nucleus.heavy), not by their source's
    // H name: interior Gly "HA" (nH 2) and terminal "HA2"/"HA3", Ala "HB" and BMRB "MB" are the
    // same atoms. Geminal H that are separate nuclei in both structures pair by shift rank (a
    // stable order; HOSE a/b names can swap); when only one side splits them, all of that side's
    // nuclei take the single nucleus's key (compareNuclei averages them).
    const stem = (n) => {
      if (n.el !== "H") return n.atomName;
      if (n.heavy) return "H@" + n.heavy;
      return n.atomName.replace(/^[HMQ]/, "H").replace(/[ab]$/, "");
    };
    const prep = (nuclei, col) => nuclei.map((n) => {
      const c = n.pos != null ? `${col.get(n.pos)}:${baseCode(n.resCode)}:` : "";
      return { n, base: n.atomName ? `${c}${n.el}:${stem(n)}` : null, c };
    });
    const count = (items) => {
      const m = new Map();
      for (const it of items) if (it.base) m.set(it.base, (m.get(it.base) || 0) + 1);
      return m;
    };
    const byShift = (p, q) => (p.shift == null) - (q.shift == null) || p.shift - q.shift;
    const keyAll = (items, other, tag) => {
      const keys = new Map(), mine = count(items), rank = new Map(), groups = new Map();
      for (const it of items) {
        const b = it.base ? (mine.get(it.base) > 1 && other.get(it.base) === mine.get(it.base) ? it.base : null)
          : it.n.hoseKey ? `${it.c}${it.n.el}:${it.n.hoseKey}` : null;
        if (b) { if (!groups.has(b)) groups.set(b, []); groups.get(b).push(it.n); }
      }
      for (const list of groups.values()) { list.sort(byShift); list.forEach((n, i) => rank.set(n.id, i + 1)); }
      for (const it of items) {
        const n = it.n;
        let key;
        if (it.base) key = rank.has(n.id) ? `${it.base}#${rank.get(n.id)}` : it.base;
        else if (n.hoseKey) key = `${it.c}${n.el}:${n.hoseKey}#${rank.get(n.id)}`;
        else key = `${tag}:${n.id}`;
        keys.set(n.id, key);
      }
      return keys;
    };
    const ia = prep(na, colA), ib = prep(nb, colB);
    return { a: keyAll(ia, count(ib), "A"), b: keyAll(ib, count(ia), "B") };
  }

  const tolOf = (opts) => ({ H: opts && opts.tolH != null ? opts.tolH : DEFAULT_TOL.H, C: opts && opts.tolC != null ? opts.tolC : DEFAULT_TOL.C, N: opts && opts.tolN != null ? opts.tolN : DEFAULT_TOL.N });

  // Rows: { key, label, el, a, b, delta (b - a), status, pos, resCode, atomName }.
  // Nuclei without a shift (no data) are not compared.
  function compareNuclei(na, nb, opts) {
    const tol = tolOf(opts);
    const keys = keyNuclei(na, nb);
    const A = new Map(), B = new Map();
    const fill = (nuclei, km, M) => {
      for (const n of nuclei) {
        if (n.shift == null || n.fastExchange) continue;
        const k = km.get(n.id), o = M.get(k);
        if (!o) M.set(k, n);
        else { // geminal H split here but grouped on the other side: one nucleus at the weighted mean
          const w = (o.nH || 1) + (n.nH || 1);
          M.set(k, Object.assign({}, o, { shift: (o.shift * (o.nH || 1) + n.shift * (n.nH || 1)) / w, nH: w }));
        }
      }
    };
    fill(na, keys.a, A); fill(nb, keys.b, B);
    const rows = [];
    const row = (key, x, y) => {
      const n = x || y;
      const r = { key, label: n.label, el: n.el, a: x ? x.shift : null, b: y ? y.shift : null, delta: null, status: "same", pos: n.pos, resCode: n.resCode, atomName: n.atomName, lowConfidence: !!((x && x.lowConfidence) || (y && y.lowConfidence)) };
      if (x && y) {
        r.delta = y.shift - x.shift;
        r.status = Math.abs(r.delta) > tol[n.el] ? "shifted" : "same";
      } else r.status = x ? "onlyA" : "onlyB";
      rows.push(r);
    };
    for (const [k, x] of A) row(k, x, B.get(k) || null);
    for (const [k, y] of B) if (!A.has(k)) row(k, null, y);
    return rows;
  }

  // ---- 2D comparison ---------------------------------------------------------------
  const ALPHA_N = 0.14;
  const AXES = { HSQC: ["H", "C"], HSQC15N: ["H", "N"], COSY: ["H", "H"], TOCSY: ["H", "H"], HMBC: ["H", "C"] };

  // Cross peaks of two structures matched by nucleus keys. opts: nucleiA, nucleiB (the nuclei
  // the peaks came from; required), tolH / tolC / tolN.
  // Combined shift difference  dDelta = sqrt(dH^2 + (alphaN * dN)^2)  is computed ONLY for the
  // 1H-15N HSQC, with alphaN = 0.14 (the consensus 15N:1H weight, Hobbs, Drant & Williamson,
  // J Biomol NMR 2022, 76:153, doi:10.1007/s10858-022-00402-3; the form follows Williamson, Prog
  // Nucl Magn Reson Spectrosc 2013, 73:1; the weight is protein dependent, so opts.alphaN overrides).
  // No 13C weight has been verified, so 1H-13C experiments (HSQC, HMBC) get dx and dy separately and
  // dDelta null. Homonuclear (COSY, TOCSY) have a single 1H scale: dDelta = sqrt(dx^2 + dy^2).
  // Rows: { key, kind, labelX, labelY, a: {x, y}|null, b: {x, y}|null, dx, dy, dDelta, status }.
  function compare2D(peaksA, peaksB, kind, opts) {
    const o = opts || {};
    if (!o.nucleiA || !o.nucleiB) throw new Error("compare2D: pass opts.nucleiA and opts.nucleiB");
    const tol = tolOf(o);
    const keys = keyNuclei(o.nucleiA, o.nucleiB);
    const [ax, ay] = AXES[kind];
    const homo = ax === ay;
    const alphaY = homo ? 1 : ay === "N" ? (o.alphaN == null ? ALPHA_N : o.alphaN) : null;
    const mk = (peaks, km) => {
      const m = new Map();
      for (const p of peaks) {
        let kx = km.get(p.x.nucleusId), ky = km.get(p.y.nucleusId);
        let key = `${kx}||${ky}`;
        if (homo && kx > ky) key = `${ky}||${kx}`; // an unordered pair
        if (!m.has(key)) m.set(key, p);
      }
      return m;
    };
    const A = mk(peaksA, keys.a), B = mk(peaksB, keys.b);
    const rows = [];
    const row = (key, p, q) => {
      const r = p || q;
      const out = { key, kind, labelX: r.x.label, labelY: r.y.label, a: p ? { x: p.x.shift, y: p.y.shift } : null, b: q ? { x: q.x.shift, y: q.y.shift } : null, dx: null, dy: null, dDelta: null, status: "same" };
      if (p && q) {
        let qx = q.x.shift, qy = q.y.shift;
        if (homo && p.x.shift !== qx && Math.abs(p.x.shift - qy) + Math.abs(p.y.shift - qx) < Math.abs(p.x.shift - qx) + Math.abs(p.y.shift - qy)) { const t = qx; qx = qy; qy = t; }
        out.dx = qx - p.x.shift; out.dy = qy - p.y.shift;
        out.status = Math.abs(out.dx) > tol[ax] || Math.abs(out.dy) > tol[ay] ? "shifted" : "same";
        out.dDelta = alphaY == null ? null : Math.sqrt(out.dx * out.dx + alphaY * alphaY * out.dy * out.dy);
      } else out.status = p ? "onlyA" : "onlyB";
      rows.push(out);
    };
    for (const [k, p] of A) row(k, p, B.get(k) || null);
    for (const [k, q] of B) if (!A.has(k)) row(k, null, q);
    return rows;
  }

  // Which experiment tells two structures apart? a, b = predictShifts results. For each
  // experiment the number of distinguishing peaks (rows that are not "same"), best first.
  function experimentRanking(a, b, opts) {
    const o = Object.assign({}, opts || {}, { nucleiA: a.nuclei, nucleiB: b.nuclei });
    const out = [];
    const count = (rows) => {
      const c = { total: rows.length, same: 0, shifted: 0, onlyA: 0, onlyB: 0 };
      rows.forEach((r) => { c[r.status]++; });
      c.distinguishing = c.total - c.same;
      return c;
    };
    const rows1 = compareNuclei(a.nuclei, b.nuclei, o);
    out.push(Object.assign({ experiment: "1H" }, count(rows1.filter((r) => r.el === "H"))));
    out.push(Object.assign({ experiment: "13C" }, count(rows1.filter((r) => r.el === "C"))));
    for (const kind of TWO_D) {
      const pa = peaks2D(a.nuclei, a.graph, kind), pb = peaks2D(b.nuclei, b.graph, kind);
      out.push(Object.assign({ experiment: kind }, count(compare2D(pa, pb, kind, o))));
    }
    return out.sort((p, q) => q.distinguishing - p.distinguishing || EXPERIMENTS.indexOf(p.experiment) - EXPERIMENTS.indexOf(q.experiment));
  }

  const api = { mergePeaks, spectrum1D, peaks2D, compareNuclei, compare2D, experimentRanking, keyNuclei, EXPERIMENTS, TWO_D, DEFAULT_TOL, TOL_N_PPM, ALPHA_N };
  if (node) module.exports = api; else root.PeptideNmrSpectra = api;
})(typeof self !== "undefined" ? self : this);
