// Residue / modification / bridge / counterion library. No DOM, no fetch:
// callers pass the parsed JSON from data/*.json (node: require; browser: fetch).
// Works as a <script> (sets window.PeptideLibrary; load elements.js and
// formula.js first) and as require() in node.
(function (root) {
  const F = typeof module !== "undefined" && module.exports
    ? require("./formula.js")
    : root.PeptideFormula;

  // Lookup key: case-insensitive; α/alpha -> a, γ/gamma -> g; hyphens, spaces,
  // underscores and surrounding parentheses ignored. So "(α-Me-Phe)",
  // "alpha-Me-Phe" and "αMePhe" share a key, as do "γGlu" and "gGlu".
  function key(text) {
    let s = String(text == null ? "" : text).trim();
    while (/^\(.*\)$/.test(s)) s = s.slice(1, -1).trim();
    return s.toLowerCase()
      .replace(/\u03b1|alpha/g, "a")
      .replace(/\u03b3|gamma/g, "g")
      .replace(/[\s_\-\u2010-\u2015\u2212]/g, "");
  }

  function fail(kind, id, msg) {
    throw new Error(`${kind} entry "${id}": ${msg}`);
  }
  const isStr = (v) => typeof v === "string" && v.length > 0;

  // Formula must parse and use only elements in the handoff §4.5 mass table.
  function checkFormula(kind, id, f, what = "formula") {
    if (!isStr(f)) fail(kind, id, "missing " + what);
    let parsed;
    try { parsed = F.parseFormula(f); } catch (e) { fail(kind, id, `bad ${what} ${JSON.stringify(f)}`); }
    for (const el of Object.keys(parsed)) {
      if (!(el in F.MONO)) fail(kind, id, `bad ${what} ${JSON.stringify(f)}: unknown element ${el}`);
    }
  }

  function checkResidue(r, i) {
    const id = (r && r.code) || "#" + i;
    if (!isStr(r.code)) fail("residues", id, "missing code");
    if (!isStr(r.name)) fail("residues", id, "missing name");
    checkFormula("residues", id, r.formula);
    if (!(r.one === null || /^[A-Z]$/.test(r.one))) fail("residues", id, "one must be a capital letter or null");
    if (!Array.isArray(r.aliases)) fail("residues", id, "aliases must be an array");
    if (!(r.lCip === null || r.lCip === "R" || r.lCip === "S")) fail("residues", id, "lCip must be R, S or null");
    if (!r.smiles || !isStr(r.smiles.L) || !isStr(r.smiles.D)) fail("residues", id, "smiles.L and smiles.D required");
    if (!r.attach || r.attach.R1 !== "N" || r.attach.R2 !== "C" || !(r.attach.R3 === null || r.attach.R3 === "sc")) {
      fail("residues", id, "attach must be {R1:'N', R2:'C', R3:'sc'|null}");
    }
    if ((r.attach.R3 === "sc") !== r.smiles.L.includes("{sc}")) fail("residues", id, "attach.R3 and {sc} in smiles disagree");
    if (!isStr(r.source)) fail("residues", id, "missing source");
  }

  function checkMod(m, i) {
    const id = (m && m.id) || "#" + i;
    if (!isStr(m.id)) fail("modifications", id, "missing id");
    if (!isStr(m.label)) fail("modifications", id, "missing label");
    checkFormula("modifications", id, m.formula);
    if (!Array.isArray(m.attachTo) || m.attachTo.length === 0) fail("modifications", id, "attachTo must be a non-empty array");
    if (!(m.smiles === null || isStr(m.smiles))) fail("modifications", id, "smiles must be a string or null");
    if (!Array.isArray(m.aliases)) fail("modifications", id, "aliases must be an array");
    if (!isStr(m.source)) fail("modifications", id, "missing source");
  }

  function checkBridge(b, i) {
    const id = (b && b.type) || "#" + i;
    if (!isStr(b.type)) fail("bridges", id, "missing type");
    if (!isStr(b.label)) fail("bridges", id, "missing label");
    checkFormula("bridges", id, b.delta, "delta");
    if (!isStr(b.sideA) || !isStr(b.sideB)) fail("bridges", id, "sideA and sideB required");
    if (b.sideA_replace !== undefined && !(Array.isArray(b.sideA_replace) && b.sideA_replace.length === 2)) {
      fail("bridges", id, "sideA_replace must be [find, replace]");
    }
    if (!Array.isArray(b.aliases)) fail("bridges", id, "aliases must be an array");
    if (!isStr(b.source)) fail("bridges", id, "missing source");
  }

  function checkCounterion(c, i) {
    const id = (c && c.name) || "#" + i;
    if (!isStr(c.name)) fail("counterions", id, "missing name");
    if (!isStr(c.smiles)) fail("counterions", id, "missing smiles");
    if (!isStr(c.source)) fail("counterions", id, "missing source");
  }

  // Map key(name) -> entry; two entries sharing a key is a data error.
  function index(kind, entries, idOf, namesOf) {
    const map = new Map();
    for (const e of entries) {
      for (const n of namesOf(e)) {
        const k = key(n);
        const prev = map.get(k);
        if (prev && prev !== e) fail(kind, idOf(e), `name "${n}" clashes with "${idOf(prev)}"`);
        map.set(k, e);
      }
    }
    return map;
  }

  function loadLibrary(data) {
    if (!data) throw new Error("loadLibrary: no data");
    const need = (k) => {
      if (!Array.isArray(data[k])) throw new Error(`loadLibrary: ${k} must be an array`);
      return data[k];
    };
    const residues = need("residues"), modifications = need("modifications");
    const bridges = need("bridges"), counterions = need("counterions");
    residues.forEach(checkResidue);
    modifications.forEach(checkMod);
    bridges.forEach(checkBridge);
    counterions.forEach(checkCounterion);

    const resIdx = index("residues", residues, (r) => r.code, (r) => [r.code, r.name, ...r.aliases]);
    const modIdx = index("modifications", modifications, (m) => m.id, (m) => [m.id, m.label, ...m.aliases]);
    const brIdx = index("bridges", bridges, (b) => b.type, (b) => [b.type, ...b.aliases]);
    const oneIdx = new Map();
    for (const r of residues) if (r.one) {
      if (oneIdx.has(r.one)) fail("residues", r.code, `one-letter "${r.one}" already used`);
      oneIdx.set(r.one, r);
    }
    const ionIdx = new Map();
    for (const c of counterions) for (const s of [c.smiles, ...(c.aliases || [])]) ionIdx.set(s, c);

    return {
      residues, modifications, bridges, counterions,
      key,
      residue: (t) => resIdx.get(key(t)) || null,
      byOne: (letter) => oneIdx.get(letter) || null,
      mod: (t) => modIdx.get(key(t)) || null,
      bridge: (type) => brIdx.get(key(type)) || null,
      // canonical SMILES (RDKit) -> counterion entry, exact string match.
      counterionBySmiles: (s) => ionIdx.get(s) || null,
    };
  }

  const api = { loadLibrary };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideLibrary = api;
})(typeof window !== "undefined" ? window : globalThis);
