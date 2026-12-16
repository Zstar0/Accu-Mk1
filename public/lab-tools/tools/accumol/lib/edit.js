// Hand-edit operations on a molfile. No DOM, no fetch.
// Works as a <script> (sets window.PeptideEdit; load molgraph.js first) and as
// require() in node.
//
// applyEdit(molblock, edit, engine) -> { molblock, indexMap, bondMap }
//   Chosen 3-arg form: the engine is needed to reject results RDKit cannot
//   sanitize (bad valence) by throwing EditError, so the UI keeps its state.
//   indexMap[oldAtomIndex] = new atom index, or -1 for a removed atom. It is
//   the identity for every op except removeAtom, where later atoms shift down
//   by one. bondMap[oldBondIndex] is the same for bonds: -1 for a removed bond
//   (removeBond; removeAtom drops that atom's bonds), later bonds shift down;
//   addBond/addAtom append the new bond last.
// Everything not touched is written back unchanged: atom order, coordinates,
// charges/isotopes/maps, and wedge flags on unaffected bonds. Wedge flags on
// bonds whose FIRST atom is an atom whose own environment changed are cleared
// (a molfile wedge belongs to its first atom, the stereocentre): the edited
// atom for setElement, both ends for bond edits, `to` for addAtom, the
// removed atom's neighbours for removeAtom. A wedge whose far end is edited
// keeps describing its unchanged stereocentre, so it is kept.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const G = node ? require("./molgraph.js") : root.PeptideMolGraph;

  class EditError extends Error {
    constructor(message) {
      super(message);
      this.name = "EditError";
    }
  }

  // Fallback bond length when the drawing has no bond to measure: 1.5, the
  // length RDKit's 2D depiction (engine doc: set_new_coords) gives a single
  // bond, which is also the standard C-C bond length in a drawn structure.
  const DEFAULT_BOND_LENGTH = 1.5;
  const ORDERS = [1, 2, 3];

  const isIdx = (n, len) => Number.isInteger(n) && n >= 0 && n < len;
  function needAtom(g, i) {
    if (!isIdx(i, g.atoms.length)) throw new EditError("That atom does not exist.");
  }
  function needBond(g, i) {
    if (!isIdx(i, g.bonds.length)) throw new EditError("That bond does not exist.");
  }
  function needOrder(o) {
    if (!ORDERS.includes(o)) throw new EditError("Bond order must be 1, 2 or 3.");
  }
  // Element symbols H..Rn, as in the IUPAC periodic table (same list as
  // molgraph.js SYMBOLS, plus the lanthanides). Needed because the engine
  // also accepts placeholders such as "Zz", which are not real atoms to draw.
  const ELEMENTS = new Set(("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn " +
    "Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb " +
    "Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn R").split(" "));
  // "R": an R group (truncation point); the engine reads it as a dummy atom
  // and lib/view.js leaves it out of formulas and masses.
  function needEl(el) {
    if (!ELEMENTS.has(el)) throw new EditError("Unknown element.");
  }
  const clearWedges = (g, atom) => {
    for (const b of g.bonds) if (b.a === atom) b.stereo = 0;
  };

  // Direction (radians) of the middle of the largest angular gap between the
  // bonds around atom `i`. No neighbours: +x. One neighbour: opposite to it.
  function freeDirection(g, i) {
    const c = g.atoms[i];
    const angs = [];
    for (const b of g.bonds) {
      const o = b.a === i ? b.b : b.b === i ? b.a : -1;
      if (o >= 0) angs.push(Math.atan2(g.atoms[o].y - c.y, g.atoms[o].x - c.x));
    }
    if (!angs.length) return 0;
    angs.sort((p, q) => p - q);
    let best = -1, dir = 0;
    for (let k = 0; k < angs.length; k++) {
      const next = k + 1 < angs.length ? angs[k + 1] : angs[0] + 2 * Math.PI;
      const gap = next - angs[k];
      if (gap > best) { best = gap; dir = angs[k] + gap / 2; }
    }
    return dir;
  }

  // One bond length: mean of the bonds at `i`, else the median over the
  // drawing, else DEFAULT_BOND_LENGTH.
  function bondLength(g, i) {
    const len = (b) => Math.hypot(g.atoms[b.a].x - g.atoms[b.b].x, g.atoms[b.a].y - g.atoms[b.b].y);
    const own = g.bonds.filter((b) => b.a === i || b.b === i).map(len);
    if (own.length) return own.reduce((s, v) => s + v, 0) / own.length;
    const all = g.bonds.map(len).sort((p, q) => p - q);
    return all.length ? all[Math.floor(all.length / 2)] : DEFAULT_BOND_LENGTH;
  }

  // Default direction for a new atom on `i`. One neighbour: 120 degrees from
  // that bond (zig-zag), on the side away from the neighbour's other
  // neighbours. Otherwise the largest-gap direction.
  function newAtomDirection(g, i) {
    const c = g.atoms[i];
    const nbrs = [];
    for (const b of g.bonds) {
      if (b.a === i) nbrs.push(b.b); else if (b.b === i) nbrs.push(b.a);
    }
    if (nbrs.length !== 1) return freeDirection(g, i);
    const o = nbrs[0], po = g.atoms[o];
    const theta = Math.atan2(po.y - c.y, po.x - c.x);
    const ux = po.x - c.x, uy = po.y - c.y;
    let side = 0;
    for (const b of g.bonds) {
      const q = b.a === o ? b.b : b.b === o ? b.a : -1;
      if (q < 0 || q === i) continue;
      side += ux * (g.atoms[q].y - c.y) - uy * (g.atoms[q].x - c.x);
    }
    return theta + (side > 1e-9 ? -1 : 1) * (2 * Math.PI / 3);
  }

  function needPoint(p) {
    if (!Array.isArray(p) || p.length !== 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      throw new EditError("Bad position.");
    }
  }

  // ---- rings ----------------------------------------------------------------
  // The n-gon with edge a->b, on the left of a->b (y up). Returns n points,
  // the first two being a and b.
  function ringPoints(n, a, b) {
    const s = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const pts = [[a[0], a[1]]];
    let x = a[0], y = a[1];
    for (let k = 0; k < n - 1; k++) {
      x += s * Math.cos(t); y += s * Math.sin(t);
      pts.push([x, y]);
      t += 2 * Math.PI / n;
    }
    return pts;
  }
  // Flat top for 6 (and any even n: a flat edge up), a vertex up for odd n.
  // A vertex on top (benzene point up, as chemists draw it); 4- and 8-rings sit on an edge.
  const defaultRingAngle = (n) => (n % 4 === 0 ? Math.PI / n : Math.PI / 2);
  // The n-gon about `centre`, first vertex at `angle` from the centre, going
  // counter-clockwise. len: the edge length (default one bond).
  function ringAround(n, centre, angle, len = DEFAULT_BOND_LENGTH) {
    const R = len / (2 * Math.sin(Math.PI / n));
    const pts = [];
    for (let k = 0; k < n; k++) {
      const t = angle + 2 * Math.PI * k / n;
      pts.push([centre[0] + R * Math.cos(t), centre[1] + R * Math.sin(t)]);
    }
    return pts;
  }
  // Alternating double bonds among the new ring bonds `fresh` (indices into
  // g.bonds): the largest set of new bonds whose atoms have no double bond yet
  // and room for one. Existing bonds are never changed, so no atom gets two.
  function kekulize(g, fresh) {
    const sum = new Map(), dbl = new Set();
    for (const b of g.bonds) {
      for (const i of [b.a, b.b]) { sum.set(i, (sum.get(i) || 0) + b.order); if (b.order > 1) dbl.add(i); }
    }
    const room = (i) => {
      const el = g.atoms[i].el, c = g.atoms[i].charge || 0;
      return !dbl.has(i) && c === 0 && ((el === "C" && sum.get(i) <= 3) || (el === "N" && sum.get(i) <= 2));
    };
    const cand = fresh.filter((bi) => room(g.bonds[bi].a) && room(g.bonds[bi].b));
    let best = [];
    const go = (k, used, chosen) => {
      if (chosen.length > best.length) best = chosen.slice();
      for (let j = k; j < cand.length; j++) {
        const b = g.bonds[cand[j]];
        if (used.has(b.a) || used.has(b.b)) continue;
        used.add(b.a); used.add(b.b); chosen.push(cand[j]);
        go(j + 1, used, chosen);
        chosen.pop(); used.delete(b.a); used.delete(b.b);
      }
    };
    go(0, new Set(), []);
    for (const bi of best) g.bonds[bi].order = 2;
  }

  // Where the ring of an addRing edit goes: { pts, link } (vertex positions;
  // link: the atom the ring hangs from by a new bond, or -1). g: { atoms, bonds }.
  function ringVertices(g, e) {
    const size = e.size;
    if (!Number.isInteger(size) || size < 3 || size > 8) throw new EditError("A ring needs 3 to 8 atoms.");
    let pts, link = -1;
    const dirOk = e.dir !== undefined && Number.isFinite(e.dir);
    if (e.atom !== undefined) {
      needAtom(g, e.atom);
      const c = g.atoms[e.atom], len = bondLength(g, e.atom);
      const dir = dirOk ? e.dir : newAtomDirection(g, e.atom);
      const v0 = [c.x + len * Math.cos(dir), c.y + len * Math.sin(dir)];
      const R = len / (2 * Math.sin(Math.PI / size));
      pts = ringAround(size, [v0[0] + R * Math.cos(dir), v0[1] + R * Math.sin(dir)], dir + Math.PI, len);
      link = e.atom;
    } else if (e.bond !== undefined) {
      needBond(g, e.bond);
      const b = g.bonds[e.bond], A = g.atoms[b.a], B = g.atoms[b.b];
      const ex = B.x - A.x, ey = B.y - A.y;
      let left;
      if (dirOk) left = ex * Math.sin(e.dir) - ey * Math.cos(e.dir) > 0;
      else {
        let l = 0, r = 0;
        g.atoms.forEach((q, i) => {
          if (i === b.a || i === b.b) return;
          if (ex * (q.y - A.y) - ey * (q.x - A.x) > 0) l++; else r++;
        });
        left = l <= r;
      }
      pts = left ? ringPoints(size, [A.x, A.y], [B.x, B.y]) : ringPoints(size, [B.x, B.y], [A.x, A.y]);
    } else {
      if (e.at === undefined) throw new EditError("Say where the ring goes.");
      needPoint(e.at);
      pts = ringAround(size, e.at, dirOk ? e.dir : defaultRingAngle(size));
    }
    return { pts, link };
  }

  function applyEdit(molblock, e, engine) {
    const g = G.parseMolblock(molblock);
    const n = g.atoms.length;
    let indexMap = g.atoms.map((_, i) => i);
    let bondMap = g.bonds.map((_, i) => i);
    if (!e || typeof e !== "object") throw new EditError("Unknown edit.");

    switch (e.op) {
      case "setElement":
        needAtom(g, e.atom); needEl(e.el);
        g.atoms[e.atom].el = e.el;
        clearWedges(g, e.atom);
        break;
      case "addBond":
        needAtom(g, e.a); needAtom(g, e.b); needOrder(e.order);
        if (e.a === e.b) throw new EditError("A bond needs two different atoms.");
        if (g.bonds.some((b) => (b.a === e.a && b.b === e.b) || (b.a === e.b && b.b === e.a))) {
          throw new EditError("Those atoms are already bonded.");
        }
        const st = e.stereo === undefined ? 0 : e.stereo;
        if (![0, 1, 6].includes(st) || (st && e.order !== 1)) throw new EditError("Bad bond stereo.");
        clearWedges(g, e.a); clearWedges(g, e.b);
        g.bonds.push({ a: e.a, b: e.b, order: e.order, stereo: st }); // a is the wedge's narrow end
        break;
      case "removeBond": {
        needBond(g, e.bond);
        const b = g.bonds[e.bond];
        clearWedges(g, b.a); clearWedges(g, b.b);
        g.bonds.splice(e.bond, 1);
        bondMap = bondMap.map((i) => (i === e.bond ? -1 : i > e.bond ? i - 1 : i));
        break;
      }
      case "setBondOrder": {
        needBond(g, e.bond); needOrder(e.order);
        const b = g.bonds[e.bond];
        clearWedges(g, b.a); clearWedges(g, b.b);
        b.order = e.order;
        break;
      }
      case "addAtom": {
        needAtom(g, e.to); needEl(e.el);
        const order = e.order === undefined ? 1 : e.order;
        const stereo = e.stereo === undefined ? 0 : e.stereo;
        needOrder(order);
        if (![0, 1, 6].includes(stereo)) throw new EditError("Bad bond stereo.");
        const c = g.atoms[e.to];
        let x, y;
        if (e.at !== undefined) { needPoint(e.at); x = e.at[0]; y = e.at[1]; }
        else {
          const dir = newAtomDirection(g, e.to), len = bondLength(g, e.to);
          x = c.x + len * Math.cos(dir); y = c.y + len * Math.sin(dir);
        }
        g.atoms.push({ el: e.el, x, y, z: 0, charge: 0 });
        clearWedges(g, e.to);
        g.bonds.push({ a: e.to, b: n, order, stereo });
        break;
      }
      case "addChain": {
        needAtom(g, e.from);
        if (!Array.isArray(e.points) || !e.points.length) throw new EditError("A chain needs at least one point.");
        e.points.forEach(needPoint);
        clearWedges(g, e.from);
        let prev = e.from;
        e.points.forEach((p, k) => {
          g.atoms.push({ el: "C", x: p[0], y: p[1], z: 0, charge: 0 });
          g.bonds.push({ a: prev, b: n + k, order: 1, stereo: 0 });
          prev = n + k;
        });
        break;
      }
      case "addRing": {
        const size = e.size;
        const { pts, link } = ringVertices(g, e);
        const hasBond = (p, q) => g.bonds.some((b) => (b.a === p && b.b === q) || (b.a === q && b.b === p));
        const ids = pts.map((p) => {
          const hit = g.atoms.findIndex((q) => Math.hypot(q.x - p[0], q.y - p[1]) < 0.3);
          if (hit >= 0) return hit;
          g.atoms.push({ el: "C", x: p[0], y: p[1], z: 0, charge: 0 });
          return g.atoms.length - 1;
        });
        if (new Set(ids).size !== ids.length) throw new EditError("That ring would overlap itself.");
        const fresh = [];
        if (link >= 0) {
          if (ids[0] === link) throw new EditError("That ring would overlap its own atom.");
          clearWedges(g, link);
          if (!hasBond(link, ids[0])) g.bonds.push({ a: link, b: ids[0], order: 1, stereo: 0 });
        }
        for (let k = 0; k < size; k++) {
          const p = ids[k], q = ids[(k + 1) % size];
          if (hasBond(p, q)) continue;
          clearWedges(g, p); clearWedges(g, q);
          g.bonds.push({ a: p, b: q, order: 1, stereo: 0 });
          fresh.push(g.bonds.length - 1);
        }
        if (e.aromatic) kekulize(g, fresh);
        break;
      }
      case "setBondStereo": {
        needBond(g, e.bond);
        if (![0, 1, 6].includes(e.stereo)) throw new EditError("Bad bond stereo.");
        const b = g.bonds[e.bond];
        if (e.from !== undefined && e.from !== b.a && e.from !== b.b) throw new EditError("That atom is not on the bond.");
        // from: the clicked end, where a wedge or hash begins (its narrow end).
        const want = e.from === undefined ? b.a : e.from;
        const same = e.stereo !== 0 && b.stereo === e.stereo && b.order === 1;
        clearWedges(g, b.a); clearWedges(g, b.b);
        b.order = 1;
        if (same ? b.a === want : b.a !== want) { const t = b.a; b.a = b.b; b.b = t; } // same kind again reverses
        b.stereo = e.stereo;
        break;
      }
      case "setCharge":
        needAtom(g, e.atom);
        if (!Number.isInteger(e.charge) || e.charge < -3 || e.charge > 3) {
          throw new EditError("Charge must be a whole number from -3 to +3.");
        }
        g.atoms[e.atom].charge = e.charge;
        break;
      case "removeAtom": {
        needAtom(g, e.atom);
        for (const b of g.bonds) {
          if (b.a === e.atom) clearWedges(g, b.b);
          else if (b.b === e.atom) clearWedges(g, b.a);
        }
        indexMap = indexMap.map((i) => (i === e.atom ? -1 : i > e.atom ? i - 1 : i));
        g.atoms.splice(e.atom, 1);
        const dead = g.bonds.map((b) => b.a === e.atom || b.b === e.atom);
        let k = 0;
        bondMap = dead.map((d) => (d ? -1 : k++));
        g.bonds = g.bonds.filter((b) => b.a !== e.atom && b.b !== e.atom)
          .map((b) => Object.assign({}, b, { a: indexMap[b.a], b: indexMap[b.b] }));
        break;
      }
      default:
        throw new EditError("Unknown edit.");
    }

    const out = G.writeMolblock(g);
    // Validate: the engine returns null for what RDKit cannot sanitize (valence).
    const m = engine.mol(out);
    if (!m) throw new EditError("That change gives an impossible valence or an unreadable structure.");
    engine.free(m);
    return { molblock: out, indexMap, bondMap };
  }

  // Molblock for a brand-new structure: atoms [{ el, x, y, charge? }], bonds
  // [{ a, b, order, stereo? }], in page molfile coordinates.
  function newStructureMolblock(atoms, bonds) {
    return G.writeMolblock({
      atoms: atoms.map((a) => ({ el: a.el, x: a.x, y: a.y, z: 0, charge: a.charge || 0 })),
      bonds: bonds.map((b) => ({ a: b.a, b: b.b, order: b.order, stereo: b.stereo || 0 })),
    });
  }

  // A new structure that is just one ring (the empty-page case of addRing).
  function newRingMolblock(size, aromatic, at, angle) {
    if (!Number.isInteger(size) || size < 3 || size > 8) throw new EditError("A ring needs 3 to 8 atoms.");
    needPoint(at);
    const atoms = ringAround(size, at, angle === undefined ? defaultRingAngle(size) : angle).map((p) => ({ el: "C", x: Math.round(p[0] * 1e4) / 1e4, y: Math.round(p[1] * 1e4) / 1e4, z: 0, charge: 0 }));
    const g = { atoms, bonds: atoms.map((_, k) => ({ a: k, b: (k + 1) % size, order: 1, stereo: 0 })) };
    if (aromatic) kekulize(g, g.bonds.map((_, k) => k));
    return newStructureMolblock(atoms, g.bonds);
  }

  const snapDir = (from, to, stepDeg) => {
    const step = stepDeg * Math.PI / 180;
    return Math.round(Math.atan2(to[1] - from[1], to[0] - from[0]) / step) * step;
  };

  // The point one bond length from `from`, toward `to`, direction snapped.
  function snapAngle(from, to, stepDeg = 30) {
    const d = snapDir(from, to, stepDeg);
    return [from[0] + DEFAULT_BOND_LENGTH * Math.cos(d), from[1] + DEFAULT_BOND_LENGTH * Math.sin(d)];
  }

  // Zig-zag carbon positions from `start` toward `cursor` (direction snapped
  // to 30 degrees, alternating +/-30 degrees about it).
  function chainPoints(start, cursor, len = DEFAULT_BOND_LENGTH) {
    const d = snapDir(start, cursor, 30), s30 = Math.PI / 6;
    const proj = (cursor[0] - start[0]) * Math.cos(d) + (cursor[1] - start[1]) * Math.sin(d);
    const count = Math.max(1, Math.min(50, Math.round(proj / (len * Math.cos(s30)))));
    const pts = [];
    let x = start[0], y = start[1];
    for (let k = 0; k < count; k++) {
      const a = d + (k % 2 === 0 ? s30 : -s30);
      x += len * Math.cos(a); y += len * Math.sin(a);
      pts.push([x, y]);
    }
    return pts;
  }

  const api = { applyEdit, EditError, newStructureMolblock, chainPoints, snapAngle, ringPoints, ringAround, newRingMolblock, ringVertices };
  if (node) module.exports = api;
  else root.PeptideEdit = api;
})(typeof window !== "undefined" ? window : globalThis);
