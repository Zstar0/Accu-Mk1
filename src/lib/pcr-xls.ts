/**
 * Reads the .xls the QuantStudio 6 Flex exports: a true BIFF8 workbook inside
 * an OLE compound file, not text and not .xlsx. Port of Dennis's plate builder
 * `xls.js` (tools-dennis, 2026-11-11), which he checked against every export
 * in the lab's PCR Data folder. No library: the part of the format needed is
 * small.
 *
 *   readXls(bytes) -> { 'Sheet name': [[cell, ...], ...] }
 *
 * sheet[r] is spreadsheet row r + 1; an empty row is []; a missing cell is ''.
 * It throws an Error whose message is the sentence to show the tech.
 */
export type XlsCell = string | number | boolean
export type XlsSheets = Record<string, XlsCell[][]>

const NOT_XLS = 'This is not an Excel .xls file.'
const IS_XLSX =
  'Drop the .xls the QuantStudio exported, not the Data Results copy (.xlsx).'
const CUT = 'This .xls could not be read: it looks cut short or damaged.'

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

export function readXls(bytes: Uint8Array): XlsSheets {
  // .xlsx (and every other zip) starts "PK": the bench keeps a hand-edited
  // "... Data Results.xlsx" beside each raw export, and that is the wrong file.
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b)
    throw new Error(IS_XLSX)
  if (bytes.length < 512 || OLE.some((b, i) => bytes[i] !== b))
    throw new Error(NOT_XLS)
  let book: Uint8Array | null
  try {
    book = workbookBytes(bytes)
  } catch {
    throw new Error(CUT)
  }
  if (!book) throw new Error(NOT_XLS)
  try {
    return workbookSheets(book)
  } catch {
    throw new Error(CUT)
  }
}

const viewOf = (a: Uint8Array) =>
  new DataView(a.buffer, a.byteOffset, a.byteLength)

/** The compound file [MS-CFB]: find the "Workbook" stream. Sectors are chained
 *  through the FAT; a stream under 4096 bytes lives in the mini stream (the
 *  root entry's chain) and is chained through the mini FAT. */
function workbookBytes(u8: Uint8Array): Uint8Array | null {
  const dv = viewOf(u8)
  const secSize = 1 << dv.getUint16(30, true)
  const miniSize = 1 << dv.getUint16(32, true)
  if (secSize !== 512 && secSize !== 4096) throw new Error('sector size')
  const dirStart = dv.getInt32(48, true)
  const miniCutoff = dv.getUint32(56, true)
  const miniFatStart = dv.getInt32(60, true)
  const difatStart = dv.getInt32(68, true)
  const secOff = (n: number) => 512 + n * secSize
  const need = (off: number, len: number) => {
    if (off < 0 || off + len > u8.length) throw new Error('past the end')
  }

  const fatSecs: number[] = []
  for (let i = 0; i < 109; i++) {
    const s = dv.getInt32(76 + i * 4, true)
    if (s >= 0) fatSecs.push(s)
  }
  // A DIFAT chain can be no longer than the file has sectors.
  const maxSecs = Math.ceil(u8.length / secSize)
  for (let d = difatStart, guard = 0; d >= 0; guard++) {
    if (guard > maxSecs) throw new Error('bad DIFAT chain')
    const o = secOff(d)
    const n = secSize / 4 - 1
    need(o, secSize)
    for (let i = 0; i < n; i++) {
      const v = dv.getInt32(o + i * 4, true)
      if (v >= 0) fatSecs.push(v)
    }
    d = dv.getInt32(o + n * 4, true)
  }
  const fat: number[] = []
  for (const s of fatSecs) {
    const o = secOff(s)
    need(o, secSize)
    for (let i = 0; i < secSize / 4; i++) fat.push(dv.getInt32(o + i * 4, true))
  }
  const chain = (start: number): Uint8Array => {
    const parts: Uint8Array[] = []
    let s = start
    while (s >= 0) {
      const next = fat[s]
      if (next === undefined || parts.length > maxSecs)
        throw new Error('bad chain')
      need(secOff(s), secSize)
      parts.push(u8.subarray(secOff(s), secOff(s) + secSize))
      s = next
    }
    const out = new Uint8Array(parts.length * secSize)
    parts.forEach((p, i) => out.set(p, i * secSize))
    return out
  }

  const dir = chain(dirStart)
  const ddv = viewOf(dir)
  const utf16 = new TextDecoder('utf-16le')
  let rootStart: number | null = null
  let book: { start: number; size: number } | null = null
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = ddv.getUint16(o + 64, true)
    if (nameLen < 2 || nameLen > 64) continue
    const name = utf16.decode(dir.subarray(o, o + nameLen - 2))
    const type = dir[o + 66]
    const start = ddv.getInt32(o + 116, true)
    if (type === 5) rootStart = start
    else if (type === 2 && /^(workbook|book)$/i.test(name) && !book)
      book = { start, size: ddv.getUint32(o + 120, true) }
  }
  if (!book) return null
  if (book.size >= miniCutoff) {
    const all = chain(book.start)
    if (all.length < book.size) throw new Error('short stream')
    return all.subarray(0, book.size)
  }
  // A small workbook: through the mini stream.
  const mini = rootStart === null ? new Uint8Array(0) : chain(rootStart)
  const mdv = viewOf(
    miniFatStart >= 0 ? chain(miniFatStart) : new Uint8Array(0)
  )
  const out = new Uint8Array(book.size)
  let at = 0
  for (let s = book.start; s >= 0 && at < book.size; ) {
    if ((s + 1) * miniSize > mini.length) throw new Error('bad mini chain')
    const piece = mini.subarray(s * miniSize, (s + 1) * miniSize)
    out.set(piece.subarray(0, Math.min(piece.length, book.size - at)), at)
    at += miniSize
    s = mdv.getInt32(s * 4, true)
  }
  if (at < book.size) throw new Error('short mini stream')
  return out
}

