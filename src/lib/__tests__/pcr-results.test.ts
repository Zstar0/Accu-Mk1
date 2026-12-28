// The rules are Dennis's (2026-11-09, 2026-11-11); the cases are his
// results.test.js, on made-up exports (src/test/qs-export.ts).
import { describe, expect, it } from 'vitest'
import { layoutPlates, type PcrSample } from '@/lib/pcr-plate'
import {
  applyPreview,
  clearHand,
  handLost,
  handPlate,
  idKey,
  isResultControl,
  judgePlate,
  mergeHand,
  orderPlates,
  parseCtInput,
  parseExport,
  RESULT_DEFAULTS,
  resultsCsvRows,
  setHand,
  setPlateCreated,
  standingResults,
  type PcrHandChange,
  type PcrPlateResult,
} from '@/lib/pcr-results'
import { readXls } from '@/lib/pcr-xls'
import {
  fakeExport,
  makeXls,
  type FakeExport,
  type FakeRow,
} from '@/test/qs-export'

const U = 'Undetermined'
const CLEAN: FakeRow = { id: 'NPC', bac: [U, 29], fun: [U, 30.9] }
const OK = (id: string): FakeRow => ({ id, bac: [U, 28.5], fun: [U, 27.8] })
const read = (rows: FakeRow[], more: Partial<FakeExport> = {}) =>
  parseExport(fakeExport({ rows, ...more }), 'x.xls')
const judge = (rows: FakeRow[], cut = RESULT_DEFAULTS) =>
  judgePlate(read(rows), cut)
const stored = (
  name: string,
  created: string,
  rows: FakeRow[],
  more: Partial<PcrPlateResult> = {}
): PcrPlateResult => ({
  ...parseExport(
    fakeExport({ name, created: `${created} PM PDT`, rows }),
    `${name}.xls`
  ),
  appliedAt: '2026-11-12T00:00:00.000Z',
  cutoffs: { ...RESULT_DEFAULTS },
  ...more,
})
const hand = (
  p: PcrPlateResult,
  id: string,
  target: 'bac' | 'fun',
  field: PcrHandChange['field'],
  value: PcrHandChange['value'],
  index = 0
) =>
  setHand(p, { control: isResultControl(id), id, target, index, field, value })
/** The first sample's row, or a named one. */
const row = (p: PcrPlateResult, id?: string) => {
  const r = judgePlate(p, p.cutoffs).samples.find(s => !id || s.id === id)
  if (!r) throw new Error('no row')
  return r
}

