// Page pipeline: input text -> everything the Peptide Draw page shows (a
// "view"). No DOM, no fetch. Used by worker.js (the page runs it off the main
// thread) and by the node tests. Works as a <script>/importScripts global
// (PeptideView; load the other lib files and engine.js first) and as require().
// Task 12 adds the coordinate-keeping paths (molblockView, editView), the
// residue swap (swapView), custom-chip names (applyChipLabels) and InChI /
// InChIKey of the free peptide (and as pasted) plus canonical SMILES on every view.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const M = node ? {
    F: require("./formula.js"),
    Seq: require("./sequence.js"),
    Build: require("./build.js"),
    G: require("./molgraph.js"),
    Perceive: require("./perceive.js"),
    Deg: require("./degradants.js"),
    Layout: require("./layout.js"),
    Edit: require("./edit.js"),
  } : {
    F: root.PeptideFormula,
    Seq: root.PeptideSequence,
    Build: root.PeptideBuild,
    G: root.PeptideMolGraph,
    Perceive: root.PeptidePerceive,
    Deg: root.PeptideDegradants,
    Layout: root.PeptideLayout,
    Edit: root.PeptideEdit,
  };

  // Charge states in the m/z table: [M+zH]z+ for z = 1-8 covers typical
  // ESI-QTOF charge states of a ~4.5 kDa peptide (design spec §7, Task 11 brief).
  const CHARGES = [1, 2, 3, 4, 5, 6, 7, 8];
  // Isotope bins M+0 ... M+8 (handoff §5.4).
  const ISO_BINS = 9;
  // Spacing used to place the most-abundant isotope peak: M+k ≈ mono + k ×
  // (m(13C) − m(12C)) = 1.0033548 Da (AME2020: 13C = 13.003354835 u). 13C
  // dominates peptide isotope envelopes; the handoff's nominal-mass bins
  // (§5.4) carry no exact mass of their own.
  const C13_SPACING = 1.0033548;
  // handoff §5.5 warning when M+0 is not the most abundant peak.
  const M0_WARNING = (k) => `M+0 is not the most abundant isotope peak (M+${k} is). ` +
    "Assign the monoisotopic peak by fitting the isotope envelope, not by picking the first visible peak.";

  const LABEL_NOTE = "Isotope-labelled atoms: the mono mass uses exact isotope masses; " +
    "average mass and isotope pattern are not available.";
  const LAYOUT_FALLBACK = "Residue layout unavailable; drawn with generic coordinates.";

  // ---- input dispatch (Task 11 brief; order matters: "CNC" is a one-letter
  // sequence and also valid SMILES) --------------------------------------------
  const SMILES_ONLY = /[\[\]()=#@/\\%0-9]/;
  function classifyInput(text) {
    const s = String(text == null ? "" : text);
    if (/^\s*InChI=/.test(s)) return "inchi";
    // A pasted molfile (not in the brief's list; read as a structure).
    if (/\n\s*M {2}END/.test(s) || /V[23]000/.test(s)) return "structure";
    if (SMILES_ONLY.test(s) && !/[-{]/.test(s)) return "smiles";
    return "sequence-first";
  }

  // ---- formula helpers --------------------------------------------------------
  const sameFormula = (a, b) => M.F.hill(a) === M.F.hill(b);
  const safe = (fn) => { try { return fn(); } catch (e) { return null; } };
  const subGraph = (g, idx) => ({ atoms: idx.map((i) => g.atoms[i]) });

  // Mass numbers for one formula. Elements outside the handoff §4.5 table
  // (e.g. F in a TFA salt) make mono/avg null rather than wrong.
  function massesOf(f) {
    const mono = safe(() => M.F.monoMass(f));
    const avg = safe(() => M.F.avgMass(f));
    return { formula: f, hill: M.F.hill(f), mono, avg };
  }

  // R groups: dummy atoms ("R", "R#", "*", the engine writes "R"). They are
  // left out of every formula and mass; the page says so.
  const R_SYMBOLS = new Set(["R", "R#", "*", "A", "Q"]);
  const isR = (el) => R_SYMBOLS.has(el);

  // Formula and masses of part of the drawn structure: the atoms `atoms`
  // (indices into view.molblock) with their implicit hydrogens. Every bond
  // from a chosen atom to one outside is cut and becomes an R group, as are
  // R atoms chosen. Masses leave R out; "R = H" adds one H per R.
  // -> { hill, formula, atoms, rCount, cut, mono, avg, monoH, avgH, hillH } or null.
  function fragmentMasses(view, atoms) {
    if (!view || !atoms || !atoms.length) return null;
    const g = M.G.parseMolblock(view.molblock);
    const sel = new Set(atoms.filter((i) => g.atoms[i]));
    if (!sel.size) return null;
    const hs = view.atomHs || [];
    const part = [];
    let rCount = 0, cut = 0;
    for (const i of sel) {
      const a = g.atoms[i];
      if (isR(a.el)) { rCount++; continue; }
      part.push({ el: a.el, hs: hs[i] || 0, iso: a.iso });
    }
    for (const b of g.bonds) if (sel.has(b.a) !== sel.has(b.b)) {
      const inside = sel.has(b.a) ? b.a : b.b;
      if (isR(g.atoms[inside].el)) continue; // the R atom itself already counts
      cut++; rCount++; // a cut bond (also one to an R left outside) ends in an R
    }
    const f = M.G.graphFormula({ atoms: part });
    const m = massesOf(f);
    const fH = Object.assign({}, f);
    if (rCount) fH.H = (fH.H || 0) + rCount;
    const mH = massesOf(fH);
    return { formula: f, hill: m.hill, atoms: sel.size, rCount, cut, mono: m.mono, avg: m.avg, hillH: mH.hill, monoH: mH.mono, avgH: mH.avg };
  }

  // Free-peptide numbers: m/z table (mono and avg basis), isotope envelope,
  // most-abundant peak (handoff §5.2-5.5).
  function spectrumOf(f) {
    const m = massesOf(f);
    if (m.mono == null) return Object.assign(m, { ions: [], iso: null, mostAbundant: 0, warning: null });
    // Isotope-labelled atoms (final-review ruling): exact mono mass only; no
    // average mass, no natural-abundance pattern.
    if (M.F.isLabelled(f)) {
      return Object.assign(m, {
        avg: null,
        ions: CHARGES.map((z) => ({ z, mono: M.F.mz(m.mono, z), avg: null, top: null })),
        iso: null, mostAbundant: 0, warning: null, labelNote: LABEL_NOTE,
      });
    }
    const dist = M.F.isotopeDistribution(f, ISO_BINS);
    const k = M.F.mostAbundant(dist);
    const top = dist[k];
    const ions = CHARGES.map((z) => ({
      z,
      mono: M.F.mz(m.mono, z), // handoff §5.3 (M + z·proton)/z, mono basis
      avg: m.avg == null ? null : M.F.mz(m.avg, z), // same on the average-mass basis (handoff §7.1 note)
      top: M.F.mz(m.mono + k * C13_SPACING, z),
    }));
    return Object.assign(m, {
      ions,
      iso: dist.map((frac, i) => ({ k: i, frac, rel: top > 0 ? frac / top : 0 })),
      mostAbundant: k,
      warning: k > 0 ? M0_WARNING(k) : null,
    });
  }

  // Atoms and bonds of each bridge, as indices into `g` (the laid-out molblock):
  // the S atoms of the two bridged chips that reach outside their own chip,
  // linker atoms in no chip (thioacetal CH2), and the bonds among them or from
  // a bridge S into the partner chip (lanthionine: S–Cβ).
  function bridgeHighlight(g, chips, bridges, peptideAtoms) {
    const chipOf = new Map();
    chips.forEach((c, i) => c.atoms.forEach((a) => chipOf.set(a, i)));
    const inPep = new Set(peptideAtoms);
    const nb = g.atoms.map(() => []);
    g.bonds.forEach((b, k) => { nb[b.a].push({ j: b.b, k }); nb[b.b].push({ j: b.a, k }); });
    const atoms = new Set(), bonds = new Set();
    for (const br of bridges) {
      const ca = br.a - 1, cb = br.b - 1;
      if (!chips[ca] || !chips[cb]) continue;
      const pair = new Set([ca, cb]);
      const S = [...chips[ca].atoms, ...chips[cb].atoms].filter((i) => g.atoms[i] && g.atoms[i].el === "S"
        && nb[i].some((n) => chipOf.get(n.j) !== chipOf.get(i)));
      for (const s of S) {
        atoms.add(s);
        for (const n of nb[s]) {
          const other = chipOf.get(n.j);
          if (other === undefined && inPep.has(n.j)) {
            atoms.add(n.j); bonds.add(n.k);
            for (const n2 of nb[n.j]) if (S.includes(n2.j)) bonds.add(n2.k);
          } else if (other !== undefined && other !== chipOf.get(s) && pair.has(other)) {
            atoms.add(n.j); bonds.add(n.k);
          }
        }
      }
    }
    return { atoms: [...atoms].sort((x, y) => x - y), bonds: [...bonds].sort((x, y) => x - y) };
  }

  // Chips for a typed sequence: labels from the typed model (authoritative),
  // atoms from perceiving the built structure.
  function chipsFromModel(model, lib, perceived) {
    return model.residues.map((r, i) => {
      const e = r.custom ? null : lib.residue(r.code);
      const p = perceived[i];
      return {
        pos: i + 1,
        label: r.custom ? r.custom.label : r.code,
        d: !!r.d,
        kind: r.custom ? "custom" : e && e.one ? "standard" : "nonstandard",
        mod: r.mod ? `${r.code}(${lib.mod(r.mod).label})` : null,
        atoms: p ? p.atoms : [],
      };
    });
  }

  const residueKey = (r) => r ? [r.custom ? "?" + r.custom.label : r.code, r.d ? "D" : "L", r.mod || ""].join("|") : "";
  // Residue positions where two models differ, plus termini/bridge notes.
  function modelDiff(a, b) {
    const pos = [];
    const n = Math.max(a.residues.length, b.residues.length);
    for (let i = 0; i < n; i++) if (residueKey(a.residues[i]) !== residueKey(b.residues[i])) pos.push(i + 1);
    const notes = [];
    if (a.residues.length !== b.residues.length) notes.push(`${a.residues.length} vs ${b.residues.length} residues`);
    if (a.nTerm !== b.nTerm) notes.push(`N-terminus ${a.nTerm} vs ${b.nTerm}`);
    if (a.cTerm !== b.cTerm) notes.push(`C-terminus ${a.cTerm} vs ${b.cTerm}`);
    const br = (m) => m.bridges.map((x) => `${x.type} ${x.a}-${x.b}`).join(", ") || "none";
    if (br(a) !== br(b)) notes.push(`bridges ${br(a)} vs ${br(b)}`);
    return { positions: pos, notes };
  }

  // Everything the page shows for one input. Throws SequenceError / InputError
  // / Error (callers keep the previous view). ctx = { engine, lib }.
  function computeView(text, ctx) {
    const { engine, lib } = ctx;
    const kind = classifyInput(text);
    const t0 = now();
    let model = null, smiles = String(text), source = "smiles";
    if (kind === "inchi") {
      // Throws EngineError INCHI_UNSUPPORTED ("InChI input isn't supported by the
      // engine; paste SMILES instead") when the engine cannot read InChI.
      engine.free(engine.mol(text.trim()));
      smiles = text.trim();
    }
    if (kind === "sequence-first") {
      try {
        model = M.Seq.parseSequence(text, lib);
        source = "sequence";
      } catch (seqErr) {
        // Step 4-5: maybe it is SMILES after all; if not, the sequence error is
        // the more informative one.
        try {
          return structureView(text, ctx, null, t0);
        } catch (e) {
          throw seqErr;
        }
      }
      smiles = M.Build.modelToSmiles(model, lib);
    }
    return structureView(smiles, ctx, model, t0, source === "sequence" ? text : null);
  }

  // model === null: `text` is a pasted structure. Otherwise `text` is the SMILES
  // built from the typed model.
  // keepCoords: `text` is a molfile whose drawing is kept as it is (hand
  // edits, undo, a reopened project); no new layout.
  function structureView(text, ctx, model, t0, typed, keepCoords) {
    const { engine, lib } = ctx;
    const perception = M.Perceive.perceive(text, engine, lib);
    // perception.text: the input, or its charge-neutralised molfile.
    const mol = engine.mol(perception.text);
    if (!mol) throw new M.Perceive.InputError("This structure could not be read.");
    let molblock, g;
    const layoutReport = {};
    try {
      g = M.G.graphFromJson(engine.json(mol));
      molblock = keepCoords ? engine.molblock(mol) : M.Layout.layoutPeptide(engine, mol, perception, { report: layoutReport });
      molblock = M.G.setChiralFlag(molblock);
    } finally {
      engine.free(mol);
    }
    const ms = now() - t0;

    const warnings = perception.warnings.slice();
    if (layoutReport.fallback) warnings.push(LAYOUT_FALLBACK);
    let chips;
    const typedModel = model;
    if (typedModel) {
      chips = chipsFromModel(typedModel, lib, perception.chips);
      const d = modelDiff(typedModel, perception.model);
      if (d.positions.length || d.notes.length) {
        warnings.push("The built structure reads back differently from the typed sequence" +
          (d.positions.length ? " at position(s) " + d.positions.join(", ") : "") +
          (d.notes.length ? " (" + d.notes.join("; ") + ")" : "") + ".");
      }
    } else {
      chips = perception.chips;
      model = perception.model;
    }
    const hasResidues = model.residues.length > 0;

    // Two-path check (design spec "Two independent mass paths"): path 1 sums
    // the model per the handoff §4 mass rule; path 2 counts the engine's atoms
    // in the peptide component of the structure.
    const path2 = M.G.graphFormula(subGraph(g, typedModel ? g.atoms.map((_, i) => i) : perception.peptideAtoms));
    let path1 = null, path1Error = null;
    if (hasResidues) {
      try { path1 = M.Build.modelFormula(model, lib); } catch (e) { path1Error = e.message; }
    }
    // Isotope labels count as their element here: the model has none.
    const pathsAgree = path1 ? sameFormula(path1, M.F.unlabel(path2)) : null;
    // Displayed free-peptide formula: typed → path 1 (the sequence); pasted →
    // path 2 (the atoms actually pasted). A disagreement is shown, not hidden.
    const free = typedModel && path1 ? path1 : path2;
    // As pasted: the input's own atoms and charges (a neutralised peptide is
    // drawn neutral, but the salt pasted is what was weighed).
    const whole = perception.text === text ? M.G.graphFormula(g) : pastedFormula(engine, text, g);

    const mb = M.G.parseMolblock(molblock);
    // Identifiers, read back from the drawn molfile itself so a re-opened
    // export gives the same keys: the free peptide (peptide component only,
    // as the cross-check compares) and, when counterions or other components
    // were pasted with it, everything drawn.
    const pepAtoms = typedModel ? mb.atoms.map((_, i) => i) : perception.peptideAtoms;
    const allIds = identifiers(engine, molblock);
    const pepIds = pepAtoms.length === mb.atoms.length ? allIds : identifiers(engine, componentMolblock(mb, pepAtoms));
    const bridges = hasResidues ? bridgeHighlight(mb, chips, model.bridges, typedModel ? mb.atoms.map((_, i) => i) : perception.peptideAtoms)
      : { atoms: [], bonds: [] };

    let three = null, one = null;
    if (hasResidues) {
      three = safe(() => M.Seq.formatThreeLetter(model, lib));
      one = safe(() => M.Seq.formatOneLetter(model, lib, { nonStandard: "X" }));
    }
    const spectrum = spectrumOf(free);
    const degradants = hasResidues && spectrum.mono != null
      ? M.Deg.degradantTable(spectrum.mono, CHARGES, model, { cyclic: perception.cyclic }) : [];

    return {
      source: typedModel ? "sequence" : "smiles",
      input: typed || text,
      smiles: typedModel ? text : null,
      model, chips, hasResidues,
      counterions: perception.counterions,
      others: perception.others,
      warnings,
      molblock,
      // implicit H per atom (molblock order) for selection masses; R atoms drawn
      atomHs: g.atoms.map((a) => a.hs || 0),
      // R groups on the main (peptide) structure only; R on other drawn structures do not touch its masses
      rGroups: pepAtoms.filter((i) => mb.atoms[i] && isR(mb.atoms[i].el)).length,
      peptideAtoms: pepAtoms,
      bridgeAtoms: bridges.atoms,
      bridgeBonds: bridges.bonds,
      paths: { path1, path2, agree: pathsAgree, path1Error },
      free: spectrum,
      pasted: sameFormula(whole, free) ? null : massesOf(whole),
      three, one,
      degradants,
      canonical: allIds.smiles,          // everything drawn (SMILES export)
      inchi: pepIds.inchi,               // free peptide
      inchiKey: pepIds.inchiKey,         // free peptide
      // as pasted (with counterions / other components); null when the same
      pastedInchi: allIds.inchiKey !== pepIds.inchiKey ? allIds.inchi : null,
      pastedInchiKey: allIds.inchiKey !== pepIds.inchiKey ? allIds.inchiKey : null,
      ms,
    };
  }

  // Formula of the input as pasted (before charge neutralisation).
  function pastedFormula(engine, text, fallback) {
    const m = safe(() => engine.mol(text));
    if (!m) return M.G.graphFormula(fallback);
    try { return M.G.graphFormula(M.G.graphFromJson(engine.json(m))); } finally { engine.free(m); }
  }

  // Molfile of the atoms `idx` of parsed molfile `g` (order kept; bonds
  // among them; coordinates and wedges kept).
  function componentMolblock(g, idx) {
    const keep = new Map(idx.map((a, i) => [a, i]));
    return M.G.writeMolblock({
      atoms: idx.map((a) => g.atoms[a]),
      bonds: g.bonds.filter((b) => keep.has(b.a) && keep.has(b.b))
        .map((b) => Object.assign({}, b, { a: keep.get(b.a), b: keep.get(b.b) })),
    });
  }

  // Standard InChI, its key and canonical SMILES of a molfile, or nulls.
  function identifiers(engine, molblock) {
    const m = engine.mol(molblock);
    if (!m) return { smiles: null, inchi: null, inchiKey: null };
    try {
      const inchi = safe(() => engine.inchi(m)) || null;
      return {
        smiles: safe(() => engine.canonicalSmiles(m)),
        inchi,
        inchiKey: inchi ? safe(() => engine.inchiKey(m)) || null : null,
      };
    } finally {
      engine.free(m);
    }
  }

  // The engine's rewrite drops a wedge or hash whose start atom is not a
  // stereocentre. A drawn one (the Bond tool's) is put back on the rewritten
  // molfile: atoms matched by coordinates, atom order untouched.
  function keepDrawnWedges(before, after) {
    const g0 = M.G.parseMolblock(before);
    if (!g0.bonds.some((b) => b.stereo === 1 || b.stereo === 6)) return after;
    const g1 = M.G.parseMolblock(after);
    const key = (a) => a.x.toFixed(3) + "," + a.y.toFixed(3);
    const at = new Map(g1.atoms.map((a, i) => [key(a), i]));
    let changed = false;
    const drawn = new Set(), centres = new Set();
    for (const b of g0.bonds) {
      if (b.stereo !== 1 && b.stereo !== 6) continue;
      const i = at.get(key(g0.atoms[b.a])), j = at.get(key(g0.atoms[b.b]));
      const nb = i === undefined || j === undefined ? null : g1.bonds.find((x) => (x.a === i && x.b === j) || (x.a === j && x.b === i));
      if (nb) drawn.add(nb);
      if (!nb || nb.stereo || nb.order !== 1) continue; // gone, or the engine kept it
      nb.a = i; nb.b = j;
      nb.stereo = b.stereo;
      centres.add(i);
      changed = true;
    }
    // One drawn wedge per centre: drop a wedge the engine chose for another
    // bond of a centre whose drawn wedge was restored, so no centre shows two.
    for (const x of g1.bonds) {
      if (centres.has(x.a) && !drawn.has(x) && (x.stereo === 1 || x.stereo === 6)) x.stereo = 0;
    }
    return changed ? M.G.writeMolblock(g1) : after;
  }

  // A molfile drawn as it is, coordinates kept: hand edits, undo/redo, a
  // reopened project. The engine rewrites it first, so the atom order is the
  // engine's own (the drawing's atom-N classes index this molfile; an explicit
  // H the engine folds into its neighbour does not shift indices later).
  function molblockView(molblock, ctx) {
    const t0 = now();
    let m;
    try { m = ctx.engine.mol(molblock); } catch (e) { m = null; }
    if (!m) throw new M.Perceive.InputError("This structure could not be read.");
    let mb;
    try { mb = ctx.engine.molblock(m); } finally { ctx.engine.free(m); }
    const v = structureView(mb, ctx, null, t0, null, true);
    v.molblock = keepDrawnWedges(molblock, v.molblock);
    return v;
  }

  // One hand edit (a lib/edit.js op) on the drawn molfile, then perception
  // again with the coordinates kept (Task 12 brief: applyEdit, then perceive,
  // no re-layout). Throws EditError for an impossible edit.
  function editView(molblock, edit, ctx) {
    const r = M.Edit.applyEdit(molblock, edit, ctx.engine);
    return molblockView(r.molblock, ctx);
  }

  // Swap residue `pos` (1-based) of `model` for library residue `code`: a
  // model-level rebuild (new SMILES, new layout). D is kept when the new
  // residue is chiral; a modification on the old residue is dropped. Throws
  // when the model cannot be built (e.g. it holds a custom residue).
  function swapView(model, pos, code, ctx) {
    const { lib } = ctx;
    const entry = lib.residue(code);
    if (!entry) throw new Error(`"${code}" is not in the residue library.`);
    const old = model && model.residues[pos - 1];
    if (!old) throw new Error(`There is no residue ${pos}.`);
    const next = JSON.parse(JSON.stringify(model));
    next.residues[pos - 1] = { code: entry.code, d: !!old.d && entry.lCip !== null, mod: null, custom: null };
    const t0 = now();
    const smiles = M.Build.modelToSmiles(next, lib);
    const text = safe(() => M.Seq.formatThreeLetter(next, lib)) || smiles;
    return structureView(smiles, ctx, next, t0, text);
  }

  // User names for custom chips (project chipLabels, keyed by residue
  // position as a string). Only custom chips take a name; the three- and
  // one-letter texts follow it. Mutates and returns `view`.
  function applyChipLabels(view, labels, lib) {
    if (!view || !view.hasResidues || !labels) return view;
    let changed = false;
    for (const c of view.chips) {
      const name = labels[String(c.pos)];
      if (c.kind !== "custom" || typeof name !== "string" || !name.trim()) continue;
      c.label = name.trim();
      c.renamed = true;
      const r = view.model.residues[c.pos - 1];
      if (r && r.custom) r.custom = Object.assign({}, r.custom, { label: c.label });
      changed = true;
    }
    if (changed) {
      view.three = safe(() => M.Seq.formatThreeLetter(view.model, lib));
      view.one = safe(() => M.Seq.formatOneLetter(view.model, lib, { nonStandard: "X" }));
    }
    return view;
  }

  // Sequence ↔ SMILES cross-check (design spec §8): same molecule by standard
  // InChI key of the peptide component; if not, which residue positions differ.
  function crossCheck(seqText, smilesText, ctx) {
    const { engine, lib } = ctx;
    const model = M.Seq.parseSequence(seqText, lib);
    const keyOfText = (t) => {
      const m = engine.mol(t);
      if (!m) throw new M.Perceive.InputError("The cross-check structure could not be read.");
      try { return engine.inchiKey(m); } finally { engine.free(m); }
    };
    const keyA = keyOfText(M.Build.modelToSmiles(model, lib));
    const p = M.Perceive.perceive(smilesText, engine, lib);
    // Peptide component only (counterions dropped), via the engine's own molfile.
    const m = engine.mol(p.text);
    if (!m) throw new M.Perceive.InputError("The cross-check structure could not be read.");
    let pep;
    try { pep = M.G.parseMolblock(engine.molblock(m)); } finally { engine.free(m); }
    const keyB = keyOfText(componentMolblock(pep, p.peptideAtoms));
    const diff = modelDiff(model, p.model);
    return { same: keyA === keyB, keyA, keyB, positions: diff.positions, notes: diff.notes };
  }

  // Where to highlight a SequenceError's token in the typed text: the
  // occurrence that sits in the reported residue position (hyphen-separated
  // segments outside braces/parentheses, after an H-/Ac- terminus), else the
  // first occurrence. Returns a string index or -1.
  function locateToken(text, token, position) {
    const s = String(text);
    if (!token) return -1;
    const hits = [];
    for (let i = s.indexOf(token); i >= 0; i = s.indexOf(token, i + 1)) hits.push(i);
    if (!hits.length) return -1;
    if (Number.isInteger(position)) {
      const lead = /^\s*(H|Ac)-/.exec(s);
      const start = lead ? lead[0].length : 0;
      const segmentAt = (idx) => {
        let depth = 0, seg = 1, cur = "";
        for (let i = start; i < idx; i++) {
          const c = s[i];
          if (c === "{" || c === "(") depth++;
          else if (c === "}" || c === ")") depth--;
          if (depth === 0 && /[-‐-―−]/.test(c)) {
            // a lone D-/L- is a configuration prefix, not a residue (3AA-14.5)
            if (!/^\s*[DL]\s*$/.test(cur)) seg++;
            cur = "";
          } else cur += c;
        }
        return seg;
      };
      const exact = hits.find((i) => i >= start && segmentAt(i) === position);
      if (exact !== undefined) return exact;
    }
    return hits[0];
  }

  // Errors cross the worker boundary as plain data.
  function serializeError(e) {
    return {
      name: (e && e.name) || "Error",
      code: e && e.code ? String(e.code) : null,
      message: e && e.message ? String(e.message) : String(e),
      token: e && typeof e.token === "string" ? e.token : null,
      position: e && Number.isInteger(e.position) ? e.position : null,
    };
  }

  function now() {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  const api = { fragmentMasses, isR, classifyInput, computeView, molblockView, editView, swapView, applyChipLabels, crossCheck, locateToken, serializeError, CHARGES, C13_SPACING, M0_WARNING, LABEL_NOTE, LAYOUT_FALLBACK };
  if (node) module.exports = api;
  else root.PeptideView = api;
})(typeof window !== "undefined" ? window : globalThis);