interface Rec {
  type: number
  /** Where the record starts, and where its data starts. */
  at: number
  o: number
  len: number
}

/** The workbook stream [MS-XLS]: type (2 bytes), length (2 bytes), data. Read:
 *  BOUNDSHEET, SST + CONTINUE, and the cell records LABELSST, NUMBER, RK,
 *  MULRK, LABEL, FORMULA (+ STRING) and BOOLERR. The rest is skipped. */
function workbookSheets(wb: Uint8Array): XlsSheets {
  const dv = viewOf(wb)
  const recs: Rec[] = []
  for (let o = 0; o + 4 <= wb.length; ) {
    const len = dv.getUint16(o + 2, true)
    if (o + 4 + len > wb.length) throw new Error('record past the end')
    recs.push({ type: dv.getUint16(o, true), at: o, o: o + 4, len })
    o += 4 + len
  }
  const u16 = (r: Rec, i: number) => dv.getUint16(r.o + i, true)
  const u32 = (r: Rec, i: number) => dv.getUint32(r.o + i, true)
  const f64 = (r: Rec, i: number) => dv.getFloat64(r.o + i, true)
  const u8 = (o: number) => dv.getUint8(o)

  const utf16 = new TextDecoder('utf-16le')
  const text = (o: number, n: number, wide: boolean): string => {
    if (wide) return utf16.decode(wb.subarray(o, o + n * 2))
    let s = ''
    for (let i = 0; i < n; i++) s += String.fromCharCode(u8(o + i))
    return s
  }

  const sst = sharedStrings(recs, dv, text)

  // An RK number packs an integer or the top 30 bits of a double, maybe / 100.
  const rk = (v: number): number => {
    let n: number
    if (v & 2) n = v >> 2
    else {
      const tmp = new DataView(new ArrayBuffer(8))
      tmp.setUint32(4, v & 0xfffffffc, true)
      n = tmp.getFloat64(0, true)
    }
    return v & 1 ? n / 100 : n
  }

  const sheets: XlsSheets = {}
  for (const bs of recs.filter(r => r.type === 0x85)) {
    if (u8(bs.o + 5) !== 0) continue // 0 = worksheet; charts and macros skipped
    const name = text(bs.o + 8, u8(bs.o + 6), (u8(bs.o + 7) & 1) === 1)
    const start = recs.findIndex(r => r.at === u32(bs, 0))
    if (start < 0) throw new Error('sheet not found')
    const rows = new Map<number, XlsCell[]>()
    const put = (r: number, c: number, v: XlsCell) => {
      const row = rows.get(r) ?? []
      row[c] = v
      rows.set(r, row)
    }
    // A FORMULA whose result is the STRING record that follows it.
    let pending: [number, number] | null = null
    for (const r of recs.slice(start + 1)) {
      if (r.type === 0x0a) break
      switch (r.type) {
        case 0xfd:
          put(u16(r, 0), u16(r, 2), sst[u32(r, 6)] ?? '')
          break
        case 0x203:
          put(u16(r, 0), u16(r, 2), f64(r, 6))
          break
        case 0x27e:
          put(u16(r, 0), u16(r, 2), rk(u32(r, 6)))
          break
        case 0xbd:
          for (let k = 0; 4 + k * 6 + 6 <= r.len - 2; k++)
            put(u16(r, 0), u16(r, 2) + k, rk(u32(r, 4 + k * 6 + 2)))
          break
        case 0x204:
          put(
            u16(r, 0),
            u16(r, 2),
            text(r.o + 9, u16(r, 6), (u8(r.o + 8) & 1) === 1)
          )
          break
        case 0x06:
          if (u16(r, 12) !== 0xffff) put(u16(r, 0), u16(r, 2), f64(r, 6))
          else if (u8(r.o + 6) === 0) pending = [u16(r, 0), u16(r, 2)]
          else if (u8(r.o + 6) === 1)
            put(u16(r, 0), u16(r, 2), u8(r.o + 8) !== 0)
          break
        case 0x207:
          if (pending)
            put(...pending, text(r.o + 3, u16(r, 0), (u8(r.o + 2) & 1) === 1))
          pending = null
          break
        case 0x205:
          if (u8(r.o + 7) === 0) put(u16(r, 0), u16(r, 2), u8(r.o + 6) !== 0)
          break
      }
    }
    const last = Math.max(-1, ...rows.keys())
    sheets[name] = Array.from({ length: last + 1 }, (_, r) =>
      // Array.from fills the holes a skipped cell leaves.
      Array.from(rows.get(r) ?? [], v => v ?? '')
    )
  }
  return sheets
}

