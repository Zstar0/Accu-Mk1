// Engine-neutral molecule graph. No DOM, no fetch.
// Graph = { atoms: [{ el, hs, charge, iso? }], bonds: [{ a, b, order }] }
// iso: mass number of an isotope-labelled atom (absent when unlabelled).
// Works as a <script> (sets window.PeptideMolGraph) and as require() in node.
(function (root) {
  // Element symbols by atomic number (IUPAC periodic table), 0 = dummy atom.
  const SYMBOLS = ("* H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn " +
    "Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba").split(" ");

  // CommonChem JSON (RDKit get_json, rdkitjson v12): per-atom z / impHs / chg
  // and per-bond bo, each falling back to the file's "defaults" block
  // (engine doc: RDKit MolInterchange). Bonds are Kekulé (bo 1/2/3).
  // Several molecules in one document are concatenated.
  function graphFromJson(doc) {
    const da = (doc.defaults && doc.defaults.atom) || {};
    const db = (doc.defaults && doc.defaults.bond) || {};
    const pick = (o, d, k, fallback) => (k in o ? o[k] : k in d ? d[k] : fallback);
    const atoms = [], bonds = [];
    for (const mol of doc.molecules || []) {
      const off = atoms.length;
      for (const a of mol.atoms || []) {
        const z = pick(a, da, "z", 6);
        const el = SYMBOLS[z];
        if (!el) throw new Error("graphFromJson: unsupported atomic number " + z);
        const atom = { el, hs: pick(a, da, "impHs", 0), charge: pick(a, da, "chg", 0) };
        const iso = pick(a, da, "isotope", 0);
        if (iso) atom.iso = iso;
        atoms.push(atom);
      }
      for (const b of mol.bonds || []) {
        bonds.push({ a: b.atoms[0] + off, b: b.atoms[1] + off, order: pick(b, db, "bo", 1) });
      }
    }
    return { atoms, bonds };
  }

  // Most abundant isotope's mass number: a label naming it ([12C], [1H])
  // changes no mass and is counted as the plain element. IUPAC/NIST isotopic
  // compositions.
  const MAIN_ISOTOPE = { H: 1, C: 12, N: 14, O: 16, S: 32, P: 31, F: 19, Cl: 35, Na: 23, K: 39 };

  // Mass path 2: count elements in the drawn graph. Implicit Hs count as H;
  // an isotope-labelled atom counts under "<mass number><symbol>" ("13C",
  // "2H"; formula.js gives those their exact mass).
  function graphFormula(graph) {
    const f = {};
    for (const a of graph.atoms) {
      if (a.el === "*") continue;
      const k = a.iso && a.iso !== MAIN_ISOTOPE[a.el] ? a.iso + a.el : a.el;
      f[k] = (f[k] || 0) + 1;
      if (a.hs) f.H = (f.H || 0) + a.hs;
    }
    return f;
  }

  // Connected components as sorted atom index lists, largest first (ties:
  // lowest first atom index first).
  function components(graph) {
    const parent = graph.atoms.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (const b of graph.bonds) {
      const x = find(b.a), y = find(b.b);
      if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
    }
    const groups = new Map();
    graph.atoms.forEach((_, i) => {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(i);
    });
    return [...groups.values()].sort((p, q) => q.length - p.length || p[0] - q[0]);
  }

  // ---- Molfile read/write (MDL CTfile spec: V2000 counts/atom/bond/M-lines,
  // V3000 M  V30 blocks). Atoms keep file order; JS indices are 0-based and
  // file indices 1-based. stereo is the V2000 bond stereo flag (1 up wedge,
  // 6 down hash, 4 either, 0 none); V3000 CFG 1/3/2 map to 1/6/4.
  const V3_CFG_TO_STEREO = { 0: 0, 1: 1, 2: 4, 3: 6 };
  const STEREO_TO_V3_CFG = { 0: 0, 1: 1, 4: 2, 6: 3 };
  // CTfile V2000 atom-line charge field: 1..7 -> +3..-3 (4 = doublet radical).
  const V2_CHARGE = { 0: 0, 1: 3, 2: 2, 3: 1, 5: -1, 6: -2, 7: -3 };

  function parseMolblock(text) {
    const lines = String(text).replace(/\r/g, "").split("\n");
    const counts = lines[3] || "";
    return /V3000/.test(counts) ? parseV3000(lines) : parseV2000(lines);
  }

  function parseV2000(lines) {
    const counts = lines[3];
    const na = parseInt(counts.substr(0, 3), 10), nb = parseInt(counts.substr(3, 3), 10);
    if (!(na >= 0) || !(nb >= 0)) throw new Error("parseMolblock: bad counts line");
    const atoms = [], bonds = [];
    for (let i = 0; i < na; i++) {
      const l = lines[4 + i] || "";
      const atom = {
        el: l.substr(31, 3).trim(),
        x: parseFloat(l.substr(0, 10)), y: parseFloat(l.substr(10, 10)), z: parseFloat(l.substr(20, 10)),
        charge: V2_CHARGE[parseInt(l.substr(36, 3), 10) || 0] || 0,
      };
      const map = parseInt(l.substr(60, 3), 10);
      if (map) atom.map = map;
      atoms.push(atom);
    }
    for (let i = 0; i < nb; i++) {
      const l = lines[4 + na + i] || "";
      bonds.push({
        a: parseInt(l.substr(0, 3), 10) - 1, b: parseInt(l.substr(3, 3), 10) - 1,
        order: parseInt(l.substr(6, 3), 10), stereo: parseInt(l.substr(9, 3), 10) || 0,
      });
    }
    for (let i = 4 + na + nb; i < lines.length; i++) {
      const l = lines[i];
      if (/^M  END/.test(l)) break;
      const m = /^M  (CHG|ISO)\s+(\d+)\s+(.*)$/.exec(l);
      if (!m) continue;
      const t = m[3].trim().split(/\s+/).map(Number);
      for (let k = 0; k + 1 < t.length; k += 2) {
        const at = atoms[t[k] - 1];
        if (!at) continue;
        if (m[1] === "CHG") at.charge = t[k + 1]; else at.iso = t[k + 1];
      }
    }
    return { atoms, bonds };
  }

  function parseV3000(lines) {
    // Join "-" continuation lines, keep only M  V30 payloads.
    const rec = [];
    let cur = null;
    for (const l of lines) {
      if (!l.startsWith("M  V30 ")) continue;
      let t = l.slice(7).trimEnd();
      const cont = t.endsWith("-");
      if (cont) t = t.slice(0, -1);
      cur = cur === null ? t : cur + t;
      if (!cont) { rec.push(cur.trim()); cur = null; }
    }
    const atoms = [], bonds = [];
    let sect = "";
    for (const r of rec) {
      const m = /^(BEGIN|END) (\w+)/.exec(r);
      if (m) { sect = m[1] === "BEGIN" ? m[2] : ""; continue; }
      const t = r.split(/\s+/);
      if (sect === "ATOM") {
        const atom = { el: t[1], x: parseFloat(t[2]), y: parseFloat(t[3]), z: parseFloat(t[4]), charge: 0 };
        const map = parseInt(t[5], 10);
        if (map) atom.map = map;
        for (const kv of t.slice(6)) {
          const q = /^(\w+)=(-?\d+)$/.exec(kv);
          if (!q) continue;
          if (q[1] === "CHG") atom.charge = +q[2];
          else if (q[1] === "MASS") atom.iso = +q[2];
        }
        atoms.push(atom);
      } else if (sect === "BOND") {
        let stereo = 0;
        for (const kv of t.slice(4)) {
          const q = /^CFG=(\d+)$/.exec(kv);
          if (q) stereo = V3_CFG_TO_STEREO[+q[1]] || 0;
        }
        bonds.push({ a: +t[2] - 1, b: +t[3] - 1, order: +t[1], stereo });
      }
    }
    return { atoms, bonds };
  }

  const pad = (v, n) => String(v).padStart(n);
  const fx = (v) => (Number.isFinite(v) ? v : 0).toFixed(4);

  // V2000 for <=999 atoms/bonds (format limit), V3000 above that.
  function writeMolblock(parsed) {
    const { atoms, bonds } = parsed;
    const out = ["", "  peptide-draw", ""];
    if (atoms.length > 999 || bonds.length > 999) {
      out.push("  0  0  0     0  0            999 V3000", "M  V30 BEGIN CTAB",
        "M  V30 COUNTS " + atoms.length + " " + bonds.length + " 0 0 " +
        (bonds.some((b) => b.stereo === 1 || b.stereo === 6) ? 1 : 0)); // last field: chiral flag
      out.push("M  V30 BEGIN ATOM");
      atoms.forEach((a, i) => {
        let l = "M  V30 " + (i + 1) + " " + a.el + " " + fx(a.x) + " " + fx(a.y) + " " + fx(a.z) + " " + (a.map || 0);
        if (a.charge) l += " CHG=" + a.charge;
        if (a.iso) l += " MASS=" + a.iso;
        out.push(l);
      });
      out.push("M  V30 END ATOM", "M  V30 BEGIN BOND");
      bonds.forEach((b, i) => {
        let l = "M  V30 " + (i + 1) + " " + b.order + " " + (b.a + 1) + " " + (b.b + 1);
        if (b.stereo) l += " CFG=" + (STEREO_TO_V3_CFG[b.stereo] || 0);
        out.push(l);
      });
      out.push("M  V30 END BOND", "M  V30 END CTAB", "M  END");
      return out.join("\n") + "\n";
    }
    // Counts line chiral flag (CTfile spec field "ccc"): 1 when any bond
    // carries a wedge/hash, i.e. the stereo drawn is absolute.
    const chiral = bonds.some((b) => b.stereo === 1 || b.stereo === 6) ? 1 : 0;
    out.push(pad(atoms.length, 3) + pad(bonds.length, 3) + "  0  0" + pad(chiral, 3) + "  0  0  0  0  0999 V2000");
    for (const a of atoms) {
      out.push(fx(a.x).padStart(10) + fx(a.y).padStart(10) + fx(a.z).padStart(10) + " " +
        a.el.padEnd(3) + " 0  0  0  0  0  0  0  0  0" + pad(a.map || 0, 3) + "  0  0");
    }
    for (const b of bonds) out.push(pad(b.a + 1, 3) + pad(b.b + 1, 3) + pad(b.order, 3) + pad(b.stereo || 0, 3));
    const props = (tag, key) => {
      const items = [];
      atoms.forEach((a, i) => { if (a[key]) items.push([i + 1, a[key]]); });
      for (let k = 0; k < items.length; k += 8) {
        const ch = items.slice(k, k + 8);
        out.push("M  " + tag + pad(ch.length, 3) + ch.map((c) => pad(c[0], 4) + pad(c[1], 4)).join(""));
      }
    };
    props("CHG", "charge");
    props("ISO", "iso");
    out.push("M  END");
    return out.join("\n") + "\n";
  }

  // The molfile with its chiral flag (V2000 counts-line field "ccc", V3000
  // COUNTS chiral field; CTfile spec) set to 1 when a bond carries a wedge or
  // hash, else 0. For molfiles the engine wrote (it always writes 0).
  function setChiralFlag(molblock) {
    const lines = String(molblock).split("\n");
    const counts = lines[3] || "";
    if (/V3000/.test(counts)) {
      const chiral = lines.some((l) => /^M {2}V30 \d+ \d+ \d+ \d+ .*\bCFG=[13]\b/.test(l)) ? 1 : 0;
      return lines.map((l) => l.replace(/^(M {2}V30 COUNTS \d+ \d+ \d+ \d+ )\d+/, "$1" + chiral)).join("\n");
    }
    const na = parseInt(counts.substr(0, 3), 10), nb = parseInt(counts.substr(3, 3), 10);
    if (!(na >= 0) || !(nb >= 0) || counts.length < 15) return molblock;
    let chiral = 0;
    for (let i = 0; i < nb; i++) {
      const st = parseInt((lines[4 + na + i] || "").substr(9, 3), 10);
      if (st === 1 || st === 6) { chiral = 1; break; }
    }
    lines[3] = counts.slice(0, 12) + pad(chiral, 3) + counts.slice(15);
    return lines.join("\n");
  }

  const api = { graphFromJson, graphFormula, components, parseMolblock, writeMolblock, setChiralFlag };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideMolGraph = api;
})(typeof window !== "undefined" ? window : globalThis);