describe('parseExport', () => {
  it('reads a clean plate back through a real .xls', () => {
    const sheets = fakeExport({
      name: '2026-11-06 115132',
      created: '2026-11-06 11:51:32 AM PST',
      rows: [
        { ...CLEAN, well: ['A4', 'A9'] },
        {
          id: 'P-0101',
          bac: [39.883, 26.922],
          fun: [U, 27.946],
          well: ['A6', 'A7'],
          identity: 'Examplerelin',
          order: '9001',
          due: '2026-05-27',
          priority: 'Expedited',
        },
      ],
    })
    const p = parseExport(readXls(makeXls(sheets)), 'made.xls')
    expect(p).toMatchObject({
      key: '2026-11-06 115132',
      fileName: 'made.xls',
      experiment: { created: '2026-11-06 11:51:32', instrument: 'QS6FA_FAKE' },
      hasWells: true,
      wellCheck: { total: 4, mismatched: 0 },
      warnings: [],
    })
    expect(p.controls.map(e => e.id)).toEqual(['NPC'])
    expect(p.samples).toEqual([
      {
        id: 'P-0101',
        identity: 'Examplerelin',
        order: '9001',
        due: '2026-05-27',
        priority: 'Expedited',
        bac: [{ ct: 39.883, ipc: 26.922, pos: 'A6' }],
        fun: [{ ct: U, ipc: 27.946, pos: 'A7' }],
      },
    ])
  })

  it('a file sorted in Excel: wells out of step are counted, results still match by name', () => {
    const rows = [CLEAN]
    for (let i = 0; i < 16; i++)
      rows.push({
        id: `P-${5290 - i}`,
        bac: [i === 3 ? 39.883 : U, 27 + i / 10],
        fun: [U, 28 + i / 10],
      })
    const p = read(rows, { sorted: true })
    expect(p.wellCheck?.total).toBe(34)
    expect(p.wellCheck?.mismatched).toBeGreaterThan(20)
    const s = p.samples.find(e => e.id === 'P-5287') // i === 3
    expect([s?.bac[0]?.ct, s?.bac[0]?.ipc, s?.fun[0]?.ipc]).toEqual([
      39.883, 27.3, 28.3,
    ])
  })

  it('copes with no Well Position, extra columns and no Sample Setup', () => {
    const rows = [CLEAN, { ...OK('P-0101'), identity: 'X' }]
    const bare = read(rows, { noWells: true })
    expect([
      bare.hasWells,
      bare.wellCheck,
      bare.samples[0]?.bac[0]?.pos,
    ]).toEqual([false, null, ''])
    const p = read(rows, { extraCols: true, noSetup: true })
    expect([p.hasWells, p.wellCheck, p.samples[0]?.identity]).toEqual([
      true,
      null,
      '',
    ])
  })

  it('reads a Ct held as text, whatever the case, and refuses anything else', () => {
    const p = read([
      CLEAN,
      { id: 'P-0101', bac: ['28.454', ' UNDETERMINED '], fun: [U, '27.9'] },
    ])
    expect(p.samples[0]?.bac[0]).toEqual({ ct: 28.454, ipc: U, pos: 'B6' })
    expect(() => read([CLEAN, { id: 'P-0101', bac: ['abc', 28] }])).toThrow(
      'Unreadable CT "abc" for P-0101.'
    )
  })

  it('one sample whatever the case or spaces; two wells are kept', () => {
    const p = read([
      CLEAN,
      { id: ' p-0101 ', bac: [U, 28] },
      { id: 'P-0101', bac: [33.3, 27], fun: [U, 28] },
    ])
    expect(p.samples.map(e => [e.id, e.bac.length, e.fun.length])).toEqual([
      ['p-0101', 2, 1],
    ])
    expect(idKey(' p-0101 ')).toBe('P-0101')
  })

  it('numbered controls are controls; longer words are not', () => {
    const yes = ['NPC', 'npc 10-22', 'NTC', 'NPC2', 'NPC_2', 'NPC-A', 'npc.3']
    const no = ['NPCX', 'NTCs', 'NPCa1', 'P-0101', 'Negative']
    expect([...yes, ...no].filter(isResultControl)).toEqual(yes)
  })

  it('rows it cannot place are warnings, not results', () => {
    const sheets = fakeExport({ rows: [CLEAN, OK('P-0101')] })
    sheets.Results?.push(
      ['', 'Bacterial Target', U, 'H1'],
      ['', 'IPC', 30, 'H1'],
      ['P-0102', 'IPC', 30, 'H2']
    )
    const p = parseExport(sheets, 'x.xls')
    expect(p.samples.map(e => e.id)).toEqual(['P-0101'])
    expect(p.warnings).toEqual([
      '2 result rows have no sample name and were left out.',
      '1 IPC row has no target row before it and was left out.',
    ])
  })

  it('refuses an unknown target, a file with no Results table, an empty one', () => {
    expect(() => read([CLEAN], { bacName: 'Viral Target' })).toThrow(
      'Unknown target "Viral Target" in this export.'
    )
    expect(() => parseExport({ 'Sample Setup': [['a']] }, 'x.xls')).toThrow(
      /not a QuantStudio results export/
    )
    expect(() =>
      parseExport({ Results: [['Sample Name', 'Target Name', 'CT']] }, 'x.xls')
    ).toThrow(/no results in it/)
  })

  it('with no experiment name the file name is the key', () => {
    expect(read([CLEAN], { name: '  ' }).key).toBe('x.xls')
  })
})

