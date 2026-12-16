// PeptideModel -> elemental formula (mass path 1) and SMILES. No DOM, no fetch.
// The Library (lib/library.js) is passed in. Works as a <script> (sets
// window.PeptideBuild; load elements.js and formula.js first) and as require()
// in node.
(function (root) {
  const F = typeof module !== "undefined" && module.exports
    ? require("./formula.js")
    : root.PeptideFormula;

  // Free H-/-OH termini add one water to the residue sum (handoff §4 mass rule).
  const WATER = F.parseFormula("H2O");
  // Terminal deltas relative to free H- / -OH (handoff §4.2).
  const N_TERM = { H: {}, Ac: F.parseFormula("C2H2O") };
  const C_TERM = { OH: {}, NH2: F.parseFormula("HNO-1") };
  // SMILES for the termini around the residue chain: Ac = CH3-C(=O)-, the chain
  // ends on a C(=O) that takes -OH or -NH2.
  const N_SMILES = { H: "", Ac: "CC(=O)" };
  const C_SMILES = { OH: "O", NH2: "N" };

  function residueEntry(r, lib, pos) {
    const e = lib.residue(r.code);
    if (!e) throw new Error(`Unknown residue ${r.code} at position ${pos}`);
    return e;
  }

  // handoff §4 mass rule: M = Σ residue formulas + H2O + Σ terminal deltas
  // + Σ side-chain mod deltas + Σ bridge deltas.
  function modelFormula(model, lib) {
    let f = Object.assign({}, WATER);
    model.residues.forEach((r, i) => {
      const pos = i + 1;
      f = F.addFormula(f, F.parseFormula(r.custom ? r.custom.formula : residueEntry(r, lib, pos).formula));
      if (r.mod) f = F.addFormula(f, F.parseFormula(lib.mod(r.mod).formula));
    });
    if (!(model.nTerm in N_TERM)) throw new Error(`Unknown N-terminus ${model.nTerm}`);
    if (!(model.cTerm in C_TERM)) throw new Error(`Unknown C-terminus ${model.cTerm}`);
    f = F.addFormula(f, N_TERM[model.nTerm]);
    f = F.addFormula(f, C_TERM[model.cTerm]);
    for (const b of model.bridges) f = F.addFormula(f, F.parseFormula(lib.bridge(b.type).delta));
    return f;
  }

  // "%91", "%92", ... ; past 99 RDKit's "%(nnn)" form.
  const ringLabel = (n) => (n <= 99 ? "%" + n : "%(" + n + ")");

  // Put atom-map number `n` on the template's Cα: the first bracketed
  // stereo carbon, or for achiral Gly ("NCC(=O)") the CH2 after the N.
  function mapAlpha(tpl, n, code) {
    const re = /\[C(@{1,2})(H?)\]/;
    if (re.test(tpl)) return tpl.replace(re, `[C$1$2:${n}]`);
    const gly = /^N(\d*)C(?![a-z])/;
    if (gly.test(tpl)) return tpl.replace(gly, `N$1[CH2:${n}]`);
    throw new Error(`Cannot locate Cα in the ${code} template`);
  }

  // SMILES by concatenating residue templates N->C (data/residues.json): each
  // template starts at its N and ends on its acyl C(=O), so neighbours join as
  // amides. {sc} is filled with the mod's SMILES as a branch, or a bridge side
  // string (which replaces the Cys template's "S{sc}", see bridges.json notes),
  // or nothing. Each bridge gets its own ring-closure number from %91 up.
  // opts.mapAlpha: put atom map = position (1-based) on each Cα.
  function modelToSmiles(model, lib, opts = {}) {
    if (!(model.nTerm in N_SMILES)) throw new Error(`Unknown N-terminus ${model.nTerm}`);
    if (!(model.cTerm in C_SMILES)) throw new Error(`Unknown C-terminus ${model.cTerm}`);
    const n = model.residues.length;

    // Per-position bridge edit: { find, replace } applied to the template.
    const edits = new Map();
    model.bridges.forEach((b, k) => {
      const entry = lib.bridge(b.type);
      if (!entry) throw new Error(`Unknown bridge type ${b.type}`);
      const label = ringLabel(91 + k);
      const sides = [
        [b.a, entry.sideA_replace ? entry.sideA_replace : ["S{sc}", entry.sideA]],
        [b.b, ["S{sc}", entry.sideB]],
      ];
      for (const [pos, [find, rep]] of sides) {
        if (!(pos >= 1 && pos <= n)) throw new Error(`Bridge position ${pos} is outside the sequence (1-${n})`);
        if (edits.has(pos)) throw new Error(`Residue ${pos} is in more than one bridge`);
        edits.set(pos, { find, replace: rep.split("%91").join(label) });
      }
    });

    let out = N_SMILES[model.nTerm];
    model.residues.forEach((r, i) => {
      const pos = i + 1;
      if (r.custom) throw new Error(`Custom residue "${r.custom.label}" at position ${pos} has no structure to draw`);
      const e = residueEntry(r, lib, pos);
      let tpl = r.d ? e.smiles.D : e.smiles.L;
      if (opts.mapAlpha) tpl = mapAlpha(tpl, pos, e.code);
      const edit = edits.get(pos);
      if (edit) {
        if (r.mod) throw new Error(`Residue ${pos} has both a modification and a bridge`);
        if (!tpl.includes(edit.find)) throw new Error(`Bridge at position ${pos} needs Cys, found ${e.code}`);
        tpl = tpl.replace(edit.find, edit.replace);
      } else if (r.mod) {
        const mod = lib.mod(r.mod);
        if (!mod.smiles) throw new Error(`Modification "${mod.label}" at position ${pos} has no structure to draw`);
        if (!tpl.includes("{sc}")) throw new Error(`Modification "${mod.label}" at position ${pos} has no attachment point on ${e.code}`);
        tpl = tpl.replace("{sc}", "(" + mod.smiles + ")");
      }
      out += tpl.replace("{sc}", "");
    });
    return out + C_SMILES[model.cTerm];
  }

  const api = { modelFormula, modelToSmiles };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideBuild = api;
})(typeof window !== "undefined" ? window : globalThis);
