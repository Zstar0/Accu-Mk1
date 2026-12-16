// Web Worker for predicted NMR: lib/nmrpredict.js on one structure view, off
// the main thread (eloralintide takes about 1.4 s, more with the first load of
// the HOSE tables). The page asks for one structure at a time and keeps the
// results (cache per structure and solvent), so a newer request simply
// replaces what the page wants next (latest wins).
//
// OpenChemLib comes in as in worker3d.js: dynamic import() of
// vendor/openchemlib.js with the resources from vendor/openchemlib-resources.js.
// The data tables (data/nmr/*.json) are fetched once, on the first request.
//
// page -> worker:  { type: "predict", id, view: { molblock, peptideAtoms, model, chips }, solvent: "H2O"|"D2O"|"CDCl3"|"DMSO-d6" }
// worker -> page:  { type: "predict", id, result, ms }
//                | { type: "predict", id, error: { name, message } }
// result = lib/nmrpredict.js predictShifts output (plain data).
importScripts("lib/nmrdata.js", "lib/hose.js", "lib/nmrpredict.js", "vendor/openchemlib-resources.js");

let ocl = null, tables = null;
function loadOCL() {
  if (!ocl) {
    const load = self.importOCL ? self.importOCL() : import("./vendor/openchemlib.js");
    ocl = load.then((O) => {
      O.Resources.register(self.OCL_RESOURCES);
      self.OCL_RESOURCES = null;
      return O;
    });
    ocl.catch(() => { ocl = null; });
  }
  return ocl;
}

function loadTables() {
  if (!tables) {
    const get = (f) => fetch("data/nmr/" + f).then((r) => {
      if (!r.ok) throw new Error("Could not load data/nmr/" + f + " (" + r.status + ").");
      return r.json();
    });
    tables = Promise.all([get("potenci.json"), get("bmrb-sidechain.json"), get("atom-names.json"), get("hose-c13.json"), get("hose-h1.json"), get("exchangeable.json")])
      .then(([potenci, bmrb, atomNames, hoseC, hoseH, exchangeable]) => {
        const t = { potenci, bmrb, atomNames, hoseC, hoseH, exchangeable };
        self.PeptideNmrData.setTables(t);
        return t;
      });
    tables.catch(() => { tables = null; });
  }
  return tables;
}

const errorData = (e) => ({ name: (e && e.name) || "Error", message: (e && e.message) || String(e) });

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type !== "predict") return;
  try {
    const [O, T] = await Promise.all([loadOCL(), loadTables()]);
    const t0 = performance.now();
    const result = self.PeptideNmrPredict.predictShifts(O, msg.view, T, { solvent: msg.solvent });
    const ms = performance.now() - t0;
    console.info("[accumol] nmr prediction ms", Math.round(ms));
    self.postMessage({ type: "predict", id: msg.id, result, ms });
  } catch (e) {
    self.postMessage({ type: "predict", id: msg.id, error: errorData(e) });
  }
};
