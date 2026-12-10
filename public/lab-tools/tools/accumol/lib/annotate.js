// Captions, arrows and shapes drawn on the page. No DOM, no fetch: elements
// come out as plain descriptors { tag, attrs, text?, children? } that the app
// turns into SVG. Works as a <script> (sets window.PeptideAnnotate) and as
// require() in node. Every transform returns a new object.
// Annotation coordinates are molfile units, y up. Page pixels: X = x * PX,
// Y = -y * PX (y down).
// Shapes: a line stores points [[x1,y1],[x2,y2]]; rect, roundrect, ellipse,
// bracket and paren keep an axis-aligned box {x,y,w,h} (rotation moves the
// centre and swaps w/h on quarter turns). Bracket and paren draw both members
// around the box, with an optional subscript label at the bottom right.
(function (root) {
  const node = typeof module !== "undefined" && module.exports;

  const BOND_PT = 14.4;       // points per bond length (ChemDraw default)
  const BOND_UNITS = 1.5;     // molfile units per bond length
  const STROKE = 0.06;        // units
  const HEAD_LEN = 0.5, HEAD_HALF = 0.18, SHAFT_GAP = 0.15, NOGO = 0.4;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const fontUnits = (size) => size * BOND_UNITS / BOND_PT;

  // ---- Formula runs ----

  function formulaRuns(text) {
    let body = String(text), tail = "";
    const m = /\](\d*[+−-]|n[+−-])$/.exec(body);
    if (m) { tail = m[1]; body = body.slice(0, m.index + 1); }
    const runs = [];
    let prev = "", prevSub = false;
    const push = (ch, flag) => {
      const last = runs[runs.length - 1];
      if (last && !!last.sub === flag) last.text += ch;
      else runs.push(flag ? { text: ch, sub: true } : { text: ch });
    };
    for (const ch of body) {
      const digit = ch >= "0" && ch <= "9";
      const sub = digit && (/[A-Za-z)]/.test(prev) || prevSub);
      push(ch, sub);
      prev = ch; prevSub = sub;
    }
    if (tail) runs.push({ text: tail, sup: true });
    return runs;
  }

  // ---- Geometry helpers (molfile units) ----

  const rot = ([x, y], rad, [cx, cy]) => {
    const c = Math.cos(rad), s = Math.sin(rad), dx = x - cx, dy = y - cy;
    return [cx + dx * c - dy * s, cy + dx * s + dy * c];
  };
  const mirror = ([x, y], axis, [cx, cy]) => axis === "h" ? [2 * cx - x, y] : [x, 2 * cy - y];

  const textLengths = (ann) => ann.lines.map((l) => l.reduce((n, r) => n + r.text.length, 0));

  function textBox(ann) {
    const f = fontUnits(ann.size), w = 0.6 * f * Math.max(1, ...textLengths(ann));
    const n = ann.lines.length || 1, h = f * (0.8 + 1.2 * (n - 1) + 0.2);
    const x = ann.align === "center" ? ann.at[0] - w / 2 : ann.align === "right" ? ann.at[0] - w : ann.at[0];
    return { x, y: ann.at[1] - f * (1.2 * (n - 1) + 0.2), w, h };
  }

  // Quadratic control point giving a peak offset of `bend` from the chord.
  function controlPoint(ann) {
    const [tx, ty] = ann.tail, [hx, hy] = ann.head;
    const dx = hx - tx, dy = hy - ty, len = Math.hypot(dx, dy) || 1;
    const k = 2 * (ann.bend || 0) / len;
    return [(tx + hx) / 2 - dy * k, (ty + hy) / 2 + dx * k];
  }
  const isCurved = (ann) => ann.kind === "curved" && !!ann.bend;
  const quadAt = (p0, c, p1, t) => [0, 1].map((i) =>
    (1 - t) * (1 - t) * p0[i] + 2 * (1 - t) * t * c[i] + t * t * p1[i]);
  function arrowPolyline(ann, n = 24) {
    if (!isCurved(ann)) return [ann.tail, ann.head];
    const c = controlPoint(ann), pts = [];
    for (let i = 0; i <= n; i++) pts.push(quadAt(ann.tail, c, ann.head, i / n));
    return pts;
  }

  function annotationBBox(ann) {
    if (ann.type === "text") return textBox(ann);
    if (ann.type === "shape" && ann.kind !== "line") return { ...ann.box };
    const pts = ann.type === "shape" ? ann.points : arrowPolyline(ann);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  // ---- Hit testing (page pixels) ----

  function distToSegment(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }
  const toPx = ([x, y], PX) => [x * PX, -y * PX];

  function hitAnnotation(ann, [X, Y], tolPx, PX = 20) {
    const p = [X, Y];
    if (ann.type === "text") {
      const b = annotationBBox(ann);
      return X >= b.x * PX - tolPx && X <= (b.x + b.w) * PX + tolPx &&
        Y >= -(b.y + b.h) * PX - tolPx && Y <= -b.y * PX + tolPx;
    }
    if (ann.type === "arrow") {
      const pts = arrowPolyline(ann).map((q) => toPx(q, PX));
      for (let i = 0; i + 1 < pts.length; i++) {
        if (distToSegment(p, pts[i], pts[i + 1]) <= tolPx) return true;
      }
      return false;
    }
    if (ann.kind === "line") return distToSegment(p, toPx(ann.points[0], PX), toPx(ann.points[1], PX)) <= tolPx;
    const { x, y, w, h } = ann.box;
    const l = x * PX, r = (x + w) * PX, t = -(y + h) * PX, b = -y * PX;
    if (ann.kind === "ellipse") {
      const rx = Math.max((r - l) / 2, 1e-9), ry = Math.max((b - t) / 2, 1e-9);
      const rho = Math.hypot((X - (l + r) / 2) / rx, (Y - (t + b) / 2) / ry);
      return Math.abs(rho - 1) * Math.min(rx, ry) <= tolPx;
    }
    // rect, roundrect, bracket, paren: near the outline
    const inOuter = X >= l - tolPx && X <= r + tolPx && Y >= t - tolPx && Y <= b + tolPx;
    const inInner = X > l + tolPx && X < r - tolPx && Y > t + tolPx && Y < b - tolPx;
    return inOuter && !inInner;
  }

  // ---- Transforms ----

  const moveAnnotation = (ann, dx, dy) => {
    const o = clone(ann), mv = ([x, y]) => [x + dx, y + dy];
    if (o.type === "text") o.at = mv(o.at);
    else if (o.type === "arrow") { o.tail = mv(o.tail); o.head = mv(o.head); }
    else if (o.kind === "line") o.points = o.points.map(mv);
    else { o.box.x += dx; o.box.y += dy; }
    return o;
  };

  const rotateAnnotation = (ann, rad, c) => {
    const o = clone(ann);
    if (o.type === "text") o.at = rot(o.at, rad, c);
    else if (o.type === "arrow") { o.tail = rot(o.tail, rad, c); o.head = rot(o.head, rad, c); }
    else if (o.kind === "line") o.points = o.points.map((q) => rot(q, rad, c));
    else {
      // A box stays axis-aligned: its centre rotates, w and h swap on quarter turns.
      const b = o.box, [mx, my] = rot([b.x + b.w / 2, b.y + b.h / 2], rad, c);
      const q = rad / (Math.PI / 2);
      const quarter = Math.abs(q - Math.round(q)) < 1e-6 && Math.abs(Math.round(q)) % 2 === 1;
      const w = quarter ? b.h : b.w, h = quarter ? b.w : b.h;
      o.box = { x: mx - w / 2, y: my - h / 2, w, h };
    }
    return o;
  };

  const flipAnnotation = (ann, axis, c) => {
    if (axis !== "h" && axis !== "v") throw new Error('flip axis must be "h" or "v"');
    const o = clone(ann);
    if (o.type === "text") o.at = mirror(o.at, axis, c);
    else if (o.type === "arrow") {
      o.tail = mirror(o.tail, axis, c); o.head = mirror(o.head, axis, c);
      if (o.bend) o.bend = -o.bend;
    } else if (o.kind === "line") o.points = o.points.map((q) => mirror(q, axis, c));
    else {
      const b = o.box, [mx, my] = mirror([b.x + b.w / 2, b.y + b.h / 2], axis, c);
      o.box = { x: mx - b.w / 2, y: my - b.h / 2, w: b.w, h: b.h };
    }
    return o;
  };

  // ---- SVG descriptors (page pixels) ----

  const num = (n) => Math.round(n * 1000) / 1000;
  const fmt = (pts) => pts.map((p) => num(p[0]) + " " + num(p[1])).join(" L ");
  const FONT = "Arial, Helvetica, sans-serif";

  function textElements(ann, PX) {
    const fs = ann.size * (1.5 * PX) / BOND_PT, [X, Y] = toPx(ann.at, PX);
    const children = [];
    ann.lines.forEach((line, li) => {
      const first = () => (li > 0 ? { x: num(X), dy: num(1.2 * fs) } : { x: num(X) });
      if (!line.length) { children.push({ tag: "tspan", attrs: first(), text: "" }); return; }
      line.forEach((run, ri) => {
        const attrs = ri === 0 ? first() : {};
        if (run.bold) attrs["font-weight"] = "bold";
        if (run.italic) attrs["font-style"] = "italic";
        if (run.sub || run.sup) {
          attrs["baseline-shift"] = run.sub ? "sub" : "super";
          attrs["font-size"] = num(0.7 * fs);
        }
        children.push({ tag: "tspan", attrs, text: run.text });
      });
    });
    return [{
      tag: "text",
      attrs: {
        x: num(X), y: num(Y), "font-size": num(fs), "font-family": FONT,
        "text-anchor": ann.align === "center" ? "middle" : ann.align === "right" ? "end" : "start",
        fill: ann.color || "#000000",
      },
      children,
    }];
  }

  function arrowElements(ann, PX) {
    const sw = STROKE * PX, len = HEAD_LEN * PX, hw = HEAD_HALF * PX;
    const stroke = (d) => ({ tag: "path", attrs: { d, fill: "none", stroke: "currentColor", "stroke-width": sw, "stroke-linecap": "round" } });
    const filled = (d) => ({ tag: "path", attrs: { d, fill: "currentColor", stroke: "none" } });
    const T = toPx(ann.tail, PX), H = toPx(ann.head, PX);
    const els = [];
    // u: unit direction into the tip; n: its normal.
    const frame = (from, tip) => {
      const dx = tip[0] - from[0], dy = tip[1] - from[1], l = Math.hypot(dx, dy) || 1;
      return { u: [dx / l, dy / l], n: [-dy / l, dx / l] };
    };
    const back = (tip, f) => [tip[0] - f.u[0] * len, tip[1] - f.u[1] * len];
    const wing = (b, f, s) => [b[0] + s * f.n[0] * hw, b[1] + s * f.n[1] * hw];
    const full = (tip, f) => { const b = back(tip, f); return filled(`M ${fmt([tip, wing(b, f, 1), wing(b, f, -1)])} Z`); };
    const half = (tip, f, s) => { const b = back(tip, f); return filled(`M ${fmt([tip, wing(b, f, s), b])} Z`); };
    const chevron = (tip, f) => { const b = back(tip, f); return stroke(`M ${fmt([wing(b, f, 1), tip, wing(b, f, -1)])}`); };
    const flipFrame = (f) => ({ u: [-f.u[0], -f.u[1]], n: [-f.n[0], -f.n[1]] });
    let mid;
    if (isCurved(ann)) {
      const C = toPx(controlPoint(ann), PX);
      els.push(stroke(`M ${num(T[0])} ${num(T[1])} Q ${num(C[0])} ${num(C[1])} ${num(H[0])} ${num(H[1])}`));
      els.push(full(H, frame(C, H)));
      mid = quadAt(T, C, H, 0.5);
    } else {
      const f = frame(T, H), gap = SHAFT_GAP * PX / 2;
      mid = [(T[0] + H[0]) / 2, (T[1] + H[1]) / 2];
      const off = (p, s) => [p[0] + s * gap * f.n[0], p[1] + s * gap * f.n[1]];
      if (ann.kind === "equilibrium" || ann.kind === "retro") {
        const a2 = off(H, 1), b1 = off(T, -1);
        els.push(stroke(`M ${fmt([off(T, 1), a2])}`), stroke(`M ${fmt([b1, off(H, -1)])}`));
        if (ann.kind === "retro") els.push(chevron(H, f));
        else { els.push(half(a2, f, 1)); els.push(half(b1, flipFrame(f), 1)); }
      } else {
        els.push(stroke(`M ${fmt([T, H])}`));
        els.push(full(H, f));
        if (ann.kind === "resonance") els.push(full(T, flipFrame(f)));
      }
    }
    if (ann.nogo === "cross") {
      const k = NOGO * PX / 2, at = (a, b) => `${num(mid[0] + a)} ${num(mid[1] + b)}`;
      els.push(stroke(`M ${at(-k, -k)} L ${at(k, k)} M ${at(-k, k)} L ${at(k, -k)}`));
    }
    return els;
  }

  function shapeElements(ann, PX) {
    if (ann.kind === "line") {
      const [P, Q] = ann.points.map((q) => toPx(q, PX));
      return [{ tag: "path", attrs: { d: `M ${fmt([P, Q])}`, fill: "none", stroke: "currentColor", "stroke-width": STROKE * PX } }];
    }
    const { x, y, w, h } = ann.box;
    const l = x * PX, r = (x + w) * PX, t = -(y + h) * PX, b = -y * PX;
    const base = { fill: "none", stroke: "currentColor", "stroke-width": STROKE * PX };
    const path = (d) => ({ tag: "path", attrs: { d, ...base } });
    const rect = (extra) => ({ tag: "rect", attrs: { x: num(l), y: num(t), width: num(r - l), height: num(b - t), ...extra, ...base } });
    const k = Math.min(0.3 * PX, (r - l) / 2);
    let els;
    if (ann.kind === "rect") els = [rect({})];
    else if (ann.kind === "roundrect") { const rx = num(Math.min(r - l, b - t) * 0.2); els = [rect({ rx, ry: rx })]; }
    else if (ann.kind === "ellipse") {
      els = [{ tag: "ellipse", attrs: { cx: num((l + r) / 2), cy: num((t + b) / 2), rx: num((r - l) / 2), ry: num((b - t) / 2), ...base } }];
    } else if (ann.kind === "bracket") {
      els = [path(`M ${fmt([[l + k, t], [l, t], [l, b], [l + k, b]])}`), path(`M ${fmt([[r - k, t], [r, t], [r, b], [r - k, b]])}`)];
    } else if (ann.kind === "paren") {
      els = [path(`M ${num(l + k)} ${num(t)} Q ${num(l)} ${num((t + b) / 2)} ${num(l + k)} ${num(b)}`),
        path(`M ${num(r - k)} ${num(t)} Q ${num(r)} ${num((t + b) / 2)} ${num(r - k)} ${num(b)}`)];
    } else throw new Error("unknown shape kind: " + ann.kind);
    if (ann.label) {
      const fs = 0.7 * 10 * (1.5 * PX) / BOND_PT; // subscript size
      els.push({ tag: "text", attrs: { x: num(r + 0.1 * PX), y: num(b + 0.3 * fs), "font-size": num(fs), "font-family": FONT, "text-anchor": "start", fill: "currentColor" }, text: ann.label });
    }
    return els;
  }

  function annotationElements(ann, PX) {
    if (ann.type === "text") return textElements(ann, PX);
    if (ann.type === "arrow") return arrowElements(ann, PX);
    if (ann.type === "shape") return shapeElements(ann, PX);
    throw new Error("unknown annotation type: " + ann.type);
  }

  const isPt = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  const ARROWS = ["reaction", "equilibrium", "retro", "resonance", "curved"];
  const SHAPES = ["line", "rect", "roundrect", "ellipse", "bracket", "paren"];
  // A caption colour goes into an SVG fill: only #rrggbb or the theme ink.
  const validColor = (c) => c === "currentColor" || (typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c));
  function validAnnotation(a) {
    if (!a || typeof a !== "object") return false;
    if (a.type === "text") {
      const flag = (v) => v === undefined || typeof v === "boolean";
      const run = (r) => !!r && typeof r === "object" && typeof r.text === "string" &&
        [r.bold, r.italic, r.sub, r.sup].every(flag);
      return isPt(a.at) && Number.isFinite(a.size) && a.size > 0 &&
        ["left", "center", "right"].includes(a.align) && validColor(a.color) &&
        Array.isArray(a.lines) && a.lines.every((l) => Array.isArray(l) && l.every(run));
    }
    if (a.type === "arrow") {
      return isPt(a.tail) && isPt(a.head) && ARROWS.includes(a.kind) &&
        (a.bend === undefined || Number.isFinite(a.bend)) &&
        (a.nogo === undefined || a.nogo === null || a.nogo === "cross");
    }
    if (a.type === "shape") {
      if (!SHAPES.includes(a.kind)) return false;
      if (a.kind === "line") return Array.isArray(a.points) && a.points.length === 2 && a.points.every(isPt);
      const b = a.box;
      return !!b && [b.x, b.y, b.w, b.h].every(Number.isFinite);
    }
    return false;
  }

  const api = {
    validAnnotation, formulaRuns, annotationElements, annotationBBox, hitAnnotation,
    moveAnnotation, rotateAnnotation, flipAnnotation,
  };
  if (node) module.exports = api;
  else root.PeptideAnnotate = api;
})(typeof window !== "undefined" ? window : globalThis);
