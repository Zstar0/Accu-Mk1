// HOSE (Hierarchical Organisation of Spherical Environments) codes of atoms,
// in the exact form the NMRShiftDB2 shift tables in data/nmr/hose-*.json are
// keyed by. No DOM, no fetch. The caller passes the OpenChemLib module (with
// resources registered, as lib/conformer.js and worker3d.js do). Works as a
// <script>/importScripts global (PeptideHose) and as require().
//
// Where the codes come from. The cheminfo-js/spectra tables (MIT; compiled
// from NMRShiftDB2) were built with OpenChemLib's
// Util.getHoseCodesFromDiastereotopicID(diaID, {maxSphereSize: 5, type: 0}),
// which is built into OpenChemLib (9.25.1 reproduces the table keys; checked in
// test/nmr-data.test.js). The older JavaScript copy of the algorithm in
// openchemlib-extended (BSD-3-Clause, cheminfo; openchemlib-utils getHoseCodesForAtom, MIT)
// does NOT reproduce the keys for stereo-containing environments, so the
// built-in function is used rather than a port. It needs the atom's
// diastereotopic ID (an idcode of the whole molecule with that atom marked), which is
// expensive for a 300-atom peptide: OpenChemLib spends about 25 ms per atom
// on 321 atoms. So codes are computed on a region: the atoms within `margin`
// bonds of each cluster of requested atoms (default 6; HOSE fragments reach 4
// bonds from the root, one more for a stereocentre's neighbours). A region
// result was checked identical to the whole-molecule result on eloralintide
// (see the README).
//
// Index convention: code[i] = the fragment holding the root atom and i spheres
// of neighbours (the table level i). code[0] is the root alone. The list stops
// when the fragment stops growing. Table "sphere" in lib/nmrdata.js = i + 1.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;

  const strings = (a) => Array.from(a).filter((s) => typeof s === "string");

  // Heavy-atom adjacency of an OpenChemLib molecule.
  function adjacency(mol) {
    mol.ensureHelperArrays(1); // cHelperNeighbours
    const n = mol.getAllAtoms();
    const adj = Array.from({ length: n }, () => []);
    for (let b = 0; b < mol.getAllBonds(); b++) {
      const a = mol.getBondAtom(0, b), c = mol.getBondAtom(1, b);
      adj[a].push(c); adj[c].push(a);
    }
    return adj;
  }

  // Atoms within r bonds of any seed.
  function ball(adj, seeds, r) {
    const dist = new Map(seeds.map((s) => [s, 0]));
    let frontier = seeds.slice();
    for (let d = 1; d <= r; d++) {
      const next = [];
      for (const a of frontier) for (const b of adj[a]) if (!dist.has(b)) { dist.set(b, d); next.push(b); }
      frontier = next;
    }
    return dist;
  }

  // Requested atoms grouped into clusters: atoms within `link` bonds of each other.
  function cluster(adj, atoms, link) {
    const left = new Set(atoms), out = [];
    while (left.size) {
      const first = left.values().next().value;
      left.delete(first);
      const group = [first];
      for (let i = 0; i < group.length; i++) {
        for (const b of ball(adj, [group[i]], link).keys()) if (left.has(b)) { left.delete(b); group.push(b); }
      }
      out.push(group);
    }
    return out;
  }

  // Sub-molecule of `mol` on the given atoms: { sub, map } (map: old -> new index).
  function subMolecule(ocl, mol, atomSet) {
    const n = mol.getAllAtoms();
    const mask = new Array(n).fill(false);
    for (const a of atomSet) mask[a] = true;
    const map = new Array(n).fill(-1);
    const sub = new ocl.Molecule(0, 0);
    mol.copyMoleculeByAtoms(sub, mask, false, map);
    sub.setFragment(false); // the copy comes out as a query fragment
    sub.ensureHelperArrays(1);
    return { sub, map };
  }

  const FAR = { maxSphereSize: 5, type: 0 };

  // Neutralised copy for table lookup. NMRShiftDB2 holds mostly neutral
  // structures; charged environments are sparse and give poor shifts (zwitterion
  // 13C MAE 3.8 vs 1.8 ppm neutralised, against bmse values). Simple +1 on N that
  // carries H (NH3+, NH2+, iminium NH) and -1 on O single-bonded to a neutral
  // non-N atom (COO-, phenolate, alkoxide) become neutral; the implicit H follow
  // from the valence. Quaternary N+, nitro/N-oxide O- and everything else stay.
  // Atom indexes are preserved. Returns { mol, changed: Set of atom indexes }.
  function neutralised(molecule) {
    const mol = molecule.getCompactCopy();
    mol.ensureHelperArrays(1);
    const changed = new Set();
    for (let a = 0; a < mol.getAllAtoms(); a++) {
      const q = mol.getAtomCharge(a), el = mol.getAtomLabel(a);
      if (q === 1 && el === "N" && mol.getAllHydrogens(a) > 0) changed.add(a);
      else if (q === -1 && el === "O" && mol.getAllConnAtoms(a) === 1 && mol.getConnBondOrder(a, 0) === 1) {
        const nb = mol.getConnAtom(a, 0);
        if (mol.getAtomCharge(nb) === 0 && mol.getAtomLabel(nb) !== "N") changed.add(a);
      }
    }
    for (const a of changed) mol.setAtomCharge(a, 0);
    mol.ensureHelperArrays(1);
    return { mol, changed };
  }

  // Codes of heavy atoms and/or the H on them, for the atom indices `atoms` of
  // `molecule` (a molecule without explicit H, e.g. fromMolfile of the drawn
  // structure). Returns Map(atom index -> { c, h, neutralisedForLookup }; charged groups are neutralised for the lookup unless options.neutralise is false; flag = one was within 5 bonds):
  // c = codes of the atom itself (for 13C), h = one { codes, n } per distinct
  // hydrogen environment on the atom (n hydrogens share it; diastereotopic H of a
  // CH2 can differ). Options: margin (6), link (2), want {c: true, h: true}.
  function hoseCodesFor(ocl, input, atoms, options) {
    const o = options || {};
    const nz = o.neutralise === false ? { mol: input, changed: new Set() } : neutralised(input);
    const molecule = nz.mol;
    const margin = o.margin == null ? 6 : o.margin;
    const wantC = !o.want || o.want.c !== false;
    const wantH = !o.want || o.want.h !== false;
    const adj = adjacency(molecule);
    const result = new Map();
    const flagged = (a) => nz.changed.size > 0 && Array.from(ball(adj, [a], 5).keys()).some((x) => nz.changed.has(x));
    for (const group of cluster(adj, atoms, o.link == null ? 2 : o.link)) {
      const region = ball(adj, group, margin);
      const { sub, map } = subMolecule(ocl, molecule, region.keys());
      if (wantC) {
        const ids = sub.getDiastereotopicAtomIDs();
        for (const a of group) {
          const r = result.get(a) || { c: null, h: [] };
          r.c = strings(ocl.Util.getHoseCodesFromDiastereotopicID(ids[map[a]], FAR));
          r.neutralisedForLookup = flagged(a);
          result.set(a, r);
        }
      }
      if (wantH) {
        const subH = sub.getCompactCopy();
        subH.addImplicitHydrogens();
        subH.ensureHelperArrays(1);
        const ids = subH.getDiastereotopicAtomIDs();
        for (const a of group) {
          const r = result.get(a) || { c: null, h: [] };
          r.neutralisedForLookup = flagged(a);
          const seen = new Map();
          const at = map[a];
          for (let j = 0; j < subH.getAllConnAtoms(at); j++) {
            const hAtom = subH.getConnAtom(at, j);
            if (subH.getAtomLabel(hAtom) !== "H") continue;
            const codes = strings(ocl.Util.getHoseCodesFromDiastereotopicID(ids[hAtom], FAR));
            const key = codes.join("|");
            if (seen.has(key)) seen.get(key).n++;
            else { const e = { codes, n: 1 }; seen.set(key, e); r.h.push(e); }
          }
          result.set(a, r);
        }
      }
    }
    return result;
  }

  // One atom, whole molecule (the reference; slow on large molecules).
  // Returns the codes of the atom; with { hydrogen: true } of its first H.
  function hoseCodes(ocl, molecule, atomIndex, maxSphere, options) {
    const o = options || {};
    const m = molecule.getCompactCopy();
    if (o.hydrogen) m.addImplicitHydrogens();
    m.ensureHelperArrays(1);
    const ids = m.getDiastereotopicAtomIDs();
    let target = atomIndex;
    if (o.hydrogen) {
      target = -1;
      for (let j = 0; j < m.getAllConnAtoms(atomIndex); j++) {
        const x = m.getConnAtom(atomIndex, j);
        if (m.getAtomLabel(x) === "H") { target = x; break; }
      }
      if (target < 0) return [];
    }
    return strings(ocl.Util.getHoseCodesFromDiastereotopicID(ids[target], { maxSphereSize: maxSphere || 5, type: 0 }));
  }

  const api = { hoseCodes, hoseCodesFor };
  if (node) module.exports = api; else root.PeptideHose = api;
})(typeof self !== "undefined" ? self : this);
