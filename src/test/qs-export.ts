/**
 * Test helpers: a made-up QuantStudio results export, as sheets and as a real
 * BIFF8 .xls. The lab's own exports carry real sample IDs and never go in the
 * repo. Port of fake-export.js and make-xls.js from Dennis's plate builder.
 */
import type { XlsCell, XlsSheets } from '@/lib/pcr-xls'

type Reading = [ct: XlsCell, ipc: XlsCell]
export interface FakeRow {
  id: string
  bac?: Reading
  fun?: Reading
  well?: [string, string]
  identity?: string
  order?: string
  due?: string
  priority?: string
}
export interface FakeExport {
  rows: FakeRow[]
  name?: string
  created?: string
  runEnd?: string
  /** Results rows in sample-name order, Well Position left in plate order. */
  sorted?: boolean
  noWells?: boolean
  extraCols?: boolean
  noSetup?: boolean
  bacName?: string
}

export function fakeExport(spec: FakeExport): XlsSheets {
  const header: XlsCell[][] = [
    ['Block Type', 'Fast 96-Well Block (0.1mL)'],
    ['Chemistry', 'TAQMAN'],
    ['Date Created', spec.created ?? '2026-05-22 11:01:10 AM PDT'],
    ['Experiment Comment'],
    ['Experiment Name', spec.name ?? '2026-05-22 110110'],
    ['Experiment Run End Time', spec.runEnd ?? '2026-05-22 06:50:03 AM PDT'],
    ['Instrument Name', 'QS6FA_FAKE'],
    [],
  ]
  const lines = spec.rows.flatMap((r, i) => {
    const row = 'ABCDEFGH'[i % 8]
    const n = Math.floor(i / 8)
    const [bacWell, funWell] = r.well ?? [`${row}${6 - n}`, `${row}${7 + n}`]
    return [
      ...(r.bac
        ? [
            {
              r,
              target: spec.bacName ?? 'Bacterial Target',
              v: r.bac,
              well: bacWell,
            },
          ]
        : []),
      ...(r.fun
        ? [{ r, target: 'Fungal Target', v: r.fun, well: funWell }]
        : []),
    ]
  })
  const wells = lines.flatMap(l => [l.well, l.well])
  let triples = lines.flatMap(l => [
    [l.r.id, l.target, l.v[0]],
    [l.r.id, 'IPC', l.v[1]],
  ])
  if (spec.sorted)
    triples = [...triples].sort((a, b) =>
      String(a[0]).localeCompare(String(b[0]))
    )
  const sheets: XlsSheets = {
    Results: [
      ...header,
      [
        'Sample Name',
        'Target Name',
        'CT',
        ...(spec.noWells ? [] : ['Well Position']),
        ...(spec.extraCols ? ['THOLDFAIL'] : []),
      ],
      ...triples.map((t, i) => [
        ...t,
        ...(spec.noWells ? [] : [wells[i] ?? '']),
        ...(spec.extraCols ? ['Y'] : []),
      ]),
    ],
  }
  if (!spec.noSetup)
    sheets['Sample Setup'] = [
      ...header,
      [
        'Well Position',
        'Well',
        'Sample Name',
        'Order',
        'Target Name',
        'Due',
        'Identity',
        'Priority',
      ],
      ['A1', 1, '', '', '', '', '', ''],
      ...lines.flatMap(({ r, target, well }) =>
        [target, 'IPC'].map(t => [
          well,
          0,
          r.id,
          r.order ?? '',
          t,
          r.due ?? '',
          r.identity ?? '',
          r.priority ?? '',
        ])
      ),
    ]
  return sheets
}

const le = (size: number, write: (dv: DataView) => void): Uint8Array => {
  const out = new Uint8Array(size)
  write(new DataView(out.buffer))
  return out
}
const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
const record = (type: number, data: Uint8Array): Uint8Array =>
  join([
    le(4, dv => {
      dv.setUint16(0, type, true)
      dv.setUint16(2, data.length, true)
    }),
    data,
  ])
const utf16 = (s: string): number[] =>
  s.split('').flatMap(c => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])

/** The shared-string table as one SST record plus CONTINUE records. */
function sstRecords(strings: string[], limit: number): Uint8Array[] {
  const records: Uint8Array[] = []
  let cur = [
    ...le(8, dv => {
      dv.setUint32(0, strings.length, true)
      dv.setUint32(4, strings.length, true)
    }),
  ]
  const flush = () => {
    records.push(record(records.length ? 0x3c : 0xfc, new Uint8Array(cur)))
    cur = []
  }
  for (const s of strings) {
    const wide = s.split('').some(c => c.charCodeAt(0) > 255)
    const per = wide ? 2 : 1
    if (cur.length + 3 + per > limit) flush()
    cur.push(s.length & 0xff, s.length >> 8, wide ? 1 : 0)
    for (let i = 0; i < s.length; ) {
      let fit = Math.floor((limit - cur.length) / per)
      if (fit <= 0) {
        flush()
        cur.push(wide ? 1 : 0) // a cut string resumes with its flags byte
        fit = Math.floor((limit - cur.length) / per)
      }
      const piece = s.slice(i, i + fit)
      cur.push(
        ...(wide ? utf16(piece) : piece.split('').map(c => c.charCodeAt(0)))
      )
      i += piece.length
    }
  }
  flush()
  return records
}

/** numbers: 'rk' writes whole numbers and two-decimal numbers as RK records. */
export interface MakeXlsOptions {
  splitSst?: boolean
  numbers?: 'double' | 'rk'
  /** Put the workbook in the mini stream, as Excel does under 4096 bytes. */
  mini?: boolean
}

