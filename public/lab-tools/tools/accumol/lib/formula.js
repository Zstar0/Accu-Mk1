// Formula math and isotope distribution. No DOM, no fetch.
// Works as a <script> (sets window.PeptideFormula; load elements.js first)
// and as require() in node.
(function (root) {
  const E = typeof module !== "undefined" && module.exports
    ? require("./elements.js")
    : root.PeptideElements;
  const { MONO, AVG, AVG_SOURCE, PROTON, ISOTOPES, ISOTOPE_MONO } = E;

  // Isotope labels are formula keys "<mass number><symbol>" ("13C", "2H"),
  // written "[13C]" in formula strings.
  const baseOf = (k) => k.replace(/^\d+/, "");
  const isIsotopeKey = (k) => /^\d/.test(k);

  // Parse "C201H319N49O65S2" or deltas like "H-2" into {C:201,...}; an
  // isotope label "[13C]2" into {"13C": 2}.
  function parseFormula(str) {
    const f = {};
    const re = /(\[\d+[A-Z][a-z]?\]|[A-Z][a-z]?)(-?\d*)/g;
    let m;
    let consumed = 0;
    const s = String(str).replace(/\s+/g, "");
    while ((m = re.exec(s)) !== null) {
      consumed += m[0].length;
      const n = m[2] === "" ? 1 : m[2] === "-" ? NaN : parseInt(m[2], 10);
      if (Number.isNaN(n)) throw new Error("Bad formula: " + str);
      const k = m[1].replace(/[[\]]/g, "");
      f[k] = (f[k] || 0) + n;
    }
    if (consumed !== s.length) throw new Error("Bad formula: " + str);
    for (const k of Object.keys(f)) if (f[k] === 0) delete f[k];
    return f;
  }

  // a + k*b as a new object; zero counts dropped.
  function addFormula(a, b, k = 1) {
    const out = Object.assign({}, a);
    for (const el of Object.keys(b)) out[el] = (out[el] || 0) + k * b[el];
    for (const el of Object.keys(out)) if (out[el] === 0) delete out[el];
    return out;
  }

  // Hill order (handoff §5.1): C, H, then alphabetical; plain alphabetical if
  // no C. An isotope label follows its element: "C4[13C]2H14N[15N]O2".
  function hill(f) {
    const els = Object.keys(f).filter((e) => f[e] !== 0);
    const hasC = els.some((e) => baseOf(e) === "C");
    const rank = (e) => (hasC && baseOf(e) === "C" ? "0" : hasC && baseOf(e) === "H" ? "1" : "2" + baseOf(e));
    els.sort((a, b) => {
      const ra = rank(a), rb = rank(b);
      if (ra !== rb) return ra < rb ? -1 : 1;
      return (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0);
    });
    return els.map((e) => (isIsotopeKey(e) ? "[" + e + "]" : e) + (f[e] === 1 ? "" : f[e])).join("");
  }

  // True when the formula holds isotope labels.
  const isLabelled = (f) => Object.keys(f).some((k) => isIsotopeKey(k) && f[k] !== 0);
  // The formula with each label counted as its element (to compare a labelled
  // structure with the unlabelled residue model).
  function unlabel(f) {
    const out = {};
    for (const k of Object.keys(f)) out[baseOf(k)] = (out[baseOf(k)] || 0) + f[k];
    for (const k of Object.keys(out)) if (out[k] === 0) delete out[k];
    return out;
  }

  function sumMass(f, table) {
    let t = 0;
    for (const el of Object.keys(f)) {
      if (!(el in table)) throw new Error("Unknown element: " + el);
      t += f[el] * table[el];
    }
    return t;
  }
  // Isotope labels use their exact mass (elements.js ISOTOPE_MONO). Average
  // mass and the isotope pattern have no labelled form: they throw.
  const MONO_LABELLED = Object.assign({}, MONO, ISOTOPE_MONO);
  const monoMass = (f) => sumMass(f, MONO_LABELLED);
  const avgMass = (f) => sumMass(f, AVG);

  // handoff §5.3: (M + z*proton)/z
  const mz = (M, z) => (M + z * PROTON) / z;

  // Polynomial convolution of per-element isotope patterns, nominal-mass bins
  // (handoff §5.4). Truncated to n bins after each multiply. Returns fractions
  // of total.
  function isotopeDistribution(f, n = 9) {
    let dist = [1];
    const mul = (a, b) => {
      const out = new Array(Math.min(n, a.length + b.length - 1)).fill(0);
      for (let i = 0; i < a.length; i++) {
        if (a[i] === 0) continue;
        for (let j = 0; j < b.length && i + j < n; j++) out[i + j] += a[i] * b[j];
      }
      return out;
    };
    for (const el of Object.keys(f)) {
      if (!(el in ISOTOPES)) throw new Error("Unknown element: " + el);
      for (let i = 0; i < f[el]; i++) dist = mul(dist, ISOTOPES[el]);
    }
    while (dist.length < n) dist.push(0);
    // Abundance vectors each sum to 1, so truncated bins are exact fractions of
    // total; the dropped tail is simply omitted (no renormalisation).
    return dist;
  }

  function mostAbundant(dist) {
    let best = 0;
    for (let i = 1; i < dist.length; i++) if (dist[i] > dist[best]) best = i;
    return best;
  }

  const api = {
    MONO, AVG, PROTON, ISOTOPES, AVG_SOURCE,
    parseFormula, addFormula, hill, isLabelled, unlabel, monoMass, avgMass, mz, isotopeDistribution, mostAbundant,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideFormula = api;
})(typeof window !== "undefined" ? window : globalThis);
