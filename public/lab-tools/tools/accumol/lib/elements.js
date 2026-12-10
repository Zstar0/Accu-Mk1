// Element constants. No DOM, no fetch.
// Works as a <script> (sets window.PeptideElements) and as require() in node.
(function (root) {
  // Monoisotopic masses, handoff §4.5.
  const MONO = {
    C: 12.0,
    H: 1.00782503207,
    N: 14.0030740048,
    O: 15.99491461956,
    S: 31.972071,
    P: 30.97376163,
    // Salt-forming elements, so TFA / HCl / Na / K salts get as-pasted masses.
    // Mass of the most abundant isotope (19F, 35Cl, 23Na, 39K): AME2020 (Wang
    // et al., Chin. Phys. C 45, 030003 (2021)) as tabulated in NIST "Atomic
    // Weights and Isotopic Compositions" (physics.nist.gov/Comp).
    F: 18.99840316207,
    Cl: 34.968852682,
    Na: 22.989769282,
    K: 38.9637064864,
  };

  // Exact masses of isotope labels, keyed "<mass number><symbol>" as they
  // appear in formulas (e.g. { "13C": 6 }). Source as above: AME2020 via the
  // NIST "Atomic Weights and Isotopic Compositions" table.
  const ISOTOPE_MONO = {
    "2H": 2.01410177812,
    "13C": 13.00335483507,
    "15N": 15.00010889888,
    "17O": 16.99913175650,
    "18O": 17.99915961286,
    "33S": 32.9714589098,
    "34S": 33.967867004,
  };

  // Average masses, handoff §4.5 (values used to generate the test expectations;
  // P 30.973762 per project constraints). F, Na, K: IUPAC/CIAAW 2013 standard
  // atomic weights; Cl: CIAAW conventional atomic weight 35.453.
  const AVG = {
    C: 12.0107, H: 1.00794, N: 14.0067, O: 15.9994, S: 32.065, P: 30.973762,
    F: 18.998403163, Cl: 35.453, Na: 22.98976928, K: 39.0983,
  };

  // Names the average-mass table in output, as required by handoff §4.5.
  const AVG_SOURCE =
    "Standard atomic weights as tabulated in handoff §4.5 (C 12.0107, H 1.00794, N 14.0067, O 15.9994, S 32.065; IUPAC 2007-era values; P 30.973762)";

  // Proton mass for m/z, handoff §4.5.
  const PROTON = 1.00727646688;

  // Isotope abundances, handoff §4.5. Array index = nominal-mass offset from
  // the lightest isotope (S: 32,33,34,[35 absent],36 -> offsets 0,1,2,3,4).
  const ISOTOPES = {
    C: [0.9893, 0.0107],
    H: [0.999885, 0.000115],
    N: [0.99636, 0.00364],
    O: [0.99757, 0.00038, 0.00205],
    S: [0.9499, 0.0075, 0.0425, 0, 0.0001],
    // P is monoisotopic (31P = 100%); handoff §4.5 lists none, standard fact.
    P: [1],
    // F, Na monoisotopic; Cl (35, 37) and K (39, 40, 41) representative
    // isotopic compositions, NIST "Atomic Weights and Isotopic Compositions".
    F: [1],
    Na: [1],
    Cl: [0.7576, 0, 0.2424],
    K: [0.932581, 0.000117, 0.067302],
  };

  const api = { MONO, AVG, AVG_SOURCE, PROTON, ISOTOPES, ISOTOPE_MONO };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideElements = api;
})(typeof window !== "undefined" ? window : globalThis);