describe('judgePlate', () => {
  it('pass, fail and invalid on a clean plate, cutoffs 37 and 37', () => {
    expect(RESULT_DEFAULTS).toEqual({ targetCt: 37, ipcCt: 37 })
    const j = judge([
      CLEAN,
      OK('P-0101'),
      { id: 'P-0102', bac: [39.9, 26.9], fun: [U, 27.9] }, // not below 37
      { id: 'P-0103', bac: [31.2, 27.4], fun: [U, 28.1] },
      { id: 'BW-0105', bac: [25, U], fun: [U, 28] }, // strong Ct, failed IPC
      { id: 'P-0106', bac: [36.999, 36.999], fun: [37, 37] },
    ])
    expect(j.samples.map(r => [r.verdict, r.reason])).toEqual([
      ['pass', ''],
      ['pass', ''],
      ['fail', 'bacterial detected'],
      ['invalid', 'bacterial: IPC failed'],
      ['fail', 'bacterial detected'],
    ])
    expect(j.samples[1]?.bac.why).toBe('Ct is 37 or above')
    expect(j.samples[4]?.fun.call).toBe('INV') // an IPC of exactly 37 is not below it
    expect(j.controls[0]?.verdict).toBeNull()
  })

  it('a dirty NPC invalidates its own target only', () => {
    const j = judge([
      { ...CLEAN, bac: [33.1, 28.7] },
      OK('P-0101'),
      { id: 'P-0103', bac: [31.2, 27.4], fun: [U, 28.1] },
      { id: 'P-0104', bac: [U, 28], fun: [30.5, 28] },
    ])
    expect(j.control.bac).toEqual({
      ok: false,
      none: false,
      why: ['NPC Ct 33.1'],
    })
    expect(j.control.fun.ok).toBe(true)
    expect(j.samples.map(r => [r.bac.call, r.fun.call, r.verdict])).toEqual([
      ['INV', 'ND', 'invalid'],
      ['INV', 'ND', 'invalid'],
      ['INV', 'D', 'fail'],
    ])
    expect(j.samples[0]?.reason).toBe('plate NPC, bacterial only')
    expect(j.samples[1]?.bac.fileCall).toBe('D') // what its own well read is still known
  })

  it("the NPC's own failed IPC invalidates too; an NPC Ct of 38 is clean", () => {
    const j = judge([{ ...CLEAN, fun: [U, 39.315] }, OK('P-0101')])
    expect(j.control.fun.why).toEqual(['NPC IPC 39.3'])
    expect(j.samples[0]?.reason).toBe('plate NPC, fungal only')
    const both = judge([
      { id: 'NPC', bac: [U, 37.9], fun: [U, U] },
      OK('P-0101'),
    ])
    expect(both.control.fun.why).toEqual(['NPC IPC Undetermined'])
    expect(both.samples[0]?.reason).toBe('plate NPC')
    expect(
      judge([{ ...CLEAN, bac: [38, 28.7] }, OK('P-0101')]).samples[0]?.verdict
    ).toBe('pass')
  })

  it('no NPC: nobody passes, the calls still show', () => {
    const j = judge([
      OK('P-0101'),
      { id: 'P-0103', bac: [31.2, 27.4], fun: [U, 28.1] },
    ])
    expect(j.control.present).toBe(false)
    expect(j.samples.map(r => [r.verdict, r.bac.call])).toEqual([
      ['nocontrol', 'ND'],
      ['nocontrol', 'D'],
    ])
  })

  it('a second control failing invalidates as well', () => {
    const j = judge([
      CLEAN,
      { id: 'NPC2', bac: [30, 28], fun: [U, 30] },
      OK('P-0101'),
    ])
    expect(j.control.bac.why).toEqual(['NPC2 Ct 30.0'])
    expect(j.samples.map(r => r.verdict)).toEqual(['invalid'])
  })

  it('a sample in two wells is judged on the worst', () => {
    const j = judge([
      CLEAN,
      OK('A'),
      { id: 'A', bac: [33.3, 27], fun: [U, 29] },
      OK('B'),
      { id: 'B', bac: [U, U], fun: [U, 29] },
      { id: 'C', bac: [30, U], fun: [U, 29] },
      { id: 'C', bac: [35, 28], fun: [U, 29] }, // an invalid well and a detected one
    ])
    expect(j.samples.map(r => [r.bac.call, r.verdict])).toEqual([
      ['D', 'fail'],
      ['INV', 'invalid'],
      ['D', 'fail'],
    ])
  })

  it('Detected beside an invalid target is a Fail; one target alone has no verdict', () => {
    const j = judge([
      CLEAN,
      { id: 'A', bac: [31.2, 27.4], fun: [U, U] },
      { id: 'B', bac: [U, 28] },
    ])
    expect(j.samples.map(r => r.verdict)).toEqual(['fail', null])
  })

  it('a well with no IPC row is invalid', () => {
    const sheets = fakeExport({ rows: [CLEAN, OK('P-0101')] })
    sheets.Results?.pop()
    const j = judgePlate(parseExport(sheets, 'x.xls'), RESULT_DEFAULTS)
    expect([j.samples[0]?.fun.call, j.samples[0]?.fun.why]).toEqual([
      'INV',
      'no IPC result',
    ])
  })

  it('changing a cutoff re-calls', () => {
    const rows = [
      CLEAN,
      { id: 'A', bac: [39.9, 26.9], fun: [U, 31] } as FakeRow,
    ]
    expect(judge(rows).samples[0]?.verdict).toBe('pass')
    expect(judge(rows, { targetCt: 40, ipcCt: 37 }).samples[0]?.verdict).toBe(
      'fail'
    )
    expect(judge(rows, { targetCt: 37, ipcCt: 30 }).control.fun.ok).toBe(false)
  })

  it('a Ct just under the cutoff is never shown rounded up onto it', () => {
    const j = judge([{ ...CLEAN, bac: [36.96, 28.7] }, OK('A')])
    expect(j.control.bac.why).toEqual(['NPC Ct 36.9'])
  })
})

