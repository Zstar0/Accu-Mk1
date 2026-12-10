// Project file (.peptide.json) save/load. No DOM, no fetch.
// Works as a <script> (sets window.PeptideProject) and as require() in node.
// Only the molblock and user-editable state are stored; chips and bridges are
// recomputed by perception when the file is reopened.
(function (root) {
  const FORMAT = "peptide-draw";
  const VERSION = 2;
  const SOURCE_KINDS = ["sequence", "smiles", "inchi", "library"];
  const ONE_LETTER_MODES = ["X", "refuse"];

  const annotate = () =>
    typeof module !== "undefined" && module.exports ? require("./annotate.js") : root.PeptideAnnotate;

  class ProjectError extends Error {
    constructor(message) {
      super(message);
      this.name = "ProjectError";
    }
  }

  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const invalid = () => new ProjectError("This isn't a valid project file.");
  const badField = (name) =>
    new ProjectError("The project file has a problem with \"" + name + "\".");

  function serializeProject(state) {
    const pg = state.page;
    const out = {
      format: FORMAT,
      version: VERSION,
      savedAt: new Date().toISOString(),
      page: {
        structures: pg.structures.map((s) => ({
          id: s.id, molblock: s.molblock, chipLabels: s.chipLabels,
          source: s.source, name: s.name,
        })),
        annotations: pg.annotations,
        active: pg.active,
      },
      settings: state.settings,
    };
    return JSON.stringify(out, null, 2);
  }

  // A source is null or { kind, text?, ref? }; returns the cleaned copy.
  function cleanSource(src, field, allowNull) {
    if (src === null && allowNull) return null;
    if (!isObj(src) || !SOURCE_KINDS.includes(src.kind)) throw badField(field);
    const source = { kind: src.kind };
    for (const k of ["text", "ref"]) {
      if (src[k] !== undefined) {
        if (src[k] !== null && typeof src[k] !== "string") throw badField(field);
        source[k] = src[k];
      }
    }
    return source;
  }

  function cleanChipLabels(raw, field) {
    if (!isObj(raw)) throw badField(field);
    const chipLabels = {};
    for (const k of Object.keys(raw)) {
      if (typeof raw[k] !== "string") throw badField(field);
      chipLabels[k] = raw[k];
    }
    return chipLabels;
  }

  function cleanSettings(s) {
    if (!isObj(s) || typeof s.showCIP !== "boolean" || !ONE_LETTER_MODES.includes(s.oneLetterMode)) {
      throw badField("settings");
    }
    return { showCIP: s.showCIP, oneLetterMode: s.oneLetterMode };
  }

  function parseV1(raw) {
    if (typeof raw.molblock !== "string" || raw.molblock === "") {
      throw new ProjectError("The project file is missing the structure (molblock).");
    }
    const source = cleanSource(raw.source, "source", false);
    const chipLabels = cleanChipLabels(raw.chipLabels, "chipLabels");
    if (!Array.isArray(raw.counterions)) throw badField("counterions");
    const settings = cleanSettings(raw.settings);
    return {
      page: {
        structures: [{ id: "s1", molblock: raw.molblock, chipLabels, source, name: null }],
        annotations: [],
        active: "s1",
        nextId: 2,
      },
      settings,
    };
  }

  const idNum = (id) => {
    const m = /^[a-z]+([0-9]+)$/.exec(id);
    return m ? Number(m[1]) : 0;
  };

  function parseV2(raw) {
    const pg = raw.page;
    if (!isObj(pg)) throw badField("page");
    if (!Array.isArray(pg.structures)) throw badField("structures");
    const ids = new Set();
    const structures = pg.structures.map((s) => {
      if (!isObj(s) || typeof s.id !== "string" || s.id === "" || ids.has(s.id) ||
          typeof s.molblock !== "string" || s.molblock === "" ||
          (s.name !== null && typeof s.name !== "string")) {
        throw badField("structures");
      }
      ids.add(s.id);
      return {
        id: s.id,
        molblock: s.molblock,
        chipLabels: cleanChipLabels(s.chipLabels, "structures"),
        source: cleanSource(s.source === undefined ? null : s.source, "structures", true),
        name: s.name,
      };
    });
    if (!Array.isArray(pg.annotations)) throw badField("annotations");
    const annIds = new Set();
    const annotations = pg.annotations.map((a) => {
      if (!isObj(a) || typeof a.id !== "string" || a.id === "" || annIds.has(a.id) ||
          !annotate().validAnnotation(a)) {
        throw badField("annotations");
      }
      annIds.add(a.id);
      return JSON.parse(JSON.stringify(a));
    });
    const active = pg.active === undefined ? null : pg.active;
    if (active !== null && !ids.has(active)) throw badField("page");
    let nextId = 1;
    for (const id of [...ids, ...annIds]) nextId = Math.max(nextId, idNum(id) + 1);
    return {
      page: { structures, annotations, active, nextId },
      settings: cleanSettings(raw.settings),
    };
  }

  function parseProject(text) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      throw invalid();
    }
    if (!isObj(raw) || raw.format !== FORMAT) throw invalid();
    if (typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) {
      throw invalid();
    }
    if (raw.version > VERSION) {
      throw new ProjectError(
        "This file was saved by a newer version of the tool. Update the tool to open it.");
    }
    return raw.version === 1 ? parseV1(raw) : parseV2(raw);
  }

  const api = { FORMAT, VERSION, ProjectError, serializeProject, parseProject, cleanSource, cleanChipLabels };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideProject = api;
})(typeof window !== "undefined" ? window : globalThis);
