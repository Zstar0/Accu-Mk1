// One 3D conformer of the drawn structure, for the 3D view (Task 13). No DOM,
// no fetch. The 3D geometry comes from OpenChemLib's ConformerGenerator
// (engine doc: openchemlib-js 9.25.1 ConformerGenerator.getOneConformerAsMolecule
// — fills free valences with explicit H, takes the most likely torsion set and
// relaxes collisions; default strategy STRATEGY_ADAPTIVE_RANDOM; R/S and E/Z
// kept). RDKit (lib/engine.js) has no 3D embedding in its minimal build.
//
// Atom order: the heavy atoms of the result keep the indices of the 2D molfile
// (the page's focus selection is a list of 2D atom indices), and the explicit
// H the generator adds come after them. OpenChemLib may reorder atoms (it
// moves plain H to the end of its list), so each input atom is tagged with
// its index as an atom-map number before the call and read back after.
//
// Works as a <script>/importScripts global (PeptideConformer; load
// lib/molgraph.js first) and as require(). The caller passes the OpenChemLib
// module, with its static resources registered (OCL.Resources).
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const G = node ? require("./molgraph.js") : root.PeptideMolGraph;

  // Fixed seed: the same structure always gets the same geometry (engine doc:
  // new ConformerGenerator(seed)).
  const SEED = 42;

  class ConformerError extends Error {
    constructor(message) { super(message); this.name = "ConformerError"; }
  }

  // molblock2d: V2000/V3000 molfile (the drawn 2D structure). OCL: the
  // openchemlib module. Returns a molfile with 3D coordinates and explicit H
  // (V2000 up to 999 atoms, V3000 above; lib/molgraph.js writeMolblock).
  // Throws ConformerError when the structure cannot be read or embedded.
  function conformer3d(molblock2d, OCL) {
    let g;
    try { g = G.parseMolblock(molblock2d); } catch (e) { g = null; }
    if (!g || !g.atoms.length || g.atoms.some((a) => !a.el || !Number.isFinite(a.x))) {
      throw new ConformerError("No 3D geometry: the structure could not be read.");
    }
    const n = g.atoms.length;
    // Tag atom i with map number i + 1 (molfile atom-atom mapping field).
    const tagged = G.writeMolblock({
      atoms: g.atoms.map((a, i) => Object.assign({}, a, { map: i + 1 })),
      bonds: g.bonds,
    });
    let mol;
    try { mol = OCL.Molecule.fromMolfile(tagged); } catch (e) { mol = null; }
    if (!mol || mol.getAllAtoms() !== n) throw new ConformerError("No 3D geometry: the structure could not be read.");

    const c = new OCL.ConformerGenerator(SEED).getOneConformerAsMolecule(mol);
    if (!c) throw new ConformerError("No 3D geometry: the conformer generator found no clash-free geometry.");

    // OpenChemLib's own molfile of the result (its atom order), then back to
    // the 2D order: atom k of `out` has map number k + 1; the rest are new H.
    const res = G.parseMolblock(c.toMolfileV3());
    const total = res.atoms.length;
    const toOut = new Array(total);
    const seen = new Set();
    let next = n;
    for (let k = 0; k < total; k++) {
      const m = c.getAtomMapNo(k);
      if (m >= 1 && m <= n && !seen.has(m)) { toOut[k] = m - 1; seen.add(m); }
      else {
        if (res.atoms[k].el !== "H") throw new ConformerError("No 3D geometry: the generator changed a heavy atom.");
        toOut[k] = next++;
      }
    }
    if (seen.size !== n) throw new ConformerError("No 3D geometry: atoms were lost.");
    const atoms = new Array(total);
    res.atoms.forEach((a, k) => {
      const t = toOut[k];
      // Element, charge and isotope come from the 2D input for its atoms.
      atoms[t] = t < n ? Object.assign({}, g.atoms[t], { x: a.x, y: a.y, z: a.z, map: 0 })
        : { el: "H", x: a.x, y: a.y, z: a.z, charge: 0 };
    });
    const bonds = res.bonds.map((b) => ({ a: toOut[b.a], b: toOut[b.b], order: b.order, stereo: 0 }));
    normaliseH(atoms, bonds);
    return G.writeMolblock({ atoms, bonds });
  }

  // X–H bond lengths, Å: neutron-diffraction means rounded to 0.01 Å (Allen &
  // Bruno 2010, Acta Cryst. B66, 380: C–H ~1.09, N–H ~1.01, O–H ~0.97,
  // S–H ~1.34). The generator places some H short (amide N–H 0.88 Å on
  // compound 3); a minimisation fixes that but costs minutes on eloralintide.
  const XH = { C: 1.09, N: 1.01, O: 0.97, S: 1.34 };

  // Move each H that has one bond, to C/N/O/S, along that bond to the length
  // above. Direction (so geometry and stereo) is kept. Mutates `atoms`.
  function normaliseH(atoms, bonds) {
    const deg = atoms.map(() => []);
    for (const b of bonds) { deg[b.a].push(b.b); deg[b.b].push(b.a); }
    atoms.forEach((h, i) => {
      if (h.el !== "H" || deg[i].length !== 1) return;
      const x = atoms[deg[i][0]];
      const len = XH[x.el];
      const d = Math.hypot(h.x - x.x, h.y - x.y, h.z - x.z);
      if (!len || !(d > 1e-6)) return;
      const k = len / d;
      h.x = x.x + (h.x - x.x) * k; h.y = x.y + (h.y - x.y) * k; h.z = x.z + (h.z - x.z) * k;
    });
  }

  const api = { conformer3d, ConformerError, SEED };
  if (node) module.exports = api;
  else root.PeptideConformer = api;
})(typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : globalThis);
