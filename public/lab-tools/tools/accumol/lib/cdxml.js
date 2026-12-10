// ChemDraw CDXML read/write. No DOM, no engine: plain text in, plain text out.
//
// readCdxml(text) -> molfile text (V2000/V3000 via lib/molgraph.js) of every
//   structure in the file. Expanded abbreviations (ChemDraw "nicknames" and
//   "fragments", e.g. Ph, Boc, Ala) are opened up to their atoms; wedge and
//   hash bonds keep their stereo. Text, arrows, shapes and residue labels are
//   ignored: the tool perceives residues from the structure itself.
//   Throws CdxmlError (name "CdxmlError") with a message for the page.
// readCdx(bytes) -> the same for binary ChemDraw (.cdx).
// readPage(text) / readCdxPage(bytes) -> { pieces, annotations, skipped }:
//   the whole page: each structure's pieces, captions, arrows and shapes
//   (lib/annotate.js models), and what was left out with the reason. Needs
//   lib/page.js and lib/annotate.js (looked up when called).
// writeCdxml(view, opts) -> CDXML text that ChemDraw opens as an editable
//   drawing: atoms at the drawn coordinates, wedges, residue labels next to
//   each residue's α-carbon, the bridge in its own colour, and a caption.
// writePage(page, viewsById, opts) -> CDXML text of a whole lib/page.js page
//   (structures at their positions, captions, arrows, shapes); readPage reads
//   it back. opts: { ids?, poster? }.
//
// CDXML reference: CambridgeSoft/Revvity "CDX/CDXML format" documentation
// (objects page > fragment > n/b; n attributes p, Element, NumHydrogens,
// Charge, Isotope, NodeType; b attributes B, E, Order, Display,
// BeginExternalNum, EndExternalNum; colour index 0 black, 1 white, colortable
// entries from 2; s face bits 1 bold, 2 italic, 32 subscript, 64 superscript,
// 96 formula).
// Works as a <script> (sets window.PeptideCdxml) and as require() in node.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const G = node ? require("./molgraph.js") : root.PeptideMolGraph;

  class CdxmlError extends Error {
    constructor(message) { super(message); this.name = "CdxmlError"; }
  }

  // ---- minimal XML ---------------------------------------------------------
  // Enough for CDXML: elements, attributes, text; declarations, DOCTYPE,
  // comments and CDATA skipped. Returns the root-level element list.
  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  function decode(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return ENT[e] !== undefined ? ENT[e] : m;
    });
  }
  function parseXml(text) {
    const src = String(text)
      .replace(/<\?[\s\S]*?\?>/g, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, t) => t.replace(/</g, "&lt;").replace(/>/g, "&gt;"))
      .replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, "");
    const top = { name: "#root", attrs: {}, children: [], text: "" };
    const stack = [top];
    const re = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g;
    let m;
    while ((m = re.exec(src))) {
      if (m[6]) throw new CdxmlError("This file is not valid CDXML (unexpected \"<\").");
      if (m[5] !== undefined) { stack[stack.length - 1].text += decode(m[5]); continue; }
      const [, close, name, attrText, self] = m;
      if (close) {
        const open = stack.pop();
        if (!open || open.name !== name || stack.length === 0) throw new CdxmlError(`This file is not valid CDXML (</${name}> does not match).`);
        continue;
      }
      const attrs = {};
      for (const a of attrText.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] !== undefined ? a[2] : a[3]);
      const el = { name, attrs, children: [], text: "" };
      stack[stack.length - 1].children.push(el);
      if (!self) stack.push(el);
    }
    if (stack.length !== 1) throw new CdxmlError("This file is not valid CDXML (an element is not closed).");
    return top;
  }
  const kids = (el, name) => el.children.filter((c) => c.name === name);
  function textOf(el) {
    let s = el.text || "";
    for (const c of el.children) s += textOf(c);
    return s.trim();
  }

  // ---- read ----------------------------------------------------------------
  const SYMBOLS = ("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr " +
    "Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir " +
    "Pt Au Hg Tl Pb Bi Po At Rn").split(" ");
  const ATOMIC = { };
  SYMBOLS.forEach((s, i) => { ATOMIC[s] = i + 1; });

  // Bond Order attribute -> molfile bond order (null: not a covalent bond, skipped).
  function bondOrder(o) {
    const v = String(o == null ? "1" : o).trim();
    if (v === "1" || v === "") return 1;
    if (v === "2") return 2;
    if (v === "3") return 3;
    if (v === "1.5") return 4; // aromatic
    if (v === "dative") return 1;
    if (v === "hydrogen" || v === "ionic" || v === "0.5") return null;
    throw new CdxmlError(`This drawing has a bond of order "${v}", which the tool cannot read. Redraw it as a single, double or triple bond.`);
  }
  // Display attribute -> [molfile stereo flag, swap ends?].
  const DISPLAY = {
    WedgeBegin: [1, false], WedgeEnd: [1, true],
    WedgedHashBegin: [6, false], WedgedHashEnd: [6, true],
    Wavy: [4, false],
  };
  const UNSUPPORTED_NODES = new Set(["AnonymousAlternativeGroup", "NamedAlternativeGroup",
    "ElementList", "ElementListNickname", "MultiAttachment", "VariableAttachment", "LinkNode"]);

  function readCdxml(text) {
    const doc = parseXml(text);
    const cdxml = doc.children.find((c) => c.name === "CDXML");
    if (!cdxml) throw new CdxmlError("This is not a ChemDraw CDXML file (no <CDXML> element).");
    return readTree(cdxml);
  }

  // ---- binary CDX ------------------------------------------------------------
  // CDX (ChemDraw's default .cdx) holds the same objects as CDXML in a tagged
  // binary form (CambridgeSoft "CDX File Format" spec): a 22-byte header
  // ("VjCD0100", byte-order mark, 10 reserved bytes), then objects. A tag
  // (UINT16, little-endian) with the high bit set opens an object and is
  // followed by its UINT32 id; tag 0 closes the current object; any other tag
  // is a property: UINT16 length (0xFFFF: a UINT32 length follows), then data.
  // readCdx turns the objects the reader needs into the same element tree as
  // parseXml, so both formats share readTree.
  // Object tags -> CDXML element names (CDX spec object list).
  const CDX_OBJ = { 0x8000: "CDXML", 0x8001: "page", 0x8002: "group", 0x8003: "fragment", 0x8004: "n", 0x8005: "b", 0x8006: "t",
    0x8007: "graphic", 0x8008: "curve", 0x8009: "embeddedobject", 0x800a: "altgroup", 0x800b: "templategrid",
    0x800c: "regnum", 0x800d: "scheme", 0x800e: "step", 0x800f: "objectdefinition", 0x8010: "spectrum",
    0x8011: "objecttag", 0x8013: "sequence", 0x8014: "crossreference", 0x8015: "splitter", 0x8016: "table",
    0x8017: "bracketedgroup", 0x8018: "bracketattachment", 0x8019: "crossingbond", 0x801a: "border",
    0x801b: "geometry", 0x801c: "constraint", 0x801d: "tlcplate", 0x801e: "tlclane", 0x801f: "tlcspot",
    0x8020: "chemicalproperty", 0x8021: "arrow", 0x8022: "stoichiometrygrid", 0x8023: "sgcomponent",
    0x8024: "sgdatum", 0x8025: "bioshape", 0x8026: "plasmidmap", 0x8027: "plasmidmarker", 0x8028: "plasmidregion" };
  const CDX_NODE_TYPE = ["Unspecified", "Element", "ElementList", "ElementListNickname", "Nickname", "Fragment", "Formula",
    "GenericNickname", "AnonymousAlternativeGroup", "NamedAlternativeGroup", "MultiAttachment", "VariableAttachment",
    "ExternalConnectionPoint", "LinkNode"];
  const CDX_DISPLAY = ["Solid", "Dash", "Hash", "WedgedHashBegin", "WedgedHashEnd", "Bold", "WedgeBegin", "WedgeEnd", "Wavy",
    "HollowWedgeBegin", "HollowWedgeEnd", "WavyWedgeBegin", "WavyWedgeEnd", "Dot", "DashDot"];
  // Bond_Order is a bit set; the bond's own order is its one bit.
  const CDX_ORDER = { 0x0001: "1", 0x0002: "2", 0x0004: "3", 0x0040: "0.5", 0x0080: "1.5", 0x1000: "dative", 0x2000: "ionic", 0x4000: "hydrogen" };
  const CDX_PROP = {
    POSITION: 0x0200, NODE_TYPE: 0x0400, ELEMENT: 0x0402, ISOTOPE: 0x0420, CHARGE: 0x0421, NUM_H: 0x042b,
    ORDER: 0x0600, DISPLAY: 0x0601, BEGIN: 0x0604, END: 0x0605, TEXT: 0x0700,
    SUPERSEDED_BY: 0x0013, BBOX: 0x0204, HEAD3D: 0x0207, TAIL3D: 0x0208, CENTER3D: 0x020d, MAJOR3D: 0x020e, MINOR3D: 0x020f,
    COLOR_TABLE: 0x0300, JUSTIFICATION: 0x0701,
    GRAPHIC_TYPE: 0x0a00, ARROW_TYPE: 0x0a02, RECT_TYPE: 0x0a03, BRACKET_TYPE: 0x0a06, ANGULAR_SIZE: 0x0a21,
    ARROWHEAD_TYPE: 0x0a2f, SHAFT_SPACING: 0x0a33, ARROWHEAD_HEAD: 0x0a35, ARROWHEAD_TAIL: 0x0a36, NOGO: 0x0a3b,
  };
  // Enumerated arrow/graphic properties -> their CDXML attribute values.
  const CDX_ENUM = {
    [CDX_PROP.GRAPHIC_TYPE]: ["GraphicType", ["Undefined", "Line", "Arc", "Rectangle", "Oval", "Orbital", "Bracket", "Symbol"]],
    [CDX_PROP.BRACKET_TYPE]: ["BracketType", ["RoundPair", "SquarePair", "CurlyPair", "Square", "Curly", "Round"]],
    [CDX_PROP.ARROWHEAD_TYPE]: ["ArrowheadType", ["Unspecified", "Solid", "Hollow", "Angle"]],
    [CDX_PROP.ARROWHEAD_HEAD]: ["ArrowheadHead", ["Unspecified", "None", "Full", "HalfLeft", "HalfRight"]],
    [CDX_PROP.ARROWHEAD_TAIL]: ["ArrowheadTail", ["Unspecified", "None", "Full", "HalfLeft", "HalfRight"]],
    [CDX_PROP.NOGO]: ["NoGo", ["Unspecified", "None", "Cross", "Hash"]],
  };
  // Bit-set properties -> space-separated CDXML names (no bits: the zero name).
  const CDX_BITS = {
    [CDX_PROP.ARROW_TYPE]: ["ArrowType", "NoHead", ["HalfHead", "FullHead", "Resonance", "Equilibrium", "Hollow", "RetroSynthetic", "NoGo", "Dipole"]],
    [CDX_PROP.RECT_TYPE]: ["RectangleType", "Plain", ["RoundEdge", "Shadow", "Shaded", "Filled", "Dashed", "Bold"]],
  };
  const CDX_POINT3D = { [CDX_PROP.HEAD3D]: "Head3D", [CDX_PROP.TAIL3D]: "Tail3D", [CDX_PROP.CENTER3D]: "Center3D",
    [CDX_PROP.MAJOR3D]: "MajorAxisEnd3D", [CDX_PROP.MINOR3D]: "MinorAxisEnd3D" };
  const CDX_JUSTIFY = { [-1]: "Right", 0: "Left", 1: "Center", 2: "Full" };

  function readCdx(bytes) {
    return readTree(cdxTree(bytes));
  }

  // The CDX object stream as the element tree parseXml gives for CDXML (the
  // <CDXML> element). Texts also get `runs` ([{ text, attrs: {font, face,
  // size, color} }], size in points) for captions; their `text` stays whole.
  function cdxTree(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const head = String.fromCharCode(...u8.subarray(0, 8));
    if (head !== "VjCD0100") {
      throw new CdxmlError("This is not a ChemDraw .cdx file (its header is not \"VjCD0100\").");
    }
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const root = { name: "#root", attrs: {}, children: [], text: "" };
    const stack = [root];
    let o = 22; // header: "VjCD0100" (8), byte-order mark 04 03 02 01 (4), reserved (10)
    const bad = () => new CdxmlError("This .cdx file is damaged or uses a layout the tool cannot read.");
    while (o + 2 <= u8.length) {
      const tag = dv.getUint16(o, true); o += 2;
      if (tag === 0) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      if (tag & 0x8000) {
        if (o + 4 > u8.length) throw bad();
        const id = dv.getUint32(o, true); o += 4;
        const el = { name: CDX_OBJ[tag] || "obj" + tag.toString(16), attrs: { id: String(id) }, children: [], text: "" };
        stack[stack.length - 1].children.push(el);
        stack.push(el);
        continue;
      }
      if (o + 2 > u8.length) throw bad();
      let len = dv.getUint16(o, true); o += 2;
      if (len === 0xffff) { if (o + 4 > u8.length) throw bad(); len = dv.getUint32(o, true); o += 4; }
      if (o + len > u8.length) throw bad();
      const cur = stack[stack.length - 1];
      const at = o;
      o += len;
      const int = () => (len >= 4 ? dv.getInt32(at, true) : len >= 2 ? dv.getInt16(at, true) : len >= 1 ? dv.getInt8(at) : 0);
      const uint = () => (len >= 4 ? dv.getUint32(at, true) : len >= 2 ? dv.getUint16(at, true) : len >= 1 ? u8[at] : 0);
      if (cur.name === "n") {
        if (tag === CDX_PROP.POSITION && len >= 8) {
          // CDXPoint2D: y then x, INT32 each, in 1/65536 point
          const y = dv.getInt32(at, true) / 65536, x = dv.getInt32(at + 4, true) / 65536;
          cur.attrs.p = x + " " + y;
        } else if (tag === CDX_PROP.NODE_TYPE) cur.attrs.NodeType = CDX_NODE_TYPE[uint()] || "Unknown" + uint();
        else if (tag === CDX_PROP.ELEMENT) cur.attrs.Element = String(uint());
        else if (tag === CDX_PROP.ISOTOPE) cur.attrs.Isotope = String(int());
        else if (tag === CDX_PROP.CHARGE) cur.attrs.Charge = String(int());
        else if (tag === CDX_PROP.NUM_H) cur.attrs.NumHydrogens = String(uint());
      } else if (cur.name === "b") {
        if (tag === CDX_PROP.BEGIN) cur.attrs.B = String(uint());
        else if (tag === CDX_PROP.END) cur.attrs.E = String(uint());
        else if (tag === CDX_PROP.ORDER) {
          const v = uint();
          cur.attrs.Order = CDX_ORDER[v] || (v ? "bits 0x" + v.toString(16) : "1");
        } else if (tag === CDX_PROP.DISPLAY) cur.attrs.Display = CDX_DISPLAY[uint()] || "Solid";
      } else if (cur.name === "t") {
        if (tag === CDX_PROP.TEXT && len >= 2) {
          // CDXString: UINT16 style-run count, 10 bytes per run (UINT16 start,
          // font, face, size in 1/20 pt, colour), then the characters.
          const runs = dv.getUint16(at, true);
          const start = at + 2 + runs * 10;
          if (start <= at + len) {
            const chars = Array.from(u8.subarray(start, at + len), (c) => String.fromCharCode(c)).join("");
            cur.text += chars;
            cur.runs = [];
            for (let r = 0; r < runs; r++) {
              const q = at + 2 + r * 10, from = dv.getUint16(q, true);
              const to = r + 1 < runs ? dv.getUint16(q + 10, true) : chars.length;
              cur.runs.push({ text: chars.slice(from, to), attrs: { font: String(dv.getUint16(q + 2, true)),
                face: String(dv.getUint16(q + 4, true)), size: String(dv.getUint16(q + 6, true) / 20), color: String(dv.getUint16(q + 8, true)) } });
            }
          }
        } else if (tag === CDX_PROP.POSITION && len >= 8) {
          cur.attrs.p = dv.getInt32(at + 4, true) / 65536 + " " + dv.getInt32(at, true) / 65536;
        } else if (tag === CDX_PROP.BBOX && len >= 16) cur.attrs.BoundingBox = cdxRect(dv, at);
        else if (tag === CDX_PROP.JUSTIFICATION && len >= 1) cur.attrs.Justification = CDX_JUSTIFY[dv.getInt8(at)] || "Left";
      } else if (cur.name === "arrow" || cur.name === "graphic") {
        if (tag === CDX_PROP.BBOX && len >= 16) cur.attrs.BoundingBox = cdxRect(dv, at);
        else if (CDX_POINT3D[tag] && len >= 12) {
          // CDXPoint3D: x, y, z, INT32 each, in 1/65536 point
          cur.attrs[CDX_POINT3D[tag]] = [0, 4, 8].map((k) => dv.getInt32(at + k, true) / 65536).join(" ");
        } else if (CDX_ENUM[tag]) {
          const [name, values] = CDX_ENUM[tag];
          cur.attrs[name] = values[int()] || "Unknown" + int();
        } else if (CDX_BITS[tag]) {
          const [name, zero, bits] = CDX_BITS[tag], v = uint();
          cur.attrs[name] = bits.filter((_, k) => v & (1 << k)).join(" ") || zero;
        } else if (tag === CDX_PROP.SUPERSEDED_BY) cur.attrs.SupersededBy = String(uint());
        else if (tag === CDX_PROP.SHAFT_SPACING) cur.attrs.ArrowShaftSpacing = String(int());
        else if (tag === CDX_PROP.ANGULAR_SIZE) {
          // FLOAT64 degrees in current files; the 2-byte form is tenths of a degree.
          cur.attrs.AngularSize = String(len >= 8 ? dv.getFloat64(at, true) : int() / 10);
        }
      } else if (cur.name === "CDXML" && tag === CDX_PROP.COLOR_TABLE && len >= 2) {
        // UINT16 count, then UINT16 red, green, blue (0..65535) per colour.
        const n = Math.min(dv.getUint16(at, true), Math.floor((len - 2) / 6));
        const table = { name: "colortable", attrs: {}, children: [], text: "" };
        for (let k = 0; k < n; k++) {
          const c = (j) => String(dv.getUint16(at + 2 + k * 6 + j * 2, true) / 65535);
          table.children.push({ name: "color", attrs: { r: c(0), g: c(1), b: c(2) }, children: [], text: "" });
        }
        cur.children.push(table);
      }
    }
    // Every object must be closed; the document itself may lack its final end tag.
    if (stack.length > 2) throw bad();
    const doc = root.children.find((c) => c.name === "CDXML");
    if (!doc) throw new CdxmlError("This .cdx file has no ChemDraw document in it.");
    return doc;
  }
  // CDXRectangle (top, left, bottom, right; INT32 1/65536 pt) as a CDXML
  // BoundingBox ("left top right bottom"; for a line graphic, its two ends).
  function cdxRect(dv, at) {
    const v = [0, 4, 8, 12].map((k) => dv.getInt32(at + k, true) / 65536);
    return [v[1], v[0], v[3], v[2]].join(" ");
  }

  // Structures of a CDXML document element (or the same tree read from CDX):
  // every top-level fragment in one molblock.
  function readTree(cdxml) {
    // Top-level fragments: any <fragment> not inside an <n> (pages, groups).
    const frags = [];
    (function walk(el) {
      for (const c of el.children) {
        if (c.name === "fragment") frags.push(c);
        else if (c.name !== "n") walk(c);
      }
    })(cdxml);
    const atoms = [], bonds = [];
    for (const f of frags) {
      const part = readFragment(f), n = atoms.length;
      atoms.push(...part.atoms);
      bonds.push(...part.bonds.map((b) => Object.assign(b, { a: b.a + n, b: b.b + n })));
    }
    if (!atoms.length) throw new CdxmlError("No structure found in this ChemDraw file.");
    return toMolblock({ atoms, bonds }, scaleOf([{ atoms, bonds }]));
  }

  // ChemDraw points (y down) -> molfile units (y up): s makes the median bond
  // of all the parts 1.5 long.
  function scaleOf(parts) {
    const lens = [];
    for (const { atoms, bonds } of parts) {
      for (const b of bonds) lens.push(Math.hypot(atoms[b.a].x - atoms[b.b].x, atoms[b.a].y - atoms[b.b].y));
    }
    const ls = lens.filter((l) => l > 1e-6).sort((p, q) => p - q);
    return 1.5 / (ls.length ? ls[Math.floor(ls.length / 2)] : 14.4);
  }
  function toMolblock({ atoms, bonds }, s) {
    for (const a of atoms) { a.x *= s; a.y *= -s; a.z = 0; }
    return G.setChiralFlag(G.writeMolblock({ atoms, bonds }));
  }

  // One top-level fragment (expanded labels included) -> { atoms, bonds } in
  // ChemDraw points. Throws CdxmlError for what the tool cannot read.
  function readFragment(top) {
    const atoms = [];       // {el, x, y, charge, iso}
    const bonds = [];       // {a, b, order, stereo}
    const nodeAtom = new Map(); // node id -> atom index
    const nickname = new Map(); // node id -> [{num, atom}] attachment atoms of an expanded label
    const pending = [];     // bonds by node id, resolved after every node is known

    function point(n) {
      const p = n.attrs.p || n.attrs.xyz;
      if (!p) return [0, 0];
      const t = p.trim().split(/\s+/).map(Number);
      return [t[0] || 0, t[1] || 0];
    }

    // Adds a fragment's atoms and bonds; `at` (optional) moves the fragment so
    // its first attachment atom sits there (inner fragments of labels).
    function addFragment(frag, at) {
      const start = atoms.length; // atoms added from here on (nested labels included)
      const ext = [];   // ExternalConnectionPoint nodes
      for (const n of kids(frag, "n")) {
        const type = n.attrs.NodeType || "Element";
        const id = n.attrs.id;
        if (type === "ExternalConnectionPoint") { ext.push(n); continue; }
        // R groups (truncation points): ChemDraw generic labels ("R", "R1",
        // "Ala8…" drawn as a generic) and plain text labels R, R1, R′ … become
        // R atoms; the tool leaves them out of formulas and masses.
        if (type === "GenericNickname" || (type === "Unspecified" && n.attrs.Element === undefined &&
            !kids(n, "fragment").length && /^R[\d′'"*]*$/.test(textOf(n)))) {
          const [x, y] = point(n);
          nodeAtom.set(n.attrs.id, atoms.length);
          atoms.push({ el: "R", x, y, charge: 0 });
          continue;
        }
        if (UNSUPPORTED_NODES.has(type)) {
          const label = textOf(n) || type;
          throw new CdxmlError(`This drawing has a generic group or variable attachment ("${label}"). The tool needs a complete structure: replace it with real atoms, then save again.`);
        }
        if (type === "Fragment" || type === "Nickname" || type === "Unspecified" && kids(n, "fragment").length) {
          const inner = kids(n, "fragment")[0];
          if (!inner) {
            throw new CdxmlError(`ChemDraw label "${textOf(n) || "?"}" has no structure behind it. In ChemDraw, select it and use Structure → Expand Label (or redraw it as atoms), then save again.`);
          }
          nickname.set(id, addFragment(inner, point(n)));
          continue;
        }
        if (type !== "Element" && type !== "Unspecified") {
          throw new CdxmlError(`This drawing has a "${type}" node ("${textOf(n) || "?"}"), which the tool cannot read.`);
        }
        if (type === "Unspecified" && n.attrs.Element === undefined) {
          throw new CdxmlError(`ChemDraw label "${textOf(n) || "?"}" is text, not atoms. Use a recognised abbreviation or draw the atoms, then save again.`);
        }
        const z = n.attrs.Element === undefined ? 6 : parseInt(n.attrs.Element, 10);
        const el = SYMBOLS[z - 1];
        if (!el) throw new CdxmlError(`This drawing has an atom with element number ${n.attrs.Element}, which the tool cannot read.`);
        const [x, y] = point(n);
        const a = { el, x, y, charge: parseInt(n.attrs.Charge || "0", 10) || 0 };
        if (n.attrs.Isotope) a.iso = parseInt(n.attrs.Isotope, 10) || undefined;
        nodeAtom.set(id, atoms.length);
        atoms.push(a);
      }
      // Bonds of this fragment; bonds to its ExternalConnectionPoints mark
      // the attachment atoms instead.
      const extIds = new Set(ext.map((n) => n.attrs.id));
      const attach = [];
      for (const b of kids(frag, "b")) {
        const B = b.attrs.B, E = b.attrs.E;
        if (extIds.has(B) || extIds.has(E)) {
          const extId = extIds.has(B) ? B : E, other = extIds.has(B) ? E : B;
          const n = ext.find((x) => x.attrs.id === extId);
          attach.push({ num: parseInt(n.attrs.ExternalConnectionNum || "0", 10) || ext.indexOf(n) + 1, node: other });
          continue;
        }
        pending.push(b);
      }
      attach.sort((p, q) => p.num - q.num);
      if (at && attach.length) {
        // Move this fragment so its first attachment atom lands on the label.
        const first = nodeAtom.get(attach[0].node);
        if (first !== undefined) {
          const dx = at[0] - atoms[first].x, dy = at[1] - atoms[first].y;
          for (let i = start; i < atoms.length; i++) { atoms[i].x += dx; atoms[i].y += dy; }
        }
      }
      return attach;
    }

    addFragment(top, null);

    // Resolve a node id (an atom, or an expanded label with attachment `num`).
    const used = new Map();
    function resolve(id, num) {
      if (nodeAtom.has(id)) return nodeAtom.get(id);
      const att = nickname.get(id);
      if (!att) return undefined;
      let hit = num ? att.find((x) => x.num === num) : null;
      if (!hit) {
        const k = used.get(id) || 0;
        hit = att[Math.min(k, att.length - 1)];
        used.set(id, k + 1);
      }
      return hit ? resolve(hit.node) : undefined;
    }
    for (const b of pending) {
      const order = bondOrder(b.attrs.Order);
      if (order === null) continue;
      let a = resolve(b.attrs.B, parseInt(b.attrs.BeginExternalNum || "0", 10));
      let e = resolve(b.attrs.E, parseInt(b.attrs.EndExternalNum || "0", 10));
      if (a === undefined || e === undefined) continue; // bond to a removed or unknown node
      if (a === e) continue;
      const [stereo, swap] = DISPLAY[b.attrs.Display] || [0, false];
      if (swap) [a, e] = [e, a];
      bonds.push({ a, b: e, order, stereo: order === 1 ? stereo : 0 });
    }
    return { atoms, bonds };
  }

  // ---- whole page ------------------------------------------------------------
  // readPage(text) / readCdxPage(bytes) -> { pieces, annotations, skipped }:
  // every structure as its own pieces (lib/page.js pieces(), largest first,
  // ties in document order), captions, arrows and shapes as lib/annotate.js
  // annotations (no ids), and what could not be read as { what, why }. One
  // scale for the whole page: the median bond of every readable structure
  // becomes 1.5; everything else keeps its size relative to the structures.
  // page.js and annotate.js are looked up when called (browser globals
  // PeptidePage / PeptideAnnotate), never when this file loads.
  const pageLib = () => (node ? require("./page.js") : root.PeptidePage);
  const annotateLib = () => (node ? require("./annotate.js") : root.PeptideAnnotate);

  function readPage(text) {
    const doc = parseXml(text);
    const cdxml = doc.children.find((c) => c.name === "CDXML");
    if (!cdxml) throw new CdxmlError("This is not a ChemDraw CDXML file (no <CDXML> element).");
    return readPageTree(cdxml);
  }
  function readCdxPage(bytes) {
    return readPageTree(cdxTree(bytes));
  }

  // Not drawn: reaction scheme bookkeeping, object tags ("abs" stereo
  // labels), tables of colours and fonts, links between objects.
  const PAGE_IGNORE = new Set(["colortable", "fonttable", "scheme", "step", "objecttag", "chemicalproperty",
    "bracketedgroup", "bracketattachment", "crossingbond", "crossreference", "objectdefinition", "splitter", "annotation"]);
  const WHAT = { embeddedobject: "embedded object", tlcplate: "TLC plate", altgroup: "alternative group",
    templategrid: "template grid", regnum: "registry number", stoichiometrygrid: "stoichiometry grid",
    bioshape: "biology shape", plasmidmap: "plasmid map", rlogic: "R-logic" };
  const PLURAL = { spectrum: "spectra", geometry: "geometries" };
  const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
  const nums = (v) => (v == null ? [] : String(v).trim().split(/[\s,]+/).map(Number));
  const pt2 = (v) => { const t = nums(v); return t.length >= 2 && t.every(Number.isFinite) ? [t[0], t[1]] : null; };
  const rect4 = (v) => { const t = nums(v); return t.length >= 4 && t.every(Number.isFinite) ? t.slice(0, 4) : null; };
  const close = (p, q) => Math.abs(p[0] - q[0]) <= 0.5 && Math.abs(p[1] - q[1]) <= 0.5;

  function readPageTree(cdxml) {
    const P = pageLib(), A = annotateLib();
    const skipped = [], notes = new Map(); // "what|why" -> { what, n, why(n) }
    const note = (what, why) => {
      const key = what + "|" + why(1);
      if (!notes.has(key)) notes.set(key, { what, n: 0, why });
      notes.get(key).n++;
    };
    const notDrawn = (what) => note(what, (n) => `${n} ${n > 1 ? PLURAL[what] || what + "s" : what} ${n > 1 ? "are" : "is"} not drawn by the tool.`);

    // What is on the page: pages and groups opened, everything else sorted.
    const frags = [], texts = [], arrows = [], graphics = [], ids = new Set();
    (function allIds(el) { if (el.attrs.id) ids.add(el.attrs.id); el.children.forEach(allIds); })(cdxml);
    (function walk(el) {
      for (const c of el.children) {
        if (c.name === "page" || c.name === "group") walk(c);
        else if (c.name === "fragment") frags.push(c);
        else if (c.name === "t") texts.push(c);
        else if (c.name === "arrow") arrows.push(c);
        else if (c.name === "graphic") graphics.push(c);
        else if (!PAGE_IGNORE.has(c.name)) notDrawn(WHAT[c.name] || (/^obj[0-9a-f]+$/.test(c.name) ? "ChemDraw object 0x" + c.name.slice(3) : c.name));
      }
    })(cdxml);

    // Structures.
    const parts = [];
    for (const f of frags) {
      try {
        const part = readFragment(f);
        if (part.atoms.length) parts.push(part);
      } catch (e) {
        if (e.name !== "CdxmlError") throw e;
        skipped.push({ what: "structure", why: e.message });
      }
    }
    const s = scaleOf(parts);
    const T = ([x, y]) => [x * s + 0, -y * s + 0];
    const pieces = parts.flatMap((part) => P.pieces(toMolblock(part, s)))
      .map((m, k) => ({ m, k, n: G.parseMolblock(m).atoms.length }))
      .sort((p, q) => q.n - p.n || p.k - q.k).map((p) => p.m);

    const annotations = [];
    const add = (a, what) => { if (A.validAnnotation(a)) annotations.push(a); else note(what, (n) => `${n} ${what}${n > 1 ? "s" : ""} could not be read.`); };

    // Captions.
    const colors = (kids(cdxml, "colortable")[0] || { children: [] }).children.filter((c) => c.name === "color").map((c) =>
      "#" + ["r", "g", "b"].map((k) => Math.round(Math.max(0, Math.min(1, num(c.attrs[k]) || 0)) * 255).toString(16).padStart(2, "0")).join(""));
    // ChemDraw black becomes the theme ink (currentColor), as the app draws
    // black captions; writePage turns currentColor back into black.
    const colorOf = (i) => {
      const k = parseInt(i, 10) || 0;
      const c = k === 1 ? "#ffffff" : k >= 2 && colors[k - 2] ? colors[k - 2] : "#000000";
      return c === "#000000" ? "currentColor" : c;
    };
    for (const t of texts) {
      const ann = caption(t, cdxml, A, colorOf);
      if (!ann) continue;
      const p = pt2(t.attrs.p) || (rect4(t.attrs.BoundingBox) ? [rect4(t.attrs.BoundingBox)[0], rect4(t.attrs.BoundingBox)[3]] : [0, 0]);
      ann.at = T(p);
      add(ann, "caption");
    }

    // Arrows (ChemDraw arrow objects), kept in points for the legacy check.
    const drawn = []; // { head, tail, box } in points
    for (const el of arrows) {
      const head = pt2(el.attrs.Head3D), tail = pt2(el.attrs.Tail3D);
      if (!head || !tail) { note("arrow", (n) => `${n} arrow${n > 1 ? "s have" : " has"} no head or tail point.`); continue; }
      drawn.push({ head, tail, box: rect4(el.attrs.BoundingBox) });
      add(arrowOf(el.attrs, head, tail, T), "arrow");
    }

    // Legacy graphics: lines (with arrowheads: arrows), rectangles, ovals,
    // brackets. A graphic superseded by another object, or drawn where an
    // arrow object already is (old ChemDraw keeps both), is dropped.
    const norm = (r) => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
    const GRAPHIC_WHAT = { Orbital: "orbital", Symbol: "symbol", Arc: "arc" };
    for (const el of graphics) {
      const a = el.attrs, type = a.GraphicType || "Undefined";
      if (a.SupersededBy && a.SupersededBy !== "0" && ids.has(a.SupersededBy)) continue;
      const bb = rect4(a.BoundingBox);
      if (GRAPHIC_WHAT[type] || !bb || !["Line", "Rectangle", "Oval", "Bracket"].includes(type)) {
        notDrawn(GRAPHIC_WHAT[type] || "graphic");
        continue;
      }
      const p1 = [bb[0], bb[1]], p2 = [bb[2], bb[3]];
      const dup = drawn.some((d) => (close(d.head, p1) && close(d.tail, p2)) || (close(d.head, p2) && close(d.tail, p1)) ||
        (d.box && norm(d.box).every((v, k) => Math.abs(v - norm(bb)[k]) <= 0.5)));
      if (dup) continue;
      if (type === "Line") {
        const heads = String(a.ArrowType || "").split(/\s+/).filter((w) => w && w !== "NoHead");
        if (!heads.length) { add({ type: "shape", kind: "line", points: [T(p1), T(p2)] }, "line"); continue; }
        const kind = heads.includes("Resonance") ? "resonance" : heads.includes("Equilibrium") ? "equilibrium"
          : heads.includes("RetroSynthetic") ? "retro" : "reaction";
        const arrow = { type: "arrow", kind, tail: T(p2), head: T(p1) }; // the first point carries the head
        if (heads.includes("NoGo")) arrow.nogo = "cross";
        add(arrow, "arrow");
        continue;
      }
      const [x1, y1] = T(p1), [x2, y2] = T(p2);
      const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
      const kind = type === "Rectangle" ? (/RoundEdge/.test(a.RectangleType || "") ? "roundrect" : "rect")
        : type === "Oval" ? "ellipse" : /Round/.test(a.BracketType || "") ? "paren" : "bracket";
      add({ type: "shape", kind, box }, kind);
    }

    for (const { what, n, why } of notes.values()) skipped.push({ what, why: why(n) });
    return { pieces, annotations, skipped };
  }

  // A <t> -> text annotation without `at` (null when it has no visible text).
  // Style runs: <s font size face color> (CDX: el.runs); face bits 1 bold,
  // 2 italic, 32 subscript, 64 superscript, 96 formula.
  function caption(t, cdxml, A, colorOf) {
    const ss = kids(t, "s");
    // A CDX text with no style runs is plain text in the default style.
    const runs = t.runs && t.runs.length ? t.runs : (ss.length ? ss.map((x) => ({ text: textRaw(x), attrs: x.attrs })) : [{ text: t.text || "", attrs: {} }]);
    if (!runs.some((r) => r.text.trim())) return null;
    const lines = [[]];
    for (const r of runs) {
      const face = parseInt(r.attrs.face || "0", 10) || 0;
      r.text.split(/\r\n|\r|\n/).forEach((piece, k) => {
        if (k) lines.push([]);
        if (!piece) return;
        const out = (face & 96) === 96 ? A.formulaRuns(piece) : [Object.assign({ text: piece }, face & 32 ? { sub: true } : {}, face & 64 ? { sup: true } : {})];
        for (const o of out) {
          if (face & 1) o.bold = true;
          if (face & 2) o.italic = true;
          lines[lines.length - 1].push(o);
        }
      });
    }
    while (lines.length > 1 && !lines[lines.length - 1].length) lines.pop();
    const first = runs[0].attrs;
    const size = num(first.size) || num(cdxml.attrs.CaptionSize) || 10;
    const j = t.attrs.Justification || t.attrs.CaptionJustification || cdxml.attrs.CaptionJustification || "";
    return { type: "text", at: [0, 0], size, align: j === "Center" ? "center" : j === "Right" ? "right" : "left",
      color: colorOf(first.color), lines };
  }
  function textRaw(el) { return (el.text || "") + el.children.map(textRaw).join(""); }

  // A ChemDraw arrow object -> arrow annotation. Kind: full heads at both
  // ends: resonance; half heads at both ends with a shaft spacing:
  // equilibrium; an angled head over a double shaft: retro; otherwise a
  // reaction arrow, curved when its centre lies on an arc through both ends.
  function arrowOf(a, head, tail, T) {
    let hh = a.ArrowheadHead, ht = a.ArrowheadTail;
    const has = (v) => !!v && v !== "None" && v !== "Unspecified";
    if (!has(hh) && has(ht)) { [head, tail] = [tail, head]; [hh, ht] = [ht, hh]; }
    const half = (v) => v === "HalfLeft" || v === "HalfRight";
    const spacing = num(a.ArrowShaftSpacing) || 0;
    let kind = "reaction";
    if (hh === "Full" && ht === "Full") kind = "resonance";
    else if (half(hh) && half(ht) && spacing > 0) kind = "equilibrium";
    else if (has(hh) && !has(ht) && a.ArrowheadType === "Angle" && spacing > 0) kind = "retro";
    const arrow = { type: "arrow", kind, tail: T(tail), head: T(head) };
    if (a.NoGo === "Cross") arrow.nogo = "cross";
    const c = pt2(a.Center3D);
    if (c && kind === "reaction") {
      const rh = Math.hypot(head[0] - c[0], head[1] - c[1]), rt = Math.hypot(tail[0] - c[0], tail[1] - c[1]);
      if (rh > 1e-6 && Math.abs(rh - rt) <= 0.02 * Math.max(rh, rt)) {
        const r = (rh + rt) / 2, mid = [(head[0] + tail[0]) / 2, (head[1] + tail[1]) / 2];
        let d = [mid[0] - c[0], mid[1] - c[1]], dl = Math.hypot(d[0], d[1]);
        if (dl < 1e-6) { d = [tail[1] - head[1], head[0] - tail[0]]; dl = Math.hypot(d[0], d[1]); } // half circle
        const major = Math.abs(num(a.AngularSize) || 0) > 180 ? -1 : 1; // more than half a circle: the far side
        const peak = T([c[0] + major * r * d[0] / dl, c[1] + major * r * d[1] / dl]);
        const [t0, h0] = [arrow.tail, arrow.head], dx = h0[0] - t0[0], dy = h0[1] - t0[1], len = Math.hypot(dx, dy);
        const bend = ((peak[0] - (t0[0] + h0[0]) / 2) * -dy + (peak[1] - (t0[1] + h0[1]) / 2) * dx) / len;
        if (len > 1e-9 && Math.abs(bend) > 1e-6) { arrow.kind = "curved"; arrow.bend = bend; }
      }
    }
    return arrow;
  }

  // ---- write ---------------------------------------------------------------
  const BL = 14.4; // ChemDraw default bond length, points
  // Normal valences for the implicit-H count shown in heteroatom labels.
  const VALENCE = { H: [1], B: [3], C: [4], N: [3, 5], O: [2], F: [1], Si: [4], P: [3, 5], S: [2, 4, 6], Cl: [1, 3, 5, 7], Se: [2, 4, 6], Br: [1], I: [1, 3, 5] };
  function implicitH(el, used, charge) {
    const vs = VALENCE[el];
    if (!vs) return 0;
    let shift = 0;
    if (el === "C") shift = -Math.abs(charge);
    else if (el === "B") shift = -charge;
    else if (el === "N" || el === "P" || el === "O" || el === "S" || el === "Se") shift = charge;
    else shift = -Math.abs(charge);
    for (const v of vs) if (v + shift >= used) return v + shift - used;
    return 0;
  }
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const f2 = (v) => (Math.round(v * 100) / 100).toFixed(2);

  // The α-carbon of a chip: a carbon in the chip bonded to an N of the chip
  // and to a carbonyl carbon (C=O) of the chip; else the chip's atom nearest
  // its centroid.
  function chipAnchor(g, nb, chip) {
    const inChip = new Set(chip.atoms);
    for (const i of chip.atoms) {
      if (g.atoms[i].el !== "C") continue;
      const ns = nb[i].filter((n) => inChip.has(n.j));
      const hasN = ns.some((n) => g.atoms[n.j].el === "N");
      const hasCO = ns.some((n) => g.atoms[n.j].el === "C" && nb[n.j].some((m) => m.order === 2 && g.atoms[m.j].el === "O"));
      if (hasN && hasCO) return i;
    }
    if (!chip.atoms.length) return null;
    const cx = chip.atoms.reduce((t, i) => t + g.atoms[i].x, 0) / chip.atoms.length;
    const cy = chip.atoms.reduce((t, i) => t + g.atoms[i].y, 0) / chip.atoms.length;
    let best = chip.atoms[0], bd = Infinity;
    for (const i of chip.atoms) { const d = Math.hypot(g.atoms[i].x - cx, g.atoms[i].y - cy); if (d < bd) { bd = d; best = i; } }
    return best;
  }

  // view: { molblock, chips?, bridgeAtoms?, bridgeBonds? } (a lib/view.js
  // view); opts: { caption: [line, ...] (first line bold; a line given as
  // {text, formula: true} gets ChemDraw formula styling), poster: { width,
  // height } in inches (the drawing is scaled up to fill a poster page of
  // that size, centred, 1 in clear at each edge; line widths and text scale
  // with it) }.
  const POINTS_PER_INCH = 72;
  function writeCdxml(view, opts) {
    opts = opts || {};
    const base = buildCdxml(view, opts, 1, 0, 0);
    if (!opts.poster) return documentXml(base.body, 1, base.W, base.H, false);
    const PW = opts.poster.width * POINTS_PER_INCH, PH = opts.poster.height * POINTS_PER_INCH;
    const pad = POINTS_PER_INCH;
    const k = Math.min((PW - 2 * pad) / base.W, (PH - 2 * pad) / base.H);
    const big = buildCdxml(view, opts, k, (PW - base.W * k) / 2, (PH - base.H * k) / 2);
    return documentXml(big.body, k, PW, PH, true);
  }

  // The drawing at scale k (1 = ChemDraw's 14.4 pt bonds, 10 pt labels),
  // shifted by (ox, oy) points. -> { body, W, H } (W, H at this scale, unshifted).
  function buildCdxml(view, opts, k, ox, oy) {
    const g = G.parseMolblock(view.molblock);
    const lens = g.bonds.map((b) => Math.hypot(g.atoms[b.a].x - g.atoms[b.b].x, g.atoms[b.a].y - g.atoms[b.b].y)).filter((l) => l > 1e-6).sort((p, q) => p - q);
    const sc = (BL * k) / (lens.length ? lens[Math.floor(lens.length / 2)] : 1.5);
    const MARGIN = 40 * k;
    const xs = g.atoms.map((a) => a.x * sc), ys = g.atoms.map((a) => -a.y * sc);
    const minx = xs.length ? Math.min(...xs) : 0, miny = ys.length ? Math.min(...ys) : 0;
    const P = g.atoms.map((_, i) => [xs[i] - minx + MARGIN + ox, ys[i] - miny + MARGIN + oy]);
    const ids = { next: 10 };
    const { out, placed } = structureXml(view, g, P, k, ids);
    let id = ids.next;

    // Caption below everything.
    const maxx = P.length ? Math.max(...P.map((p) => p[0]), ...placed.map((p) => p[0])) : MARGIN + ox;
    const maxy = P.length ? Math.max(...P.map((p) => p[1]), ...placed.map((p) => p[1])) : MARGIN + oy;
    let cy = maxy + 30 * k;
    const sz = (v) => f2(v * k);
    const lines = (opts.caption || []).map((l) => (typeof l === "string" ? { text: l } : l));
    lines.forEach((t, n) => {
      const face = t.formula ? 96 : n === 0 ? 1 : 0;
      out.push(`<t id="${id++}" p="${f2(MARGIN + ox)} ${f2(cy)}"><s font="3" size="${sz(n ? 9 : 11)}" face="${face}" color="3">${esc(t.text)}</s></t>`);
      cy += (n ? 12 : 15) * k;
    });
    // Caption width (Arial is about 0.5 em a character) can exceed the drawing.
    const capW = Math.max(0, ...lines.map((t, n) => String(t.text).length * (n ? 9 : 11) * 0.5 * k));
    const W = Math.ceil(Math.max(maxx, MARGIN + ox + capW) + MARGIN - ox), H = Math.ceil(cy + MARGIN / 2 - oy);
    return { body: out.join("\n"), W, H };
  }

  // One structure's fragments (one per connected component) and residue
  // labels. g: the parsed structure molblock; P: each atom's ChemDraw point; k:
  // text and label-spacing scale; ids: { next } (shared id counter);
  // labelsInFragment: each residue label goes inside its α-carbon's fragment
  // (whole pages: readPage then does not take labels for captions), else
  // after all fragments (writeCdxml). -> { out: [xml lines], placed: [label points] }.
  function structureXml(view, g, P, k, ids, labelsInFragment) {
    const nb = g.atoms.map(() => []);
    g.bonds.forEach((b, j) => { nb[b.a].push({ j: b.b, k: j, order: b.order }); nb[b.b].push({ j: b.a, k: j, order: b.order }); });
    const bridgeA = new Set(view.bridgeAtoms || []), bridgeB = new Set(view.bridgeBonds || []);
    // colours: 2 white, 3 black, 4 grey (labels), 5 bridge gold
    const GREY = 4, GOLD = 5;
    const sz = (v) => f2(v * k);
    let id = ids.next;
    const atomId = g.atoms.map(() => id++);
    const out = [];

    // One fragment per connected component (peptide, counterions).
    const comps = g.atoms.length ? G.components(g) : [];
    const compOf = new Map();
    comps.forEach((c, n) => c.forEach((i) => compOf.set(i, n)));
    const closeAt = []; // index in out of each fragment's closing tag
    comps.forEach((comp, n) => {
      out.push(`<fragment id="${id++}">`);
      for (const i of comp) {
        const a = g.atoms[i], [x, y] = P[i];
        const col = bridgeA.has(i) ? ` color="${GOLD}"` : "";
        if (a.el === "R" || a.el === "R#" || a.el === "*") {
          // R group (truncation point): a ChemDraw generic label "R".
          out.push(`<n id="${atomId[i]}" p="${f2(x)} ${f2(y)}" NodeType="GenericNickname" GenericNickname="R"${col}>` +
            `<t p="${f2(x - 3.6 * k)} ${f2(y + 3.6 * k)}" LabelJustification="Left"><s font="3" size="${sz(10)}" face="0"${col}>R</s></t></n>`);
          continue;
        }
        const extra = (a.charge ? ` Charge="${a.charge}"` : "") + (a.iso ? ` Isotope="${a.iso}"` : "");
        const needLabel = a.el !== "C" || a.charge || a.iso || nb[i].length === 0;
        if (!needLabel) { out.push(`<n id="${atomId[i]}" p="${f2(x)} ${f2(y)}"${col}/>`); continue; }
        const used = nb[i].reduce((t, m) => t + (m.order === 4 ? 1.5 : m.order), 0);
        const h = implicitH(a.el, Math.ceil(used), a.charge || 0);
        const hs = h ? "H" + (h > 1 ? h : "") : "";
        const dx = nb[i].reduce((t, m) => t + (P[m.j][0] - x), 0);
        const left = !!hs && dx > 1; // bonds go right: put H on the left (HO, H2N)
        const runs = [];
        const run = (t, face) => runs.push(`<s font="3" size="${sz(10)}" face="${face}"${col}>${esc(t)}</s>`);
        if (a.iso) run(String(a.iso), 64);
        if (left) run(hs, 96);
        run(a.el, 0);
        if (!left && hs) run(hs, 96);
        if (a.charge) run((Math.abs(a.charge) > 1 ? Math.abs(a.charge) : "") + (a.charge > 0 ? "+" : "−"), 64);
        const hw = hs ? 6.7 + (h > 1 ? 3.9 : 0) : 0;
        const tx = left ? x - (3.6 + hw) * k : x - 3.6 * k;
        out.push(`<n id="${atomId[i]}" p="${f2(x)} ${f2(y)}" Element="${ATOMIC[a.el] || 6}" NumHydrogens="${h}"${extra}${col}>` +
          `<t p="${f2(tx)} ${f2(y + 3.6 * k)}" LabelJustification="${left ? "Right" : "Left"}" LabelAlignment="${left ? "Right" : "Left"}">${runs.join("")}</t></n>`);
      }
      g.bonds.forEach((b, j) => {
        if (compOf.get(b.a) !== n) return;
        const col = bridgeB.has(j) ? ` color="${GOLD}"` : "";
        const ord = b.order === 4 ? ' Order="1.5"' : b.order > 1 ? ` Order="${b.order}"` : "";
        const disp = b.stereo === 1 ? ' Display="WedgeBegin"' : b.stereo === 6 ? ' Display="WedgedHashBegin"' : b.stereo === 4 ? ' Display="Wavy"' : "";
        out.push(`<b id="${id++}" B="${atomId[b.a]}" E="${atomId[b.b]}"${ord}${disp}${col}/>`);
      });
      closeAt.push(out.length);
      out.push(`</fragment>`);
    });

    // Residue labels: grey italic, at the clearest of 32 spots around the α-carbon.
    const placed = [], inside = comps.map(() => []);
    const mids = g.bonds.map((b) => [(P[b.a][0] + P[b.b][0]) / 2, (P[b.a][1] + P[b.b][1]) / 2]);
    for (const c of view.chips || []) {
      const i = chipAnchor(g, nb, c);
      if (i === null || i === undefined) continue;
      const name = (c.d ? "D-" : "") + (c.label || "?") + (c.pos != null ? c.pos : "");
      const W = name.length * 4.3 * k, H = 8 * k;
      let best = null;
      for (const r0 of [15, 21]) for (let q = 0; q < 16; q++) {
        const r = r0 * k, an = (q / 16) * 2 * Math.PI;
        const cx = P[i][0] + Math.cos(an) * (r + (W / 2) * Math.abs(Math.cos(an))), cy = P[i][1] + Math.sin(an) * r;
        let score = Infinity;
        for (const pts of [P, mids, placed]) for (const [px, py] of pts) {
          const ddx = Math.max(0, Math.abs(px - cx) - W / 2), ddy = Math.max(0, Math.abs(py - cy) - H / 2);
          score = Math.min(score, Math.hypot(ddx, ddy));
        }
        score -= r * 0.05;
        if (!best || score > best.s) best = { s: score, cx, cy };
      }
      placed.push([best.cx - W / 2, best.cy], [best.cx, best.cy], [best.cx + W / 2, best.cy]);
      const label = `<t id="${id++}" p="${f2(best.cx - W / 2)} ${f2(best.cy + 3 * k)}"><s font="3" size="${sz(8)}" face="2" color="${GREY}">${esc(name)}</s></t>`;
      if (labelsInFragment) inside[compOf.get(i)].push(label);
      else out.push(label);
    }
    for (let n = comps.length - 1; n >= 0; n--) out.splice(closeAt[n], 0, ...inside[n]);
    ids.next = id;
    return { out, placed };
  }

  // ---- whole page ------------------------------------------------------------
  // writePage(page, viewsById, opts) -> CDXML text of a lib/page.js page:
  // one fragment per structure at its page position (residue labels and the
  // bridge colour from viewsById[structure.id], a lib/view.js view; plain
  // without one), captions as <t>, arrows as <arrow> (the kinds readPage
  // reads back), shapes as <graphic>. One scale for everything: a molfile
  // unit is BL / 1.5 points (1.5-unit bonds become 14.4 pt), 40 pt margin
  // around the exported objects' box. opts: { ids?: [id] (only these
  // objects), poster?: { width, height } in inches (as writeCdxml) }.
  function writePage(page, viewsById, opts) {
    opts = opts || {};
    viewsById = viewsById || {};
    const want = opts.ids ? new Set(opts.ids) : null;
    const structures = page.structures.filter((s) => !want || want.has(s.id));
    const anns = page.annotations.filter((a) => !want || want.has(a.id));
    const bb = pageLib().objectsBBox(page, structures.map((s) => s.id).concat(anns.map((a) => a.id)));
    const colors = [];
    const colorIndex = (hex) => {
      const c = String(hex || "#000000").toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(c) || c === "#000000") return 3;
      if (c === "#ffffff") return 2;
      if (!colors.includes(c)) colors.push(c);
      return 6 + colors.indexOf(c);
    };
    const build = (k, ox, oy) => pageBody(structures, anns, viewsById, bb, k, ox, oy, colorIndex);
    const W = Math.ceil(bb.w * BL / 1.5 + 80), H = Math.ceil(bb.h * BL / 1.5 + 80);
    if (!opts.poster) { const body = build(1, 0, 0); return documentXml(body, 1, W, H, false, colors); }
    const PW = opts.poster.width * POINTS_PER_INCH, PH = opts.poster.height * POINTS_PER_INCH;
    const pad = POINTS_PER_INCH;
    const k = Math.min((PW - 2 * pad) / W, (PH - 2 * pad) / H);
    const body = build(k, (PW - W * k) / 2, (PH - H * k) / 2);
    return documentXml(body, k, PW, PH, true, colors);
  }

  function pageBody(structures, anns, viewsById, bb, k, ox, oy, colorIndex) {
    const S = (k * BL) / 1.5, M = 40 * k;
    const T = ([x, y]) => [(x - bb.x) * S + M + ox, (bb.y + bb.h - y) * S + M + oy];
    const pt = ([x, y]) => `${f2(x)} ${f2(y)}`;
    const ids = { next: 10 };
    const out = [];
    for (const s of structures) {
      const g = G.parseMolblock(s.molblock);
      const v = viewsById[s.id];
      // The view's chips and bridge index its own molblock: use them only
      // when it has the same atoms (else the structure is written plain).
      const ok = v && v.molblock && G.parseMolblock(v.molblock).atoms.length === g.atoms.length;
      const view = ok ? { chips: v.chips, bridgeAtoms: v.bridgeAtoms, bridgeBonds: v.bridgeBonds } : {};
      out.push(...structureXml(view, g, g.atoms.map((a) => T([a.x, a.y])), k, ids, true).out);
    }
    for (const a of anns) {
      if (a.type === "text") out.push(captionXml(a, T, k, ids.next++, colorIndex));
      else if (a.type === "arrow") out.push(arrowXml(a, T, k, ids.next++));
      else if (a.type === "shape") out.push(...shapeXml(a, T, k, ids, S));
    }
    return out.join("\n");
  }

  // Text annotation -> <t>: p is the first line's baseline at `at`; a line
  // break is a carriage return at the start of the next line's first run.
  function captionXml(a, T, k, id, colorIndex) {
    const J = { left: "Left", center: "Center", right: "Right" }[a.align] || "Left";
    const col = colorIndex(a.color);
    const s = (text, r, br) => {
      const face = (r.bold ? 1 : 0) | (r.italic ? 2 : 0) | (r.sub ? 32 : 0) | (r.sup ? 64 : 0);
      return `<s font="3" size="${f2(a.size * k)}" face="${face}" color="${col}">${br ? "&#13;" : ""}${esc(text)}</s>`;
    };
    const runs = [];
    a.lines.forEach((line, n) => {
      if (!line.length) { if (n) runs.push(s("", {}, true)); return; }
      line.forEach((r, i) => runs.push(s(r.text, r, n > 0 && i === 0)));
    });
    const [x, y] = T(a.at);
    return `<t id="${id}" p="${f2(x)} ${f2(y)}" Justification="${J}">${runs.join("")}</t>`;
  }

  // Arrow annotation -> <arrow>, the attributes arrowOf reads back: full
  // head (reaction, curved), full heads at both ends (resonance), half heads
  // at both ends with a shaft spacing (equilibrium), an angled head with a
  // shaft spacing (retro); a curved arrow is an arc: Center3D, axis ends and
  // AngularSize (degrees, over 180 for more than half a circle).
  function arrowXml(a, T, k, id) {
    const tail = T(a.tail), head = T(a.head);
    const p3 = (p) => `${f2(p[0])} ${f2(p[1])} 0`;
    const gap = Math.max(1, Math.round(4 * k));
    const attrs = {
      resonance: `ArrowheadHead="Full" ArrowheadTail="Full" ArrowheadType="Solid"`,
      equilibrium: `ArrowheadHead="HalfLeft" ArrowheadTail="HalfLeft" ArrowheadType="Solid" ArrowShaftSpacing="${gap}"`,
      retro: `ArrowheadHead="Full" ArrowheadType="Angle" ArrowShaftSpacing="${gap}"`,
    }[a.kind] || `ArrowheadHead="Full" ArrowheadType="Solid"`;
    const pts = [tail, head];
    let arc = "";
    if (a.kind === "curved" && a.bend) {
      const dx = a.head[0] - a.tail[0], dy = a.head[1] - a.tail[1], len = Math.hypot(dx, dy);
      if (len > 1e-9) {
        const peak = T([(a.tail[0] + a.head[0]) / 2 - dy * a.bend / len, (a.tail[1] + a.head[1]) / 2 + dx * a.bend / len]);
        const m = [(tail[0] + head[0]) / 2, (tail[1] + head[1]) / 2];
        const h = Math.hypot(peak[0] - m[0], peak[1] - m[1]), half = Math.hypot(head[0] - tail[0], head[1] - tail[1]) / 2;
        const u = [(peak[0] - m[0]) / h, (peak[1] - m[1]) / h];
        const r = (half * half + h * h) / (2 * h);
        const c = [peak[0] - r * u[0], peak[1] - r * u[1]];
        const angle = (2 * Math.atan2(half, r - h) * 180) / Math.PI;
        arc = ` Center3D="${p3(c)}" MajorAxisEnd3D="${p3([c[0] + r, c[1]])}" MinorAxisEnd3D="${p3([c[0], c[1] + r])}" AngularSize="${f2(angle)}"`;
        pts.push(peak);
      }
    }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(f2).join(" ");
    return `<arrow id="${id}" BoundingBox="${box}" Head3D="${p3(head)}" Tail3D="${p3(tail)}" ${attrs}${a.nogo === "cross" ? ' NoGo="Cross"' : ""}${arc}/>`;
  }

  // Shape annotation -> <graphic> (a line: its two ends as the BoundingBox,
  // first point first); a bracket's label as a small text at its bottom right.
  function shapeXml(a, T, k, ids, S) {
    if (a.kind === "line") {
      const [p, q] = a.points.map(T);
      return [`<graphic id="${ids.next++}" GraphicType="Line" BoundingBox="${f2(p[0])} ${f2(p[1])} ${f2(q[0])} ${f2(q[1])}"/>`];
    }
    const { x, y, w, h } = a.box;
    const [l, t] = T([x, y + h]), [r, b] = T([x + w, y]);
    const box = `BoundingBox="${f2(l)} ${f2(t)} ${f2(r)} ${f2(b)}"`;
    const cx = (l + r) / 2, cy = (t + b) / 2;
    const type = {
      rect: `GraphicType="Rectangle" RectangleType="Plain"`,
      roundrect: `GraphicType="Rectangle" RectangleType="RoundEdge"`,
      ellipse: `GraphicType="Oval" Center3D="${f2(cx)} ${f2(cy)} 0" MajorAxisEnd3D="${f2(r)} ${f2(cy)} 0" MinorAxisEnd3D="${f2(cx)} ${f2(b)} 0"`,
      bracket: `GraphicType="Bracket" BracketType="SquarePair"`,
      paren: `GraphicType="Bracket" BracketType="RoundPair"`,
    }[a.kind];
    if (!type) return [];
    const out = [`<graphic id="${ids.next++}" ${type} ${box}/>`];
    if (a.label) {
      out.push(`<t id="${ids.next++}" p="${f2(r + 0.1 * S)} ${f2(b)}"><s font="3" size="${f2(7 * k)}" face="0" color="3">${esc(a.label)}</s></t>`);
    }
    return out;
  }

  // ChemDraw document around the drawing. poster: a single page W × H points
  // (ChemDraw "poster" drawing space) instead of letter pages. colors: extra
  // colour-table entries ("#rrggbb", indices from 6) after the four fixed ones.
  function documentXml(body, k, W, H, poster, colors) {
    const extra = (colors || []).map((c) => {
      const v = (i) => String(+(parseInt(c.slice(i, i + 2), 16) / 255).toFixed(4));
      return `<color r="${v(1)}" g="${v(3)}" b="${v(5)}"/>\n`;
    }).join("");
    const page = poster
      ? `<page id="1" BoundingBox="0 0 ${f2(W)} ${f2(H)}" Width="${f2(W)}" Height="${f2(H)}" DrawingSpace="poster" WidthPages="1" HeightPages="1">`
      : `<page id="1" BoundingBox="0 0 ${W} ${H}" WidthPages="${Math.max(1, Math.ceil(W / 540))}" HeightPages="${Math.max(1, Math.ceil(H / 720))}">`;
    return `<?xml version="1.0" encoding="UTF-8" ?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd" >
<CDXML CreationProgram="peptide-draw" BondLength="${f2(BL * k)}" LabelFont="3" LabelSize="${f2(10 * k)}" LabelFace="96" CaptionFont="3" CaptionSize="${f2(10 * k)}" LineWidth="${f2(0.6 * k)}" BoldWidth="${f2(2 * k)}" HashSpacing="${f2(2.5 * k)}" MarginWidth="${f2(1.6 * k)}" BoundingBox="0 0 ${f2(W)} ${f2(H)}">
<colortable>
<color r="1" g="1" b="1"/>
<color r="0" g="0" b="0"/>
<color r="0.45" g="0.45" b="0.45"/>
<color r="0.72" g="0.55" b="0.08"/>
${extra}</colortable>
<fonttable>
<font id="3" charset="utf-8" name="Arial"/>
</fonttable>
${page}
${body}
</page>
</CDXML>
`;
  }

  const api = { readCdxml, readCdx, readPage, readCdxPage, writeCdxml, writePage, parseXml, CdxmlError };
  if (node) module.exports = api;
  else root.PeptideCdxml = api;
})(typeof window !== "undefined" ? window : globalThis);
