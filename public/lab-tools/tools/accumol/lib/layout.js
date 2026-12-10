// Residue-aware 2D layout. No DOM, no fetch. Works as a <script> (sets
// window.PeptideLayout; load molgraph.js first) and as require() in node.
//
// layoutPeptide(engine, mol, perception, { rowLength = 8 }) -> molblock
//   The backbone (N ... C′ of every residue) is drawn as a zigzag that reads
//   like text: rows of about `rowLength` residues, boustrophedon, joined by a
//   short vertical turn. A side-chain bridge between residues of one row is
//   drawn as a ring hanging off the row. Very long side chains (lipids) are
//   laid out straight, away from the backbone, where the drawing has room.
//   Everything else is placed by the engine's template-aligned 2D coordinates
//   with those atoms held fixed. Atom order is that of engine.molblock(mol), so
//   perception's atom indices stay valid.
// layoutQuality(molblock) -> { overlaps, crossings }: regression metric.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const G = node ? require("./molgraph.js") : root.PeptideMolGraph;

  const DEG = Math.PI / 180;
  // Chains are zigzags with 120° bond angles: bonds at ±30° to the direction of
  // travel (IUPAC Recommendations 2008, Graphical representation standards for
  // chemical structure diagrams, Pure Appl. Chem. 80, 277).
  const ZIG = 30;
  // Isotope labels for template atoms: template atom k is mass BASE_ISO + k in
  // both the template and a working copy of the molecule, so the engine's
  // substructure match (engine doc: RDKit atom matching compares isotopes;
  // probed in this file's tests) can only map the template onto the intended
  // atoms. Real isotopes are restored afterwards.
  const BASE_ISO = 500;
  // Overlap threshold: atoms closer than 0.4 × the median bond length (Task 8 brief).
  const OVERLAP = 0.4;

  // ---- quality metric ----------------------------------------------------

  function median(v) {
    if (!v.length) return 0;
    const s = v.slice().sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  const bondLengths = (g) => g.bonds.map((b) => dist(g.atoms[b.a], g.atoms[b.b]));

  // Proper segment intersection (bonds sharing an atom are skipped by the caller).
  function segmentsCross(p1, p2, p3, p4) {
    const o = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const d1 = o(p3, p4, p1), d2 = o(p3, p4, p2), d3 = o(p1, p2, p3), d4 = o(p1, p2, p4);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }

  // overlaps: atom pairs closer than 0.4 × median bond length; crossings:
  // pairs of bonds without a shared atom that intersect (Task 8 brief).
  function layoutQuality(molblock) {
    const g = G.parseMolblock(molblock);
    const L = median(bondLengths(g)) || 1;
    let overlaps = 0, crossings = 0;
    for (let i = 0; i < g.atoms.length; i++) {
      for (let j = i + 1; j < g.atoms.length; j++) {
        if (dist(g.atoms[i], g.atoms[j]) < OVERLAP * L) overlaps++;
      }
    }
    for (let i = 0; i < g.bonds.length; i++) {
      const b = g.bonds[i];
      for (let j = i + 1; j < g.bonds.length; j++) {
        const c = g.bonds[j];
        if (b.a === c.a || b.a === c.b || b.b === c.a || b.b === c.b) continue;
        if (segmentsCross(g.atoms[b.a], g.atoms[b.b], g.atoms[c.a], g.atoms[c.b])) crossings++;
      }
    }
    return { overlaps, crossings };
  }

  // ---- graph helpers -------------------------------------------------------

  function adjacency(g) {
    const nb = g.atoms.map(() => []);
    for (const b of g.bonds) { nb[b.a].push({ j: b.b, order: b.order }); nb[b.b].push({ j: b.a, order: b.order }); }
    return nb;
  }

  // Shortest path from `from` to any other atom in `targets`, through `allowed`.
  function bfsPath(nb, from, targets, allowed) {
    const prev = new Map([[from, -1]]);
    const q = [from];
    for (let k = 0; k < q.length; k++) {
      const u = q[k];
      if (targets.has(u) && u !== from) {
        const path = [];
        for (let x = u; x !== -1; x = prev.get(x)) path.unshift(x);
        return path;
      }
      for (const { j } of nb[u]) {
        if (!prev.has(j) && allowed(j)) { prev.set(j, u); q.push(j); }
      }
    }
    return null;
  }

  // BFS distances from `start` that never enter `blocked`.
  function distances(nb, start, blocked) {
    const d = new Map([[start, 0]]);
    const prev = new Map([[start, -1]]);
    const q = [start];
    for (let k = 0; k < q.length; k++) {
      const u = q[k];
      for (const { j } of nb[u]) {
        if (d.has(j) || blocked.has(j)) continue;
        d.set(j, d.get(u) + 1);
        prev.set(j, u);
        q.push(j);
      }
    }
    return { d, prev };
  }

  // Backbone path of each residue (N ... C′ in chain order: N–Cα–C′ for an
  // α-amino acid, N–Cα–Cβ–Cγ–Cδ for γGlu), derived from the chips' atoms: N is
  // the atom bonded to the previous chip, C′ the atom bonded to the next one;
  // at the ends, the α-type N and the nearest carbonyl C. Null if the chain
  // cannot be traced.
  function backbonePaths(g, chips) {
    const nb = adjacency(g);
    const el = (i) => g.atoms[i].el;
    const isCarbonyl = (i) => el(i) === "C" && nb[i].some((n) => n.order === 2 && el(n.j) === "O");
    const sets = chips.map((c) => new Set(c.atoms));
    const res = [];
    for (let i = 0; i < chips.length; i++) {
      const own = sets[i];
      const inOwn = (j) => own.has(j);
      const link = (other) => (other ? chips[i].atoms.find((a) => nb[a].some((n) => other.has(n.j))) : undefined);
      const n = link(sets[i - 1]);
      const c = link(sets[i + 1]);
      let starts = [n];
      if (n === undefined) {
        // Chain start: α-type N atoms (on an sp3 C that carries a carbonyl).
        starts = chips[i].atoms.filter((a) => el(a) === "N" && nb[a].some((x) => el(x.j) === "C" &&
          nb[x.j].every((y) => y.order === 1) && nb[x.j].some((y) => isCarbonyl(y.j))));
      }
      let best = null;
      for (const s of starts) {
        const targets = c !== undefined ? new Set([c]) : new Set(chips[i].atoms.filter((a) => a !== s && isCarbonyl(a)));
        const p = bfsPath(nb, s, targets, inOwn);
        if (p && (!best || p.length < best.length)) best = p;
      }
      if (!best) return null;
      res.push({ path: best, atoms: own });
    }
    return res;
  }

  // ---- template geometry -----------------------------------------------------

  const dirv = (deg) => ({ x: Math.cos(deg * DEG), y: Math.sin(deg * DEG) });
  const norm = (deg) => ((deg % 360) + 540) % 360 - 180;
  // How far the turn from bond direction p to d is from 60° (a 120° angle).
  const off60 = (p, d) => Math.abs(Math.abs(norm(d - p)) - 60);
  const vertical = (h) => Math.abs(Math.abs(norm(h)) - 90) < 1;

  // Next bond direction while travelling along heading h. Horizontal
  // headings zigzag at h ± 30°; vertical ones (a side-chain stem)
  // use the same hexagonal lattice: h - 60, h, h + 60, h, h - 60 … so every
  // bond angle stays 120°. st.lastLat is the last sideways bond of a vertical
  // run, so the run alternates sides.
  function chooseDir(prev, h, st) {
    const cands = vertical(h) ? [h - 60, h, h + 60] : [h + ZIG, h - ZIG];
    let best = null;
    for (const d of cands) {
      const s = off60(prev, d);
      const tieBreak = best && Math.abs(s - best.s) < 1e-9 && st.lastLat !== null && Math.abs(norm(d - st.lastLat)) > 1;
      if (!best || s < best.s - 1e-9 || tieBreak) best = { d, s };
    }
    return best.d;
  }
  // Arc for a bridged ring: `nb` backbone bonds of length L on a circle,
  // leaving a chord the `kb`-bond bridge spans as a 120° zigzag
  // (kb · L · cos 30°), or as close as the backbone allows. Returns the arc's
  // total angle A (degrees) and the circle radius r.
  function ringArc(nb, kb, L) {
    const want = kb * L * Math.cos(ZIG * DEG);
    const chord = (A) => {
      const r = L / (2 * Math.sin((A / nb / 2) * DEG));
      return { r, d: 2 * r * Math.sin((A / 2) * DEG) };
    };
    let lo = 1, hi = 359; // chord shrinks as the arc closes
    for (let k = 0; k < 60; k++) {
      const mid = (lo + hi) / 2;
      if (chord(mid).d > want) lo = mid; else hi = mid;
    }
    const A = (lo + hi) / 2;
    return { A, r: chord(A).r };
  }

  // Pentagon (Pro-type) ring on the N–Cα bond: exterior angles 126° at N and
  // Cα (regular pentagon interior angle 108°; (360 - 108) / 2 = 126).
  const PENTA = 54; // 180 - 126

  // Place bb[0 .. upto) along the segments. segs: [{ kind: "row", h, start,
  // end } | { kind: "turn", dirs, start, end }] covering bb indices from 1.
  // Rings (loops, keyed by first bb index) hang off the zigzag; ringN marks bb
  // indices whose N closes a ring with the next atom (Pro). Returns
  // { pos: Map atom -> {x,y} }.
  function place(ctx, segs, startSign, upto) {
    const { bb, loops, L, ringN } = ctx;
    const pos = new Map();
    const loopAt = new Map(loops.map((lp) => [lp.from, lp]));
    const segAt = new Array(bb.length);
    for (const s of segs) for (let i = s.start; i < s.end && i < bb.length; i++) segAt[i] = s;
    const st = { lastLat: null };
    let p = { x: 0, y: 0 }, prev = null;
    pos.set(bb[0], p);
    const end = Math.min(upto, bb.length);
    const step = (i, d) => {
      const v = dirv(d);
      p = { x: p.x + L * v.x, y: p.y + L * v.y };
      pos.set(bb[i], p);
      prev = d;
    };
    for (let i = 1; i < end; i++) {
      const seg = segAt[i];
      if (!seg) break;
      const h = seg.h;
      const lp = loopAt.get(i);
      if (lp && lp.to < end) {
        // A ring right after the first atom: as if the chain came in on
        // the first zigzag bond.
        if (prev === null) prev = h - startSign * ZIG;
        // Ring: bb[i .. lp.to] and the bridge atoms on a regular polygon of
        // lp.size atoms, the bridge closing it along the zigzag line, on the
        // side the zigzag vertex at bb[i-1] points away from.
        const side = norm(prev - h) > 0 ? -1 : 1;
        const m = lp.to - i + 1, kb = lp.bridge.length + 1;
        const { A, r } = ringArc(m - 1, kb, L);
        const th = A / (m - 1), gap = 360 - A;
        const c = Math.cos(h * DEG), sn = Math.sin(h * DEG);
        // Local frame: u along h, v to its left, mirrored by side.
        const toG = (u, v) => ({ x: u * c - side * v * sn, y: u * sn + side * v * c });
        // Local vertex angles with the ring above the line: the backbone runs
        // clockwise over the top from 270 - gap/2 to 270 + gap/2; the bridge
        // closes the bottom along the chord.
        const a0 = 270 - gap / 2;
        const radial = (j) => toG(dirv(a0 - j * th).x, dirv(a0 - j * th).y);
        const f = radial(0);
        const ctr = { x: p.x - (L + r) * f.x, y: p.y - (L + r) * f.y };
        for (let j = 0; j < m; j++) {
          const o = radial(j);
          pos.set(bb[i + j], { x: ctr.x + r * o.x, y: ctr.y + r * o.y });
        }
        // Bridge: a zigzag along the chord from the last ring atom back to the
        // first (lp.bridge runs from the first atom's side), bond length L.
        const P0 = pos.get(bb[lp.to]), P1 = pos.get(bb[i]);
        const d = dist(P0, P1), ux = (P1.x - P0.x) / d, uy = (P1.y - P0.y) / d;
        const amp = Math.sqrt(Math.max(0, L * L - (d / kb) * (d / kb))) / 2;
        for (let t = 1; t < kb; t++) {
          const o = (t % 2 ? -1 : 1) * amp; // first bridge atom toward the ring centre
          const q = { x: P0.x + ux * (d * t) / kb, y: P0.y + uy * (d * t) / kb };
          const nx = -uy, ny = ux;
          const sgn = (ctr.x - q.x) * nx + (ctr.y - q.y) * ny > 0 ? 1 : -1;
          pos.set(lp.bridge[kb - 1 - t], { x: q.x - sgn * o * nx, y: q.y - sgn * o * ny });
        }
        const out = radial(m - 1);
        i = lp.to;
        p = pos.get(bb[i]);
        prev = Math.atan2(out.y, out.x) / DEG;
        // The atom after the ring sits on the outward radial.
        if (i + 1 < end) step(++i, prev);
        continue;
      }
      if (ringN.has(i - 1) && prev !== null && i + 1 < end && i + 1 < (segAt[i + 1] === seg ? seg.end : -1) && !loopAt.has(i + 1)) {
        // bb[i-1] is a ring N (Pro): N–Cα and Cα–C′ bend the same way so
        // the pentagon closes on the side the zigzag was heading to (in a
        // turn, relative to the turn's own direction there).
        const hl = seg.kind === "turn"
          ? Math.atan2(Math.sin(seg.dirs[i - seg.start] * DEG) + Math.sin(seg.dirs[i + 1 - seg.start] * DEG),
            Math.cos(seg.dirs[i - seg.start] * DEG) + Math.cos(seg.dirs[i + 1 - seg.start] * DEG)) / DEG
          : h;
        const s = norm(prev - hl) > 0 ? 1 : -1;
        const d0 = prev - PENTA * s;
        step(i, d0);
        step(++i, d0 - PENTA * s);
        continue;
      }
      if (seg.kind === "turn") {
        // Turn between rows: bond directions precomputed by turnShapes.
        step(i, seg.dirs[i - seg.start]);
        continue;
      }
      const d = prev === null ? h + startSign * ZIG : chooseDir(prev, h, st);
      step(i, d);
    }
    return { pos };
  }

  // Positions for a straight side chain `path` (path[0] is its backbone
  // anchor at `start`): the first bond along u (the anchor's bisector), then
  // legs [{ h, n }] of n bonds zigzagging on heading h (the last leg takes the
  // rest). A leg is lengthened by one bond when the bend into the next one
  // would not be 120°.
  function chainPositions(path, start, u, legs, L) {
    const pos = new Map();
    const st = { lastLat: null };
    let p = start, prev = u, leg = 0, left = legs[0].n;
    const put = (k, d) => {
      const v = dirv(d);
      p = { x: p.x + L * v.x, y: p.y + L * v.y };
      pos.set(path[k], p);
      prev = d;
    };
    put(1, u);
    for (let k = 2; k < path.length; k++) {
      if (left <= 0 && leg + 1 < legs.length && off60(prev, chooseDir(prev, legs[leg + 1].h, st)) <= 1) {
        leg++;
        left = legs[leg].n;
        st.lastLat = null;
      }
      const h = legs[leg].h;
      const d = chooseDir(prev, h, st);
      if (vertical(h) && Math.abs(norm(d - h)) > 1) st.lastLat = d;
      put(k, d);
      left--;
    }
    return pos;
  }

  // Bond directions for a turn from a row whose last bond points along p
  // (row heading h) into the next row (heading hNext), fewest bonds first:
  //   hairpin arcs: every bond bends the same way by T/k (T = 180°, or 120°
  //     when the row ends on a downward bond), at most 165° bond angles, so
  //     all side chains on the arc point out of the drawing;
  //   for a deeper drop, a quarter arc, a vertical zigzag (bonds at
  //     240°/300°) and a quarter arc.
  // Each shape leaves along one of the next row's zigzag bonds.
  function turnShapes(p, h, hNext) {
    const sign = h === 0 ? -1 : 1; // clockwise at the right end, counter at the left
    const exitOk = (d) => Math.abs(norm(d - hNext - ZIG)) < 1 || Math.abs(norm(d - hNext + ZIG)) < 1;
    const shapes = [];
    for (const T of [180, 120]) {
      if (!exitOk(p + sign * T)) continue;
      for (let k = 2; k <= Math.round(T / ARC_MIN_TURN); k++) {
        shapes.push(Array.from({ length: k }, (_, j) => p + (sign * T * (j + 1)) / k));
      }
    }
    const q = QUARTER;
    const arc1 = Array.from({ length: q }, (_, j) => p + (sign * 90 * (j + 1)) / q);
    for (let n = 1; n <= 24; n++) {
      const zig = [];
      let d = arc1[q - 1];
      for (let j = 0; j < n; j++) { d = Math.abs(norm(d + 60)) < 1e-6 || Math.abs(norm(d - 300)) < 1e-6 ? 240 : 300; zig.push(d); }
      const arc2 = Array.from({ length: q }, (_, j) => d + (sign * 90 * (j + 1)) / q);
      if (exitOk(arc2[q - 1])) shapes.push(arc1.concat(zig, arc2));
    }
    return shapes.sort((x, y) => x.length - y.length);
  }

  // ---- main ------------------------------------------------------------------

  function plainLayout(engine, mol) {
    const m = engine.mol(engine.molblock(mol));
    try { engine.setCoords2D(m); return engine.molblock(m); } finally { engine.free(m); }
  }

  // Side-chain reach used for row spacing is capped (bonds) so one long chain
  // does not widen every gap; 6 covers Arg/Lys/Tyr/Trp (layout tuning).
  const REACH_CAP = 6;
  // A zigzag chain advances cos 30° ≈ 0.87 bond lengths per bond.
  const REACH_PER_BOND = Math.cos(ZIG * DEG);
  // Clear space between the side chains of consecutive rows (bond lengths).
  const ROW_MARGIN = 1;
  // Width of a side chain for the clearance test (bond lengths; a phenyl
  // ring is about 2.4 wide; a lone carbonyl O or methyl about 1.6).
  const STICK_W = 2.4;
  // Sticks closer than NEAR backbone atoms (two residues) along the chain are
  // not compared: neighbours are spaced by the engine (layout tuning).
  const NEAR = 6;
  // Smallest bend per hairpin atom (degrees): flatter arcs read as straight
  // lines, and RDKit then labels a two-bond carbon "C" (above ~160°).
  const ARC_MIN_TURN = 20;
  // Bonds in each quarter arc of a deep turn (30° bend per atom).
  const QUARTER = 3;
  // Zigzag atoms kept between a ring and a turn.
  const RING_BUFFER = 3;
  // A side chain longer than this (bonds) is laid out straight by the template.
  const LONG_CHAIN = 10;
  // Row lengths tried around rowLength (±2 keeps the search small but lets
  // rows dodge rings, Pro and lipids), and how far a long chain's path must be
  // clear of the backbone (bond lengths; just over one bond so labels do not
  // touch) — layout tuning, checked on the renders in test/out.
  const ROW_SPREAD = 2, CLEAR = 1.6;
  // Layout score: a residue in a turn costs as much as a row one residue off
  // rowLength (three backbone atoms per residue).
  const TURN_COST = 1 / 3;
  // A remainder shorter than rowLength / 2 + TAIL_SLACK residues joins the
  // current row instead of a turn (a turn itself takes ~3-4 residues).
  const TAIL_SLACK = 4;
  // Turn evaluations before the search goes greedy. Eloralintide (37
  // residues, one ring, one lipid) needs ~520 for its full search; past the
  // budget a 60-mer finishes in ~2.5 s instead of exploding.
  const SEARCH_BUDGET = 600;

  // Residue-aware layout, or plain 2D coordinates when it cannot be done
  // (no residues, untraceable backbone, search or engine alignment failure).
  // opts.report, when given, gets fallback = true if residues were found but
  // the residue layout failed.
  function layoutPeptide(engine, mol, perception, opts) {
    const chips = (perception && perception.chips) || [];
    if (!chips.length) return plainLayout(engine, mol);
    let mb = null;
    try {
      mb = residueLayout(engine, mol, perception, opts);
    } catch (e) {
      mb = null;
    }
    // opts.report.fallback: residues were found but drawn with plain coordinates.
    if (!mb && opts && opts.report) opts.report.fallback = true;
    return mb || plainLayout(engine, mol);
  }

  // Returns a molblock, or null to fall back to plain coordinates.
  function residueLayout(engine, mol, perception, opts) {
    const rowLength = Math.max(3, (opts && opts.rowLength) || 8);
    const chips = perception.chips;
    const g = G.parseMolblock(engine.molblock(mol));
    const res = backbonePaths(g, chips);
    if (!res) return null;
    // Bond length of the engine's own depiction (RDKit: 1.5), so the fixed
    // atoms and the engine-placed ones share one scale.
    const L = median(bondLengths(g)) || 1.5;
    const nb = adjacency(g);
    const bb = [], resStart = [];
    res.forEach((r) => { resStart.push(bb.length); r.path.forEach((a) => bb.push(a)); });
    const bbIndex = new Map(bb.map((a, i) => [a, i]));
    const bbSet = new Set(bb);
    const resOfBb = [];
    res.forEach((r, k) => r.path.forEach(() => resOfBb.push(k)));

    // Pro-type residues: N and Cα in one small ring.
    const ringN = new Set();
    res.forEach((r) => {
      const [n, ca] = r.path;
      if (r.path.length < 3 || g.atoms[n].el !== "N") return;
      const ring = bfsRing(nb, n, ca, r.atoms);
      if (ring && ring <= 6) ringN.add(bbIndex.get(n));
    });

    // Bridge rings: shortest path between the two residues' backbones that
    // avoids the rest of the backbone. Kept when rings do not overlap in
    // sequence (nested or interleaved bridges are left to the engine).
    const loops = [];
    for (const br of (perception.model && perception.model.bridges) || []) {
      const A = res[br.a - 1], B = res[br.b - 1];
      if (!A || !B) continue;
      const bSet = new Set(B.path);
      let best = null;
      for (const s of A.path) {
        // Through side-chain/bridge atoms only (or into B's backbone).
        const offBackbone = (j) => !bbSet.has(j) || bSet.has(j);
        const p = bfsPath(nb, s, bSet, offBackbone);
        if (p && (!best || p.length < best.length)) best = p;
      }
      if (!best) continue;
      const from = bbIndex.get(best[0]), to = bbIndex.get(best[best.length - 1]);
      const size = to - from + 1 + best.length - 2;
      if (from < 1 || size > 60) continue;
      if (loops.some((l) => !(to < l.from - 1 || from > l.to + 1))) continue;
      loops.push({ from, to, size, bridge: best.slice(1, -1) });
    }
    loops.sort((x, y) => x.from - y.from);
    const ringAtoms = new Set();
    loops.forEach((l) => l.bridge.forEach((a) => ringAtoms.add(a)));
    // Side chain hanging off each backbone atom: farthest atom and its path
    // (bridge atoms belong to their ring, not to a side chain).
    const blocked = new Set([...bbSet, ...ringAtoms]);
    const side = bb.map((a) => {
      const { d, prev } = distances(nb, a, blocked);
      let far = a, max = 0;
      for (const [j, k] of d) if (k > max) { max = k; far = j; }
      const path = [];
      for (let x = far; x !== -1; x = prev.get(x)) path.unshift(x);
      return { reach: max, path };
    });
    const reachOf = side.map((s) => Math.min(REACH_CAP, s.reach));
    const nearRing = (i) => loops.some((l) => i >= l.from - 1 - RING_BUFFER && i <= l.to + 1 + RING_BUFFER);
    const inRingRange = (s, e) => loops.some((l) => s <= l.to + 1 && e > l.from - 1);
    const ctx = { bb, loops, L, ringN };

    // Long side chains (lipids), anchored on a backbone atom outside rings.
    const longs = [];
    side.forEach((s, i) => {
      if (s.reach > LONG_CHAIN) longs.push(i);
    });

    // Row end: `len` residues from bb index `start` (a residue inside a ring
    // counts half: the ring is narrower than the zigzag), moved on so a turn
    // never starts next to a ring; a short remainder joins this row.
    const resAt = (i) => resOfBb[Math.min(i, bb.length - 1)];
    const weight = (k) => (loops.some((l) => resStart[k] > l.from && resStart[k] < l.to) ? 0.5 : 1);
    function rowEnd(start, len) {
      let k = resAt(start), w = 0;
      while (k < res.length && w < len) w += weight(k++);
      let e = k < res.length ? resStart[k] : bb.length;
      while (e < bb.length && nearRing(e)) e = ++k < res.length ? resStart[k] : bb.length;
      let rest = 0;
      for (let j = k; j < res.length; j++) rest += weight(j);
      if (rest < rowLength / 2 + TAIL_SLACK) e = bb.length;
      return e;
    }

    // Vertical extent of placed backbone atoms [from, to), including the
    // (capped) side-chain reach along each vertex's outward bisector.
    // Direction a backbone atom's substituents point: the exterior bisector,
    // or for a Pro-type N and Cα the normal of N–Cα toward the ring.
    function outward(pos, i) {
      const k = ringN.has(i) ? i : ringN.has(i - 1) ? i - 1 : -1;
      if (k >= 1 && pos.get(bb[k + 2])) {
        const n0 = pos.get(bb[k]), ca = pos.get(bb[k + 1]);
        const mid = { x: (pos.get(bb[k - 1]).x + pos.get(bb[k + 2]).x) / 2, y: (pos.get(bb[k - 1]).y + pos.get(bb[k + 2]).y) / 2 };
        let nx = -(ca.y - n0.y), ny = ca.x - n0.x;
        const len = Math.hypot(nx, ny);
        nx /= len; ny /= len;
        if (nx * (n0.x - mid.x) + ny * (n0.y - mid.y) < 0) { nx = -nx; ny = -ny; }
        return { x: nx, y: ny };
      }
      const a = pos.get(bb[i - 1]), b = pos.get(bb[i]), c = pos.get(bb[i + 1]);
      if (!a || !b || !c) return null;
      const dx = b.x - (a.x + c.x) / 2, dy = b.y - (a.y + c.y) / 2, n = Math.hypot(dx, dy);
      return n > 1e-6 ? { x: dx / n, y: dy / n } : null;
    }
    // One "stick" per backbone atom: the box from the atom to the tip of
    // its (capped) side chain, widened by STICK_W.
    function stick(pos, i) {
      const b = pos.get(bb[i]);
      if (!b) return null;
      const o = reachOf[i] > 0 ? outward(pos, i) : null;
      const k = o ? reachOf[i] * REACH_PER_BOND * L : 0;
      const t = o ? { x: b.x + o.x * k, y: b.y + o.y * k } : b;
      const w = (Math.min(STICK_W, 0.8 + 0.8 * reachOf[i]) * L) / 2;
      return { i, x0: Math.min(b.x, t.x) - w, x1: Math.max(b.x, t.x) + w, y0: Math.min(b.y, t.y) - w / 2, y1: Math.max(b.y, t.y) + w / 2 };
    }
    // A turn is clear when no stick of one segment (upper row, column, lower
    // row) overlaps a stick of another, ROW_MARGIN apart between the rows.
    // Sticks fewer than NEAR atoms apart along the chain are neighbours and
    // are not compared (the engine spaces those). Side chains of the two rows may interleave.
    function turnClear(pos, upper, col, lower) {
      const segOf = (i) => (i < col.start ? 0 : i < col.end ? 1 : 2);
      const S = [];
      for (let i = upper.start; i < lower.end; i++) { const t = stick(pos, i); if (t) S.push(t); }
      for (let p = 0; p < S.length; p++) {
        for (let q = p + 1; q < S.length; q++) {
          const a = S[p], c = S[q];
          const sa = segOf(a.i), sc = segOf(c.i);
          if (sa === sc || c.i - a.i < NEAR) continue;
          const m = sa !== 1 && sc !== 1 ? ROW_MARGIN * L : 0;
          if (a.x1 < c.x0 || c.x1 < a.x0) continue;
          if (a.y0 - m < c.y1 && c.y0 - m < a.y1) return false;
        }
      }
      return true;
    }
    // Side of the first ring starting in [from, to): +1 above its row line.
    function ringSide(pos, from, to) {
      const lp = loops.find((l) => l.from >= from && l.from < to);
      if (!lp || !pos.has(bb[lp.to]) || !pos.has(bb[lp.from - 1])) return 0;
      let y = 0;
      for (let i = lp.from; i <= lp.to; i++) y += pos.get(bb[i]).y;
      return y / (lp.to - lp.from + 1) > pos.get(bb[lp.from - 1]).y ? 1 : -1;
    }

    // The turn after `row` (which may give up its last atom to it): the
    // fewest-atom shape from turnShapes that clears the two rows' side
    // chains. One option per zigzag phase of the next row.
    function turns(segs, startSign, len) {
      const row0 = segs[segs.length - 1];
      const out = [];
      const phases = new Set();
      const hNext = row0.h === 0 ? 180 : 0;
      // A Pro-type ring cannot close on a turn's fixed bond directions, so
      // turns avoid them unless nothing else fits.
      const hasProN = (s, e) => { for (let i = s - 1; i <= e; i++) if (ringN.has(i)) return true; return false; };
      for (const allowPro of [false, true]) {
      if (out.length) break;
      for (const off of [0, 1]) {
        const row = Object.assign({}, row0, { end: row0.end - off });
        if (row.end - row.start < 3) continue;
        const pre = place(ctx, segs.slice(0, -1).concat([row]), startSign, row.end).pos;
        const p1 = pre.get(bb[row.end - 1]), p0 = pre.get(bb[row.end - 2]);
        if (!p1 || !p0) continue;
        const p = Math.atan2(p1.y - p0.y, p1.x - p0.x) / DEG;
        for (const dirs of turnShapes(p, row.h, hNext)) {
          if (row.end + dirs.length >= bb.length) continue;
          const turn = { kind: "turn", h: row.h, dirs, start: row.end, end: row.end + dirs.length };
          if (inRingRange(turn.start, turn.end)) continue;
          if (!allowPro && hasProN(turn.start, turn.end)) continue;
          const next = { kind: "row", h: hNext, start: turn.end, end: rowEnd(turn.end, len) };
          const { pos } = place(ctx, segs.slice(0, -1).concat([row, turn, next]), startSign, next.end);
          if (!turnClear(pos, row, turn, next)) continue;
          const o = outward(pos, Math.min(next.start + 1, bb.length - 2));
          const ph = o ? Math.sign(o.y) : 0;
          if (!phases.has(ph)) { phases.add(ph); out.push([row, turn, next]); }
          if (phases.size === 2) break;
        }
      }
      }
      return out;
    }

    // Long chain plan for a finished placement: for each long side chain, a
    // straight path out of the drawing if one is clear of the backbone.
    function chainPlans(pos) {
      const pts = bb.map((a) => pos.get(a));
      const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      const plans = [];
      for (const i of longs) {
        const o = outward(pos, i);
        if (!o) { plans.push(null); continue; }
        const u = Math.round(Math.atan2(o.y, o.x) / DEG / 30) * 30;
        const path = side[i].path; // starts at the anchor bb[i]
        // Shapes tried in order: for a slanted bisector, a short stem then a
        // run parallel to the rows on its side; a stem that clears the
        // neighbours' side chains, then a run parallel to the rows (toward the
        // farther edge first); last, straight out.
        const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
        const away = (h) => dirv(h).x * (pts[i].x - cx) + dirv(h).y * (pts[i].y - cy);
        const out = away(u + ZIG) >= away(u - ZIG) ? u + ZIG : u - ZIG;
        const far = pts[i].x - box.x0 > box.x1 - pts[i].x ? 180 : 0;
        const stemN = Math.ceil((REACH_CAP * REACH_PER_BOND * L + 1.5 * L) / (0.75 * L));
        const stemH = vertical(u) ? u : out;
        const shapes = [[{ h: stemH, n: stemN }, { h: far, n: Infinity }], [{ h: stemH, n: stemN }, { h: 180 - far, n: Infinity }]];
        if (!vertical(u)) shapes.unshift([{ h: out, n: 2 }, { h: dirv(u).x > 0 ? 0 : 180, n: Infinity }]);
        shapes.push([{ h: stemH, n: Infinity }]);
        const boxes = [];
        for (let j = 0; j < bb.length; j++) if (Math.abs(j - i) > 4) boxes.push(stick(pos, j));
        const isClear = (cp) => {
          for (const q of cp.values()) {
            for (const b of boxes) {
              if (!b) continue;
              const inside = q.x > b.x0 && q.x < b.x1 && q.y > b.y0 && q.y < b.y1;
              if (inside || dist(q, pts[b.i]) < CLEAR * L) return false;
            }
          }
          return true;
        };
        let cp = null;
        for (const legs of shapes) {
          const t = chainPositions(path, pts[i], u, legs, L);
          if (isClear(t)) { cp = t; break; }
        }
        plans.push(cp);
      }
      return plans;
    }

    // Search row lengths (rowLength ± ROW_SPREAD per row) and turn phases;
    // keep the layout with the most long chains laid out clear, then rings
    // hanging outward, then rows closest to rowLength, then the fewest turn
    // atoms. Rows are few, so the search stays small.
    const lens = [];
    for (let d = -ROW_SPREAD; d <= ROW_SPREAD; d++) if (rowLength + d >= 3) lens.push(rowLength + d);
    let best = null;
    const score = (segs, startSign) => {
      const pos = place(ctx, segs, startSign, bb.length).pos;
      if (bb.some((a) => !pos.has(a))) return null; // segments did not cover the chain
      const plans = chainPlans(pos);
      const rows = segs.filter((s) => s.kind === "row");
      let s = 100 * plans.filter((p) => !p).length;
      // Rings outward: above on the first row, below on the last.
      if (rows.length > 1) {
        const last = rows[rows.length - 1];
        if (ringSide(pos, last.start, last.end) > 0) s += 5;
      }
      if (ringSide(pos, rows[0].start, rows[0].end) < 0) s += 5;
      rows.forEach((r) => {
        let w = 0;
        for (let k = resAt(r.start); k < res.length && resStart[k] < r.end; k++) w += weight(k);
        if (r.end < bb.length || rows.length === 1) s += Math.abs(w - rowLength);
        else if (w > rowLength) s += w - rowLength;
        else if (w < rowLength / 2) s += rowLength / 2 - w;
      });
      segs.forEach((c) => {
        if (c.kind !== "turn") return;
        s += TURN_COST * (c.end - c.start);
        for (let i = c.start - 1; i <= c.end; i++) if (ringN.has(i)) s += 3; // a Pro ring bends a turn
      });
      return { s, pos, plans };
    };
    // Past SEARCH_BUDGET turn evaluations the search goes greedy (rowLength
    // and the first turn found), so long peptides stay fast.
    let evals = 0;
    function search(segs, startSign) {
      const row = segs[segs.length - 1];
      if (row.end >= bb.length) {
        const r = score(segs, startSign);
        if (r && (!best || r.s < best.s)) best = Object.assign(r, { segs });
        return;
      }
      const greedy = evals > SEARCH_BUDGET;
      let any = false;
      for (const len of greedy ? [rowLength] : lens) {
        evals++;
        const opts = turns(segs, startSign, len);
        for (const [row2, turn, next] of greedy ? opts.slice(0, 1) : opts) {
          any = true;
          search(segs.slice(0, -1).concat([row2, turn, next]), startSign);
        }
      }
      if (!any) {
        // Too short to turn: finish on this row.
        search(segs.slice(0, -1).concat([Object.assign({}, row, { end: bb.length })]), startSign);
      }
    }
    for (const startSign of [1, -1]) {
      for (const len of lens) search([{ kind: "row", h: 0, start: 1, end: rowEnd(0, len) }], startSign);
    }
    if (!best) return null;
    const pos = best.pos;
    best.plans.forEach((cp) => { if (cp) for (const [a, q] of cp) pos.set(a, q); });

    // Template: the placed atoms, isotope-labelled, and the bonds among them.
    const tIndex = new Map();
    const tAtoms = [];
    const work = { atoms: g.atoms.map((a) => Object.assign({}, a)), bonds: g.bonds };
    for (const [a, q] of pos) {
      tIndex.set(a, tAtoms.length);
      const iso = BASE_ISO + tAtoms.length;
      tAtoms.push({ el: g.atoms[a].el, x: q.x, y: q.y, z: 0, charge: g.atoms[a].charge || 0, iso });
      work.atoms[a].iso = iso;
    }
    const tBonds = g.bonds.filter((b) => tIndex.has(b.a) && tIndex.has(b.b))
      .map((b) => ({ a: tIndex.get(b.a), b: tIndex.get(b.b), order: b.order }));
    const wm = engine.mol(G.writeMolblock(work));
    if (!wm) return null;
    let out;
    try {
      // A failed alignment gives up the residue layout (plain coordinates).
      if (!engine.alignTo(wm, G.writeMolblock({ atoms: tAtoms, bonds: tBonds }))) return null;
      out = G.parseMolblock(engine.molblock(wm));
    } finally {
      engine.free(wm);
    }
    out.atoms.forEach((a, i) => {
      if (g.atoms[i].iso) a.iso = g.atoms[i].iso; else delete a.iso;
    });
    placeOthers(out, new Set(perception.peptideAtoms || []), L);
    return G.writeMolblock(out);
  }

  // Size of the smallest ring through the bond n–ca inside `atoms`, or 0.
  function bfsRing(nb, n, ca, atoms) {
    const d = new Map([[n, 0]]);
    const q = [n];
    for (let k = 0; k < q.length; k++) {
      const u = q[k];
      for (const { j } of nb[u]) {
        if (!atoms.has(j) || d.has(j)) continue;
        if (u === n && j === ca) continue; // skip the direct bond
        d.set(j, d.get(u) + 1);
        if (j === ca) return d.get(j) + 1;
        q.push(j);
      }
    }
    return 0;
  }

  // Counterions and other small components: stacked to the right of the
  // peptide, two bond lengths clear, top-aligned.
  function placeOthers(g, pep, L) {
    const comps = G.components(g).filter((c) => !pep.has(c[0]));
    if (!comps.length || !pep.size) return;
    const box = (idx) => {
      const xs = idx.map((i) => g.atoms[i].x), ys = idx.map((i) => g.atoms[i].y);
      return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    };
    const P = box([...pep]);
    let y = P.y1;
    for (const c of comps) {
      const b = box(c);
      const dx = P.x1 + 2 * L - b.x0, dy = y - b.y1;
      for (const i of c) { g.atoms[i].x += dx; g.atoms[i].y += dy; }
      y -= b.y1 - b.y0 + 2 * L;
    }
  }

  const api = { layoutPeptide, layoutQuality };
  if (node) module.exports = api;
  else root.PeptideLayout = api;
})(typeof window !== "undefined" ? window : globalThis);
