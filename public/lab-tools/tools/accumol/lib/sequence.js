// Sequence text <-> PeptideModel. No DOM, no fetch. The Library (lib/library.js)
// is passed in. Works as a <script> (sets window.PeptideSequence) and as
// require() in node.
//
// PeptideModel = { nTerm: "H"|"Ac", cTerm: "OH"|"NH2",
//   residues: [{ code, d, mod: null|modId, custom: null|{label, formula} }],
//   bridges: [{ type, a, b }] }   positions 1-based from the N-terminus (IUPAC 3AA-13.4)
(function (root) {
  class SequenceError extends Error {
    constructor(message, token = null, position = null) {
      super(message);
      this.name = "SequenceError";
      this.token = token;
      this.position = position;
    }
  }

  // Rule 1: dash variants (hyphen, non-breaking hyphen, figure/en/em dash,
  // horizontal bar, minus) -> "-"; NBSP, tabs and line breaks -> space. ′ kept.
  function normalize(text) {
    return String(text == null ? "" : text)
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/[\u00a0\t\r\n\u2028\u2029]/g, " ");
  }

  // Index of the "(" matching the ")" at `end`, or -1.
  function matchingOpen(s, end) {
    let depth = 0;
    for (let i = end; i >= 0; i--) {
      if (s[i] === ")") depth++;
      else if (s[i] === "(" && --depth === 0) return i;
    }
    return -1;
  }

  const braceDepthAt = (s, idx) => {
    let d = 0;
    for (let i = 0; i < idx; i++) d += s[i] === "{" ? 1 : s[i] === "}" ? -1 : 0;
    return d;
  };

  // Split `s` on `sep` where not inside {} or ().
  function splitTop(s, sep) {
    const out = [];
    let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "{" || c === "(") depth++;
      else if (c === "}" || c === ")") depth--;
      else if (c === sep && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
    }
    out.push(s.slice(start));
    return out;
  }

  // Rule 2: trailing annotation after ";" or in a final "( ... )" preceded by
  // whitespace and outside braces. Returns { main, notes: [string] }.
  function splitAnnotation(s) {
    const parts = splitTop(s, ";");
    let main = parts[0];
    const notes = parts.slice(1);
    // Several trailing groups "(Cys1-Cys5, disulfide) (Cys3-Cys7, disulfide)"
    // read like the ";" form.
    for (let t = main.trimEnd(); t.endsWith(")"); t = main.trimEnd()) {
      const open = matchingOpen(t, t.length - 1);
      if (!(open > 0 && /\s/.test(t[open - 1]) && braceDepthAt(t, open) === 0)) break;
      notes.unshift(...t.slice(open + 1, -1).split(";"));
      main = t.slice(0, open);
    }
    return { main, notes: notes.map((n) => n.trim()).filter(Boolean) };
  }

  // One bridge from free text. Type = the library bridge whose type or alias
  // appears in the text ("methylene" -> thioacetal via bridges.json aliases).
  function parseBridge(note, residues, lib) {
    const lower = note.toLowerCase();
    const types = new Set();
    for (const b of lib.bridges) {
      if ([b.type, ...b.aliases].some((n) => lower.includes(n.toLowerCase()))) types.add(b.type);
    }
    if (types.size !== 1) {
      throw new SequenceError(types.size ? `Bridge type is ambiguous in "${note}"` : `Unknown bridge type in "${note}"`, note, null);
    }
    const type = [...types][0];

    let a, b, nameA = null, nameB = null;
    const structured = /residues\s*=\s*(\d+)\s*,\s*(\d+)/i.exec(note);
    const pair = /([A-Za-z\u03b1\u03b3]+)?(\d+)\s*-\s*([A-Za-z\u03b1\u03b3]+)?(\d+)/.exec(note);
    if (structured) { a = +structured[1]; b = +structured[2]; }
    else if (pair) { nameA = pair[1] || null; a = +pair[2]; nameB = pair[3] || null; b = +pair[4]; }
    else throw new SequenceError(`Bridge "${note}" needs two residue positions, e.g. Cys2-Cys7`, note, null);

    const entry = lib.bridge(type);
    for (const [pos, name] of [[a, nameA], [b, nameB]]) {
      const tok = (name || "") + pos;
      if (pos < 1 || pos > residues.length) {
        throw new SequenceError(`Bridge position ${pos} is outside the sequence (1-${residues.length})`, tok, pos);
      }
      const code = residues[pos - 1].code;
      if (name) {
        const named = lib.residue(name);
        if (!named || named.code !== code) {
          throw new SequenceError(`Bridge names ${tok} but residue ${pos} is ${code}`, tok, pos);
        }
      }
      // Bridge side strings replace the Cys template's "S{sc}" (bridges.json note).
      const r = lib.residue(code);
      if (!r || !r.smiles.L.includes("S{sc}")) {
        throw new SequenceError(`A ${entry.label} needs Cys at position ${pos}, found ${code}`, tok, pos);
      }
    }
    if (a === b) throw new SequenceError(`Bridge joins residue ${a} to itself`, String(a), a);
    return { type, a, b };
  }

  // "{...}" contents or a bare named segment: [D-|L-]name or name(mod).
  // Returns a residue or null if the name is unknown; throws for a bad mod.
  function resolveNamed(text, lib, pos) {
    let t = text, d = false;
    if (/^[DL]-/.test(t)) { d = t[0] === "D"; t = t.slice(2); }
    const r = lib.residue(t);
    if (r) return { code: r.code, d: noD(r, d, t, pos), mod: null, custom: null };
    const m = /^([^()]+)\((.+)\)$/.exec(t);
    if (!m) return null;
    const base = lib.residue(m[1]);
    if (!base) return null;
    const mod = lib.mod(m[2]);
    if (!mod) throw new SequenceError(`Unknown modification "${m[2]}" on ${base.code} at position ${pos}`, m[2], pos);
    if (!mod.attachTo.includes(base.code)) {
      throw new SequenceError(`${mod.label} cannot attach to ${base.code} (position ${pos})`, text, pos);
    }
    return { code: base.code, d: noD(base, d, t, pos), mod: mod.id, custom: null };
  }

  // An achiral residue (lCip null, e.g. Gly) has no D form.
  function noD(entry, d, token, pos) {
    if (d && entry.lCip === null) {
      throw new SequenceError(`${entry.code} has no D form (position ${pos})`, token, pos);
    }
    return d;
  }

  const isRun = (s, lib) => /^[A-Z]+$/.test(s) && [...s].every((c) => lib.byOne(c));
  const runResidues = (s, lib) => [...s].map((c) => ({ code: lib.byOne(c).code, d: false, mod: null, custom: null }));
  // Rule 5: exactly three letters matching a three-letter code, any case (3AA-14.1).
  const threeLetter = (s, lib) => {
    if (!/^[A-Za-z]{3}$/.test(s)) return null;
    const r = lib.residue(s);
    return r && r.code.toLowerCase() === s.toLowerCase() ? r : null;
  };

  function parseResidues(body, lib) {
    // Rule 4: no hyphen and every character a one-letter code (spaces already removed).
    if (!body.includes("-") && isRun(body, lib)) return runResidues(body, lib);

    const segs = splitTop(body, "-");
    const out = [];
    let pendingD = null;
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const pos = out.length + 1;
      if (seg === "") throw new SequenceError(`Empty residue at position ${pos} (two hyphens in a row?)`, "", pos);
      const brace = /^\{(.*)\}$/.exec(seg);

      // "D-Cys" / "L-Cys" split into "D" + "Cys": a lone D or L before a named
      // residue is a configuration prefix (3AA-14.5), otherwise it is Asp/Leu.
      if ((seg === "D" || seg === "L") && pendingD === null && i + 1 < segs.length) {
        const next = segs[i + 1];
        if (/^\{.*\}$/.test(next) || threeLetter(next, lib) || (!isRun(next, lib) && resolveNamed(next, lib, pos))) {
          pendingD = seg === "D";
          continue;
        }
      }

      let got = null;
      if (brace) {
        const r = resolveNamed(brace[1], lib, pos);
        if (!r) throw new SequenceError(`Unknown residue "${brace[1]}" at position ${pos}`, brace[1], pos);
        got = [r];
      } else {
        const three = threeLetter(seg, lib);
        if (three) got = [{ code: three.code, d: false, mod: null, custom: null }];
        else if (isRun(seg, lib)) got = runResidues(seg, lib);
        else {
          const r = resolveNamed(seg, lib, pos);
          if (!r) throw new SequenceError(`Unknown residue "${seg}" at position ${pos}`, seg, pos);
          got = [r];
        }
      }
      if (pendingD !== null) {
        if (got.length !== 1) throw new SequenceError(`D-/L- prefix must be followed by one residue (position ${pos})`, seg, pos);
        const e = got[0].custom ? null : lib.residue(got[0].code);
        const tok = seg.replace(/^\{|\}$/g, "");
        got[0].d = e ? noD(e, pendingD || got[0].d, tok, pos) : pendingD || got[0].d;
        pendingD = null;
      }
      out.push(...got);
    }
    return out;
  }

  function parseSequence(text, lib) {
    let s = normalize(text);
    if (!s.trim()) throw new SequenceError("Nothing to parse", "", null);
    const { main, notes } = splitAnnotation(s);

    // IUPAC 3AA-19.1 line break: hyphen at end of one line and start of the next.
    let body = main.replace(/-\s+-/g, "-").replace(/\s+/g, "");
    // Rule 3: termini (3AA-17.1, 3AA-17.6).
    let nTerm = "H", cTerm = "OH";
    if (body.startsWith("H-")) body = body.slice(2);
    else if (body.startsWith("Ac-")) { nTerm = "Ac"; body = body.slice(3); }
    const ct = /-(OH|NH2)$/i.exec(body);
    if (ct) { cTerm = ct[1].toUpperCase() === "OH" ? "OH" : "NH2"; body = body.slice(0, ct.index); }
    if (!body) throw new SequenceError("Nothing to parse", "", null);

    const residues = parseResidues(body, lib);
    const bridges = notes.map((n) => parseBridge(n, residues, lib));
    return { nTerm, cTerm, residues, bridges };
  }

  const residueText = (r, lib) => r.custom ? r.custom.label
    : (r.d ? "D-" : "") + r.code + (r.mod ? "(" + lib.mod(r.mod).label + ")" : "");

  // IUPAC three-letter form; bridges as a trailing annotation, never Cys-Cys
  // (handoff §2, 3AA-17.2), e.g. "... (Cys4–Cys7, S,S′-methylene thioacetal bridge)".
  function formatThreeLetter(model, lib) {
    const seq = (model.nTerm === "Ac" ? "Ac-" : "H-")
      + model.residues.map((r) => residueText(r, lib)).join("-")
      + (model.cTerm === "NH2" ? "-NH2" : "-OH");
    if (!model.bridges.length) return seq;
    const name = (p) => { const r = model.residues[p - 1]; return (r.custom ? r.custom.label : r.code) + p; };
    const notes = model.bridges.map((b) => `${name(b.a)}\u2013${name(b.b)}, ${lib.bridge(b.type).label}`);
    return seq + " (" + notes.join("; ") + ")";
  }

  // One-letter form (3AA-21). Residues without a plain one-letter code (non-
  // standard, D-, modified or custom) become X plus a legend entry, or throw
  // when nonStandard is "refuse" (handoff §4.1). Termini and bridges are not
  // part of the text.
  function formatOneLetter(model, lib, opts = {}) {
    const mode = opts.nonStandard || "X";
    if (mode !== "X" && mode !== "refuse") throw new Error(`nonStandard must be "X" or "refuse"`);
    let text = "";
    const legend = [];
    model.residues.forEach((r, i) => {
      const pos = i + 1;
      const entry = r.custom ? null : lib.residue(r.code);
      if (entry && entry.one && !r.d && !r.mod) { text += entry.one; return; }
      const code = residueText(r, lib);
      if (mode === "refuse") throw new SequenceError(`${code} at position ${pos} has no one-letter code`, code, pos);
      let name = r.custom ? r.custom.label : entry.name;
      if (r.d) name = "D-" + name;
      if (r.mod) name += " (" + lib.mod(r.mod).label + ")";
      text += "X";
      legend.push({ pos, code, name });
    });
    return { text, legend };
  }

  const api = { parseSequence, formatThreeLetter, formatOneLetter, SequenceError };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PeptideSequence = api;
})(typeof window !== "undefined" ? window : globalThis);
