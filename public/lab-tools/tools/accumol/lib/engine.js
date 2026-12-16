// Thin wrapper around RDKit.js (the only file in this tool that talks to RDKit).
// No DOM. Works as require() in node and as a <script> global in the browser
// (browser: load vendor/RDKit_minimal.js first, then this file, then call loadEngine()).

const INCHI_MSG = "InChI input isn't supported by the engine; paste SMILES instead";

// Thrown by mol() for input the engine knows it cannot read (currently InChI).
class EngineError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "EngineError";
    this.code = code;
  }
}

function makeEngine(R) {
  const parse = (text) => {
    try {
      const m = R.get_mol(text);
      if (m && !m.is_valid()) { m.delete(); return null; }
      return m || null;
    } catch (e) {
      return null;
    }
  };

  // Probe once at load so callers can branch on what the engine supports.
  const probeInchi = () => {
    const m = parse("CCO");
    const inchi = m.get_inchi();
    m.delete();
    const back = parse(inchi);
    if (back) back.delete();
    return back !== null;
  };
  const probeAlign = () => {
    const t = parse("CCO"), q = parse("CCOC");
    t.set_new_coords(); q.set_new_coords();
    let ok = false;
    try { ok = !!q.generate_aligned_coords(t, JSON.stringify({})); } catch (e) { ok = false; }
    t.delete(); q.delete();
    return ok;
  };
  const capabilities = { inchiInput: probeInchi(), alignedCoords: probeAlign() };

  return {
    capabilities,
    EngineError,

    // SMILES or molfile -> Mol, or null if invalid. InChI throws EngineError
    // (code "INCHI_UNSUPPORTED") when the engine cannot read it.
    mol(text) {
      const s = String(text == null ? "" : text);
      if (/^\s*InChI=/.test(s) && !capabilities.inchiInput) {
        throw new EngineError("INCHI_UNSUPPORTED", INCHI_MSG);
      }
      if (!s.trim()) return null;
      return parse(s.trim() === s || s.includes("\n") ? s : s.trim());
    },
    // opts.stereo === false drops stereo marks (RDKit SmilesWriteParams
    // doIsomericSmiles); default keeps them.
    canonicalSmiles: (m, opts) => (opts && opts.stereo === false
      ? m.get_smiles(JSON.stringify({ doIsomericSmiles: false }))
      : m.get_smiles()),
    // Atom-index lists, one per match, in query atom order. All mappings
    // (uniquify off), so symmetric alternatives are kept for the caller to filter.
    substructMatches(m, q) {
      const r = JSON.parse(m.get_substruct_matches(q, JSON.stringify({ uniquify: false, maxMatches: 10000 })));
      return Array.isArray(r) ? r.map((x) => x.atoms) : [];
    },
    molblock: (m) => m.get_molblock(),
    inchi: (m) => m.get_inchi(),
    inchiKey: (m) => R.get_inchikey_for_inchi(m.get_inchi()),
    json: (m) => JSON.parse(m.get_json()),

    // atom index -> "R" | "S". Primary source: commonchem JSON extension
    // (cipCodes); fallback: get_stereo_tags() ("(R)" / "(S)").
    cip(m) {
      const out = new Map();
      const ext = (JSON.parse(m.get_json()).molecules[0].extensions || [])
        .find((e) => Array.isArray(e.cipCodes));
      if (ext) {
        for (const [i, c] of ext.cipCodes) if (c === "R" || c === "S") out.set(i, c);
      }
      if (out.size === 0) {
        const tags = JSON.parse(m.get_stereo_tags()).CIP_atoms || [];
        for (const [i, c] of tags) {
          const code = String(c).replace(/[()]/g, "");
          if (code === "R" || code === "S") out.set(i, code);
        }
      }
      return out;
    },

    // atom index -> atom-map number (only mapped atoms). The commonchem JSON
    // omits maps, so read them from the molblock: V2000 atom line columns
    // 61-63 ("aamap", CTfile spec), or "MAP=n" on V3000 atom lines.
    atomMaps(m) {
      const out = new Map();
      const lines = m.get_molblock().split("\n");
      const counts = lines[3] || "";
      if (/V3000/.test(counts)) {
        let i = -1, inAtoms = false;
        for (const l of lines) {
          if (/M {2}V30 BEGIN ATOM/.test(l)) { inAtoms = true; continue; }
          if (/M {2}V30 END ATOM/.test(l)) break;
          if (!inAtoms) continue;
          i++;
          const mm = /\bMAP=(\d+)/.exec(l);
          if (mm && +mm[1] > 0) out.set(i, +mm[1]);
        }
      } else {
        const nAtoms = parseInt(counts.slice(0, 3), 10);
        for (let i = 0; i < nAtoms; i++) {
          const map = parseInt((lines[4 + i] || "").slice(60, 63), 10);
          if (map > 0) out.set(i, map);
        }
      }
      return out;
    },

    setCoords2D: (m) => { m.set_new_coords(); },

    // Rewrites mol's 2D coords to follow the template's drawing. False if the
    // template is not a substructure of mol.
    alignTo(m, templateMolblock) {
      const t = parse(templateMolblock);
      if (!t) return false;
      try {
        const r = m.generate_aligned_coords(t, JSON.stringify({}));
        return !!r && r !== "{}" && JSON.parse(r).atoms.length > 0;
      } catch (e) {
        return false;
      } finally {
        t.delete();
      }
    },

    // drawOptions: RDKit MolDrawOptions keys plus width/height,
    // e.g. {width:400,height:300,kekulize:false}.
    svg(m, drawOptions) {
      return m.get_svg_with_highlights(JSON.stringify(Object.assign({ width: 400, height: 300 }, drawOptions)));
    },
    free: (m) => { if (m) m.delete(); },
  };
}

// node: require the vendored build; browser: global initRDKitModule + wasm next to the vendor script.
async function loadEngine() {
  let init, opts = {};
  if (typeof module !== "undefined" && typeof require === "function") {
    const path = require("node:path");
    init = require("../vendor/RDKit_minimal.js");
    const dir = path.join(__dirname, "..", "vendor");
    opts.locateFile = (f) => path.join(dir, f);
  } else {
    init = globalThis.initRDKitModule;
    opts.locateFile = (f) => "vendor/" + f;
  }
  return makeEngine(await init(opts));
}

if (typeof module !== "undefined") module.exports = { loadEngine, EngineError };