/** The shared-string table. A string's characters may run on into a CONTINUE
 *  record, which then starts with a fresh flags byte (the rest may switch
 *  between 8-bit and 16-bit characters). */
function sharedStrings(
  recs: Rec[],
  dv: DataView,
  text: (o: number, n: number, wide: boolean) => string
): string[] {
  const si = recs.findIndex(r => r.type === 0xfc)
  const head = recs[si]
  if (!head) return []
  const parts = [head]
  for (const r of recs.slice(si + 1)) {
    if (r.type !== 0x3c) break
    parts.push(r)
  }
  let p = 0
  let o = 8
  const part = (): Rec => {
    const r = parts[p]
    if (!r) throw new Error('strings cut short')
    return r
  }
  const next = () => {
    p++
    o = 0
  }
  const roll = () => {
    while (o >= part().len) next()
  }
  const read = (size: 1 | 2 | 4): number => {
    roll()
    const at = part().o + o
    o += size
    return size === 1
      ? dv.getUint8(at)
      : size === 2
        ? dv.getUint16(at, true)
        : dv.getUint32(at, true)
  }
  const out: string[] = []
  const unique = dv.getUint32(head.o + 4, true)
  for (let n = 0; n < unique; n++) {
    let left = read(2)
    const flags = read(1)
    let wide = (flags & 1) === 1
    const runs = flags & 8 ? read(2) : 0 // rich-text runs, skipped
    const ext = flags & 4 ? read(4) : 0 // phonetic block, skipped
    let s = ''
    while (left > 0) {
      if (o >= part().len) {
        next()
        wide = (dv.getUint8(part().o + o++) & 1) === 1
      }
      const size = wide ? 2 : 1
      const take = Math.min(left, Math.floor((part().len - o) / size))
      if (take <= 0) {
        o = part().len
        continue
      }
      s += text(part().o + o, take, wide)
      o += take * size
      left -= take
    }
    for (let skip = runs * 4 + ext; skip > 0; ) {
      roll()
      const t = Math.min(skip, part().len - o)
      o += t
      skip -= t
    }
    out.push(s)
  }
  return out
}