describe('changes by hand', () => {
  const plate = () =>
    stored('exp', '2026-10-01 10:00:00', [
      { ...CLEAN, fun: [U, 39.3] },
      { id: 'P-0101', bac: [31.2, 27.4], fun: [U, 28.1] },
    ])

  it('a hand call beats the rules and the plate NPC; the file call is kept', () => {
    const before = plate()
    const p = hand(before, 'p-0101', 'bac', 'call', 'ND')
    expect(before).toEqual(plate()) // the old one is untouched
    expect(p.samples[0]?.bac[0]).toMatchObject({
      ct: 31.2,
      hand: { call: 'ND' },
    })
    expect(row(p).bac).toMatchObject({
      call: 'ND',
      byHand: true,
      fileCall: 'D',
    })
    expect(row(p).verdict).toBe('invalid') // fungal: the plate NPC
    expect(row(hand(p, 'P-0101', 'fun', 'call', 'ND')).verdict).toBe('pass')
  })

  it("typing over the NPC's IPC clears the plate", () => {
    const p = hand(
      hand(plate(), 'P-0101', 'bac', 'call', 'ND'),
      'NPC',
      'fun',
      'ipc',
      30.9
    )
    expect(row(p).verdict).toBe('pass')
  })

  it("a typed Ct drives the call; the file's own value or an undo clears it", () => {
    const base = hand(plate(), 'NPC', 'fun', 'ipc', 30.9)
    const p = hand(base, 'P-0101', 'fun', 'ct', 30.1)
    expect(row(p).fun).toMatchObject({
      call: 'D',
      byHand: true,
      fileCall: 'ND',
    })
    expect(hand(p, 'P-0101', 'fun', 'ct', U)).toEqual(base)
    expect(
      clearHand(p, { control: false, id: 'p-0101', target: 'fun' })
    ).toEqual(base)
  })

  it('picking the call the row gives anyway clears the hand call', () => {
    const p = hand(plate(), 'P-0101', 'bac', 'call', 'ND')
    expect(hand(p, 'P-0101', 'bac', 'call', 'D')).toEqual(plate())
    expect(hand(p, 'P-0101', 'bac', 'call', '')).toEqual(plate())
  })

  it('a hand Invalid on the NPC fails the plate, but not a hand call', () => {
    let p = stored('exp', '2026-10-01 10:00:00', [CLEAN, OK('A'), OK('B')])
    p = hand(p, 'NPC', 'bac', 'call', 'INV')
    p = hand(p, 'A', 'bac', 'call', 'ND')
    expect(judgePlate(p, p.cutoffs).control.bac.why).toEqual([
      'NPC set to Invalid by hand',
    ])
    expect([row(p, 'A').verdict, row(p, 'B').verdict]).toEqual([
      'pass',
      'invalid',
    ])
  })

  it('on a plate whose NPC failed, each well answers for itself', () => {
    let p = stored('exp', '2026-10-01 10:00:00', [
      { ...CLEAN, bac: [30, 28.7] },
      OK('A'),
      OK('A'),
      { id: 'C', bac: [U, 28], fun: [U, 28] },
      { id: 'C', bac: [25, 28], fun: [U, 28] },
    ])
    p = hand(p, 'A', 'bac', 'call', 'ND', 0)
    expect(row(p, 'A').bac.call).toBe('INV') // the other well is still the plate's
    p = hand(p, 'A', 'bac', 'call', 'ND', 1)
    expect(row(p, 'A').verdict).toBe('pass')
    // a hand Invalid on one well does not release the other's Ct of 25
    p = hand(p, 'C', 'bac', 'call', 'INV', 0)
    expect(row(p, 'C').verdict).toBe('invalid')
  })

  it('parseCtInput', () => {
    expect(['28.4', ' 37 ', 'Und', 'U', '', '  '].map(parseCtInput)).toEqual([
      28.4,
      37,
      U,
      U,
      '',
      '',
    ])
    for (const bad of ['abc', '-5', '45,2', '51', '0', '1e2'])
      expect(parseCtInput(bad)).toBeUndefined()
  })
})

