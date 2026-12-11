// Predicted 1H and 13C shifts for a structure of the page (a "view"). No DOM,
// no fetch. The caller passes the OpenChemLib module, the loaded data tables
// (lib/nmrdata.js loadTables(), or the data/nmr/*.json files fetched in the
// worker) and the view from lib/view.js. Works as a <script>/importScripts
// global (PeptideNmrPredict; load lib/nmrdata.js and lib/hose.js first) and as
// require().
//
// Source priority per atom: POTENCI (backbone N-H, HA, HB, CA, CB, C of the
// standard residues) > BMRB side-chain average > HOSE table (deepest sphere
// found) > none. A shift that no source gives stays null with source "none";
// it is never replaced by a default.
//
// predictShifts(ocl, view, tables, { solvent: "H2O"|"D2O"|"CDCl3"|"DMSO-d6", pH, tempK })
//   -> { nuclei, graph, heavy, residues, warnings, solvent }
//   nuclei[k] = { id, el: "H"|"C", atoms: [index into view.molblock of the
//     heavy atom the H sits on (H) or of the C itself], nH (H: equivalent H in
//     the nucleus; C: H on the carbon), pos|null, resCode|null, atomName|null,
//     label, shift|null, sd|null, source: "potenci"|"bmrb"|"hose"|"none",
//     sphere? (HOSE: level of the table hit; 2 = atom plus neighbours),
//     ncs? (HOSE: observations), lowConfidence? (HOSE hit from the 1H beta library),
//     hoseKey|null (deepest HOSE code; matches nuclei across structures),
//     exchangeable (H on N, O or S), fastExchange (exchangeable H that exchange fast with water at
//     neutral pH and are not observed in H2O: OH, SH, amine/ammonium, guanidinium; their shift is
//     kept for the table), nVic (H: H on adjacent carbons, plus the amide N-H in H2O; amide N-H:
//     the H on its vicinal carbon) }
//   Non-residue H also carry group ("OCH3", "ArH", "ArCH2", "CH2N", "NH2", ...) and atomTag ("C13"); the label is
//   "<group> (<atomTag>)", the tag being the 1-based heavy-atom index. In CDCl3 and DMSO-d6 the exchangeable H are
//   broad (broad: true, nVic 0, not fastExchange): shift = centre of the range cited in data/nmr/exchangeable.json
//   (range [lo, hi], rangeNote, source "reich"), or shift null with notPredicted: true. result.markers = the residual
//   solvent and water peaks [{ label, shift }] of the solvent (Gottlieb 1997), not nuclei.
//   Also el "N" nuclei (N bearing H, for the 1H-15N HSQC; nH = its H, atoms = [N], exchangeable true).
//   In D2O the exchangeable H nuclei are not in the list.
//   graph = { atoms: [{ el, nH, nbrs: [atom index], ords: [bond order per neighbour], inStructure }] } over the
//     whole molblock; heavy = graph.atoms.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const D = node ? require("./nmrdata.js") : root.PeptideNmrData;
  const Hose = node ? require("./hose.js") : root.PeptideHose;

  const BACKBONE = new Set(["N", "CA", "C", "O"]);
  const MOD_ZONE = 2; // side-chain atoms this close to a modification use HOSE
  const EMBED_CAP = 400;

  // ---- molecule graph -------------------------------------------------------
  function readGraph(ocl, molblock) {
    const mol = ocl.Molecule.fromMolfile(molblock);
    mol.ensureHelperArrays(ocl.Molecule.cHelperRings);
    const n = mol.getAllAtoms();
    const atoms = [];
    for (let a = 0; a < n; a++) atoms.push({ el: mol.getAtomLabel(a), nH: mol.getAllHydrogens(a), arom: mol.isAromaticAtom(a), nbrs: [], ords: [], inStructure: false });
    const order = new Map();
    for (let b = 0; b < mol.getAllBonds(); b++) {
      const x = mol.getBondAtom(0, b), y = mol.getBondAtom(1, b);
      atoms[x].nbrs.push(y); atoms[y].nbrs.push(x);
      atoms[x].ords.push(mol.getBondOrder(b)); atoms[y].ords.push(mol.getBondOrder(b));
      order.set(x + "," + y, mol.getBondOrder(b)); order.set(y + "," + x, mol.getBondOrder(b));
    }
    return { mol, atoms, order };
  }

  // ---- residue template -> chip atoms ---------------------------------------
  // All embeddings of the residue's CCD heavy-atom graph (element and bond
  // match, bond order ignored) in the chip atoms starting from the allowed
  // N atoms; the one whose bond orders agree best with the CCD wins.
  function embed(tpl, g, chipSet, startN) {
    const T = tpl.atoms.length;
    const tn = Array.from({ length: T }, () => []);
    for (const [a, b, o] of tpl.bonds) { tn[a].push([b, o]); tn[b].push([a, o]); }
    // order: BFS from template atom 0 (N)
    const seq = [0], seen = new Set([0]), parent = new Map();
    for (let i = 0; i < seq.length; i++) for (const [b] of tn[seq[i]]) if (!seen.has(b)) { seen.add(b); parent.set(b, seq[i]); seq.push(b); }
    const out = [];
    const map = new Array(T).fill(-1), used = new Set();
    const rec = (k) => {
      if (out.length >= EMBED_CAP) return;
      if (k === seq.length) { out.push(map.slice()); return; }
      const t = seq[k];
      const cands = k === 0 ? startN : g.atoms[map[parent.get(t)]].nbrs;
      for (const a of cands) {
        if (used.has(a) || !chipSet.has(a) || g.atoms[a].el !== tpl.atoms[t][1]) continue;
        // bonds to already placed template neighbours
        let ok = true;
        for (const [b] of tn[t]) if (map[b] >= 0 && !g.atoms[a].nbrs.includes(map[b])) { ok = false; break; }
        if (!ok) continue;
        map[t] = a; used.add(a);
        rec(k + 1);
        map[t] = -1; used.delete(a);
      }
    };
    rec(0);
    if (!out.length) return null;
    let best = null, bestScore = -1;
    for (const m of out) {
      let score = 0;
      for (const [a, b, o] of tpl.bonds) if (g.order.get(m[a] + "," + m[b]) === o) score++;
      if (score > bestScore) { best = m; bestScore = score; }
    }
    return best;
  }

  const SOLVENTS = ["H2O", "D2O", "CDCl3", "DMSO-d6"];
  const isHeteroEl = (el) => el === "N" || el === "O" || el === "S";

  // BMRB lookup rules: which BMRB atom(s) carry the H on heavy atom `nm` of residue `code`.
  // Returns [{ name, nH }] (one entry per nucleus) or null.
  function bmrbHydrogens(tables, code, nm, nH) {
    const has = (n) => D.sideChain(code, n, { tables }) && D.sideChain(code, n, { tables }).name === n;
    const s = nm.slice(1);
    if (nH === 1) return has("H" + s) ? [{ name: "H" + s, nH: 1 }] : null;
    if (nH === 3) {
      for (const n of ["M" + s, "M" + s.replace(/\d$/, ""), "Q" + s]) if (has(n)) return [{ name: n, nH: 3 }];
      return null;
    }
    if (nH === 2) {
      for (const [a, b] of [["H" + s + "2", "H" + s + "3"], ["H" + s + "1", "H" + s + "2"]]) {
        if (has(a) && has(b)) return [{ name: a, nH: 1 }, { name: b, nH: 1 }];
      }
      if (has("Q" + s)) return [{ name: "Q" + s, nH: 2 }];
    }
    return null;
  }

  function predictShifts(ocl, view, tables, options) {
    const opts = options || {};
    const solvent = SOLVENTS.includes(opts.solvent) ? opts.solvent : "H2O";
    const organic = solvent === "CDCl3" || solvent === "DMSO-d6";
    const exch = tables.exchangeable || null;
    const tempK = opts.tempK == null ? 298 : opts.tempK;
    const pH = opts.pH == null ? 7 : opts.pH;
    const g = readGraph(ocl, view.molblock);
    const n = g.atoms.length;
    const warnings = [];
    const inStructure = new Set(view.peptideAtoms && view.peptideAtoms.length ? view.peptideAtoms : g.atoms.map((_, i) => i));
    inStructure.forEach((a) => { if (g.atoms[a]) g.atoms[a].inStructure = true; });

    const seqCodes = view.model && view.model.residues ? view.model.residues.map((r) => r.code) : [];
    const chips = view.chips || [];

    // role[a] = { pos, code, name|null, tpl: template atom index|-1 } for atoms in a residue chip
    const role = new Array(n).fill(null);
    const chipOf = new Array(n).fill(null);
    const residuesOut = [];
    for (const chip of chips) {
      const code = chip.label;
      const tpl = tables.atomNames.residues[code];
      const chipSet = new Set(chip.atoms);
      chip.atoms.forEach((a) => { chipOf[a] = chip; });
      let m = null;
      if (tpl && D.oneLetter(code) !== "X") {
        // the backbone N is the one bonded to the previous residue's atoms (or any N for the first)
        const prev = chips.find((c) => c.pos === chip.pos - 1);
        const prevSet = prev ? new Set(prev.atoms) : null;
        let starts = chip.atoms.filter((a) => g.atoms[a].el === "N" && (!prevSet || g.atoms[a].nbrs.some((b) => prevSet.has(b))));
        if (!starts.length) starts = chip.atoms.filter((a) => g.atoms[a].el === "N");
        m = embed(tpl, g, chipSet, starts);
        if (!m) warnings.push(`${code}${chip.pos}: the structure does not match the ${code} template; shifts come from HOSE codes.`);
      }
      const names = new Map();
      if (m) m.forEach((a, t) => names.set(a, { name: tpl.atoms[t][0], tpl: t }));
      for (const a of chip.atoms) role[a] = { pos: chip.pos, code, name: names.has(a) ? names.get(a).name : null, tpl: names.has(a) ? names.get(a).tpl : -1, standard: !!m, chip };
      residuesOut.push({ pos: chip.pos, code, standard: !!m, atoms: chip.atoms.slice() });
    }

    // modification zone: side-chain template atoms within MOD_ZONE bonds of an attached atom that is not part of the template
    const zone = new Set();
    for (const chip of chips) {
      const seeds = [];
      for (const a of chip.atoms) {
        const r = role[a];
        if (!r || !r.standard || r.tpl < 0 || r.name === "N" || r.name === "C") continue;
        for (const b of g.atoms[a].nbrs) {
          if (!inStructure.has(b)) continue;
          const rb = role[b];
          const sameTemplate = rb && rb.pos === r.pos && rb.tpl >= 0;
          if (!sameTemplate) seeds.push(b);
        }
      }
      if (!seeds.length) continue;
      const dist = new Map(seeds.map((s) => [s, 0]));
      let frontier = seeds.slice();
      for (let d = 1; d <= MOD_ZONE; d++) {
        const next = [];
        for (const a of frontier) for (const b of g.atoms[a].nbrs) if (!dist.has(b)) { dist.set(b, d); next.push(b); }
        frontier = next;
      }
      for (const [a, d] of dist) { const r = role[a]; if (d >= 1 && r && r.pos === chip.pos && r.tpl >= 0 && !BACKBONE.has(r.name)) zone.add(a); }
    }

    // ---- slots: one per carbon and per hydrogen group, in atom order ----------------
    // A slot is filled from a table (POTENCI / BMRB) when the atom is a standard-
    // residue atom outside the modification zone, otherwise it asks for HOSE codes.
    const slots = [];
    const needHose = new Set();
    const rc = (pos, atom) => D.randomCoil(seqCodes, pos - 1, atom, { tables, tempK, pH });
    const bmrb = (code, name) => {
      const e = D.sideChain(code, name, { tables });
      return e ? { shift: e.avg, sd: e.sd, source: "bmrb" } : null;
    };
    const potenci = (pos, atom) => {
      const v = rc(pos, atom);
      return v == null ? null : { shift: v, sd: null, source: "potenci" };
    };
    // table nuclei of the H on template atom r.name: [{ name, label, nH, val }] or null
    function tableH(r, at) {
      const nm = r.name;
      if (nm === "N") {
        return at.nH === 1 ? [{ name: "H", label: "HN", nH: 1, val: potenci(r.pos, "H") || bmrb(r.code, "H") }] : null;
      }
      if (nm === "CA" || nm === "CB") {
        const p = potenci(r.pos, "H" + nm[1]);
        if (p) return [{ name: "H" + nm[1], label: "H" + nm[1], nH: at.nH, val: p }];
      }
      const b = bmrbHydrogens(tables, r.code, nm, at.nH);
      return b ? b.map((x) => ({ name: x.name, label: x.name, nH: x.nH, val: bmrb(r.code, x.name) })) : null;
    }

    for (const a of Array.from(inStructure).filter((x) => g.atoms[x]).sort((x, y) => x - y)) {
      const at = g.atoms[a];
      const r = role[a];
      const std = !!(r && r.standard && r.tpl >= 0);
      const inZone = zone.has(a);
      // residue position a nucleus is reported under: standard and non-standard residue atoms; not the extra atoms of a modification
      const own = r && (r.standard === false || std) ? { pos: r.pos, resCode: r.code } : { pos: null, resCode: null };

      if (at.el === "C") {
        let val = null;
        if (std) val = (["CA", "CB", "C"].includes(r.name) && potenci(r.pos, r.name)) || bmrb(r.code, r.name);
        slots.push({ kind: "C", a, std, own, name: std ? r.name : null, table: val, hose: !val || inZone || !std });
        if (!val || inZone || !std) needHose.add(a);
      }
      if (at.nH > 0) {
        const exch = isHeteroEl(at.el);
        const list = std ? tableH(r, at) : null;
        const complete = list && list.length && list.every((x) => x.val);
        const hose = !complete || inZone;
        slots.push({ kind: "H", a, std, own, exch, name: std ? r.name : null, list: complete && !hose ? list : null, hose });
        if (hose) needHose.add(a);
      }
      if (at.el === "N" && at.nH > 0) {
        // 15N of N-H (for the 1H-15N HSQC): POTENCI / BMRB only; no HOSE table exists for 15N
        let val = null;
        if (std) val = r.name === "N" ? (at.nH === 1 ? potenci(r.pos, "N") || bmrb(r.code, "N") : null) : bmrb(r.code, r.name);
        slots.push({ kind: "N", a, std, own, name: std ? r.name : null, val });
      }
    }

    // ---- HOSE pass ---------------------------------------------------------
    const codes = needHose.size ? Hose.hoseCodesFor(ocl, g.mol, Array.from(needHose)) : new Map();
    const nuclei = [];
    let counter = 0;
    const mk = (o) => {
      const nuc = Object.assign({ id: "n" + (++counter), el: "", atoms: [], nH: 0, pos: null, resCode: null, atomName: null, label: "",
        shift: null, sd: null, source: "none", hoseKey: null, exchangeable: false, fastExchange: false }, o);
      nuclei.push(nuc);
      return nuc;
    };
    const fromHose = (nuc, hit) => Object.assign(nuc, { shift: hit.shift, sd: hit.std, source: "hose", sphere: hit.sphere, ncs: hit.ncs, lowConfidence: hit.beta });
    const prefix = (own) => (own.pos != null ? `${own.resCode}${own.pos} ` : "");
    const tag = (nuc) => (nuc.source === "hose" ? " (HOSE)" : nuc.source === "none" ? " (no data)" : "");
    const subName = (name) => name.slice(1);

    const heavyNb = (a) => g.atoms[a].nbrs.filter((b) => g.atoms[b].el !== "H");
    const carbonylOf = (c) => g.atoms[c].el === "C" && g.atoms[c].nbrs.some((b, i) => g.atoms[c].ords[i] === 2 && g.atoms[b].el === "O");
    // group name of the H on heavy atom a: OCH3, NCH3, CH3, ArH, ArCH2, CH2N, =CH, CHO, OH, COOH, NH2, NH (amide)...
    function hGroup(a) {
      const at = g.atoms[a], nb = heavyNb(a);
      const hasEl = (e) => nb.some((b) => g.atoms[b].el === e);
      const arN = nb.some((b) => g.atoms[b].arom);
      const dblC = at.nbrs.some((b, i) => at.ords[i] === 2 && g.atoms[b].el === "C");
      if (at.el === "C") {
        if (at.arom) return "ArH";
        if (at.nH === 3) return hasEl("O") ? "OCH3" : hasEl("N") ? "NCH3" : hasEl("S") ? "SCH3" : arN ? "ArCH3" : "CH3";
        if (at.nH === 2) return dblC ? "=CH2" : (arN ? "Ar" : "") + "CH2" + (hasEl("N") ? "N" : hasEl("O") ? "O" : "");
        if (at.nH === 1) return at.nbrs.some((b, i) => at.ords[i] === 2 && g.atoms[b].el === "O") ? "CHO" : dblC ? "=CH" : "CH";
        return "CH" + at.nH;
      }
      if (at.el === "O") return nb.some(carbonylOf) ? "COOH" : "OH";
      if (at.el === "N") {
        const am = nb.some(carbonylOf);
        return at.nH >= 3 ? "NH3" : at.nH === 2 ? (am ? "NH2 (amide)" : "NH2") : am ? "NH (amide)" : "NH";
      }
      return at.el + "H";
    }
    // exchangeable-H class for the ranges of data/nmr/exchangeable.json
    function exchClass(a) {
      const at = g.atoms[a], nb = heavyNb(a);
      if (at.el === "O") return nb.some(carbonylOf) ? "carboxylic acid OH" : nb.some((b) => g.atoms[b].arom) ? "phenol OH" : "alcohol OH";
      if (at.el === "N") {
        if (nb.some(carbonylOf)) return "amide NH";
        if (at.nH >= 3) return "ammonium NH";
        if (at.nH === 2) return nb.some((b) => g.atoms[b].arom) ? "aniline NH2" : "primary amine NH2";
      }
      return "other";
    }

    for (const sl of slots) {
      const at = g.atoms[sl.a];
      if (sl.kind === "C") {
        const cd = codes.get(sl.a);
        const list = cd && cd.c;
        const nuc = mk({ el: "C", atoms: [sl.a], nH: at.nH, pos: sl.own.pos, resCode: sl.own.resCode, atomName: sl.name });
        if (sl.table) Object.assign(nuc, sl.table);
        if (sl.hose) {
          nuc.hoseKey = list && list.length ? list[list.length - 1] : null;
          const hit = list ? D.hoseLookup(tables.hoseC, list) : null;
          if (hit) { fromHose(nuc, hit); if (cd.neutralisedForLookup) nuc.neutralisedForLookup = true; }
        }
        nuc.label = sl.std ? `${prefix(sl.own)}${sl.name}${tag(nuc)}` : `${prefix(sl.own)}C${sl.a + 1}${tag(nuc)}`;
      } else if (sl.kind === "N") {
        const nuc = mk({ el: "N", atoms: [sl.a], nH: at.nH, pos: sl.own.pos, resCode: sl.own.resCode, atomName: sl.name, exchangeable: true });
        if (sl.val) Object.assign(nuc, sl.val);
        nuc.label = sl.std ? `${prefix(sl.own)}${sl.name}${tag(nuc)}` : `${prefix(sl.own)}N${sl.a + 1}${tag(nuc)}`;
      } else if (sl.list) {
        for (const x of sl.list) {
          const nuc = mk({ el: "H", atoms: [sl.a], nH: x.nH, pos: sl.own.pos, resCode: sl.own.resCode, atomName: x.name, heavy: sl.name, exchangeable: sl.exch });
          Object.assign(nuc, x.val);
          nuc.label = `${prefix(sl.own)}${x.label}`;
        }
      } else {
        const cd = codes.get(sl.a);
        const envs = cd && cd.h && cd.h.length ? cd.h : [{ codes: [], n: at.nH }];
        // table values kept as the fallback in the modification zone, if HOSE has no hit
        const fb = sl.std && sl.name ? tableFallback(sl) : null;
        // HOSE tables are not used for exchangeable H (NMRShiftDB2 labile-H assignments
        // are unreliable; cheminfo's own predictor skips them): those get no value
        let hits = envs.map((env) => (!sl.exch && env.codes.length ? D.hoseLookup(tables.hoseH, env.codes) : null));
        let groups = envs.map((env, k) => ({ env, hit: hits[k] }));
        // diastereotopic H whose environments give the same table value are one nucleus
        if (groups.length > 1 && groups.every((x) => x.hit && x.hit.shift === groups[0].hit.shift && x.hit.sphere === groups[0].hit.sphere)) {
          groups = [{ env: { codes: groups[0].env.codes, n: groups.reduce((t, x) => t + x.env.n, 0) }, hit: groups[0].hit }];
        }
        groups.forEach(({ env, hit }, k) => {
          const letter = groups.length > 1 ? String.fromCharCode(97 + k) : "";
          const nuc = mk({ el: "H", atoms: [sl.a], nH: env.n, pos: sl.own.pos, resCode: sl.own.resCode, exchangeable: sl.exch,
            atomName: sl.std ? "H" + subName(sl.name) + letter : null, heavy: sl.std ? sl.name : null });
          nuc.hoseKey = env.codes.length ? env.codes[env.codes.length - 1] : null;
          if (hit) { fromHose(nuc, hit); if (cd && cd.neutralisedForLookup) nuc.neutralisedForLookup = true; }
          else if (fb) Object.assign(nuc, fb);
          if (sl.std) nuc.label = `${prefix(sl.own)}${nuc.atomName}${tag(nuc)}`;
          else {
            nuc.group = hGroup(sl.a);
            nuc.atomTag = at.el + (sl.a + 1) + letter;
            nuc.label = `${prefix(sl.own)}${nuc.group} (${nuc.atomTag})`;
          }
        });
      }
    }
    function tableFallback(sl) {
      const r = role[sl.a];
      const list = tableH(r, g.atoms[sl.a]);
      const vals = list ? list.map((x) => x.val).filter(Boolean) : [];
      if (!vals.length) return null;
      return { shift: vals.reduce((t, v) => t + v.shift, 0) / vals.length, sd: vals[0].sd, source: vals[0].source };
    }

    // Exchange with water. Fast (not observed at neutral pH in H2O, standard practice for
    // peptides, not literature-cited here): O-H and S-H, amine/ammonium N-H2/N-H3 and
    // guanidinium or amidine N-H (Arg NH1/NH2; terminal =NH). Observable: amide N-H (backbone HN,
    // N-H of Arg NE, Trp NE1, His ring N-H) and the NH2 of a carboxamide (Asn, Gln, C-terminal amide).
    const heavyNbrs = (a) => g.atoms[a].nbrs.filter((b) => g.atoms[b].el !== "H");
    const carbonylC = (c) => g.atoms[c].el === "C" && g.atoms[c].nbrs.some((b, i) => g.atoms[c].ords[i] === 2 && g.atoms[b].el === "O");
    const isFast = (a) => {
      const at = g.atoms[a];
      if (at.el !== "N") return true; // O, S
      if (at.nH >= 2) return !at.nbrs.some(carbonylC);
      return heavyNbrs(a).length <= 1; // terminal =NH of guanidine or amidine
    };
    // backbone-type amide N-H: one H, bonded to a carbonyl carbon (it couples to H on the vicinal carbon)
    const isAmideNH = (a) => g.atoms[a].el === "N" && g.atoms[a].nH === 1 && g.atoms[a].nbrs.some(carbonylC);
    for (const nuc of nuclei) if (nuc.exchangeable) nuc.fastExchange = isFast(nuc.atoms[0]);

    // vicinal H: the n of the n+1 multiplet. H on adjacent carbons, plus (in H2O) the N-H of an
    // adjacent amide N (3J(HN,Ha), J = 7 Hz in the spectrum). Exchangeable H are drawn as singlets,
    // except the amide N-H, which is split by the H on the vicinal carbon (Gly HN: triplet).
    // The H of a carboxamide NH2 (Asn, Gln) does not couple to C-H across the carbonyl.
    for (const nuc of nuclei) {
      if (nuc.el !== "H") continue;
      const a = nuc.atoms[0];
      if (nuc.exchangeable) {
        nuc.nVic = isAmideNH(a) ? g.atoms[a].nbrs.reduce((t, b) => t + (g.atoms[b].el === "C" ? g.atoms[b].nH : 0), 0) : 0;
      } else {
        nuc.nVic = g.atoms[a].nbrs.reduce((t, b) => t + (g.atoms[b].el === "C" ? g.atoms[b].nH : solvent === "H2O" && isAmideNH(b) ? 1 : 0), 0);
      }
    }
    // CDCl3 and DMSO-d6: exchangeable H are broad singlets at the centre of a cited typical range, or not predicted
    if (organic) {
      for (const nuc of nuclei) {
        if (nuc.el !== "H" || !nuc.exchangeable) continue;
        const cls = exchClass(nuc.atoms[0]);
        const e = exch && exch.ranges && exch.ranges[solvent] && exch.ranges[solvent][cls];
        Object.assign(nuc, { broad: true, fastExchange: false, nVic: 0, exchClass: cls, hoseKey: null });
        if (nuc.group == null) nuc.group = hGroup(nuc.atoms[0]);
        if (e) Object.assign(nuc, { shift: (e.lo + e.hi) / 2, sd: null, source: "reich", range: [e.lo, e.hi], rangeNote: e.note || "", notPredicted: false });
        else Object.assign(nuc, { shift: null, sd: null, source: "none", range: null, notPredicted: true });
      }
    }
    const markers = ((exch && exch.solvents && exch.solvents[solvent] && exch.solvents[solvent].markers) || []).map((m) => ({ label: m.label, shift: m.shift }));
    const result = solvent === "D2O" ? nuclei.filter((x) => !x.exchangeable) : nuclei;
    return { nuclei: result, graph: { atoms: g.atoms }, heavy: g.atoms, residues: residuesOut, warnings, solvent, markers };
  }

  const api = { predictShifts };
  if (node) module.exports = api; else root.PeptideNmrPredict = api;
})(typeof self !== "undefined" ? self : this);
