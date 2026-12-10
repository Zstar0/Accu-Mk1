// Web Worker: runs the page pipeline (lib/view.js: parse, build, perceive,
// layout, masses, hand edits) off the main thread, so a long layout
// (eloralintide) does not freeze the page. It has its own RDKit engine.
// Messages carry plain data only.
//
// page -> worker:
//   { type: "init", data: { residues, modifications, bridges, counterions } }
//   { type: "build", id, op, chipLabels, xcheck }
//       op = { kind: "text", text }              typed or pasted input, .mol/.sdf file (new layout)
//          | { kind: "molblock", molblock }      undo/redo, reopened project (coords kept)
//          | { kind: "edit", molblock, edit }    lib/edit.js op, then perceive (coords kept)
//          | { kind: "swap", model, pos, code }  residue swap: model-level rebuild (new layout)
//       chipLabels: { pos: name } for custom chips; xcheck: SMILES to cross-check, or null
//   { type: "cross", id, seq, smiles }
//   { type: "views", id, items: [{ key, molblock, chipLabels }] }
//       one molblockView + applyChipLabels per item (coords kept, no layout)
//   { type: "classify", id, pieces: [molblock] }
// worker -> page:
//   { type: "ready" } | { type: "init-error", error }
//   { type: "build", id, view } | { type: "build", id, error }  (+ cross when asked)
//   { type: "cross", id, cross }
//   { type: "views", id, results: { [key]: { view } | { error } } }  (a failing item does not fail the rest)
//   { type: "classify", id, ions: [bool] }  true when the piece's non-stereo canonical
//       SMILES is a known counterion (lib.counterionBySmiles); unreadable piece = false
// error = { name, code, message, token, position }; cross = { same, positions,
// notes, keyA, keyB } or { error: message }.
importScripts(
  "lib/elements.js", "lib/formula.js", "lib/library.js", "lib/sequence.js", "lib/build.js",
  "lib/molgraph.js", "lib/perceive.js", "lib/degradants.js", "lib/layout.js", "lib/edit.js",
  "vendor/RDKit_minimal.js", "lib/engine.js", "lib/view.js"
);

const V = self.PeptideView;
let ctx = null;
let ready = null;

function cross(seq, smiles) {
  if (V.classifyInput(seq) !== "sequence-first") {
    return { error: "Cross-check compares a typed sequence in the main box with this SMILES." };
  }
  try {
    return V.crossCheck(seq, smiles, ctx);
  } catch (e) {
    return { error: V.serializeError(e).message };
  }
}

function runOp(op) {
  if (!op || typeof op !== "object") throw new Error("Unknown request.");
  switch (op.kind) {
    case "text": return V.computeView(op.text, ctx);
    case "molblock": return V.molblockView(op.molblock, ctx);
    case "edit": return V.editView(op.molblock, op.edit, ctx);
    case "swap": return V.swapView(op.model, op.pos, op.code, ctx);
    default: throw new Error("Unknown request.");
  }
}

// postMessage can itself throw (DataCloneError); the page must still get an
// answer for this request id, or its busy state would never clear.
function post(out) {
  try {
    self.postMessage(out);
  } catch (e) {
    self.postMessage({ type: out.type, id: out.id, error: V.serializeError(e) });
  }
}

function views(items) {
  const results = {};
  for (const it of Array.isArray(items) ? items : []) {
    try {
      const view = V.molblockView(it.molblock, ctx);
      V.applyChipLabels(view, it.chipLabels, ctx.lib);
      results[it.key] = { view };
    } catch (e) {
      results[it.key] = { error: V.serializeError(e) };
    }
  }
  return results;
}

function classify(pieces) {
  return (Array.isArray(pieces) ? pieces : []).map((mb) => {
    let m = null;
    try {
      m = ctx.engine.mol(mb);
      return !!(m && ctx.lib.counterionBySmiles(ctx.engine.canonicalSmiles(m, { stereo: false })));
    } catch (e) {
      return false;
    } finally {
      if (m) ctx.engine.free(m);
    }
  });
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type === "init") {
    ready = (async () => {
      const lib = self.PeptideLibrary.loadLibrary(msg.data);
      const engine = await loadEngine(); // vendor/RDKit_minimal.wasm, resolved next to this worker
      ctx = { engine, lib };
    })();
    try {
      await ready;
      self.postMessage({ type: "ready" });
    } catch (e) {
      ready = null;
      self.postMessage({ type: "init-error", error: V.serializeError(e) });
    }
    return;
  }
  if (!ready) return;
  await ready;
  if (msg.type === "build") {
    try {
      const view = runOp(msg.op);
      V.applyChipLabels(view, msg.chipLabels, ctx.lib);
      console.info("[peptide-draw] view ms", Math.round(view.ms), msg.op.kind);
      const out = { type: "build", id: msg.id, view };
      if (msg.xcheck && msg.op.kind === "text") out.cross = cross(msg.op.text, msg.xcheck);
      post(out);
    } catch (e) {
      post({ type: "build", id: msg.id, error: V.serializeError(e) });
    }
  } else if (msg.type === "cross") {
    post({ type: "cross", id: msg.id, cross: cross(msg.seq, msg.smiles) });
  } else if (msg.type === "views") {
    post({ type: "views", id: msg.id, results: views(msg.items) });
  } else if (msg.type === "classify") {
    post({ type: "classify", id: msg.id, ions: classify(msg.pieces) });
  }
};