function workbookStream(sheets: XlsSheets, opts: MakeXlsOptions): Uint8Array {
  const strings: string[] = []
  const index = new Map<string, number>()
  const sst = (s: string): number => {
    const at = index.get(s) ?? strings.length
    if (at === strings.length) {
      index.set(s, at)
      strings.push(s)
    }
    return at
  }
  const bof = (kind: number) =>
    record(
      0x809,
      le(16, dv => {
        dv.setUint16(0, 0x600, true)
        dv.setUint16(2, kind, true)
      })
    )
  const eof = record(0x0a, new Uint8Array(0))
  const streams = Object.values(sheets).map(rows =>
    join([
      bof(0x10),
      ...rows.flatMap((row, r) =>
        row.flatMap((v, c) => {
          if (v === '') return []
          const at = (dv: DataView) => {
            dv.setUint16(0, r, true)
            dv.setUint16(2, c, true)
          }
          if (typeof v === 'number') {
            if (opts.numbers === 'rk')
              return record(
                0x27e,
                le(10, dv => {
                  at(dv)
                  dv.setInt32(
                    6,
                    Number.isInteger(v)
                      ? (v << 2) | 2
                      : (Math.round(v * 100) << 2) | 3,
                    true
                  )
                })
              )
            return record(
              0x203,
              le(14, dv => {
                at(dv)
                dv.setFloat64(6, v, true)
              })
            )
          }
          if (typeof v === 'boolean')
            return record(
              0x205,
              le(8, dv => {
                at(dv)
                dv.setUint8(6, v ? 1 : 0)
              })
            )
          return record(
            0xfd,
            le(10, dv => {
              at(dv)
              dv.setUint32(6, sst(v), true)
            })
          )
        })
      ),
      eof,
    ])
  )
  const strs = join(sstRecords(strings, opts.splitSst ? 300 : 8224))
  const globals = (offsets: number[]) =>
    join([
      bof(0x05),
      ...Object.keys(sheets).map((name, i) =>
        record(
          0x85,
          join([
            le(8, dv => {
              dv.setUint32(0, offsets[i] ?? 0, true)
              dv.setUint8(6, name.length)
              dv.setUint8(7, 1) // 16-bit name
            }),
            new Uint8Array(utf16(name)),
          ])
        )
      ),
      strs,
      eof,
    ])
  let at = globals([]).length // BOUNDSHEET sizes do not depend on the offsets
  const offsets = streams.map(s => {
    const here = at
    at += s.length
    return here
  })
  return join([globals(offsets), ...streams])
}

const SEC = 512
const pad = (a: Uint8Array): Uint8Array => {
  const out = new Uint8Array(Math.ceil(a.length / SEC) * SEC)
  out.set(a)
  return out
}

export function makeXls(
  sheets: XlsSheets,
  opts: MakeXlsOptions = {}
): Uint8Array<ArrayBuffer> {
  const stream = workbookStream(sheets, opts)
  if (opts.mini && stream.length >= 4096) throw new Error('too big for mini')
  const size = opts.mini ? stream.length : Math.max(stream.length, 4096)
  const body = pad(join([stream, new Uint8Array(size - stream.length)]))
  const n = body.length / SEC
  const minis = Math.ceil(size / 64)
  const miniFat = opts.mini
    ? pad(
        le(minis * 4, dv => {
          for (let i = 0; i < minis; i++)
            dv.setInt32(i * 4, i === minis - 1 ? -2 : i + 1, true)
        })
      )
    : new Uint8Array(0)
  const m = miniFat.length / SEC
  let f = 1
  while (n + m + 1 + f > f * (SEC / 4)) f++
  const dirSec = n + m
  const fat = le(f * SEC, dv => {
    for (let i = 0; i < f * (SEC / 4); i++) dv.setInt32(i * 4, -1, true)
    const link = (from: number, count: number) => {
      for (let i = 0; i < count; i++)
        dv.setInt32((from + i) * 4, i === count - 1 ? -2 : from + i + 1, true)
    }
    link(0, n)
    link(n, m)
    link(dirSec, 1)
    for (let i = 0; i < f; i++) dv.setInt32((dirSec + 1 + i) * 4, -3, true)
  })
  const dir = le(SEC, dv => {
    const entry = (
      o: number,
      name: string,
      type: number,
      start: number,
      len: number
    ) => {
      utf16(name).forEach((b, i) => dv.setUint8(o + i, b))
      dv.setUint16(o + 64, name.length * 2 + 2, true)
      dv.setUint8(o + 66, type)
      dv.setInt32(o + 116, start, true)
      dv.setUint32(o + 120, len, true)
    }
    entry(0, 'Root Entry', 5, opts.mini ? 0 : -2, opts.mini ? n * SEC : 0)
    entry(128, 'Workbook', 2, 0, size)
  })
  const head = le(SEC, dv => {
    ;[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((b, i) =>
      dv.setUint8(i, b)
    )
    dv.setUint16(30, 9, true) // 512-byte sectors
    dv.setUint16(32, 6, true) // 64-byte mini sectors
    dv.setUint32(44, f, true)
    dv.setInt32(48, dirSec, true)
    dv.setUint32(56, 4096, true)
    dv.setInt32(60, opts.mini ? n : -2, true)
    dv.setInt32(68, -2, true) // no DIFAT sectors
    for (let i = 0; i < 109; i++)
      dv.setInt32(76 + i * 4, i < f ? dirSec + 1 + i : -1, true)
  })
  const bytes = join([head, body, miniFat, dir, fat])
  return new Uint8Array(bytes)
}
