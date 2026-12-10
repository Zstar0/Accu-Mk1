// Plot geometry for the NMR panel. Pure functions, no DOM: ppm axes (reversed,
// high shift on the left), tick choice, peak-preserving decimation of a
// sampled trace, projections of a cross-peak list, label picking and contour
// levels. Works as a <script> global (PeptideNmrPlot) and as require().
(function (root) {
  const node = typeof module !== "undefined" && module.exports;

  // Linear map between a ppm window and pixels. hi is drawn at px0 (left or
  // top) and lo at px1, so the axis runs high to low as NMR spectra do.
  function makeScale(hi, lo, px0, px1) {
    const span = hi - lo || 1e-9;
    const k = (px1 - px0) / span;
    return { hi, lo, px0, px1, toPx: (ppm) => px0 + (hi - ppm) * k, toPpm: (px) => hi - (px - px0) / k, pxPerPpm: Math.abs(k) };
  }

  // "Nice" tick positions inside [lo, hi]: steps of 1, 2 or 5 times a power of
  // ten, about `target` major ticks, with minor ticks at 1/5 (or 1/4) of a step.
  function niceTicks(lo, hi, target) {
    if (!(hi > lo)) return { step: 1, major: [], minor: [], decimals: 0 };
    const raw = (hi - lo) / Math.max(2, target || 8);
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / pow;
    const step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
    const sub = step / pow === 2 ? 4 : 5;
    const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    const eps = step * 1e-6;
    const major = [], minor = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + eps; v += step) major.push(+v.toFixed(decimals + 2));
    const ms = step / sub;
    for (let v = Math.ceil(lo / ms - 1e-9) * ms; v <= hi + eps; v += ms) {
      const r = +v.toFixed(decimals + 3);
      if (Math.abs(Math.round(r / step) * step - r) > eps) minor.push(r);
    }
    return { step, major, minor, decimals };
  }

  // Sample step (ppm) for a visible window, fine enough that a 1.5 Hz line is
  // several points wide at 600 MHz (0.0005 ppm), finer still when zoomed.
  function windowStep(el, lo, hi) {
    const [fine, coarse] = el === "H" ? [0.00005, 0.0005] : [0.0002, 0.002];
    return Math.min(coarse, Math.max(fine, (hi - lo) / 6000));
  }

  // Reduce an ascending sampled trace to at most about 2 * cols points inside
  // [lo, hi] keeping the minimum and maximum of every column, so peak heights
  // survive. Returns [[x, y], ...] ascending in x. ymax: the largest y seen.
  function decimate(x, y, lo, hi, cols) {
    const n = x.length;
    const out = [];
    let ymax = 0;
    if (!n || !(hi > lo)) return { pts: out, ymax };
    let i0 = lowerBound(x, lo), i1 = Math.min(n - 1, lowerBound(x, hi));
    i0 = Math.max(0, i0 - 1);
    const count = i1 - i0 + 1;
    if (count <= cols * 2) {
      for (let i = i0; i <= i1; i++) { out.push([x[i], y[i]]); if (y[i] > ymax) ymax = y[i]; }
      return { pts: out, ymax };
    }
    const per = count / cols;
    for (let c = 0; c < cols; c++) {
      const a = i0 + Math.floor(c * per), b = Math.min(i1, i0 + Math.floor((c + 1) * per) - 1);
      let mn = a, mx = a;
      for (let i = a; i <= b; i++) { if (y[i] < y[mn]) mn = i; if (y[i] > y[mx]) mx = i; }
      if (mn < mx) { out.push([x[mn], y[mn]], [x[mx], y[mx]]); } else if (mx < mn) { out.push([x[mx], y[mx]], [x[mn], y[mn]]); } else out.push([x[mx], y[mx]]);
      if (y[mx] > ymax) ymax = y[mx];
    }
    return { pts: out, ymax };
  }
  function lowerBound(a, v) {
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; }
    return lo;
  }

  // Sum of Lorentzians (centres, weights) sampled at n points over [lo, hi]
  // with half width gamma (ppm): the 1D projection along one axis of a 2D plot.
  function lorentzProfile(centers, weights, lo, hi, n, gamma) {
    const x = new Float64Array(n), y = new Float64Array(n);
    const step = (hi - lo) / (n - 1);
    for (let i = 0; i < n; i++) x[i] = lo + i * step;
    const win = 40 * gamma;
    for (let k = 0; k < centers.length; k++) {
      const c = centers[k], w = weights ? weights[k] : 1;
      if (c < lo - win || c > hi + win) continue;
      const a = Math.max(0, Math.floor((c - win - lo) / step)), b = Math.min(n - 1, Math.ceil((c + win - lo) / step));
      for (let i = a; i <= b; i++) { const d = x[i] - c; y[i] += (w * gamma) / (Math.PI * (d * d + gamma * gamma)); }
    }
    return { x, y };
  }

  // Greedy label choice: tallest peaks first, a label is kept when no kept label
  // sits within minGap pixels. peaks: [{ px, h }] (h = height, larger first).
  // Returns the indices kept, at most max.
  function pickLabels(peaks, minGap, max) {
    const order = peaks.map((p, i) => i).sort((a, b) => peaks[b].h - peaks[a].h);
    const kept = [];
    for (const i of order) {
      if (kept.length >= max) break;
      if (kept.every((j) => Math.abs(peaks[j].px - peaks[i].px) >= minGap)) kept.push(i);
    }
    return kept;
  }

  // Nested contour levels of one cross peak: radius multipliers and opacities,
  // outermost first. A peak of more H gets a slightly larger footprint.
  function contourLevels(nH, levels) {
    const n = levels || 4;
    const grow = 1 + Math.min(0.6, 0.15 * Math.max(0, (nH || 1) - 1));
    const base = [1.0, 0.72, 0.48, 0.28]; // radius of each level, outermost first
    const out = [];
    for (let k = 0; k < n; k++) {
      const t = (k + 1) / n;
      out.push({ r: grow * (k < base.length ? base[k] : base[base.length - 1] * Math.pow(0.7, k - base.length + 1)), a: 0.3 + 0.6 * t * t });
    }
    return out;
  }

  // Padded [lo, hi] covering values, at least minSpan wide.
  function paddedRange(values, pad, minSpan) {
    if (!values.length) return [0, minSpan || 1];
    let lo = Infinity, hi = -Infinity;
    for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
    lo -= pad; hi += pad;
    if (hi - lo < (minSpan || 0)) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2; }
    return [lo, hi];
  }

  // Tick label text for a ppm value.
  const tickText = (v, decimals) => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(decimals);

  const api = { makeScale, niceTicks, windowStep, decimate, lorentzProfile, pickLabels, contourLevels, paddedRange, tickText };
  if (node) module.exports = api; else root.PeptideNmrPlot = api;
})(typeof self !== "undefined" ? self : this);
