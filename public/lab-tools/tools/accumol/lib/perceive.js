// Residue perception: pasted structure (SMILES or molfile) -> PeptideModel +
// residue chips. No DOM, no fetch. The engine (lib/engine.js) and Library
// (lib/library.js) are passed in. Works as a <script> (sets
// window.PeptidePerceive; load elements.js, formula.js and molgraph.js first)
// and as require() in node.
//
// perceive(text, engine, lib) -> { model, chips, counterions, others,
//   peptideAtoms, warnings }. Atom indices (peptideAtoms, chips[].atoms) index
// the molfile engine.molblock(engine.mol(text)) writes for the whole text.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const F = node ? require("./formula.js") : root.PeptideFormula;
  const G = node ? require("./molgraph.js") : root.PeptideMolGraph;

  class InputError extends Error {
    constructor(message) {
      super(message);
      this.name = "InputError";
    }
  }

  // Each residue formula is the H-Xaa-OH formula minus one water (handoff §4 mass rule).
  const WATER = F.parseFormula("H2O");
  const sameFormula = (a, b) => F.hill(a) === F.hill(b);

  // ---- residue templates: H-Xaa-OH built once per (engine, library) ----
  // Template = the residue's L SMILES (data/residues.json) with {sc} empty and
  // an OH on the acyl C. Query atom 0 is the α-N; the acyl C is third from the
  // end ("C(=O)" + "O"); Cα is the C on the N that also bears a C=O (for
  // γGlu that is the α-COOH, not the acyl C).
  const templateCache = new WeakMap();
  // Residues whose Cβ is a stereocentre: the name of the Cβ epimer (IUPAC
  // 3AA-5 allo prefix). A Cβ that does not match the library form reads as it.
  const ALLO = { Thr: "allo-Thr", Ile: "allo-Ile" };
  const flipCip = (c) => (c === "R" ? "S" : "R");
  function templates(engine, lib) {
    let byEngine = templateCache.get(lib);
    if (!byEngine) templateCache.set(lib, (byEngine = new WeakMap()));
    let list = byEngine.get(engine);
    if (list) return list;
    list = lib.residues.map((r) => {
      const smiles = r.smiles.L.replace("{sc}", "") + "O";
      const q = engine.mol(smiles);
      if (!q) throw new Error(`Residue template for ${r.code} does not parse: ${smiles}`);
      const g = G.graphFromJson(engine.json(q));
      const n = g.atoms.length, acyl = n - 3;
      const bonded = (x, y) => g.bonds.some((b) => (b.a === x && b.b === y) || (b.a === y && b.b === x));
      const isCO = (i) => g.atoms[i].el === "C" && g.bonds.some((b) => b.order === 2 && (b.a === i ? g.atoms[b.b] : b.b === i ? g.atoms[b.a] : {}).el === "O");
      const alpha = g.atoms.findIndex((a, i) => i !== 0 && a.el === "C" && bonded(i, 0) && g.atoms.some((_, j) => isCO(j) && bonded(i, j)));
      if (g.atoms[0].el !== "N" || g.atoms[acyl].el !== "C" || alpha < 0) {
        throw new Error(`Residue template for ${r.code} is not N...C(=O)`);
      }
      // Thr / Ile: the Cβ configuration of the L form, read from the
      // library's L SMILES (L-Thr 2S,3R; L-Ile 2S,3S; IUPAC 3AA-5).
      const beta = ALLO[r.code] ? g.atoms.findIndex((a, i) => i !== 0 && i !== acyl && a.el === "C" && bonded(i, alpha)) : -1;
      const betaCip = beta >= 0 ? engine.cip(q).get(beta) || null : null;
      return { entry: r, q, canon: engine.canonicalSmiles(q, { stereo: false }), heavy: n, acyl, alpha, beta, betaCip,
        formula: F.addFormula(F.parseFormula(r.formula), WATER) };
    });
    byEngine.set(engine, list);
    return list;
  }

  // Subgraph of `g` on atom list `idx` (order kept) as a molfile with no
  // coordinates; the engine fills implicit H from valence. elOverride: atom
  // index -> element.
  function subMolblock(g, idx, elOverride) {
    const local = new Map(idx.map((a, i) => [a, i]));
    const atoms = idx.map((a) => ({
      el: (elOverride && elOverride.get(a)) || g.atoms[a].el, charge: g.atoms[a].charge || 0, x: 0, y: 0, z: 0,
    }));
    const bonds = [];
    for (const b of g.bonds) {
      if (b.removed || !local.has(b.a) || !local.has(b.b)) continue;
      bonds.push({ a: local.get(b.a), b: local.get(b.b), order: b.order });
    }
    return G.writeMolblock({ atoms, bonds });
  }

  function withMol(engine, molblock, fn) {
    const m = engine.mol(molblock);
    if (!m) return fn(null);
    try { return fn(m); } finally { engine.free(m); }
  }
  const formulaOf = (engine, m) => G.graphFormula(G.graphFromJson(engine.json(m)));

  // Connected components of the atoms in `idx` over non-removed bonds.
  function componentsOf(g, idx) {
    const local = new Map(idx.map((a, i) => [a, i]));
    const sub = { atoms: idx.map((a) => g.atoms[a]), bonds: [] };
    for (const b of g.bonds) {
      if (!b.removed && local.has(b.a) && local.has(b.b)) sub.bonds.push({ a: local.get(b.a), b: local.get(b.b) });
    }
    return G.components(sub).map((c) => c.map((i) => idx[i]));
  }

  // Charge neutralisation of the peptide (largest component) before
  // perception (final-review ruling): only simple cases. A protonated amine
  // (N+ carrying an implicit H) loses H+; a carboxylate O- (O- on a C that
  // also has C=O) gains H+. As in RDKit's MolStandardize Uncharger, within
  // the peptide a carboxylate is kept where it balances a cation that cannot
  // be neutralised (R4N+), and a protonated amine where it balances an anion
  // that cannot (e.g. a sulfonate). Counterions keep their charge (the
  // counterion list matches charged forms through its aliases).
  // Returns { text, changed, net }: `text` is a molfile (engine atom order,
  // same atoms as the input) when charges were changed, else the input
  // unchanged; `net` is the peptide's net charge left.
  function neutralise(text, engine) {
    let mol;
    try { mol = engine.mol(text); } catch (e) { mol = null; }
    if (!mol) return { text, changed: false, net: 0 };
    let g, mb;
    try {
      g = G.graphFromJson(engine.json(mol));
      if (!g.atoms.some((a) => a.charge)) return { text, changed: false, net: 0 };
      mb = engine.molblock(mol);
    } finally {
      engine.free(mol);
    }
    const pepIdx = G.components(g)[0];
    const sum = (atoms) => pepIdx.reduce((t, i) => t + (atoms[i].charge || 0), 0);
    if (!pepIdx.some((i) => g.atoms[i].charge)) return { text, changed: false, net: 0 };
    const p = G.parseMolblock(mb);
    if (p.atoms.length !== g.atoms.length) return { text, changed: false, net: sum(g.atoms) };
    const nb = g.atoms.map(() => []);
    for (const b of g.bonds) { nb[b.a].push({ j: b.b, order: b.order }); nb[b.b].push({ j: b.a, order: b.order }); }
    const isCarboxylateO = (i) => nb[i].length === 1 && nb[i][0].order === 1 && g.atoms[nb[i][0].j].el === "C" &&
      nb[nb[i][0].j].some((n) => n.order === 2 && g.atoms[n.j].el === "O");
    const pos = [], neg = [];
    let fixedPos = 0, fixedNeg = 0;
    pepIdx.forEach((i) => {
      const a = g.atoms[i];
      if (a.charge === 1 && a.el === "N" && a.hs > 0 && !nb[i].some((n) => g.atoms[n.j].charge < 0)) pos.push(i);
      else if (a.charge === -1 && a.el === "O" && isCarboxylateO(i)) neg.push(i);
      else if (a.charge > 0) fixedPos += a.charge;
      else if (a.charge < 0) fixedNeg -= a.charge;
    });
    const doPos = pos.slice(0, Math.max(0, pos.length - Math.max(0, fixedNeg - fixedPos)));
    const doNeg = neg.slice(0, Math.max(0, neg.length - Math.max(0, fixedPos - fixedNeg)));
    if (!doPos.length && !doNeg.length) return { text, changed: false, net: sum(g.atoms) };
    for (const i of doPos.concat(doNeg)) p.atoms[i].charge = 0;
    return { text: G.writeMolblock(p), changed: true, net: sum(p.atoms) };
  }
  const NEUTRALISED = "Charges were neutralised; masses are for the neutral peptide.";
  const netChargeWarning = (n) => `Net charge ${n > 0 ? "+" + n : n}; masses are for the charged species.`;

  // `text` in the result is what was perceived: the input, or its neutralised
  // molfile. Atom indices index engine.molblock(engine.mol(result.text)).
  function perceive(text, engine, lib) {
    const neu = neutralise(text, engine);
    text = neu.text;
    let mol;
    try {
      mol = engine.mol(text);
    } catch (e) {
      throw new InputError(e.message);
    }
    if (!mol) {
      throw new InputError(String(text == null ? "" : text).trim()
        ? "This structure could not be read. Check the SMILES or molfile."
        : "Nothing to read: paste a SMILES string or a molfile.");
    }
    let g0, cip;
    try {
      g0 = G.graphFromJson(engine.json(mol));
      cip = engine.cip(mol);
    } finally {
      engine.free(mol);
    }
    const warnings = [];
    if (neu.changed) warnings.push(NEUTRALISED);
    if (neu.net) warnings.push(netChargeWarning(neu.net));

    // Step 1: components. The largest is the peptide; the rest are matched
    // against the counterion list by canonical SMILES, else "other".
    const comps = G.components(g0);
    const pep = comps[0].slice();
    const counterions = [], others = [];
    for (const c of comps.slice(1)) {
      withMol(engine, subMolblock(g0, c), (m) => {
        const formula = m ? formulaOf(engine, m) : G.graphFormula({ atoms: c.map((a) => g0.atoms[a]) });
        const ion = m ? lib.counterionBySmiles(engine.canonicalSmiles(m, { stereo: false })) : null;
        if (ion) counterions.push({ name: ion.name, formula });
        else others.push({ formula });
      });
    }

    // Working graph: copies of atoms/bonds; bonds get `removed`, atoms `added`.
    const g = {
      atoms: g0.atoms.map((a) => Object.assign({}, a)),
      bonds: g0.bonds.map((b) => Object.assign({}, b)),
    };
    const nbrs = g0.atoms.map(() => []);
    g0.bonds.forEach((b, k) => {
      nbrs[b.a].push({ j: b.b, order: b.order, k });
      nbrs[b.b].push({ j: b.a, order: b.order, k });
    });
    const el = (i) => g0.atoms[i].el;
    const heavyDeg = (i) => nbrs[i].filter((n) => el(n.j) !== "H").length;
    const isCarbonyl = (i) => el(i) === "C" && nbrs[i].some((n) => n.order === 2 && el(n.j) === "O");
    const isSp3C = (i) => el(i) === "C" && nbrs[i].every((n) => n.order === 1);
    const carriesCO = (i) => isSp3C(i) && nbrs[i].some((n) => isCarbonyl(n.j));
    // Cα: sp3 C bonded to an N and to a carbonyl C.
    const isAlpha = (i) => carriesCO(i) && nbrs[i].some((n) => el(n.j) === "N");
    // Free α-amine: an N on a Cα with no acyl group (the H- terminus).
    const isFreeAlphaN = (i) => i < g0.atoms.length && el(i) === "N" &&
      nbrs[i].some((n) => isAlpha(n.j)) && !nbrs[i].some((n) => isCarbonyl(n.j));
    // A valid structure with no N–Cα–C=O (a small molecule such as NAD+) is
    // drawn plain: no residues, no chips (design Non-goals).
    if (!pep.some(isAlpha)) {
      return { model: { nTerm: "H", cTerm: "OH", residues: [], bridges: [] }, chips: [], counterions, others,
        peptideAtoms: pep.sort((x, y) => x - y), warnings: warnings.concat("No amino-acid backbone found; drawn as a plain structure."),
        text, cyclic: false };
    }

    const addAtom = (atom, bondTo) => {
      g.atoms.push(Object.assign({ hs: 0, charge: 0, added: true }, atom));
      const i = g.atoms.length - 1;
      g.bonds.push({ a: bondTo, b: i, order: 1 });
      return i;
    };
    const removeBond = (k) => { g.bonds[k].removed = true; };

    // Step 2: bridges between side chains. A side-chain S is two bonds from a
    // Cα (S–Cβ–Cα). Linker atoms/bonds are removed and each S capped with H
    // (implicit, from valence).
    const isSideS = (s) => el(s) === "S" && nbrs[s].some((n) => n.order === 1 && nbrs[n.j].some((m) => isAlpha(m.j)));
    const cBeta = (s) => nbrs[s].filter((n) => isSp3C(n.j) && nbrs[n.j].some((m) => isAlpha(m.j)));
    const rawBridges = [];
    const removedAtoms = new Set();
    for (const c of pep) {
      // S–CH2–S thioacetal: the CH2 bonded to exactly two side-chain S.
      if (el(c) !== "C" || heavyDeg(c) !== 2) continue;
      const ss = nbrs[c].filter((n) => el(n.j) === "S");
      if (ss.length !== 2 || !ss.every((n) => n.order === 1 && cBeta(n.j).length === 1 && isSideS(n.j))) continue;
      ss.forEach((n) => removeBond(n.k));
      removedAtoms.add(c);
      rawBridges.push({ type: "thioacetal", ends: [ss[0].j, ss[1].j] });
    }
    for (const s of pep) {
      if (el(s) !== "S" || !isSideS(s)) continue;
      for (const n of nbrs[s]) {
        // S–S disulfide, each pair once.
        if (el(n.j) === "S" && n.j > s && isSideS(n.j) && !g.bonds[n.k].removed) {
          removeBond(n.k);
          rawBridges.push({ type: "disulfide", ends: [s, n.j] });
        }
      }
      // Cβ–S–Cβ lanthionine: detach one Cβ and give it its own S back, so both
      // residues read as Cys (bridges.json delta is relative to two Cys).
      const betas = cBeta(s);
      if (betas.length === 2 && heavyDeg(s) === 2) {
        removeBond(betas[1].k);
        addAtom({ el: "S" }, betas[1].j);
        rawBridges.push({ type: "lanthionine", ends: [s, betas[1].j] });
      }
    }

    // Steps 3-4: backbone amide candidates. Cut C(=O)–N where the N is bonded
    // to an sp3 C that carries a C(=O) (a Cα, also for N-methyl residues).
    // Side-chain amides on CH2-N (Lys ε) and primary amides are not cuts.
    const cands = [];
    for (const n of pep) {
      if (el(n) !== "N") continue;
      for (const e of nbrs[n]) {
        if (e.order !== 1 || !isCarbonyl(e.j)) continue;
        if (nbrs[n].some((x) => x.j !== e.j && carriesCO(x.j))) cands.push({ c: e.j, n, k: e.k });
      }
    }
    const live = pep.filter((a) => !removedAtoms.has(a));

    // Step 5: order. Fragments after all candidate cuts form a directed graph
    // (acyl fragment -> amine fragment). The main chain is the longest path,
    // from a fragment with no incoming cut. Candidate cuts off that path
    // (e.g. γGlu-γGlu-C20 diacid on Lys26) are undone, so side-chain
    // branches rejoin the residue they hang from. (Deviation from the brief's
    // "cut every such bond": needed because the γGlu α-N inside the Lys26
    // side chain also meets the cut rule.)
    cands.forEach((x) => removeBond(x.k));
    const frags0 = componentsOf(g, live);
    const fragOf0 = new Map();
    frags0.forEach((f, i) => f.forEach((a) => fragOf0.set(a, i)));
    // A cut can only be a backbone link if the N's Cα carries the amine
    // fragment's own outgoing carbonyl (when that fragment has one). This
    // rejects the γGlu α-N links inside a Lys side chain, whose Cα bears a
    // free COOH, however short the real backbone is.
    const outsOf = new Map();
    for (const x of cands) {
      const u = fragOf0.get(x.c);
      if (!outsOf.has(u)) outsOf.set(u, []);
      outsOf.get(u).push(x.c);
    }
    const backboneLink = (x) => {
      const outs = outsOf.get(fragOf0.get(x.n));
      if (!outs) return true;
      return nbrs[x.n].some((a) => carriesCO(a.j) && nbrs[a.j].some((b) => outs.includes(b.j)));
    };
    const out = frags0.map(() => []), indeg = frags0.map(() => 0);
    for (const x of cands) {
      const u = fragOf0.get(x.c), v = fragOf0.get(x.n);
      if (u === v || !backboneLink(x)) continue;
      out[u].push(v);
      indeg[v]++;
    }
    const memo = new Map(), onStack = new Set();
    let cyclic = false;
    const longest = (u) => {
      if (memo.has(u)) return memo.get(u);
      onStack.add(u);
      let best = { len: 1, next: -1 };
      for (const v of out[u]) {
        if (onStack.has(v)) { cyclic = true; continue; }
        const l = longest(v).len + 1;
        if (l > best.len) best = { len: l, next: v };
      }
      onStack.delete(u);
      memo.set(u, best);
      return best;
    };
    // Start, in order of preference: a fragment with a free α-amine (an N on
    // a Cα with no acyl group: the real H- terminus, not a γGlu acylated by a
    // lipid), then no incoming backbone link, then one that holds a Cα (an
    // amino acid, not an acyl cap such as C20 diacid), then the longest path.
    const freeAmine = frags0.map((f) => f.some(isFreeAlphaN));
    const hasAlpha = frags0.map((f) => f.some(isAlpha));
    const key = (u) => [freeAmine[u] ? 1 : 0, indeg[u] === 0 ? 1 : 0, hasAlpha[u] ? 1 : 0, longest(u).len];
    let start = -1;
    frags0.forEach((u0, u) => {
      if (start < 0) { start = u; return; }
      const a = key(u), b = key(start);
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) { if (a[i] > b[i]) start = u; break; }
      }
    });
    if (cyclic) warnings.push("The backbone forms a ring (head-to-tail cyclic); residue 1 was chosen arbitrarily.");
    const chain = [];
    for (let u = start, seen = new Set(); u >= 0 && !seen.has(u); u = longest(u).next) { seen.add(u); chain.push(u); }
    const step = new Map(chain.slice(0, -1).map((u, i) => [u, chain[i + 1]]));
    const finalCuts = [];
    for (const x of cands) {
      const u = fragOf0.get(x.c), v = fragOf0.get(x.n);
      if (u !== v && step.get(u) === v) finalCuts.push(x);
      else g.bonds[x.k].removed = false;
    }

    // Cap each backbone cut: carbonyl + OH (new O atom), N + H (implicit).
    for (const x of finalCuts) addAtom({ el: "O" }, x.c);
    const capped = live.concat(g.atoms.map((a, i) => (a.added ? i : -1)).filter((i) => i >= 0));
    const frags = componentsOf(g, capped);
    const fragOf = new Map();
    frags.forEach((f, i) => f.forEach((a) => fragOf.set(a, i)));
    const order = chain.map((u) => fragOf.get(frags0[u][0]));
    const inN = new Map(), outC = new Map();
    for (const x of finalCuts) { outC.set(fragOf.get(x.c), x.c); inN.set(fragOf.get(x.n), x.n); }

    // Step 4: termini. N-acetyl: a head fragment that is exactly acetic acid.
    // C-amide: [CX4][CX3](=O)[NH2] on the last fragment, CX4 a Cα.
    let nTerm = "H", cTerm = "OH";
    const elOverride = new Map();
    const head = order[0];
    if (order.length > 1) {
      const isAc = withMol(engine, subMolblock(g, frags[head]), (m) => m && engine.canonicalSmiles(m, { stereo: false }) === "CC(=O)O");
      if (isAc) { nTerm = "Ac"; order.shift(); }
    }
    const tail = order[order.length - 1];
    for (const c of frags[tail]) {
      if (c >= g0.atoms.length || !isCarbonyl(c) || outC.has(tail)) continue;
      const nh2 = nbrs[c].find((n) => n.order === 1 && el(n.j) === "N" && heavyDeg(n.j) === 1);
      const ca = nbrs[c].find((n) => isAlpha(n.j));
      if (nh2 && ca) {
        cTerm = "NH2";
        elOverride.set(nh2.j, "O"); // read the residue as its free acid
        outC.set(tail, c);
      }
    }

    // Whether sp3 atom `c` can be a stereocentre: fewer than two H and no two
    // identical substituents (each tree-like branch compared by canonical
    // SMILES of branch + c; a branch that loops back is taken as distinct).
    function canBeStereo(c) {
      const hs = g0.atoms[c].hs || 0;
      if (hs >= 2 || nbrs[c].length + hs !== 4) return false;
      const branch = (start) => {
        const seen = new Set([c, start]), stack = [start];
        while (stack.length) {
          const a = stack.pop();
          for (const n of nbrs[a]) {
            if (n.j === c && a !== start) return null; // ring through c
            if (!seen.has(n.j)) { seen.add(n.j); stack.push(n.j); }
          }
        }
        return [...seen];
      };
      const keys = nbrs[c].map((n) => {
        const b = branch(n.j);
        if (!b) return null;
        return withMol(engine, subMolblock(g0, b), (m) => (m ? b.length + ":" + engine.canonicalSmiles(m, { stereo: false }) : null));
      }).filter((k) => k !== null);
      return new Set(keys).size === keys.length;
    }

    // Step 6-7: identify each fragment, then D/L from the full molecule's CIP.
    const tpls = templates(engine, lib);
    const residues = [], chips = [];
    const posOf = new Map();
    order.forEach((fi, i) => {
      const pos = i + 1;
      const idx = frags[fi];
      const local = new Map(idx.map((a, k) => [a, k]));
      const orig = idx.filter((a) => a < g0.atoms.length);
      orig.forEach((a) => posOf.set(a, pos));
      const res = withMol(engine, subMolblock(g, idx, elOverride), (m) => identify(m, fi, local, idx));
      residues.push(res.residue);
      chips.push(Object.assign({ pos }, res.chip, { atoms: orig }));
    });

    function identify(m, fi, local, idx) {
      const formula = m ? formulaOf(engine, m) : G.graphFormula({ atoms: idx.map((a) => g.atoms[a]) });
      const resFormula = F.addFormula(formula, WATER, -1);
      const unknown = () => {
        const label = "?" + F.hill(resFormula);
        return { residue: { code: null, d: false, mod: null, custom: { label, formula: F.hill(resFormula) } },
          chip: { label, d: false, kind: "custom", mod: null } };
      };
      if (!m) return unknown();
      const canon = engine.canonicalSmiles(m, { stereo: false });
      // The H- terminal residue has no incoming cut: anchor its N on the free
      // α-amine when there is exactly one (else e.g. a Lys side-chain γGlu
      // reads as Gln with a substituted amide).
      const free = idx.filter(isFreeAlphaN);
      const wantN = inN.has(fi) ? local.get(inN.get(fi)) : free.length === 1 ? local.get(free[0]) : null;
      const wantC = outC.has(fi) ? local.get(outC.get(fi)) : null;
      let best = null;
      for (const t of tpls) {
        const hit = engine.substructMatches(m, t.q)
          .find((mm) => (wantN === null || mm[0] === wantN) && (wantC === null || mm[t.acyl] === wantC));
        if (!hit) continue;
        const extra = F.addFormula(formula, t.formula, -1);
        const plain = Object.keys(extra).length === 0;
        // rank: no extra atoms (exact canonical first), then the largest template
        const rank = plain ? (canon === t.canon ? 0 : 1) : 2;
        if (!best || rank < best.rank || (rank === 2 && best.rank === 2 && t.heavy > best.t.heavy)) {
          best = { t, hit, extra, rank };
        }
      }
      if (!best) return unknown();
      const { t, hit, extra } = best;
      const r = t.entry;
      const ca = idx[hit[t.alpha]];
      const code = cip.get(ca);
      const d = r.lCip !== null && code !== undefined && code !== r.lCip;
      // A larger template with fewer atoms of some element than the fragment
      // (e.g. 4-oxo-Pro = Pro + O - H2) is not "Pro plus a side chain".
      if (Object.values(extra).some((v) => v < 0)) return unknown();
      const pos = residues.length + 1;
      // No warning where Cα cannot be a stereocentre (e.g. Aib read as Ala(+CH2)).
      if (r.lCip !== null && code === undefined && canBeStereo(ca)) {
        warnings.push(`${r.code}${pos}: no stereo drawn at Cα; read as L.`);
      }
      // Thr / Ile Cβ against the library's configuration (inverted for D).
      let allo = null;
      if (t.betaCip) {
        const bcode = cip.get(idx[hit[t.beta]]);
        if (bcode === undefined) {
          warnings.push(`${r.code}${pos}: no stereo drawn at Cβ; read as ${r.code}, not ${ALLO[r.code]}.`);
        } else if (bcode !== (d ? flipCip(t.betaCip) : t.betaCip)) {
          allo = ALLO[r.code];
        }
      }
      const mod = best.rank < 2 ? null
        : lib.modifications.find((x) => x.attachTo.includes(r.code) && sameFormula(F.parseFormula(x.formula), extra));
      if (allo && (best.rank < 2 || mod)) {
        // Not a library residue: carried as a named custom residue (its mass
        // is the fragment's own), shown as a non-standard chip.
        const name = (d ? "D-" : "") + allo + (mod ? `(${mod.label})` : "");
        return { residue: { code: null, d, mod: null, custom: { label: name, formula: F.hill(resFormula) } },
          chip: { label: allo, d, kind: "nonstandard", mod: mod ? `${allo}(${mod.label})` : null } };
      }
      if (best.rank < 2) {
        return { residue: { code: r.code, d, mod: null, custom: null },
          chip: { label: r.code, d, kind: r.one ? "standard" : "nonstandard", mod: null } };
      }
      if (mod) {
        return { residue: { code: r.code, d, mod: mod.id, custom: null },
          chip: { label: r.code, d, kind: r.one ? "standard" : "nonstandard", mod: `${r.code}(${mod.label})` } };
      }
      const label = `${allo || r.code}(+${F.hill(extra)})`;
      return { residue: { code: null, d, mod: null, custom: { label, formula: F.hill(resFormula) } },
        chip: { label, d, kind: "custom", mod: null } };
    }

    // Bridges: positions of the two linked residues, a < b.
    const bridges = [];
    for (const b of rawBridges) {
      const [p, q] = b.ends.map((a) => posOf.get(a));
      if (!p || !q || p === q) {
        warnings.push(`A ${b.type} link could not be placed between two residues.`);
        continue;
      }
      bridges.push({ type: b.type, a: Math.min(p, q), b: Math.max(p, q) });
    }
    bridges.sort((x, y) => x.a - y.a || x.b - y.b);
    const model = { nTerm, cTerm, residues, bridges };

    // Two-path check (handoff §4): the model's formula must equal the drawn one.
    try {
      const want = G.graphFormula({ atoms: pep.map((a) => g0.atoms[a]) });
      const got = (node ? require("./build.js") : root.PeptideBuild).modelFormula(model, lib);
      if (!sameFormula(F.unlabel(want), got)) {
        warnings.push(`Perceived residues give ${F.hill(got)} but the structure is ${F.hill(want)}.`);
      }
    } catch (e) {
      warnings.push("Formula check failed: " + e.message);
    }

    return { model, chips, counterions, others, peptideAtoms: pep.sort((x, y) => x - y), warnings, text, cyclic };
  }

  const api = { perceive, neutralise, InputError };
  if (node) module.exports = api;
  else root.PeptidePerceive = api;
})(typeof window !== "undefined" ? window : globalThis);