describe('across plates', () => {
  it('a rerun replaces even a Fail and keeps it as history (rule 9)', () => {
    const a = stored('113616', '2026-10-29 11:36:16', [
      CLEAN,
      { id: 'PB-0126', bac: [U, 28], fun: [31.7, 28] },
      OK('P-0700'),
    ])
    const b = stored('152413 replates', '2026-10-29 15:24:13', [
      CLEAN,
      OK('pb-0126'),
    ])
    const s = standingResults([b, a])
    expect(s.get('PB-0126')?.map(e => [e.plate.key, e.row.verdict])).toEqual([
      ['113616', 'fail'],
      ['152413 replates', 'pass'],
    ])
    expect(s.get('P-0700')?.length).toBe(1)
    expect(s.has('NPC')).toBe(false)
    expect(applyPreview(b, [a])).toEqual({
      file: 'new',
      key: b.key,
      clash: false,
      removed: [],
      rows: [{ id: 'pb-0126', act: 'rerun', other: a.key }],
    })
    expect(applyPreview(a, [b]).rows[0]?.act).toBe('older')
  })

  it('the latest plate stands even when it is invalid', () => {
    const a = stored('first', '2026-10-01 10:00:00', [CLEAN, OK('A')])
    const b = stored('second', '2026-10-02 10:00:00', [
      CLEAN,
      { id: 'A', bac: [U, U], fun: [U, 28] },
    ])
    expect(standingResults([b, a]).get('A')?.at(-1)?.row.verdict).toBe(
      'invalid'
    )
  })

  it('plates set up at the same second fall back to when they were applied', () => {
    const at = (s: string) => ({ appliedAt: `2026-11-12T00:00:0${s}.000Z` })
    const a = stored('a', '2026-10-01 10:00:00', [CLEAN], at('5'))
    const b = stored('b', '2026-10-01 10:00:00', [CLEAN], at('1'))
    expect(orderPlates([a, b]).map(p => p.key)).toEqual(['b', 'a'])
  })

  it('re-applying: same is same, changed keeps hand changes and cutoffs', () => {
    const rows = (ct: number): FakeRow[] => [
      CLEAN,
      { id: 'A', bac: [ct, 27.4], fun: [U, 28.1] },
    ]
    const old = hand(
      stored('exp', '2026-10-01 10:00:00', rows(31.2), {
        cutoffs: { targetCt: 40, ipcCt: 37 },
      }),
      'A',
      'bac',
      'call',
      'ND'
    )
    const again = stored('exp', '2026-10-01 10:00:00', rows(31.2))
    expect(applyPreview(again, [old]).file).toBe('same')
    const edited = stored('exp', '2026-10-01 10:00:00', rows(30.9))
    expect(applyPreview(edited, [old]).file).toBe('changed')
    const merged = mergeHand(old, edited)
    expect(merged.samples[0]?.bac[0]).toMatchObject({
      ct: 30.9,
      hand: { call: 'ND' },
    })
    expect(merged.cutoffs).toEqual({ targetCt: 40, ipcCt: 37 })
    expect(edited.samples[0]?.bac[0]?.hand).toBeUndefined()
  })

  it('two plates sharing an experiment name are kept apart', () => {
    const at = '2026-09-16 15:50:37'
    const a = stored('155037', at, [CLEAN, OK('A-1'), OK('A-2')])
    const b = stored('155037', at, [CLEAN, OK('B-1')], { fileName: '2.xls' })
    expect(applyPreview(b, [a])).toMatchObject({
      file: 'new',
      clash: true,
      key: '155037 · 2.xls',
      removed: [],
    })
    const kept = { ...b, key: '155037 · 2.xls', baseKey: b.key }
    const c = stored('155037', at, [CLEAN, OK('C-1')], { fileName: '2.xls' })
    expect(applyPreview(c, [a, kept]).key).toBe('155037 · 2.xls (2)')
    expect(applyPreview(b, [a, kept])).toMatchObject({
      file: 'same',
      key: kept.key,
    })
  })

  it('a re-export that dropped a sample says which results would go', () => {
    const at = '2026-10-01 10:00:00'
    const old = stored('exp', at, [CLEAN, OK('A'), OK('B')])
    const fresh = stored('exp', at, [CLEAN, OK('A'), OK('C')])
    expect(applyPreview(fresh, [old])).toMatchObject({
      file: 'changed',
      removed: ['B'],
    })
  })

  it('hand changes follow their well; the ones that cannot carry are listed', () => {
    const at = '2026-10-01 10:00:00'
    const a6: FakeRow = {
      id: 'A',
      bac: [33.3, 27],
      fun: [U, 28],
      well: ['A6', 'A7'],
    }
    const b6: FakeRow = {
      id: 'A',
      bac: [U, 28],
      fun: [U, 28],
      well: ['B6', 'B7'],
    }
    let old = stored('exp', at, [CLEAN, a6, b6, OK('B')])
    old = hand(old, 'A', 'bac', 'call', 'ND')
    old = hand(old, 'B', 'fun', 'ct', 30)
    // the same plate with the two wells in the other order, and B renamed
    const fresh = stored('exp', at, [CLEAN, b6, a6, OK('B-S03')])
    const wells = mergeHand(old, fresh).samples[0]?.bac
    expect(wells?.map(w => [w.pos, w.hand?.call])).toEqual([
      ['B6', undefined],
      ['A6', 'ND'],
    ])
    expect(handLost(old, fresh)).toEqual([{ id: 'B', target: 'fun' }])
    expect(handLost(old, old)).toEqual([])
  })

  it('CSV: a control row, the by-hand mark, and what replaced a row', () => {
    const a = hand(
      stored('run 1', '2026-10-29 11:36:16', [
        CLEAN,
        { id: 'A', bac: [U, 28], fun: [31.7, 28.25], order: '9100' },
        OK('B'),
      ]),
      'B',
      'bac',
      'ct',
      33
    )
    const b = stored('run 2', '2026-10-29 15:24:13', [CLEAN, OK('A')])
    const rows = resultsCsvRows(a, standingResults([a, b]))
    expect(rows.every(r => r.length === rows[0]?.length)).toBe(true)
    expect(rows[1]?.slice(2, 12)).toEqual([
      'NPC',
      '',
      '',
      U,
      '29',
      'Not detected',
      U,
      '30.9',
      'Not detected',
      '',
    ])
    expect(rows[2]?.slice(10, 16)).toEqual([
      'Detected',
      'Fail',
      'fungal detected',
      '',
      'no',
      'run 2: Pass',
    ])
    expect(rows[3]?.slice(11, 16)).toEqual([
      'Fail',
      'bacterial detected',
      'yes',
      'yes',
      '',
    ])
  })
})

