// Bruker NMR data reader and processor. No DOM, no dependencies. Works as a
// <script> global (PeptideBruker) and as require().
//
// Written from the public file-format descriptions (the Bruker TopSpin
// parameter reference and the JCAMP-DX text rules); it contains no code from any
// other NMR package. The digital-filter group-delay table (DSPFVS 10 to 13) is
// the published Bruker table, as tabulated at sbtools.uchc.edu and in nmrglue
// (BSD-3).
//
//   parseParams(text)                       -> { KEY: number | string | array }   (acqus, procs, ... files)
//   zipSource(bytes, inflate?)              -> Promise<source>                    (a .zip, minimal reader)
//   filesSource(fileList)                   -> source                             (<input webkitdirectory> files)
//   mapSource({ "10/acqus": Uint8Array })   -> source                             (tests)
//   listExperiments(source)                 -> Promise<[{ dir, pulprog, dim, processed, raw }]>
//   loadBruker(source, opts)                -> Promise<dataset>
//        opts: { dir, pdata, raw (skip pdata, process fid or ser), phc0: [F2, F1], phc1: [F2, F1], magnitude, mirrorF1 }
//   guessExperiment(dataset)                -> "HSQC" | "HMBC" | "1H" | "13C" | "unknown"
//   decimate2D(data, n1, n2, max1, max2)    -> { data, n1, n2, f1, f2 }           (max-abs pooling, keeps peaks)
//
// dataset: { kind: "1d" | "2d", origin: "topspin" | "accumol", pulprog, title, nuc: [F2, F1], dims: [F2 axis, F1 axis],
//            data (Float32Array, row-major [F1][F2] for 2d), mode (F1 acquisition mode, raw 2d), warnings, experiments,
//            reprocess(overrides) (raw only) }
// axis: { nuc, sf, swHz, offset (ppm of the first point), si, step (ppm per point), ppm(i), index(ppm) }
// Index 0 is the highest ppm, as TopSpin stores it.
(function (root) {
  class BrukerError extends Error { constructor(m) { super(m); this.name = "BrukerError"; } }
  const fail = (m) => { throw new BrukerError(m); };

  // ---- parameter files ---------------------------------------------------------------
  const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
  const num = (t) => (NUM.test(t) ? Number(t) : t);
  function parseParams(text) {
    const out = {};
    const lines = String(text).split(/\r?\n/);
    let key = null, head = "", body = [];
    const flush = () => {
      if (key == null) return;
      const arr = /^\(\s*0\s*\.\.\s*(\d+)\s*\)$/.exec(head);
      const joined = body.join(" ").trim();
      if (arr) {
        out[key] = /</.test(joined) ? (joined.match(/<[^>]*>/g) || []).map((s) => s.slice(1, -1)) : joined.split(/\s+/).filter(Boolean).map(num);
      } else {
        let v = (head + (joined ? " " + joined : "")).trim();
        if (/^<[\s\S]*>$/.test(v) && !/>\s*</.test(v)) v = v.slice(1, -1);
        out[key] = num(v);
      }
      key = null;
    };
    for (const line of lines) {
      const m = /^##\$?([A-Za-z0-9_.\-]+)=\s*(.*)$/.exec(line);
      if (m) { flush(); key = m[1]; head = m[2].trim(); body = []; continue; }
      if (key == null || line.startsWith("$$")) continue;
      if (line.startsWith("##")) { flush(); continue; }
      body.push(line.trim());
    }
    flush();
    return out;
  }

  // ---- sources: a folder, a zip or a map of path -> bytes --------------------------------
  const norm = (p) => String(p).replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  const dirname = (p) => { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
  const join = (d, n) => (d ? d + "/" + n : n);
  const MAX_FILE = 1.5e9;

  function mapSource(map) {
    const m = new Map(Object.keys(map).map((k) => [norm(k), map[k]]));
    return { paths: Array.from(m.keys()), read: async (p) => { const v = m.get(norm(p)); if (!v) fail("Missing file " + p); return v; } };
  }
  function filesSource(list) {
    const m = new Map();
    for (const f of Array.from(list || [])) m.set(norm(f.webkitRelativePath || f.name), f);
    return { paths: Array.from(m.keys()), read: async (p) => {
      const f = m.get(p);
      if (!f) fail("Missing file " + p);
      if (f.size > MAX_FILE) fail(p + " is too large to open here.");
      return new Uint8Array(await f.arrayBuffer());
    } };
  }
  async function defaultInflate(u8) {
    if (typeof DecompressionStream !== "undefined" && typeof Blob !== "undefined") {
      const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    if (typeof require === "function") return new Uint8Array(require("zlib").inflateRawSync(u8));
    return fail("This browser cannot unzip files (no DecompressionStream). Open the folder instead.");
  }
  // Minimal zip reader: central directory, stored and deflate entries; no Zip64, no encryption.
  function readZipEntries(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) fail("This is not a zip file (no central directory found).");
    const total = dv.getUint16(e + 10, true), cdOff = dv.getUint32(e + 16, true);
    if (total === 0xffff || cdOff === 0xffffffff) fail("Zip64 archives are not supported.");
    const td = new TextDecoder("utf-8");
    const out = [];
    let p = cdOff;
    for (let k = 0; k < total; k++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) fail("The zip file is damaged (bad central directory).");
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nl));
      p += 46 + nl + xl + cl;
      if (name.endsWith("/")) continue;
      if (csize === 0xffffffff || usize === 0xffffffff) fail("Zip64 archives are not supported.");
      out.push({ name: norm(name), flags, method, csize, usize, off });
    }
    return out;
  }
  async function zipSource(bytes, inflate) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const inf = inflate || defaultInflate;
    const ents = readZipEntries(u8).filter((x) => !/(^|\/)__MACOSX\//.test(x.name) && !/(^|\/)\._/.test(x.name));
    const m = new Map(ents.map((x) => [x.name, x]));
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    return { paths: Array.from(m.keys()), read: async (p) => {
      const x = m.get(p);
      if (!x) fail("Missing file " + p);
      if (x.flags & 1) fail("The zip file is password protected.");
      if (x.usize > MAX_FILE) fail(p + " is too large to open here.");
      if (dv.getUint32(x.off, true) !== 0x04034b50) fail("The zip file is damaged (bad local header for " + p + ").");
      const start = x.off + 30 + dv.getUint16(x.off + 26, true) + dv.getUint16(x.off + 28, true);
      const raw = u8.subarray(start, start + x.csize);
      if (x.method === 0) return raw;
      if (x.method === 8) return inf(raw);
      return fail("Zip compression method " + x.method + " is not supported (use a normal zip).");
    } };
  }

  // ---- discovery -----------------------------------------------------------------------
  const pdataDirs = (paths, dir) => {
    const set = new Set();
    const pre = join(dir, "pdata/");
    for (const p of paths) if (p.startsWith(pre)) { const r = p.slice(pre.length).split("/"); if (r.length === 2 && /^\d+$/.test(r[0]) && /^(procs|1r|2rr)$/.test(r[1])) set.add(Number(r[0])); }
    return Array.from(set).sort((a, b) => a - b);
  };
  const has = (src, p) => src.paths.includes(p);
  const dec = (u8) => new TextDecoder("utf-8").decode(u8);
  const optParams = async (src, p) => (has(src, p) ? parseParams(dec(await src.read(p))) : null);

  async function listExperiments(src) {
    const dirs = new Set();
    for (const p of src.paths) {
      if (p === "acqus" || p.endsWith("/acqus")) dirs.add(dirname(p));
    }
    const out = [];
    const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    for (const dir of Array.from(dirs).sort(natural)) {
      const acq = await optParams(src, join(dir, "acqus"));
      const pd = pdataDirs(src.paths, dir).filter((n) => has(src, join(dir, "pdata/" + n + "/1r")) || has(src, join(dir, "pdata/" + n + "/2rr")));
      const dim = has(src, join(dir, "acqu2s")) || has(src, join(dir, "ser")) || pd.some((n) => has(src, join(dir, "pdata/" + n + "/2rr"))) ? 2 : 1;
      out.push({ dir, pulprog: acq && acq.PULPROG != null ? String(acq.PULPROG) : "", dim, processed: pd, raw: has(src, join(dir, "fid")) || has(src, join(dir, "ser")) });
    }
    if (!out.length) { // a bare pdata/<n> folder (procs + 1r or 2rr) still opens
      const ds = new Set();
      for (const p of src.paths) if (/(^|\/)(1r|2rr)$/.test(p) && has(src, join(dirname(p), "procs"))) ds.add(dirname(p));
      for (const d of Array.from(ds).sort(natural)) out.push({ dir: d, pulprog: "", dim: has(src, join(d, "2rr")) ? 2 : 1, processed: [0], raw: false, bare: true });
    }
    return out;
  }

  // ---- axes ------------------------------------------------------------------------------
  function makeAxis(nuc, sf, swHz, offset, si) {
    const step = swHz / sf / si;
    return { nuc, sf, swHz, swPpm: swHz / sf, offset, si, step, ppm: (i) => offset - i * step, index: (p) => (offset - p) / step };
  }
  const nucOf = (p, fallback) => { const v = p && p.AXNUC != null ? p.AXNUC : p && p.NUC1; return v && v !== "off" ? String(v) : fallback; };

  // ---- binary data -------------------------------------------------------------------------
  function bytesPer(dtyp, name) {
    if (dtyp === 0 || dtyp == null) return 4;
    if (dtyp === 2) return 8;
    return fail("Unsupported " + name + " = " + dtyp + " (only 0 = int32 and 2 = float64 are supported).");
  }
  // Reads `count` numbers starting at byte `off`; little (BYTORD 0) or big endian.
  function readNums(u8, off, count, dtyp, bigEndian) {
    const bp = dtyp === 2 ? 8 : 4;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const out = new Float64Array(count);
    const le = !bigEndian;
    if (bp === 4) for (let i = 0; i < count; i++) out[i] = dv.getInt32(off + i * 4, le);
    else for (let i = 0; i < count; i++) out[i] = dv.getFloat64(off + i * 8, le);
    return out;
  }

  // ---- processed data (pdata/<n>/1r, 2rr) ----------------------------------------------------
  function readProcessed(u8, procs, proc2s, dim) {
    const dtyp = procs.DTYPP != null ? procs.DTYPP : 0, be = procs.BYTORDP === 1;
    const bp = bytesPer(dtyp, "DTYPP");
    const scale = Math.pow(2, procs.NC_proc || 0);
    const si2 = procs.SI;
    if (!(si2 > 0)) fail("procs has no SI (size) entry.");
    if (dim === 1) {
      if (u8.length < si2 * bp) fail("1r is shorter than SI = " + si2 + " points (" + u8.length + " of " + si2 * bp + " bytes).");
      const v = readNums(u8, 0, si2, dtyp, be), out = new Float32Array(si2);
      for (let i = 0; i < si2; i++) out[i] = v[i] * scale;
      return { data: out, si: [si2] };
    }
    if (!proc2s) fail("2rr needs pdata/<n>/proc2s (it is missing).");
    const si1 = proc2s.SI;
    if (!(si1 > 0)) fail("proc2s has no SI (size) entry.");
    if (u8.length < si1 * si2 * bp) fail("2rr is shorter than SI1 x SI2 = " + si1 + " x " + si2 + " (" + u8.length + " of " + si1 * si2 * bp + " bytes).");
    const xd2 = Math.min(procs.XDIM > 0 ? procs.XDIM : si2, si2), xd1 = Math.min(proc2s.XDIM > 0 ? proc2s.XDIM : si1, si1);
    if (si2 % xd2 || si1 % xd1) fail("SI is not a multiple of the submatrix size XDIM (" + si1 + " x " + si2 + " with " + xd1 + " x " + xd2 + ").");
    const v = readNums(u8, 0, si1 * si2, dtyp, be);
    const out = new Float32Array(si1 * si2);
    const nb2 = si2 / xd2, blk = xd1 * xd2;
    for (let b1 = 0; b1 < si1 / xd1; b1++) for (let b2 = 0; b2 < nb2; b2++) {
      let q = (b1 * nb2 + b2) * blk;
      for (let r = 0; r < xd1; r++) {
        const o = (b1 * xd1 + r) * si2 + b2 * xd2;
        for (let c = 0; c < xd2; c++) out[o + c] = v[q++] * scale;
      }
    }
    return { data: out, si: [si2, si1] };
  }

  // ---- FFT (radix 2), windows, group delay --------------------------------------------------------
  const twiddle = new Map();
  function fft(re, im) {
    const n = re.length;
    if (n & (n - 1)) fail("internal: FFT size must be a power of 2");
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    let tw = twiddle.get(n);
    if (!tw) {
      tw = { c: new Float64Array(n / 2), s: new Float64Array(n / 2) };
      for (let k = 0; k < n / 2; k++) { tw.c[k] = Math.cos((2 * Math.PI * k) / n); tw.s[k] = -Math.sin((2 * Math.PI * k) / n); }
      twiddle.set(n, tw);
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0, t = 0; k < half; k++, t += step) {
        const a = i + k, b = a + half;
        const xr = re[b] * tw.c[t] - im[b] * tw.s[t], xi = re[b] * tw.s[t] + im[b] * tw.c[t];
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  const pow2 = (n) => { let s = 1; while (s < n) s <<= 1; return s; };

  // TopSpin window functions over the n complex points of an FID (dw = dwell in s).
  function windowWeights(p, n, dw) {
    const w = new Float64Array(n).fill(1);
    const wdw = p && p.WDW != null ? p.WDW : 0, lb = (p && p.LB) || 0, ssb = (p && p.SSB) || 0, gb = (p && p.GB) || 0;
    const note = [];
    if (wdw === 1) for (let i = 0; i < n; i++) w[i] = Math.exp(-Math.PI * lb * i * dw);
    else if (wdw === 2) {
      const aq = n * dw, a = Math.PI * lb;
      const b = gb > 0 ? -a / (2 * gb * aq) : 0; // the Gaussian peaks at GB x AQ
      if (b > 0) for (let i = 0; i < n; i++) { const t = i * dw; w[i] = Math.exp(-a * t - b * t * t - (-a * (gb * aq) - b * gb * aq * gb * aq)); }
      else { for (let i = 0; i < n; i++) w[i] = Math.exp(-Math.PI * Math.abs(lb) * i * dw); note.push("GM needs LB < 0 and GB > 0; used exponential."); }
    } else if (wdw === 3 || wdw === 4) {
      for (let i = 0; i < n; i++) {
        const x = i / n;
        const s = ssb <= 1 ? Math.sin(Math.PI * x) : Math.sin(Math.PI / ssb + Math.PI * (1 - 1 / ssb) * x);
        w[i] = wdw === 4 ? s * s : s;
      }
    } else if (wdw !== 0) note.push("Window function WDW = " + wdw + " is not supported; none applied.");
    return { w, note };
  }
  const WDW_NAME = { 0: "none", 1: "exponential", 2: "Lorentz-Gauss", 3: "sine", 4: "squared sine" };

  const DSP = {10:{2:44.75,3:33.5,4:66.625,6:59.0833333333,8:68.5625,12:60.375,16:69.53125,24:61.0208333333,32:70.015625,48:61.34375,64:70.2578125,96:61.5052083333,128:70.37890625,192:61.5859375,256:70.439453125,384:61.6263020833,512:70.4697265625,768:61.646484375,1024:70.4848632812,1536:61.6565755208,2048:70.4924316406},11:{2:46.0,3:36.5,4:48.0,6:50.1666666667,8:53.25,12:69.5,16:72.25,24:70.1666666667,32:72.75,48:70.5,64:73.0,96:70.6666666667,128:72.5,192:71.3333333333,256:72.25,384:71.6666666667,512:72.125,768:71.8333333333,1024:72.0625,1536:71.9166666667,2048:72.03125},12:{2:46.0,3:36.5,4:48.0,6:50.1666666667,8:53.25,12:69.5,16:71.625,24:70.1666666667,32:72.125,48:70.5,64:72.375,96:70.6666666667,128:72.5,192:71.3333333333,256:72.25,384:71.6666666667,512:72.125,768:71.8333333333,1024:72.0625,1536:71.9166666667,2048:72.03125},13:{2:2.75,3:2.8333333333,4:2.875,6:2.9166666667,8:2.9375,12:2.9583333333,16:2.96875,24:2.9791666667,32:2.984375,48:2.9895833333,64:2.9921875,96:2.9947916667}};
  // Group delay in points: GRPDLY when present (> 0), else the DECIM / DSPFVS table; 0 for no digital filter.
  function groupDelay(acq, warnings) {
    if (acq.GRPDLY > 0) return acq.GRPDLY;
    if (acq.DSPFVS == null || acq.DECIM == null || acq.DIGMOD === 0 || acq.DSPFVS >= 14) return 0;
    const g = DSP[acq.DSPFVS] && DSP[acq.DSPFVS][acq.DECIM];
    if (g == null) { warnings.push("Group delay unknown for DSPFVS " + acq.DSPFVS + ", DECIM " + acq.DECIM + "; not corrected."); return 0; }
    return g;
  }

  // ---- raw data processing ---------------------------------------------------------------------------
  // F1 acquisition mode: FnMODE of acqu2s (1 QF, 2 QSEQ, 3 TPPI, 4 States, 5 States-TPPI, 6 Echo-Antiecho),
  // else MC2 of proc2s (0 QF, 1 QSEQ, 2 TPPI, 3 States, 4 States-TPPI, 5 Echo-Antiecho).
  const MODES = ["undefined", "QF", "QSEQ", "TPPI", "States", "States-TPPI", "Echo-Antiecho"];
  function f1Mode(acqu2s, proc2s) {
    const f = acqu2s && acqu2s.FnMODE;
    if (f >= 1 && f <= 6) return MODES[f];
    const mc = proc2s && proc2s.MC2;
    const m = { 0: "QF", 1: "QSEQ", 2: "TPPI", 3: "States", 4: "States-TPPI", 5: "Echo-Antiecho" }[mc];
    return m || "undefined";
  }

  function carrierPpm(acq, sf) { return ((acq.SFO1 - sf) / sf) * 1e6; }
  function rawAxis(acq, proc, si, fallbackNuc) {
    const swh = acq.SW_h, bf = acq.BF1, sfo = acq.SFO1;
    if (!(swh > 0) || !(bf > 0) || !(sfo > 0)) fail("acqus needs SW_h, BF1 and SFO1 to place the ppm axis.");
    const sf = proc && proc.SF > 0 ? proc.SF : bf;
    return makeAxis(nucOf(acq, fallbackNuc), sf, swh, carrierPpm(acq, sf) + swh / sf / 2, si);
  }

  // One complex FID (re, im) -> complex spectrum of si points, index 0 = highest ppm (mirror: reversed).
  function spectrumOf(re, im, n, gd, w, si, mirror, fcor) {
    const gi = Math.floor(gd), gf = gd - gi;
    const xr = new Float64Array(si), xi = new Float64Array(si);
    const m = Math.min(n - gi, si);
    for (let i = 0; i < m; i++) { xr[i] = re[i + gi] * w[i]; xi[i] = im[i + gi] * w[i]; }
    xr[0] *= fcor; xi[0] *= fcor; // TopSpin FCOR: the first point counts half, which keeps the baseline flat
    fft(xr, xi);
    const or = new Float64Array(si), oi = new Float64Array(si), h = si >> 1;
    for (let i = 0; i < si; i++) {
      const k = mirror ? (h + i) % si : (h - i + si) % si;
      let r = xr[k], q = xi[k];
      if (gf) { // the fractional part of the group delay: a first-order phase
        const ph = (2 * Math.PI * gf * (mirror ? i - h : h - i)) / si, c = Math.cos(ph), s = Math.sin(ph);
        const t = r * c - q * s; q = r * s + q * c; r = t;
      }
      or[i] = r; oi[i] = q;
    }
    return { re: or, im: oi };
  }
  function phaseSpec(sp, p0, p1) {
    if (!p0 && !p1) return;
    const n = sp.re.length, a = (p0 * Math.PI) / 180, b = (p1 * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      const ph = a + (b * i) / n, c = Math.cos(ph), s = Math.sin(ph);
      const r = sp.re[i] * c - sp.im[i] * s; sp.im[i] = sp.re[i] * s + sp.im[i] * c; sp.re[i] = r;
    }
  }

  function readFidRows(u8, acq, rows, warnings) {
    const td = acq.TD, dtyp = acq.DTYPA != null ? acq.DTYPA : 0, bp = bytesPer(dtyp, "DTYPA");
    if (!(td >= 4)) fail("acqus has no usable TD (number of points).");
    const n = Math.floor(td / 2), be = acq.BYTORDA === 1;
    const stride = rows > 1 ? Math.ceil((td * bp) / 1024) * 1024 : td * bp; // each ser row is padded to a 1 kB block
    let have = rows;
    if (u8.length < (rows - 1) * stride + td * bp) {
      have = Math.floor((u8.length - td * bp) / stride) + 1;
      if (rows === 1 || have < 1) fail((rows > 1 ? "ser" : "fid") + " is shorter than expected (" + u8.length + " bytes; TD = " + td + (rows > 1 ? ", " + rows + " rows" : "") + ").");
      warnings.push("ser holds " + have + " of the " + rows + " increments (the experiment was stopped early); the rest is zero.");
    }
    const out = [];
    for (let r = 0; r < have; r++) {
      const v = readNums(u8, r * stride, td, dtyp, be), re = new Float64Array(n), im = new Float64Array(n);
      for (let i = 0; i < n; i++) { re[i] = v[2 * i]; im[i] = v[2 * i + 1]; }
      out.push({ re, im });
    }
    return { rows: out, n };
  }


  // Automatic phase: minimises the entropy of the first derivative of the real part (the ACME idea), over
  // segments of length seg (one spectrum, or several end to end). The sign is chosen so the summed real part is positive.
  function autoPhase(re, im, seg, withP1, natural) {
    const n = re.length, step = Math.max(1, Math.floor(n / 16384));
    const ent = (p0, p1) => {
      const a = (p0 * Math.PI) / 180, b = (p1 * Math.PI) / 180;
      let tot = 0, prev = 0;
      const d = [];
      for (let i = 0; i < n; i += step) {
        const ph = a + (b * (i % seg)) / seg, v = re[i] * Math.cos(ph) - im[i] * Math.sin(ph);
        if (i) { const x = Math.abs(v - prev); d.push(x); tot += x; }
        prev = v;
      }
      if (!(tot > 0)) return Infinity;
      let h = 0;
      for (const x of d) if (x > 0) { const q = x / tot; h -= q * Math.log(q); }
      return h;
    };
    let best = [0, 0, Infinity];
    for (let p1 = withP1 ? -180 : 0; p1 <= (withP1 ? 180 : 0); p1 += 45) for (let p0 = -180; p0 < 180; p0 += 10) { const h = ent(p0, p1); if (h < best[2]) best = [p0, p1, h]; }
    for (const [d0, d1] of [[5, 22], [2, 10], [1, 4], [0.5, 1.5]]) {
      const b = best;
      for (let p1 = withP1 ? b[1] - 2 * d1 : 0; p1 <= (withP1 ? b[1] + 2 * d1 : 0); p1 += d1) for (let p0 = b[0] - 2 * d0; p0 <= b[0] + 2 * d0; p0 += d0) { const h = ent(p0, p1); if (h < best[2]) best = [p0, p1, h]; }
    }
    const a = (best[0] * Math.PI) / 180, b = (best[1] * Math.PI) / 180;
    let sum = 0;
    for (let i = 0; i < n; i++) { const ph = a + (b * (i % seg)) / seg; sum += re[i] * Math.cos(ph) - im[i] * Math.sin(ph); }
    // The entropy cannot tell a peak from its mirror image: "natural" keeps the phase nearest zero (edited HSQC: CH up),
    // otherwise the sign that makes the summed real part positive.
    let p0 = natural ? ((((best[0] + 90) % 180) + 180) % 180) - 90 : best[0] + (sum < 0 ? 180 : 0);
    p0 = ((((p0 + 180) % 360) + 360) % 360) - 180;
    return [Math.round(p0 * 10) / 10, Math.round(best[1] * 10) / 10];
  }

  const fcorOf = (p) => (p && p.FCOR != null ? p.FCOR : 0.5);
  const DEFAULT_SI_CAP = [65536, 2048];
  function procDefaults(proc, dim2, idx, nuc, pulprog) {
    if (proc && proc.WDW != null) return proc;
    if (!dim2) return Object.assign({ WDW: 1, LB: /13C/.test(nuc) ? 1 : 0.3 }, proc || {});
    return Object.assign({ WDW: 4, SSB: idx === 1 && /hmbc/i.test(pulprog) ? 0 : 2 }, proc || {});
  }

  function process1D(bundle, ov, warnings) {
    const { acqus, procs } = bundle;
    const { rows, n } = readFidRows(bundle.fid, acqus, 1, warnings);
    const gd = groupDelay(acqus, warnings);
    const proc = procDefaults(procs, false, 0, nucOf(acqus, "1H"));
    if (!procs || procs.WDW == null) warnings.push("No processing parameters (procs); default exponential window used.");
    const dw = 1 / acqus.SW_h;
    const { w, note } = windowWeights(proc, n, dw);
    warnings.push(...note);
    const si = Math.min(Math.max(procs && procs.SI >= n ? procs.SI : pow2(n) * 2, pow2(n)), DEFAULT_SI_CAP[0]);
    const sp = spectrumOf(rows[0].re, rows[0].im, n, gd, w, si, false, fcorOf(procs));
    const manual = ov.phc0 && ov.phc0[0] != null;
    const src = manual ? "manual" : ov.phase || (procs && procs.PHC0 != null ? "procs" : "auto");
    let ph = [ov.phc0 && ov.phc0[0] != null ? ov.phc0[0] : (procs && procs.PHC0) || 0, ov.phc1 && ov.phc1[0] != null ? ov.phc1[0] : (procs && procs.PHC1) || 0];
    if (src === "auto") ph = autoPhase(sp.re, sp.im, si, true);
    phaseSpec(sp, ph[0], ph[1]);
    const data = new Float32Array(si);
    const mag = !!ov.magnitude;
    for (let i = 0; i < si; i++) data[i] = mag ? Math.hypot(sp.re[i], sp.im[i]) : sp.re[i];
    return { data, dims: [rawAxis(acqus, procs, si, "1H")], window: WDW_NAME[proc.WDW] || "?", phases: { f2: ph, source: src } };
  }

  function process2D(bundle, ov, warnings, pulprog) {
    const { acqus, acqu2s, procs, proc2s } = bundle;
    if (!acqu2s) fail("A 2D experiment needs acqu2s (it is missing).");
    const mode = f1Mode(acqu2s, proc2s);
    if (mode === "undefined" || mode === "QSEQ" || mode === "TPPI") fail("F1 acquisition mode " + (mode === "undefined" ? "(FnMODE and MC2 are not set)" : mode) + " is not supported; supported: QF, States, States-TPPI, Echo-Antiecho.");
    const td1 = acqu2s.TD;
    if (!(td1 >= 1)) fail("acqu2s has no usable TD (number of increments).");
    const { rows, n } = readFidRows(bundle.ser, acqus, td1, warnings);
    const gd = groupDelay(acqus, warnings);
    const nuc2 = nucOf(acqus, "1H"), nuc1 = nucOf(acqu2s, "13C");
    const p2 = procDefaults(procs, true, 0, nuc2, pulprog), p1 = procDefaults(proc2s, true, 1, nuc1, pulprog);
    if (!procs || procs.WDW == null || !proc2s || proc2s.WDW == null) warnings.push("No processing parameters (procs/proc2s); default squared-sine windows used.");
    const si2 = Math.min(Math.max(procs && procs.SI >= n ? procs.SI : pow2(n), pow2(n)), DEFAULT_SI_CAP[0]);
    const pairs = mode === "QF" ? td1 : Math.floor(td1 / 2);
    if (pairs < 2) fail("Too few increments (" + td1 + ") to process.");
    const si1 = Math.min(Math.max(proc2s && proc2s.SI >= pairs ? proc2s.SI : pow2(pairs) * 2, pow2(pairs)), DEFAULT_SI_CAP[1]);
    const a = ov.phc0 || [], b = ov.phc1 || [];
    const magnitude = ov.magnitude != null ? !!ov.magnitude : mode === "QF" || /hmbc/i.test(pulprog || "");
    const src = a[0] != null || a[1] != null ? "manual" : ov.phase || (magnitude ? "procs" : "auto");
    const edited = /hsqced/i.test(pulprog || "");
    let f2p0 = a[0] != null ? a[0] : (procs && procs.PHC0) || 0, f2p1 = b[0] != null ? b[0] : (procs && procs.PHC1) || 0;
    let f1p0 = a[1] != null ? a[1] : (proc2s && proc2s.PHC0) || 0, f1p1 = b[1] != null ? b[1] : (proc2s && proc2s.PHC1) || 0;
    const w2 = windowWeights(p2, n, 1 / acqus.SW_h), w1 = windowWeights(p1, pairs, 1 / acqu2s.SW_h);
    warnings.push(...w2.note, ...w1.note);
    // F2 spectra of every acquired FID (zero rows for increments that were not acquired)
    const zero = () => ({ re: new Float64Array(si2), im: new Float64Array(si2) });
    const spec = [];
    for (let r = 0; r < td1; r++) {
      if (r >= rows.length) { spec.push(zero()); continue; }
      spec.push(spectrumOf(rows[r].re, rows[r].im, n, gd, w2.w, si2, false, fcorOf(procs)));
    }
    if (src === "auto" && a[0] == null) { // F2 phase from the first increment (t1 = 0: every peak is there)
      const A = spec[0], B = spec[1], ea = mode === "Echo-Antiecho";
      const re = ea ? A.re.map((v, j) => v + B.re[j]) : A.re, im = ea ? A.im.map((v, j) => v + B.im[j]) : A.im;
      [f2p0, f2p1] = autoPhase(re, im, si2, true, edited);
    }
    for (const sp of spec) phaseSpec(sp, f2p0, f2p1);
    // complex t1 series for every F2 column: cos + i sin (States, Echo-Antiecho) or the complex F2 value (QF)
    const cr = new Array(pairs), ci = new Array(pairs);
    for (let k = 0; k < pairs; k++) {
      let R, I;
      if (mode === "QF") { R = spec[k].re; I = spec[k].im; }
      else {
        const A = spec[2 * k], B = spec[2 * k + 1];
        if (mode === "Echo-Antiecho") { // cos = E + A, sin = i (E - A), real parts
          R = new Float64Array(si2); I = new Float64Array(si2);
          for (let j = 0; j < si2; j++) { R[j] = A.re[j] + B.re[j]; I[j] = -(A.im[j] - B.im[j]); }
        } else { R = A.re; I = B.re; }
      }
      if (mode === "States-TPPI" && (k & 1)) { // TPPI shifts the carrier by SW/2: undo with a sign change of every second point
        const R2 = new Float64Array(si2), I2 = new Float64Array(si2);
        for (let j = 0; j < si2; j++) { R2[j] = -R[j]; I2[j] = -I[j]; }
        R = R2; I = I2;
      }
      cr[k] = R; ci[k] = I;
    }
    const mirror = !!ov.mirrorF1 !== (mode === "QF"); // real QF (N-type gradient) data come out mirrored without it (checked against TopSpin)
    const data = new Float32Array(si1 * si2), imag = magnitude ? null : new Float32Array(si1 * si2);
    const xr = new Float64Array(si1), xi = new Float64Array(si1), h = si1 >> 1;
    const fc1 = fcorOf(proc2s);
    for (let j = 0; j < si2; j++) {
      xr.fill(0); xi.fill(0);
      for (let k = 0; k < pairs; k++) { xr[k] = cr[k][j] * w1.w[k]; xi[k] = ci[k][j] * w1.w[k]; }
      xr[0] *= fc1; xi[0] *= fc1;
      fft(xr, xi);
      for (let i = 0; i < si1; i++) {
        const k = mirror ? (h + i) % si1 : (h - i + si1) % si1;
        if (magnitude) data[i * si2 + j] = Math.hypot(xr[k], xi[k]);
        else { data[i * si2 + j] = xr[k]; imag[i * si2 + j] = xi[k]; }
      }
    }
    if (!magnitude) { // F1 phase: from the parameters, or from the strongest columns
      if (src === "auto" && a[1] == null) {
        const cols = [];
        for (let j = 0; j < si2; j++) { let e = 0; for (let i = 0; i < si1; i++) e += data[i * si2 + j] ** 2 + imag[i * si2 + j] ** 2; cols.push([e, j]); }
        cols.sort((x, y) => y[0] - x[0]);
        const pick = cols.slice(0, 12).map((x) => x[1]), cre = new Float64Array(pick.length * si1), cim = new Float64Array(pick.length * si1);
        pick.forEach((j, q) => { for (let i = 0; i < si1; i++) { cre[q * si1 + i] = data[i * si2 + j]; cim[q * si1 + i] = imag[i * si2 + j]; } });
        [f1p0, f1p1] = autoPhase(cre, cim, si1, true, edited);
      }
      const a0 = (f1p0 * Math.PI) / 180, a1 = (f1p1 * Math.PI) / 180;
      for (let i = 0; i < si1; i++) {
        const ph = a0 + (a1 * i) / si1, c = Math.cos(ph), sn = Math.sin(ph);
        for (let j = 0; j < si2; j++) data[i * si2 + j] = data[i * si2 + j] * c - imag[i * si2 + j] * sn;
      }
    }
    return { data, dims: [rawAxis(acqus, procs, si2, "1H"), rawAxis(acqu2s, proc2s, si1, "13C")], mode, magnitude, window: [WDW_NAME[p2.WDW], WDW_NAME[p1.WDW]], phases: { f2: [f2p0, f2p1], f1: [f1p0, f1p1], source: src } };
  }

  // ---- loading -------------------------------------------------------------------------------------------
  function guessExperiment(ds) {
    const pp = String((ds && ds.pulprog) || "").toLowerCase();
    if (ds && ds.kind === "2d") {
      if (/hsqc/.test(pp)) return "HSQC";
      if (/hmbc/.test(pp)) return "HMBC";
      return "unknown";
    }
    const nuc = ds && ds.nuc && ds.nuc[0];
    return nuc === "1H" ? "1H" : nuc === "13C" ? "13C" : "unknown";
  }

  async function loadBruker(src, opts) {
    opts = opts || {};
    const exps = await listExperiments(src);
    if (!exps.length) {
      fail("No Bruker experiment found: there is no 'acqus' file (and no pdata folder with procs and 1r or 2rr). Open the experiment folder (the one holding acqus), or a zip of it.");
    }
    const exp = exps.find((e) => e.dir === opts.dir) || exps[0];
    const dir = exp.dir, warnings = [];
    const acqus = await optParams(src, join(dir, "acqus")), acqu2s = await optParams(src, join(dir, "acqu2s"));
    const pulprog = (acqus && acqus.PULPROG != null ? String(acqus.PULPROG) : "") || "";
    let pd = opts.pdata != null ? opts.pdata : exp.processed.includes(1) ? 1 : exp.processed[0];
    const wantRaw = !!opts.raw || pd == null;
    const common = { pulprog, experiments: exps, dir, warnings };
    if (!wantRaw) {
      const pdir = exp.bare ? dir : join(dir, "pdata/" + pd);
      const procs = await optParams(src, join(pdir, "procs")), proc2s = await optParams(src, join(pdir, "proc2s"));
      if (!procs) fail("pdata/" + pd + " has no procs file (processing parameters).");
      const two = has(src, join(pdir, "2rr"));
      if (!two && !has(src, join(pdir, "1r"))) fail("pdata/" + pd + " has neither 1r nor 2rr.");
      const r = readProcessed(await src.read(join(pdir, two ? "2rr" : "1r")), procs, proc2s, two ? 2 : 1);
      const sw = (p, k) => { if (!(p.SF > 0) || !(p.SW_p > 0) || p.OFFSET == null) fail("pdata/" + pd + " needs SF, SW_p and OFFSET in " + k + " to place the ppm axis."); };
      sw(procs, "procs");
      const dims = [makeAxis(nucOf(procs, nucOf(acqus, "1H")), procs.SF, procs.SW_p, procs.OFFSET, r.si[0])];
      if (two) { sw(proc2s, "proc2s"); dims.push(makeAxis(nucOf(proc2s, nucOf(acqu2s, "13C")), proc2s.SF, proc2s.SW_p, proc2s.OFFSET, r.si[1])); }
      const title = has(src, join(pdir, "title")) ? dec(await src.read(join(pdir, "title"))).trim().split(/\r?\n/)[0] : "";
      return Object.assign({ kind: two ? "2d" : "1d", origin: "topspin", title, nuc: dims.map((d) => d.nuc), dims, data: r.data, pdata: pd, mode: null,
        note: "TopSpin processed (pdata/" + pd + ")" }, common);
    }
    // raw
    if (!acqus) fail("Raw processing needs acqus (it is missing).");
    const two = has(src, join(dir, "ser")) || (!has(src, join(dir, "fid")) && !!acqu2s);
    const file = two ? "ser" : "fid";
    if (!has(src, join(dir, file))) fail("No processed data (pdata/<n>/" + (two ? "2rr" : "1r") + ") and no raw " + file + " in " + (dir || "the folder") + ".");
    const bundle = { acqus, acqu2s, procs: await optParams(src, join(dir, "pdata/" + (exp.processed[0] != null ? exp.processed[0] : 1) + "/procs")),
      proc2s: await optParams(src, join(dir, "pdata/" + (exp.processed[0] != null ? exp.processed[0] : 1) + "/proc2s")) };
    bundle[file] = await src.read(join(dir, file));
    const title = has(src, join(dir, "pdata/1/title")) ? dec(await src.read(join(dir, "pdata/1/title"))).trim().split(/\r?\n/)[0] : "";
    const run = (ov) => {
      const w = [];
      const r = two ? process2D(bundle, ov, w, pulprog) : process1D(bundle, ov, w);
      return Object.assign({ kind: two ? "2d" : "1d", origin: "accumol", title, nuc: r.dims.map((d) => d.nuc), dims: r.dims, data: r.data, mode: r.mode || null,
        magnitude: !!r.magnitude, phases: r.phases, note: "processed in AccuMol from the raw " + file + (r.mode ? " (" + r.mode + ")" : "") + ", window " + [].concat(r.window).join(" / "),
        pdata: null, overrides: ov }, common, { warnings: warnings.concat(w) });
    };
    const first = run({ phc0: opts.phc0, phc1: opts.phc1, magnitude: opts.magnitude, mirrorF1: opts.mirrorF1, phase: opts.phase });
    first.reprocess = (ov) => run(Object.assign({}, first.overrides, ov));
    return first;
  }

  // ---- display helpers ----------------------------------------------------------------------------------------
  // Pools a matrix to at most max1 x max2 cells, keeping the value of largest magnitude in each cell.
  function decimate2D(data, n1, n2, max1, max2) {
    const f1 = Math.max(1, Math.ceil(n1 / max1)), f2 = Math.max(1, Math.ceil(n2 / max2));
    if (f1 === 1 && f2 === 1) return { data, n1, n2, f1, f2 };
    const m1 = Math.ceil(n1 / f1), m2 = Math.ceil(n2 / f2), out = new Float32Array(m1 * m2);
    for (let i = 0; i < m1; i++) for (let j = 0; j < m2; j++) {
      let best = 0, ab = -1;
      for (let a = i * f1; a < Math.min(n1, (i + 1) * f1); a++) for (let c = j * f2; c < Math.min(n2, (j + 1) * f2); c++) {
        const v = data[a * n2 + c], av = Math.abs(v);
        if (av > ab) { ab = av; best = v; }
      }
      out[i * m2 + j] = best;
    }
    return { data: out, n1: m1, n2: m2, f1, f2 };
  }

  const api = { BrukerError, parseParams, zipSource, filesSource, mapSource, listExperiments, loadBruker, guessExperiment, decimate2D, readZipEntries, MODES,
    _fft: fft, _windowWeights: windowWeights, _groupDelay: groupDelay, _DSP: DSP };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PeptideBruker = api;
})(typeof self !== "undefined" ? self : this);
