// Chemical-shift data access for the predicted-NMR feature: POTENCI random-coil
// shifts, BMRB side-chain averages and HOSE-table lookup. No DOM, no fetch (the
// caller loads the data/nmr/*.json files and hands them over as `tables`).
// Works as a <script>/importScripts global (PeptideNmrData) and as require().
//
// tables = { potenci, bmrb, atomNames, hoseC, hoseH } = the parsed JSON files
// data/nmr/potenci.json, bmrb-sidechain.json, atom-names.json, hose-c13.json,
// hose-h1.json. In node, loadTables() reads them. setTables(t) makes a set the
// default for randomCoil / sideChain calls that do not pass one.
//
// randomCoil is a JavaScript port of getpredshifts / predPentShift / gettempcorr /
// getphcorrs in POTENCI potenci1_3.py (Nielsen & Mulder, J Biomol NMR 2018;
// MIT licence, Copyright (c) 2019 protein-nmr;
// github.com/protein-nmr/POTENCI @ c9a6e83c8274bc6628858855f651c8bd43e3da7c).
// The tables come from data/nmr/potenci.json (parsed out of that file by
// scripts/build-nmr-data.js). One simplification, flagged: POTENCI computes the
// pKa of every titratable group with an electrostatic model (calc_pkas_from_seq,
// numpy/scipy). This port uses the intrinsic pK0 and Hill coefficient 0.9 of
// POTENCI instead, so pH != 7 corrections are approximate; at pH 7.0 (the
// default) POTENCI itself applies no pH correction and the port is exact.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;

  const ONE = { Ala: "A", Cys: "C", Asp: "D", Glu: "E", Phe: "F", Gly: "G", His: "H", Ile: "I", Lys: "K", Leu: "L",
    Met: "M", Asn: "N", Pro: "P", Gln: "Q", Arg: "R", Ser: "S", Thr: "T", Val: "V", Trp: "W", Tyr: "Y" };
  const BB_ATOMS = new Set(["N", "H", "HA", "CA", "CB", "C", "HB"]);

  let defaults = null;
  function setTables(t) { defaults = t; }
  function loadTables(dir) { // node only
    const fs = require("node:fs"), path = require("node:path");
    const d = dir || path.join(__dirname, "..", "data", "nmr");
    const j = (f) => JSON.parse(fs.readFileSync(path.join(d, f), "utf8"));
    return { potenci: j("potenci.json"), bmrb: j("bmrb-sidechain.json"), atomNames: j("atom-names.json"),
      hoseC: j("hose-c13.json"), hoseH: j("hose-h1.json"), exchangeable: j("exchangeable.json") };
  }

  const oneLetter = (c) => (ONE[c] || (c && c.length === 1 && "ACDEFGHIKLMNPQRSTVWY".includes(c) ? c : "X"));
  const group = (c) => (c === "G" ? "G" : c === "P" ? "P" : "FYW".includes(c) && c !== "X" ? "r" : "LIVMCA".includes(c) && c !== "X" ? "a"
    : "KR".includes(c) && c !== "X" ? "+" : "DE".includes(c) && c !== "X" ? "-" : "p");
  const frac = (pH, pK, nH) => { const t = Math.pow(10, nH * (pK - pH)); return t / (1 + t); };

  // POTENCI shift of `atom` (N, H or HN, HA, CA, CB, C, HB) of residue i
  // (0-based) of the sequence seqCodes (three-letter codes). null when POTENCI
  // gives none: terminal residue, non-standard residue, Gly CB/HB, Pro H.
  function randomCoil(seqCodes, i, atom, opts) {
    const o = opts || {};
    const P = (o.tables || defaults || {}).potenci;
    if (!P) throw new Error("randomCoil: no POTENCI tables (pass opts.tables or call setTables)");
    const tempK = o.tempK == null ? 298 : o.tempK;
    const pH = o.pH == null ? 7 : o.pH;
    const at = atom === "HN" ? "H" : atom;
    if (!BB_ATOMS.has(at)) return null;
    const seq = seqCodes.map(oneLetter);
    const len = seq.length;
    if (i < 1 || i > len - 2) return null; // POTENCI does not predict the terminal residues
    const aa = seq[i];
    if (aa === "X") return null;
    if ((aa === "G" && (at === "CB" || at === "HB")) || (aa === "P" && at === "H")) return null;

    const pent = [];
    for (let k = -2; k <= 2; k++) {
      const j = i + k;
      pent.push(j === -1 ? "n" : j === len ? "c" : seq[j]);
    }
    let sh = P.centre[aa][at];
    if (sh == null) return null;
    const POS = [2, 1, -1, -2];
    for (let q = 0; q < 4; q++) {
      const nb = pent[2 + POS[q]];
      const t = P.nei[nb];
      if (t && t[at] && t[at][q] != null) sh += t[at][q];
    }
    const grp = pent.map((c) => (c === "n" || c === "c" ? "p" : group(c)));
    const cg = grp[2];
    for (const [pos, cent, nei, val] of P.comb[at] || []) {
      if (cent === cg && grp[2 + pos] === nei && (!(cg === "p" && nei === "p") || "ST".includes(pent[2]))) sh += val;
    }
    if (at !== "HB") sh += (P.temp[at][aa] / 1000) * (tempK - 298);

    if (pH < 6.99 || pH > 7.01) {
      const nH = P.hillCoefficientInitial || 0.9;
      let corr = 0, any = false;
      for (let j = Math.max(0, i - 1); j <= Math.min(len - 1, i + 1); j++) {
        const r = seq[j];
        if (!P.pK0[r] || r === "n" || r === "c") continue;
        const entry = P.ph[r] && P.ph[r][at];
        // titrating residue j moves its own shift (.d), the one before it (.p) and the one after it (.s)
        const d = !entry ? null : j === i ? entry.d : j === i + 1 ? entry.p : entry.s;
        if (d == null) continue;
        corr += frac(pH, P.pK0[r], nH) * d - frac(7, P.pK0[r], nH) * d;
        any = true;
      }
      if (any && Math.abs(corr) < 9.9) sh -= corr;
    }
    return sh;
  }

  // BMRB side-chain statistic of one atom of a standard residue (three-letter
  // code). PDB-style names are accepted for atoms BMRB averages as a group:
  // methyl H (HG21 -> MG), NH3 (HZ1 -> QZ). Returns { avg, sd, count, name } or null.
  function sideChain(code, atom, opts) {
    const B = ((opts && opts.tables) || defaults || {}).bmrb;
    if (!B) throw new Error("sideChain: no BMRB table (pass opts.tables or call setTables)");
    const r = B.residues[code];
    if (!r) return null;
    const cands = [atom];
    const m = /^H(.+?)[123]?$/.exec(atom);
    if (m) {
      const base = m[1];
      cands.push("M" + base, "M" + base.replace(/\d$/, ""), "Q" + base, "Q" + base.replace(/\d$/, ""));
    }
    for (const c of cands) if (r[c]) return Object.assign({ name: c }, r[c]);
    return null;
  }

  // Deepest HOSE table hit for a list of codes (hose.js; codes[i] = table level i).
  // table = the parsed hose-*.json (or its levels array). Levels with sphere
  // (= i + 1) below minSphere (default 2: the root atom plus its neighbours) are not
  // used: the root-only level matches every atom of an element.
  // Returns { shift, std, ncs, sphere, key, beta } or null.
  function hoseLookup(table, codes, opts) {
    const levels = Array.isArray(table) ? table : table.levels;
    const minSphere = opts && opts.minSphere != null ? opts.minSphere : 2;
    for (let i = Math.min(codes.length, levels.length) - 1; i >= 0; i--) {
      if (i + 1 < minSphere) break;
      const e = levels[i][codes[i]];
      if (e) return { shift: e[0], std: e[1], ncs: e[2], sphere: i + 1, key: codes[i], beta: e[3] === 1 };
    }
    return null;
  }

  const api = { randomCoil, sideChain, hoseLookup, setTables, loadTables, oneLetter };
  if (node) module.exports = api; else root.PeptideNmrData = api;
})(typeof self !== "undefined" ? self : this);