describe('results by hand', () => {
  const sample = (n: number): PcrSample => ({
    itemId: n,
    id: `P-010${n}`,
    order: '9001',
    identity: 'Examplerelin',
    received: null,
    priority: 'default',
    assessment: { due: null, urgency: '', flagged: false, reasons: [] },
    frozen: null,
  })
  const created = '2026-11-06 09:00:00'
  const start = (
    only: string[],
    kind: 'mid' | 'legacy' = 'mid'
  ): PcrPlateResult => ({
    ...handPlate(layoutPlates([1, 2, 3].map(sample), { kind }), 1, {
      created,
      only,
    }),
    appliedAt: '2026-11-06T17:00:00.000Z',
    cutoffs: RESULT_DEFAULTS,
  })

  it('only the chosen samples, the NPC always, in their own wells', () => {
    const p = start(['p-0103 ', 'P-0101'])
    expect(p.key).toBe('By hand 2026-11-06 090000 plate 1')
    expect(p.controls.map(e => e.id)).toEqual(['NPC'])
    expect(p.samples.map(e => [e.id, e.bac[0]?.pos, e.fun[0]?.pos])).toEqual([
      ['P-0101', 'A6', 'A7'],
      ['P-0103', 'C6', 'C7'],
    ])
    expect(start(['P-0101'], 'legacy').samples[0]?.fun[0]?.pos).toBe('A7')
    expect(() => start(['P-9999'])).toThrow(/None of the chosen samples/)
  })

  it('says nothing until called, then is judged by the rules', () => {
    let p = start(['P-0101'])
    expect(row(p).verdict).toBeNull()
    for (const id of ['NPC', 'P-0101'])
      for (const t of ['bac', 'fun'] as const) p = hand(p, id, t, 'call', 'ND')
    expect(row(p).verdict).toBe('pass')
  })

  it('is ordered by when it was run, which can be corrected', () => {
    const p = start(['P-0101'])
    const later = stored('run', '2026-11-06 13:00:00', [CLEAN, OK('P-0101')])
    expect(orderPlates([later, p])[0]).toBe(p)
    const back = setPlateCreated(p, '2026-11-03 10:30')
    expect([back?.experiment.created, back?.key]).toEqual([
      '2026-11-03 10:30:00',
      p.key,
    ])
    for (const bad of [
      '',
      'yesterday',
      '2026-13-01 10:00',
      '2026-02-30 10:00',
      '2026-11-03',
      '2026-11-03 25:00',
      '2026-11-03 24:00',
    ])
      expect(setPlateCreated(p, bad)).toBeNull()
  })
})
