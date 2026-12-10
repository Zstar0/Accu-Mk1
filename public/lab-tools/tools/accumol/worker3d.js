// Web Worker for the 3D view: one OpenChemLib conformer (lib/conformer.js) of
// the drawn 2D molfile. It is a worker of its own, not an op of worker.js, so
// a long conformer (eloralintide: tens of seconds) never holds up 2D builds
// and edits; the page terminates it when a newer 3D request makes the running
// one stale (the generator cannot be interrupted).
//
// OpenChemLib ships only as an ES module, so it comes in by dynamic import()
// (vendor/openchemlib.js, resolved next to this file); its static resources
// come from vendor/openchemlib-resources.js (no fetch). Messages carry plain
// data only.
//
// page -> worker:  { type: "conformer3d", id, molblock }
// worker -> page:  { type: "conformer3d", id, molblock3d, ms }
//                | { type: "conformer3d", id, error: { name, message } }
importScripts("lib/molgraph.js", "lib/conformer.js", "vendor/openchemlib-resources.js");

let ocl = null;
// The OpenChemLib module with its resources registered (loaded once).
function loadOCL() {
  if (!ocl) {
    // Test seam: node tests set self.importOCL to load openchemlib from node_modules; the browser uses the vendored copy.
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

const errorData = (e) => ({
  name: (e && e.name) || "Error",
  message: (e && e.message) || String(e),
});

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type !== "conformer3d") return;
  try {
    const OCL = await loadOCL();
    const t0 = performance.now();
    const molblock3d = self.PeptideConformer.conformer3d(String(msg.molblock || ""), OCL);
    const ms = performance.now() - t0;
    console.info("[peptide-draw] conformer ms", Math.round(ms));
    self.postMessage({ type: "conformer3d", id: msg.id, molblock3d, ms });
  } catch (e) {
    self.postMessage({ type: "conformer3d", id: msg.id, error: errorData(e) });
  }
};
