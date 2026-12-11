// Molfile geometry for a page of several structures. No DOM, no fetch.
// Works as a <script> (sets window.PeptidePage; load molgraph.js first) and as
// require() in node. Every function is pure: molblocks in, molblocks (or
// numbers/strings) out. Atom and bond order are always kept.
// Molfile units, y up. Page pixels: X = x * PX, Y = -y * PX (y down).
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const G = node ? require("./molgraph.js") : root.PeptideMolGraph;
  const A = node ? require("./annotate.js") : root.PeptideAnnotate;
  // project.js (cleanSource, cleanChipLabels) is looked up when called.
  const project = () => (node ? require("./project.js") : root.PeptideProject);

  const PX = 20;

  const centroidOf = (g) => {
    const n = g.atoms.length || 1;
    return [g.atoms.reduce((s, a) => s + a.x, 0) / n, g.atoms.reduce((s, a) => s + a.y, 0) / n];
  };
  const centroid = (molblock) => centroidOf(G.parseMolblock(molblock));

  function bbox(molblock) {
    const { atoms } = G.parseMolblock(molblock);
    if (!atoms.length) return { x: 0, y: 0, w: 0, h: 0 };
    const xs = atoms.map((a) => a.x), ys = atoms.map((a) => a.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  // Parse, let fn change the graph in place, write back with the chiral flag
  // recomputed from the (possibly swapped) wedges.
  function rewrite(molblock, fn) {
    const g = G.parseMolblock(molblock);
    fn(g);
    return G.setChiralFlag(G.writeMolblock(g));
  }

  const translate = (molblock, dx, dy) => rewrite(molblock, (g) => {
    for (const a of g.atoms) { a.x += dx; a.y += dy; }
  });

  const rotate = (molblock, radians, [cx, cy]) => rewrite(molblock, (g) => {
    const c = Math.cos(radians), s = Math.sin(radians);
    for (const a of g.atoms) {
      const x = a.x - cx, y = a.y - cy;
      a.x = cx + x * c - y * s;
      a.y = cy + x * s + y * c;
    }
  });

  // A mirror reverses the sense of every wedge, so 1 <-> 6 keeps each
  // stereocentre's configuration.
  const flip = (molblock, axis, [cx, cy]) => {
    if (axis !== "h" && axis !== "v") throw new Error('flip axis must be "h" or "v"');
    return rewrite(molblock, (g) => {
      for (const a of g.atoms) {
        if (axis === "h") a.x = 2 * cx - a.x; else a.y = 2 * cy - a.y;
      }
      for (const b of g.bonds) b.stereo = b.stereo === 1 ? 6 : b.stereo === 6 ? 1 : b.stereo;
    });
  };

  // In a 2D molfile, R/S and E/Z come from the coordinates with the wedges,
  // so the key carries a stereo signature that moving, rotating and flip()
  // (which swaps wedge and hash) keep, and that a mirror image with the same
  // wedge flags, or cis against trans, does not.
  //  - each wedge/hash bond: for every pair of its first atom's neighbours (in
  //    index order), the turn sign around that atom, times +1 wedge / -1 hash;
  //  - each double bond: +1 if the lowest-index neighbours at its two ends
  //    lie on the same side, -1 if opposite.
  const turn = (o, p, q) => {
    const ux = p.x - o.x, uy = p.y - o.y, vx = q.x - o.x, vy = q.y - o.y;
    const cr = ux * vy - uy * vx, scale = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    return Math.abs(cr) <= 1e-2 * scale ? 0 : Math.sign(cr);
  };
  function stereoSig(g) {
    const nbr = g.atoms.map(() => []);
    for (const b of g.bonds) { nbr[b.a].push(b.b); nbr[b.b].push(b.a); }
    for (const l of nbr) l.sort((x, y) => x - y);
    const sig = [];
    g.bonds.forEach((b, j) => {
      if (b.stereo === 1 || b.stereo === 6) {
        const w = b.stereo === 1 ? 1 : -1, c = g.atoms[b.a], ns = nbr[b.a], s = [];
        for (let i = 0; i < ns.length; i++) for (let k = i + 1; k < ns.length; k++) {
          s.push(w * turn(c, g.atoms[ns[i]], g.atoms[ns[k]]) || 0);
        }
        sig.push([j, s]);
      } else if (b.order === 2 && b.stereo !== 3) {
        const na = nbr[b.a].find((i) => i !== b.b), nb = nbr[b.b].find((i) => i !== b.a);
        if (na === undefined || nb === undefined) return;
        const A0 = g.atoms[b.a], B0 = g.atoms[b.b];
        sig.push([j, turn(A0, B0, g.atoms[na]) * turn(A0, B0, g.atoms[nb]) || 0]);
      }
    });
    return sig;
  }
  const chemKeyOf = (g) => JSON.stringify([
    g.atoms.map((a) => [a.el, a.charge || 0, a.iso || 0]),
    g.bonds.map((b) => [b.a, b.b, b.order, b.stereo === 6 ? 1 : b.stereo || 0]),
    stereoSig(g),
  ]);
  const chemKey = (molblock) => chemKeyOf(G.parseMolblock(molblock));

  const r3 = (n) => { const r = Math.round(n * 1000) / 1000; return r === 0 ? 0 : r; };
  function shapeKey(molblock) {
    const g = G.parseMolblock(molblock), [cx, cy] = centroidOf(g);
    return JSON.stringify([g.atoms.map((a) => [r3(a.x - cx), r3(a.y - cy)]), chemKeyOf(g)]);
  }

  const pagePoints = (molblock) =>
    G.parseMolblock(molblock).atoms.map((a) => [a.x * PX, -a.y * PX]);

  // ---- Pieces, erase, salts ----

  // The sub-molblock of g holding atoms `idx` (ascending), bonds between them
  // kept in order and renumbered.
  function subMolblock(g, idx) {
    const map = new Map(idx.map((old, i) => [old, i]));
    const atoms = idx.map((i) => g.atoms[i]);
    const bonds = g.bonds.filter((b) => map.has(b.a) && map.has(b.b))
      .map((b) => ({ ...b, a: map.get(b.a), b: map.get(b.b) }));
    return G.setChiralFlag(G.writeMolblock({ ...g, atoms, bonds }));
  }

  const pieces = (molblock) => {
    const g = G.parseMolblock(molblock);
    return G.components(g).map((c) => subMolblock(g, [...c].sort((a, b) => a - b)));
  };

  function mergeMolblocks(a, b) {
    const ga = G.parseMolblock(a), gb = G.parseMolblock(b), n = ga.atoms.length;
    return G.setChiralFlag(G.writeMolblock({
      ...ga,
      atoms: ga.atoms.concat(gb.atoms),
      bonds: ga.bonds.concat(gb.bonds.map((x) => ({ ...x, a: x.a + n, b: x.b + n }))),
    }));
  }

  // items: [{ molblock }]; isIon(i) -> bool. Every non-ion starts a group; each
  // ion (input order) joins the group with the atom nearest its centroid.
  function groupSalts(items, isIon) {
    const pts = items.map((it) => pagePoints(it.molblock));
    const groups = [];
    items.forEach((_, i) => { if (!isIon(i)) groups.push([i]); });
    const nHosts = groups.length;
    items.forEach((it, i) => {
      if (!isIon(i)) return;
      const [cx, cy] = centroid(it.molblock), c = [cx * PX, -cy * PX];
      let best = -1, bestD = Infinity;
      groups.slice(0, nHosts).forEach((grp, gi) => {
        for (const m of grp) for (const q of pts[m]) {
          const d = Math.hypot(q[0] - c[0], q[1] - c[1]);
          if (d < bestD) { bestD = d; best = gi; }
        }
      });
      if (best < 0) groups.push([i]); else groups[best].push(i);
    });
    return groups;
  }

  // Remove bonds, then atoms (with their bonds). A component that falls apart
  // keeps its largest part (ties: the part holding the lowest atom index) in
  // keep; the other parts go to split. Pure geometry: no engine call.
  function eraseFromStructure(molblock, { atoms = [], bonds = [] } = {}) {
    const g = G.parseMolblock(molblock);
    const dropA = new Set(atoms), dropB = new Set(bonds);
    const liveBonds = g.bonds.filter((b, j) => !dropB.has(j) && !dropA.has(b.a) && !dropA.has(b.b));
    if (g.atoms.every((_, i) => dropA.has(i))) return { keep: null, split: [] };
    const compOld = new Map();
    G.components(g).forEach((c, ci) => c.forEach((i) => compOld.set(i, ci)));
    const sub = { ...g, bonds: liveBonds };
    // A plain carbon the erase leaves with no bonds goes too (as in ChemDraw):
    // it is the end of the erased bond, not a methane the user drew.
    const hadBond = new Set();
    for (const b of g.bonds) { hadBond.add(b.a); hadBond.add(b.b); }
    const orphanC = (c) => c.length === 1 && hadBond.has(c[0]) && g.atoms[c[0]].el === "C"
      && !g.atoms[c[0]].charge && !g.atoms[c[0]].iso;
    const parts = G.components(sub).filter((c) => !dropA.has(c[0]) && !orphanC(c));
    if (!parts.length) return { keep: null, split: [] };
    const byOld = new Map();
    for (const part of parts) {
      const o = compOld.get(part[0]);
      if (!byOld.has(o)) byOld.set(o, []);
      byOld.get(o).push(part);
    }
    const keepAtoms = [], splitParts = [];
    for (const group of byOld.values()) {
      let best = group[0];
      for (const p of group) {
        if (p.length > best.length || (p.length === best.length && p[0] < best[0])) best = p;
      }
      for (const p of group) { if (p === best) keepAtoms.push(...p); else splitParts.push(p); }
    }
    keepAtoms.sort((a, b) => a - b);
    splitParts.sort((p, q) => p[0] - q[0]);
    return {
      keep: subMolblock(sub, keepAtoms),
      split: splitParts.map((p) => subMolblock(sub, [...p].sort((a, b) => a - b))),
    };
  }

  // ---- Page model ----

  const createPage = () => ({ structures: [], annotations: [], active: null, nextId: 1 });
  const newId = (page, prefix) => prefix + page.nextId++;
  const byId = (page, id) => page.structures.find((s) => s.id === id);
  const mustGet = (page, id) => {
    const s = byId(page, id);
    if (!s) throw new Error("no such structure: " + id);
    return s;
  };
  // chipLabels are keyed by residue position, which the worker re-perceives, so
  // splitting or merging never remaps them here.

  function addStructure(page, fields) {
    const s = { chipLabels: {}, source: null, name: null, ...fields, id: newId(page, "s") };
    page.structures.push(s);
    if (page.active === null) page.active = s.id;
    return s;
  }

  function separatePiece(page, structureId, atomIndex) {
    const s = mustGet(page, structureId), g = G.parseMolblock(s.molblock);
    const comp = G.components(g).find((c) => c.includes(atomIndex));
    if (!comp) throw new Error("no such atom");
    if (comp.length === g.atoms.length) return structureId;
    const inC = new Set(comp), rest = g.atoms.map((_, i) => i).filter((i) => !inC.has(i));
    const sorted = [...comp].sort((a, b) => a - b);
    s.molblock = subMolblock(g, rest);
    return addStructure(page, { molblock: subMolblock(g, sorted), chipLabels: {} }).id;
  }

  function attachPiece(page, fromId, toId) {
    const from = mustGet(page, fromId), to = mustGet(page, toId);
    if (fromId === toId) return;
    to.molblock = mergeMolblocks(to.molblock, from.molblock);
    page.structures = page.structures.filter((s) => s.id !== fromId);
    page.active = toId;
  }

  function removeObjects(page, ids) {
    const gone = new Set(ids);
    page.structures = page.structures.filter((s) => !gone.has(s.id));
    page.annotations = page.annotations.filter((a) => !gone.has(a.id));
    if (gone.has(page.active)) {
      page.active = page.structures.length ? page.structures[page.structures.length - 1].id : null;
    }
  }

  const eachSelected = (page, ids, fn, fa) => {
    const set = new Set(ids);
    for (const s of page.structures) if (set.has(s.id)) s.molblock = fn(s.molblock);
    page.annotations = page.annotations.map((a) => (set.has(a.id) ? fa(a) : a));
  };
  const moveObjects = (page, ids, dx, dy) =>
    eachSelected(page, ids, (m) => translate(m, dx, dy), (a) => A.moveAnnotation(a, dx, dy));
  const rotateObjects = (page, ids, radians, c) =>
    eachSelected(page, ids, (m) => rotate(m, radians, c), (a) => A.rotateAnnotation(a, radians, c));
  const flipObjects = (page, ids, axis, c) =>
    eachSelected(page, ids, (m) => flip(m, axis, c), (a) => A.flipAnnotation(a, axis, c));

  function objectsBBox(page, ids) {
    const set = new Set(ids), xs = [], ys = [];
    for (const s of page.structures) {
      if (!set.has(s.id)) continue;
      for (const a of G.parseMolblock(s.molblock).atoms) { xs.push(a.x); ys.push(a.y); }
    }
    for (const a of page.annotations) {
      if (!set.has(a.id)) continue;
      const b = A.annotationBBox(a);
      xs.push(b.x, b.x + b.w); ys.push(b.y, b.y + b.h);
    }
    if (!xs.length) return { x: 0, y: 0, w: 0, h: 0 };
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  // ---- Hit testing and selection shapes (page pixels, y down) ----

  function distToSegment(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }

  // Nearest atom within 0.35 bond lengths, else nearest bond within 0.25, in
  // the topmost structure (last in the list) that has a hit.
  function hitPage(page, p) {
    const bondLen = 1.5 * PX;
    for (let k = page.annotations.length - 1; k >= 0; k--) {
      if (A.hitAnnotation(page.annotations[k], p, 0.25 * bondLen, PX)) {
        return { kind: "annotation", id: page.annotations[k].id };
      }
    }
    for (let k = page.structures.length - 1; k >= 0; k--) {
      const s = page.structures[k], g = G.parseMolblock(s.molblock), pts = pagePoints(s.molblock);
      let best = null;
      pts.forEach((q, i) => {
        const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (d <= 0.35 * bondLen && (!best || d < best.d)) best = { kind: "atom", index: i, d };
      });
      if (!best) {
        g.bonds.forEach((b, i) => {
          const d = distToSegment(p, pts[b.a], pts[b.b]);
          if (d <= 0.25 * bondLen && (!best || d < best.d)) best = { kind: "bond", index: i, d };
        });
      }
      if (best) return { kind: best.kind, id: s.id, index: best.index };
    }
    return null;
  }

  function objectsInShape(page, inside) {
    const ids = [], atoms = {};
    for (const s of page.structures) {
      const pts = pagePoints(s.molblock), hit = [];
      pts.forEach((q, i) => { if (inside(q)) hit.push(i); });
      if (hit.length) atoms[s.id] = hit;
      if (pts.length && hit.length === pts.length) ids.push(s.id);
    }
    for (const a of page.annotations) {
      const b = A.annotationBBox(a);
      const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]];
      if (corners.every(([x, y]) => inside([x * PX, -y * PX]))) ids.push(a.id);
    }
    return { ids, atoms };
  }

  // Even-odd rule.
  const pointInPolygon = (poly) => ([x, y]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };

  // ---- Copy / paste ----

  function copyPayload(page, ids) {
    const set = new Set(ids);
    const structures = page.structures.filter((s) => set.has(s.id)).map((s) => JSON.parse(JSON.stringify(s)));
    const annotations = page.annotations.filter((a) => set.has(a.id)).map((a) => JSON.parse(JSON.stringify(a)));
    return JSON.stringify({ kind: "peptide-draw-objects", structures, annotations });
  }

  function pastePayload(page, text, [dx, dy] = [1.5, -1.5]) {
    let j;
    try { j = JSON.parse(text); } catch (e) { return []; }
    if (!j || j.kind !== "peptide-draw-objects" || !Array.isArray(j.structures)) return [];
    if (j.annotations !== undefined && !Array.isArray(j.annotations)) return [];
    const anns = j.annotations || [];
    if (!j.structures.every((s) => s && typeof s.molblock === "string") || !anns.every(A.validAnnotation)) return [];
    // Only the fields a project file keeps, cleaned by the same rules (an
    // invalid value becomes the empty one), so a pasted page always saves.
    const PJ = project();
    const clean = (f, fallback) => { try { return f(); } catch (e) { return fallback; } };
    const ids = j.structures.map((s) => addStructure(page, {
      molblock: translate(s.molblock, dx, dy),
      chipLabels: s.chipLabels === undefined ? {} : clean(() => PJ.cleanChipLabels(s.chipLabels, "structures"), {}),
      source: s.source == null ? null : clean(() => PJ.cleanSource(s.source, "structures", true), null),
      name: typeof s.name === "string" ? s.name : null,
    }).id);
    for (const a of anns) {
      const moved = A.moveAnnotation(a, dx, dy);
      moved.id = newId(page, "a");
      page.annotations.push(moved);
      ids.push(moved.id);
    }
    return ids;
  }

  // ---- History snapshots (opaque deep copies) ----

  const deep = (o) => JSON.parse(JSON.stringify(o));
  const snapshotPage = (page) => ({
    structures: page.structures.map((s) => deep({
      id: s.id, molblock: s.molblock, chipLabels: s.chipLabels, source: s.source, name: s.name,
    })),
    annotations: deep(page.annotations),
    active: page.active,
    nextId: page.nextId,
  });
  const restorePage = (snap) => deep(snap);

  const api = {
    PX, centroid, bbox, translate, rotate, flip, chemKey, shapeKey, pagePoints,
    pieces, mergeMolblocks, groupSalts, eraseFromStructure,
    createPage, newId, addStructure, separatePiece, attachPiece,
    removeObjects, moveObjects, rotateObjects, flipObjects, objectsBBox,
    hitPage, objectsInShape, pointInPolygon, copyPayload, pastePayload,
    snapshotPage, restorePage,
  };
  if (node) module.exports = api;
  else root.PeptidePage = api;
})(typeof window !== "undefined" ? window : globalThis);
