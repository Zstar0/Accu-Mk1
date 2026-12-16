// Degradant / derivative mass-shift table (handoff §6). No DOM, no fetch.
// Works as a <script> (sets window.PeptideDegradants; load elements.js and
// formula.js first) and as require() in node.
(function (root) {
  const F = typeof module !== "undefined" && module.exports
    ? require("./formula.js")
    : root.PeptideFormula;

  // Each row: species, delta (elemental formula delta, summed with monoMass so the
  // value is exact; null = mass-neutral), ring status, and an applicability rule.
  // All rows and Δ values: handoff §6; formula deltas derived from the stated Δ.
  const has = (m, type) => m.bridges.some((b) => b.type === type);
  const count = (m, code) => m.residues.filter((r) => r.code === code).length;
  const inBridge = (m, i) => m.bridges.some((b) => b.a === i || b.b === i);
  // Free Cys: a Cys in no bridge and with no modification (task 7 brief).
  const freeCys = (m) => m.residues.filter((r, i) => r.code === "Cys" && !r.mod && !inBridge(m, i + 1)).length;
  const hasAmide = (m) => count(m, "Asn") + count(m, "Gln") > 0;
  // Any sulfur: Met, Cys, or a bridge (all three bridge types contain S).
  // A ring: a side-chain bridge, or a head-to-tail backbone ring (perception's
  // `cyclic`, passed in opts).
  const ringed = (m, o) => m.bridges.length > 0 || !!(o && o.cyclic);
  const hasS = (m) => count(m, "Met") + count(m, "Cys") > 0 || m.bridges.length > 0;

  const ROWS = [
    // Ring opening keeps the molecule in one piece (+H2O / +0); in a linear
    // peptide the same cleavage gives two fragments, so these rows need a ring.
    { species: "Hydrolysis (backbone or hemithioacetal), +H2O", f: "H2O", ring: "open", ok: (m, o) => ringed(m, o) }, // §6 +18.01056
    { species: "Thioacetal lost → free dithiol (−C)", f: "C-1", ring: "open", ok: (m) => has(m, "thioacetal") }, // §6 −12.00000
    // Only meaningful for a thioacetal parent; a disulfide parent already is the analogue.
    { species: "Disulfide analogue (vs thioacetal)", f: "C-1H-2", ring: "closed, wrong bridge", ok: (m) => has(m, "thioacetal") }, // §6 −14.01565
    { species: "β-elimination → Dha + mercaptomethyl thiol", f: null, ring: "open", ok: (m) => has(m, "thioacetal") }, // §6 0
    { species: "β-elimination then CH2S loss → Dha + Cys thiol", f: "C-1H-2S-1", ring: "open", ok: (m) => has(m, "thioacetal") }, // §6 −45.98772
    { species: "Asn succinimide-mediated backbone cleavage", f: null, ring: "open", ok: (m, o) => count(m, "Asn") > 0 && ringed(m, o) }, // §6 0
    { species: "N→O acyl shift (Ser/Thr)", f: null, ring: "closed via ester", ok: (m) => count(m, "Ser") + count(m, "Thr") > 0 }, // §6 0
    { species: "Cys epimer", f: null, ring: "closed, diastereomer", ok: (m) => count(m, "Cys") > 0 }, // §6 0
    { species: "Asn/Gln deamidation", f: "N-1H-1O", ring: "closed", ok: hasAmide }, // §6 +0.98402 (NH -> O)
    { species: "Sulfoxide", f: "O", ring: "closed", ok: hasS }, // §6 +15.99491
    { species: "Sulfone", f: "O2", ring: "closed", ok: hasS }, // §6 +31.98983
    { species: "Succinimide intermediate (from Asn)", f: "N-1H-3", ring: "closed", ok: (m) => count(m, "Asn") > 0 }, // §6 −17.02655 (−NH3)
    { species: "NEM adduct, per free thiol", f: "C6H7NO2", ring: "n/a (derivatization)", ok: (m) => freeCys(m) > 0 }, // §6 +125.04768
    { species: "Iodoacetamide adduct, per free thiol", f: "C2H3NO", ring: "n/a (derivatization)", ok: (m) => freeCys(m) > 0 }, // §6 +57.02146
    { species: "Formaldehyde adduct (+C)", f: "C", ring: "artefact", ok: () => true }, // §6 +12.00000
    { species: "Formaldehyde adduct (+CH2O)", f: "CH2O", ring: "artefact", ok: () => true }, // §6 +30.01056
  ];

  // Ring status of a row for a linear peptide (no ring to be open or closed).
  const LINEAR = "linear (no ring)";
  const keepRing = (ring) => ring === "artefact" || ring.startsWith("n/a");

  // opts.cyclic: the backbone itself is a ring (head-to-tail).
  function degradantTable(parentMono, charges, model, opts) {
    const ring = ringed(model, opts);
    return ROWS.filter((r) => r.ok(model, opts)).map((r) => {
      const delta = r.f === null ? 0 : F.monoMass(F.parseFormula(r.f));
      const mono = parentMono + delta;
      const z = {};
      for (const c of charges) z[c] = F.mz(mono, c);
      return {
        species: r.species, delta, massNeutral: r.f === null, ring: ring || keepRing(r.ring) ? r.ring : LINEAR, mono, mz: z,
      };
    });
  }

  const api = { degradantTable };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideDegradants = api;
})(typeof window !== "undefined" ? window : globalThis);
