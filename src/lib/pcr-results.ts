/**
 * PCR results from the QuantStudio export: reads the sheets of a raw results
 * export (pcr-xls.ts), gives each sample a call per target and one verdict by
 * the lab's rules, and says which plate's result stands after a rerun.
 *
 * Port of Dennis's plate builder `results.js` (tools-dennis, 2026-11-12). The
 * rules are his (2026-11-09, 2026-11-11), written down with the reasons in
 * docs/superpowers/specs/2026-11-11-qpcr-results-design.md of that repo. They
 * are NOT SOP-MICRO2601 Rev E's "NPC mean Ct ± 3": the lab calls a result from
 * fixed Ct cutoffs it can change.
 *
 * Logic only: no DOM, no fetch. Calls and verdicts are worked out each time
 * and never stored; a stored plate keeps readings and hand changes.
 */
import type { PcrLayout } from '@/lib/pcr-plate'
import type { XlsCell, XlsSheets } from '@/lib/pcr-xls'

/** null: nothing read (no IPC row, or a by-hand plate not yet filled in). */
export type Ct = number | 'Undetermined' | null
/** ND = Not detected, D = Detected, INV = Invalid. */
export type PcrCall = 'ND' | 'D' | 'INV'
export type PcrTarget = 'bac' | 'fun'
export type PcrVerdict = 'pass' | 'fail' | 'invalid' | 'nocontrol'
export const PCR_TARGETS: readonly PcrTarget[] = ['bac', 'fun']

/** A change made by hand. It sits beside the file's reading, never over it.
 *  The server stamps who and when, each field on its own. */
export interface PcrHand {
  ct?: Ct
  ipc?: Ct
  call?: PcrCall
  stamps?: Partial<Record<'ct' | 'ipc' | 'call', { at: string; by: string }>>
}
export interface PcrWell {
  ct: Ct
  ipc: Ct
  /** The well the export lists; '' when it has no Well Position column. */
  pos: string
  hand?: PcrHand
}
export interface PcrEntry {
  id: string
  identity: string
  order: string
  due: string
  priority: string
  bac: PcrWell[]
  fun: PcrWell[]
}
export interface PcrCutoffs {
  targetCt: number
  ipcCt: number
}
/** One plate as read from an export (or started by hand). */
export interface PcrReadPlate {
  key: string
  /** The name it was read under, when `key` had to be lengthened to keep two
   *  plates of one name apart. */
  baseKey?: string
  fileName: string
  experiment: {
    name: string
    /** 'YYYY-MM-DD HH:MM:SS' in lab clock time; plates are ordered by it. */
    created: string
    runEnd: string
    instrument: string
  }
  hasWells: boolean
  wellCheck: { total: number; mismatched: number } | null
  warnings: string[]
  controls: PcrEntry[]
  samples: PcrEntry[]
  byHand?: boolean
}
/** An applied plate: when it was applied and the cutoffs it is judged with
 *  (each keeps its own until someone presses Re-judge). */
export interface PcrPlateResult extends PcrReadPlate {
  appliedAt: string
  cutoffs: PcrCutoffs
}

/** What is stored of an applied plate: the server owns when it was applied. */
export type PcrPlatePayload = Omit<PcrPlateResult, 'appliedAt'>

/* ─── Reading the export ─────────────────────────────────────────────────────
 * Sheets "Sample Setup" and "Results", each about 43 lines of "name | value"
 * header and then a table. The table's line and its columns are not fixed, so
 * both are found by the header text. Results has two rows per well: the target
 * ("Bacterial Target" / "Fungal Target"), then that well's "IPC". */

/** Two IDs are the same sample when they match after trimming, whatever the case. */
export const idKey = (id: string | null | undefined): string =>
  String(id ?? '')
    .trim()
    .toUpperCase()

/** A plate control: a name that starts NPC or NTC and does not run on into a
 *  longer word ("NPC", "NPC 10-22", "NPC2", "NTC-1", not "NPCX"). An NTC is
 *  treated like the NPC (Dennis, 2026-11-11). */
export const isResultControl = (id: string): boolean =>
  /^(NPC|NTC)(?![A-Za-z])/i.test(id.trim())

const cellText = (v: XlsCell | undefined): string =>
  (v === undefined ? '' : String(v)).trim()

interface Table {
  at: number
  col: (name: string) => number
}
function findTable(rows: XlsCell[][], need: string[]): Table | null {
  for (const [at, row] of rows.entries()) {
    const head = row.map(cellText)
    if (need.every(n => head.includes(n)))
      return { at, col: name => head.indexOf(name) }
  }
  return null
}

const headerValue = (rows: XlsCell[][], upTo: number, key: string): string =>
  cellText(rows.slice(0, upTo).find(r => cellText(r[0]) === key)?.[1])

/** The CT cell: a number, or the text "Undetermined". Exports that went
 *  through Excel can hold the number as text. Anything else is refused. */
function readCt(v: XlsCell | undefined, sample: string): Ct {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const t = cellText(v)
  if (/^undetermined$/i.test(t)) return 'Undetermined'
  if (t !== '' && Number.isFinite(Number(t))) return Number(t)
  throw new Error(`Unreadable CT "${t}" for ${sample}.`)
}

function targetOf(name: string): PcrTarget | 'ipc' | null {
  if (/^ipc$/i.test(name)) return 'ipc'
  if (/bact/i.test(name)) return 'bac'
  if (/fung/i.test(name)) return 'fun'
  return null
}

/** "2026-10-29 15:24:13 PM PDT" -> "2026-10-29 15:24:13". Plates are ordered
 *  by when the experiment was set up, not by Experiment Run End Time, which
 *  the instrument writes on a 12-hour clock with an unreliable AM/PM. */
function createdStamp(text: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})/.exec(text)
  return m ? `${m[1]} ${(m[2] ?? '').padStart(2, '0')}:${m[3]}:${m[4]}` : ''
}

/** The sheets of an export -> the plate. Throws with a sentence for the tech. */
export function parseExport(sheets: XlsSheets, fileName: string): PcrReadPlate {
  const sheetNamed = (re: RegExp) =>
    Object.entries(sheets).find(([n]) => re.test(n.trim()))?.[1]
  const res = sheetNamed(/^results$/i)
  const rt = res && findTable(res, ['Sample Name', 'Target Name', 'CT'])
  if (!res || !rt)
    throw new Error(
      'This is not a QuantStudio results export: no Results sheet with Sample Name, Target Name and CT.'
    )

  const cName = rt.col('Sample Name')
  const cTarget = rt.col('Target Name')
  const cCt = rt.col('CT')
  const cWell = rt.col('Well Position')
  const hasWells = cWell >= 0

  const entries = new Map<string, PcrEntry>() // in order of first appearance
  const open = new Map<string, PcrWell>() // that sample's latest well still waiting for its IPC
  let noName = 0
  let orphanIpc = 0
  for (const row of res.slice(rt.at + 1)) {
    const name = cellText(row[cName])
    const tname = cellText(row[cTarget])
    if (!tname) continue
    if (!name) {
      noName++
      continue
    }
    const target = targetOf(tname)
    if (!target) throw new Error(`Unknown target "${tname}" in this export.`)
    const key = idKey(name)
    const ct = readCt(row[cCt], name)
    if (target === 'ipc') {
      const well = open.get(key)
      if (!well) {
        orphanIpc++
        continue
      }
      well.ipc = ct
      open.delete(key)
      continue
    }
    const entry = entries.get(key) ?? {
      id: name,
      identity: '',
      order: '',
      due: '',
      priority: '',
      bac: [],
      fun: [],
    }
    entries.set(key, entry)
    const well: PcrWell = {
      ct,
      ipc: null,
      pos: hasWells ? cellText(row[cWell]) : '',
    }
    entry[target].push(well)
    open.set(key, well)
  }
  if (!entries.size) throw new Error('This export has no results in it.')

  const warnings: string[] = []
  if (noName)
    warnings.push(
      noName === 1
        ? '1 result row has no sample name and was left out.'
        : `${noName} result rows have no sample name and were left out.`
    )
  if (orphanIpc)
    warnings.push(
      orphanIpc === 1
        ? '1 IPC row has no target row before it and was left out.'
        : `${orphanIpc} IPC rows have no target row before it and were left out.`
    )

  const name = headerValue(res, rt.at, 'Experiment Name')
  const all = [...entries.values()]
  return {
    key: name || fileName.trim(),
    fileName,
    experiment: {
      name,
      created: createdStamp(headerValue(res, rt.at, 'Date Created')),
      runEnd: headerValue(res, rt.at, 'Experiment Run End Time'),
      instrument: headerValue(res, rt.at, 'Instrument Name'),
    },
    hasWells,
    wellCheck: readSetup(sheetNamed(/^sample setup$/i), entries, hasWells),
    warnings,
    controls: all.filter(e => isResultControl(e.id)),
    samples: all.filter(e => !isResultControl(e.id)),
  }
}

/** Sample Setup: what each sample is (the worksheet's own columns ride along
 *  when the setup was imported from its QuantStudio file), written onto
 *  `entries`, and which wells the instrument was told it sits in. Some exports
 *  were sorted in Excel afterwards: rows in sample-name order, Well Position
 *  left in plate order. Results are matched by sample name either way; the
 *  returned well check only says so. */
function readSetup(
  setup: XlsCell[][] | undefined,
  entries: Map<string, PcrEntry>,
  hasWells: boolean
): PcrReadPlate['wellCheck'] {
  const st =
    setup && findTable(setup, ['Well Position', 'Sample Name', 'Target Name'])
  if (!setup || !st) return null
  const known = new Set<string>() // 'IDKEY|bac|A6'
  const cols = [
    ['identity', st.col('Identity')],
    ['order', st.col('Order')],
    ['due', st.col('Due')],
    ['priority', st.col('Priority')],
  ] as const
  for (const row of setup.slice(st.at + 1)) {
    const name = cellText(row[st.col('Sample Name')])
    const tname = cellText(row[st.col('Target Name')])
    if (!name || !tname) continue
    const e = entries.get(idKey(name))
    if (e)
      for (const [field, c] of cols)
        if (c >= 0 && !e[field]) e[field] = cellText(row[c])
    known.add(
      `${idKey(name)}|${targetOf(tname)}|${cellText(row[st.col('Well Position')])}`
    )
  }
  if (!hasWells) return null
  const check = { total: 0, mismatched: 0 }
  for (const [key, e] of entries)
    for (const t of PCR_TARGETS)
      for (const w of e[t]) {
        if (!w.pos) continue
        check.total++
        if (!known.has(`${key}|${t}|${w.pos}`)) check.mismatched++
      }
  return check
}

/* ─── Calling a plate ────────────────────────────────────────────────────────
 * Dennis's rules (2026-11-09, confirmed 2026-11-11):
 *   1. A well is valid when its IPC Ct is below the cutoff. At or above it, or
 *      Undetermined, the well is invalid, whatever the target shows.
 *   2. In a valid well a target Ct below the cutoff is Detected; Undetermined,
 *      or a Ct at or above the cutoff, is Not detected.
 *   3. A sample passes only when both wells are valid and Not detected.
 *      Detected is a Fail. An invalid well is Invalid, retest.
 *   4. The plate's NPC governs the plate, per target: an NPC that is Detected,
 *      or whose own IPC failed, invalidates every result for that target on
 *      the plate ("the NPC's own IPC rule stands").
 *   5. Only that target is invalidated; the other target's results stand.
 *   7. Each plate is judged by its own NPC; an NTC counts as one. */

/** "IPC Ct < 37 = well valid ... target Ct < 37 = Detected" (Dennis, 2026-11-09). */
export const RESULT_DEFAULTS: PcrCutoffs = { targetCt: 37, ipcCt: 37 }

export const TARGET_NAME: Record<PcrTarget, string> = {
  bac: 'bacterial',
  fun: 'fungal',
}
/** A detection in a valid well stands over an invalid sibling well. */
const WORST: readonly PcrCall[] = ['D', 'INV', 'ND']

/** One decimal, cut off rather than rounded: a Ct of 36.96 is below a cutoff
 *  of 37 and must not read "37.0" in the line that says why a plate failed. */
export const fmtCt = (v: Ct): string =>
  v === null
    ? '-'
    : typeof v === 'number'
      ? (Math.floor(v * 10 + 1e-9) / 10).toFixed(1)
      : v

/** Rules 1 and 2 for one well's readings. */
function ruleCall(
  ct: Ct,
  ipc: Ct,
  cut: PcrCutoffs
): { call: PcrCall; why: string } {
  if (!(typeof ipc === 'number' && ipc < cut.ipcCt))
    return { call: 'INV', why: ipc === null ? 'no IPC result' : 'IPC failed' }
  if (typeof ct === 'number' && ct < cut.targetCt) return { call: 'D', why: '' }
  return {
    call: 'ND',
    why: typeof ct === 'number' ? `Ct is ${cut.targetCt} or above` : '',
  }
}

export interface PcrWellView {
  ct: Ct
  ipc: Ct
  call: PcrCall | null
  byHand: boolean
  why: string
  /** The call itself was set by hand. */
  handCall: boolean
}

/** One well as it stands: the file's readings unless changed by hand. A hand
 *  call wins over the rules; a typed Ct or IPC Ct feeds them. A well with no
 *  Ct at all (a by-hand plate not yet filled in) says nothing. */
function wellView(w: PcrWell, cut: PcrCutoffs): PcrWellView {
  const h = w.hand ?? {}
  const ct = h.ct !== undefined ? h.ct : w.ct
  const ipc = h.ipc !== undefined ? h.ipc : w.ipc
  const byHand =
    h.ct !== undefined || h.ipc !== undefined || h.call !== undefined
  if (h.call) return { ct, ipc, call: h.call, byHand, why: '', handCall: true }
  if (ct === null)
    return { ct, ipc, call: null, byHand, why: '', handCall: false }
  return { ct, ipc, ...ruleCall(ct, ipc, cut), byHand, handCall: false }
}

export interface PcrTargetView {
  call: PcrCall | null
  why: string
  byHand: boolean
  /** The well that decides the call was called by hand. */
  handCall: boolean
  /** What the file's own readings say, hand changes and NPC aside. */
  fileCall: PcrCall | null
  decider: PcrWellView | null
  wells: PcrWellView[]
}

/** A sample's call for one target: the worst of its wells (a sample can sit in
 *  more than one). plateFailed: the plate's control failed for this target;
 *  then every well is Invalid whatever it read, except one whose call was set
 *  by hand, which answers for itself. Decided per well, so that a hand call on
 *  one well does not release the other. */
function targetView(
  wells: PcrWell[],
  cut: PcrCutoffs,
  plateFailed = false
): PcrTargetView {
  const views = wells.map(w => {
    const v = wellView(w, cut)
    return plateFailed && v.call !== null && !v.handCall
      ? { ...v, call: 'INV' as const, why: 'plate NPC' }
      : v
  })
  const worst = WORST.find(c => views.some(v => v.call === c))
  const pick = views.find(v => v.call !== null && v.call === worst) ?? null
  const fileCalls = wells
    .filter(w => w.ct !== null)
    .map(w => ruleCall(w.ct, w.ipc, cut).call)
  return {
    call: pick?.call ?? null,
    why: pick?.why ?? '',
    byHand: views.some(v => v.byHand),
    handCall: pick?.handCall ?? false,
    fileCall: WORST.find(c => fileCalls.includes(c)) ?? null,
    decider: pick,
    wells: views,
  }
}

export interface PcrControlState {
  ok: boolean
  /** No control on the plate has a result for this target. */
  none: boolean
  why: string[]
}
export interface PcrJudgedRow {
  id: string
  bac: PcrTargetView
  fun: PcrTargetView
  /** null on a control, and on a sample with a target not read yet. */
  verdict: PcrVerdict | null
  reason: string
}
export interface PcrJudgedPlate {
  control: Record<PcrTarget, PcrControlState> & { present: boolean }
  controls: PcrJudgedRow[]
  samples: PcrJudgedRow[]
}

type Judgeable = Pick<PcrReadPlate, 'controls' | 'samples'>

/** Every call, the plate-control state per target, and a verdict with its
 *  reason per sample. Nothing here is stored. */
export function judgePlate(plate: Judgeable, cut: PcrCutoffs): PcrJudgedPlate {
  const controls = plate.controls.map(e => ({
    id: e.id,
    bac: targetView(e.bac, cut),
    fun: targetView(e.fun, cut),
    verdict: null,
    reason: '',
  }))

  // Rule 4. Every control must read Not detected; one that is Detected or
  // Invalid fails the plate for that target. No control result at all is its
  // own state: nothing on the plate can be called a Pass.
  const stateOf = (t: PcrTarget): PcrControlState => {
    const why = controls.flatMap(c => {
      const v = c[t]
      if (v.call === 'D')
        return v.handCall
          ? `${c.id} set to Detected by hand`
          : `${c.id} Ct ${fmtCt(v.decider?.ct ?? null)}`
      if (v.call === 'INV') {
        if (v.handCall) return `${c.id} set to Invalid by hand`
        const ipc = v.decider?.ipc ?? null
        return ipc === null
          ? `${c.id} has no IPC result`
          : `${c.id} IPC ${fmtCt(ipc)}`
      }
      return []
    })
    const none = !controls.some(c => c[t].call !== null)
    return { ok: !none && why.length === 0, none, why }
  }
  const control = {
    present: controls.length > 0,
    bac: stateOf('bac'),
    fun: stateOf('fun'),
  }

  const samples = plate.samples.map((e): PcrJudgedRow => {
    const view = (t: PcrTarget) =>
      targetView(e[t], cut, !control[t].ok && !control[t].none)
    const row = { id: e.id, bac: view('bac'), fun: view('fun') }
    return { ...row, ...verdictOf(row, control) }
  })
  return { control, controls, samples }
}

function verdictOf(
  row: Record<PcrTarget, PcrTargetView>,
  control: PcrJudgedPlate['control']
): { verdict: PcrVerdict | null; reason: string } {
  const named = (c: PcrCall) => PCR_TARGETS.filter(t => row[t].call === c)
  if (PCR_TARGETS.every(t => row[t].call === null))
    return { verdict: null, reason: '' }
  if (control.bac.none || control.fun.none)
    return { verdict: 'nocontrol', reason: 'no NPC result on this plate' }
  // Detected in a valid well is a Fail even when the other target is invalid.
  const detected = named('D')
  if (detected.length)
    return {
      verdict: 'fail',
      reason: `${detected.map(t => TARGET_NAME[t]).join(' and ')} detected`,
    }
  const invalid = named('INV')
  if (invalid.length) {
    const only =
      invalid.length === 1 ? `, ${invalid.map(t => TARGET_NAME[t])} only` : ''
    return {
      verdict: 'invalid',
      reason: invalid.every(t => row[t].why === 'plate NPC')
        ? `plate NPC${only}`
        : invalid
            .map(
              t =>
                `${TARGET_NAME[t]}: ${row[t].handCall ? 'set by hand' : row[t].why}`
            )
            .join('; '),
    }
  }
  return PCR_TARGETS.every(t => row[t].call === 'ND')
    ? { verdict: 'pass', reason: '' }
    : { verdict: null, reason: '' }
}

/* ─── Changing data by hand ──────────────────────────────────────────────────
 * Dennis, 2026-11-11: "make sure that I have the ability to manually change
 * data". Any Ct, IPC Ct or call, on a sample or a control. */

/** What was typed into a Ct box -> a number, 'Undetermined', '' (cleared), or
 *  undefined when it is not a Ct (the page refuses it). */
export function parseCtInput(
  text: string
): number | 'Undetermined' | '' | undefined {
  const t = text.trim()
  if (t === '') return ''
  if (/^(u|und|undetermined)$/i.test(t)) return 'Undetermined'
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined
  const n = Number(t)
  return n > 0 && n <= 50 ? n : undefined // a 40- or 45-cycle run cannot pass 50
}

export interface PcrHandChange {
  control: boolean
  id: string
  target: PcrTarget
  index: number
  field: 'ct' | 'ipc' | 'call'
  /** '' removes the hand change. */
  value: number | 'Undetermined' | PcrCall | ''
}

/** One hand change -> a new plate. '' or the value the row would show anyway
 *  removes the hand change. */
export function setHand<P extends PcrPlateResult>(
  plate: P,
  change: PcrHandChange
): P {
  const { control, id, target, index, field, value } = change
  const next = structuredClone(plate)
  const list = control ? 'controls' : 'samples'
  const at = next[list].findIndex(e => idKey(e.id) === idKey(id))
  const well = next[list][at]?.[target][index]
  if (!well) return next
  const hand: PcrHand = { ...well.hand }
  if (field === 'call') {
    delete hand.call
    if (value) {
      // Would the row read this call without being told to?
      well.hand = hand
      const shown = judgePlate(next, next.cutoffs)[list][at]?.[target].wells[
        index
      ]?.call
      if (shown !== value) hand.call = value as PcrCall
    }
  } else
    hand[field] =
      value === '' || value === well[field] ? undefined : (value as Ct)
  if (
    hand.ct !== undefined ||
    hand.ipc !== undefined ||
    hand.call !== undefined
  )
    well.hand = hand
  else delete well.hand
  return next
}

/** Put one target of a row back to what the file read. */
export function clearHand<P extends PcrPlateResult>(
  plate: P,
  { control, id, target }: Pick<PcrHandChange, 'control' | 'id' | 'target'>
): P {
  const next = structuredClone(plate)
  next[control ? 'controls' : 'samples']
    .find(e => idKey(e.id) === idKey(id))
    ?.[target].forEach(w => delete w.hand)
  return next
}

/* ─── Across plates ──────────────────────────────────────────────────────────
 * Rule 9 (Dennis, 2026-11-11): when a sample is run again on a later plate,
 * that result replaces the first one, even a Detected one, which is put down
 * to contamination by the tech. So the result that stands is the one from the
 * sample's latest plate, whatever it is; earlier ones are history, kept. */

const plateStamp = (p: PcrPlateResult): string =>
  p.experiment.created || p.appliedAt.replace('T', ' ').slice(0, 19)

/** Oldest first: by when the experiment was set up, then by when applied. */
export function orderPlates<P extends PcrPlateResult>(plates: P[]): P[] {
  return [...plates].sort(
    (a, b) =>
      plateStamp(a).localeCompare(plateStamp(b)) ||
      a.appliedAt.localeCompare(b.appliedAt)
  )
}

export interface PcrStandingEntry<P = PcrPlateResult> {
  plate: P
  row: PcrJudgedRow
}
/** idKey -> that sample's results, oldest first; the last one stands. Only
 *  rows with a verdict count, and controls are not samples. */
export type PcrStanding<P = PcrPlateResult> = Map<string, PcrStandingEntry<P>[]>

export function standingResults<P extends PcrPlateResult>(
  plates: P[]
): PcrStanding<P> {
  const out: PcrStanding<P> = new Map()
  for (const plate of orderPlates(plates))
    for (const row of judgePlate(plate, plate.cutoffs).samples) {
      if (row.verdict === null) continue
      const k = idKey(row.id)
      out.set(k, [...(out.get(k) ?? []), { plate, row }])
    }
  return out
}

const readingsOf = (p: PcrReadPlate): string =>
  JSON.stringify(
    [p.controls, p.samples].map(list =>
      list.map(e => [
        idKey(e.id),
        ...PCR_TARGETS.map(t => e[t].map(w => [w.ct, w.ipc, w.pos])),
      ])
    )
  )

const baseKeyOf = (p: PcrReadPlate): string => p.baseKey ?? p.key

export interface PcrApplyPreview {
  /** The key to store it under. */
  key: string
  /** 'same': already applied with these readings; 'changed': the same plate
   *  applied before with different readings. */
  file: 'new' | 'same' | 'changed'
  /** Another plate with this experiment name is on file and this is not it. */
  clash: boolean
  /** For 'changed': samples on file that this export no longer has. */
  removed: string[]
  /** Per sample: its first result, a rerun that will stand, or older than a
   *  result already on file. */
  rows: { id: string; act: 'first' | 'rerun' | 'older'; other: string | null }[]
}

/** What applying a freshly read plate would do, before anything is stored.
 *
 *  Two different plates can carry one Experiment Name (the lab's folder has
 *  such a pair). A stored plate is THIS plate only if it has that name and
 *  shares a sample with it; otherwise the new one is kept beside it under
 *  "<name> · <file name>". */
export function applyPreview(
  fresh: PcrPlateResult,
  plates: PcrPlateResult[]
): PcrApplyPreview {
  const ids = new Set(fresh.samples.map(e => idKey(e.id)))
  const shared = (p: PcrPlateResult) =>
    p.samples.filter(e => ids.has(idKey(e.id))).length
  const named = plates.filter(p => baseKeyOf(p) === fresh.key)
  const same = named.filter(
    p => shared(p) > 0 || (!p.samples.length && !fresh.samples.length)
  )
  const readings = readingsOf(fresh)
  const existing =
    same.find(p => readingsOf(p) === readings) ??
    [...same].sort((a, b) => shared(b) - shared(a))[0] ??
    null
  const clash = !existing && named.length > 0
  let key = existing ? existing.key : fresh.key
  if (clash) {
    const taken = new Set(plates.map(p => p.key))
    const base = `${fresh.key} · ${fresh.fileName || 'another export'}`
    key = base
    for (let n = 2; taken.has(key); n++) key = `${base} (${n})`
  }
  const others = orderPlates(plates.filter(p => p !== existing))
  return {
    key,
    file: !existing
      ? 'new'
      : readingsOf(existing) === readings
        ? 'same'
        : 'changed',
    clash,
    removed: existing
      ? existing.samples.filter(e => !ids.has(idKey(e.id))).map(e => e.id)
      : [],
    rows: fresh.samples.map(e => {
      const latest = others
        .filter(p => p.samples.some(s => idKey(s.id) === idKey(e.id)))
        .at(-1)
      if (!latest) return { id: e.id, act: 'first', other: null }
      return {
        id: e.id,
        act: plateStamp(latest) > plateStamp(fresh) ? 'older' : 'rerun',
        other: latest.key,
      }
    }),
  }
}

/** For one sample and target, which stored well each fresh well continues. One
 *  well each side: that well. Otherwise by well position, because a re-export
 *  can list a sample's wells in another order. Without positions, by order. */
function wellsCarried(
  oldWells: PcrWell[],
  freshWells: PcrWell[]
): (PcrWell | undefined)[] {
  if (oldWells.length === 1 && freshWells.length === 1) return [oldWells[0]]
  const positioned = [...oldWells, ...freshWells].every(w => w.pos)
  return freshWells.map((w, i) =>
    positioned ? oldWells.find(o => o.pos === w.pos) : oldWells[i]
  )
}

/** Re-applying a plate whose readings changed: the fresh readings, with the
 *  stored plate's key, cutoffs and hand changes. */
export function mergeHand(
  old: PcrPlateResult,
  fresh: PcrPlateResult
): PcrPlateResult {
  const next = structuredClone(fresh)
  next.key = old.key
  if (old.baseKey) next.baseKey = old.baseKey
  next.cutoffs = { ...old.cutoffs }
  for (const list of ['controls', 'samples'] as const)
    for (const e of next[list]) {
      const was = old[list].find(o => idKey(o.id) === idKey(e.id))
      if (!was) continue
      for (const t of PCR_TARGETS) {
        const carried = wellsCarried(was[t], e[t])
        e[t].forEach((w, i) => {
          const hand = carried[i]?.hand
          if (hand) w.hand = { ...hand }
        })
      }
    }
  return next
}

/** The hand changes on a stored plate that re-applying `fresh` cannot carry:
 *  the sample is no longer in the export, or its well is not. */
export function handLost(
  old: PcrPlateResult,
  fresh: PcrPlateResult
): { id: string; target: PcrTarget }[] {
  const lost: { id: string; target: PcrTarget }[] = []
  for (const list of ['controls', 'samples'] as const)
    for (const o of old[list]) {
      const now = fresh[list].find(e => idKey(e.id) === idKey(o.id))
      for (const t of PCR_TARGETS) {
        const kept = now ? wellsCarried(o[t], now[t]) : []
        if (o[t].some(w => w.hand && !kept.includes(w)))
          lost.push({ id: o.id, target: t })
      }
    }
  return lost
}

/* ─── Results by hand ────────────────────────────────────────────────────── */

/** An empty plate result from one plate of the worksheet's layout: its
 *  controls and the chosen samples (Dennis, 2026-11-12), one well per target,
 *  nothing read. The controls are never optional: without an NPC result no
 *  sample can read Pass. A sample not chosen is not on this plate, so whatever
 *  result it already has still stands.
 *
 *  created ('YYYY-MM-DD HH:MM:SS') is when the run was set up, in the lab's
 *  own clock time, the clock the instrument writes Date Created in. */
export function handPlate(
  L: PcrLayout,
  plateNo: number,
  { created, only }: { created: string; only: string[] }
): PcrReadPlate {
  const pl = L.plates.find(p => p.plate === plateNo)
  if (!pl) throw new Error(`This worksheet has no plate ${plateNo}.`)
  const chosen = new Set(only.map(idKey))
  const entries = [...pl.placements]
    .sort((a, b) => a.pos - b.pos)
    .map(
      (p): PcrEntry => ({
        id: p.id,
        identity: p.identity,
        order: p.order,
        due: p.assessment?.due ?? '',
        priority: p.assessment?.flagged ? p.assessment.reasons.join('; ') : '',
        bac: [{ ct: null, ipc: null, pos: `${p.row}${p.col}` }],
        fun: [{ ct: null, ipc: null, pos: `${p.row}${p.funCol}` }],
      })
    )
  const samples = entries.filter(
    e => !isResultControl(e.id) && chosen.has(idKey(e.id))
  )
  if (!samples.length)
    throw new Error(
      'None of the chosen samples is on this plate. Tick at least one.'
    )
  const key = `By hand ${created.slice(0, 10)} ${created.slice(11).replace(/:/g, '')} plate ${plateNo}`
  return {
    key,
    fileName: '',
    experiment: { name: key, created, runEnd: '', instrument: '' },
    hasWells: true,
    wellCheck: null,
    warnings: [],
    controls: entries.filter(e => isResultControl(e.id)),
    samples,
    byHand: true,
  }
}

/** Correct when a by-hand plate was run ('YYYY-MM-DD HH:MM', seconds
 *  optional) -> a new plate, or null when the text is not a date and time.
 *  Without this, results typed in today for last week's run would stand over
 *  a rerun made since. The key does not change. */
export function setPlateCreated<P extends PcrPlateResult>(
  plate: P,
  text: string
): P | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(
    text.trim()
  )
  if (!m) return null
  const [, day = '', h = '', mi = '', s = '00'] = m
  const time = `${h.padStart(2, '0')}:${mi}:${s}`
  const iso = `${day}T${time}.000Z`
  const d = new Date(iso)
  // toISOString throws on an impossible time and rolls an impossible day over.
  if (Number.isNaN(d.getTime()) || d.toISOString() !== iso) return null
  return {
    ...plate,
    experiment: { ...plate.experiment, created: `${day} ${time}` },
  }
}

/* ─── Out ────────────────────────────────────────────────────────────────── */

export const VERDICT_TEXT: Record<PcrVerdict, string> = {
  pass: 'Pass',
  fail: 'Fail',
  invalid: 'Invalid, retest',
  nocontrol: 'No plate control',
}
export const CALL_TEXT: Record<PcrCall, string> = {
  ND: 'Not detected',
  D: 'Detected',
  INV: 'Invalid',
}

export const RESULTS_CSV_HEADER = [
  'Experiment',
  'Run end',
  'Sample ID',
  'Identity',
  'Order',
  'Bacterial Ct',
  'Bacterial IPC Ct',
  'Bacterial',
  'Fungal Ct',
  'Fungal IPC Ct',
  'Fungal',
  'Verdict',
  'Reason',
  'By hand',
  'Standing',
  'Replaced by',
  'Target cutoff',
  'IPC cutoff',
  'File',
]

/** One row per control and sample of a plate, as it reads on the page. A
 *  sample in two wells lists both values, "; " between them. */
export function resultsCsvRows(
  plate: PcrPlateResult,
  standing: PcrStanding
): string[][] {
  const judged = judgePlate(plate, plate.cutoffs)
  const cells = (v: PcrTargetView) => [
    v.wells.map(w => String(w.ct ?? '')).join('; '),
    v.wells.map(w => String(w.ipc ?? '')).join('; '),
    v.call ? CALL_TEXT[v.call] : '',
  ]
  const line = (entry: PcrEntry, row: PcrJudgedRow | undefined): string[] => {
    if (!row) return []
    const st = row.verdict ? standing.get(idKey(entry.id))?.at(-1) : undefined
    const stands = st?.plate.key === plate.key
    return [
      plate.experiment.name || plate.key,
      plate.experiment.runEnd,
      entry.id,
      entry.identity,
      entry.order,
      ...cells(row.bac),
      ...cells(row.fun),
      row.verdict ? VERDICT_TEXT[row.verdict] : '',
      row.reason,
      row.bac.byHand || row.fun.byHand ? 'yes' : '',
      st ? (stands ? 'yes' : 'no') : '',
      st && !stands
        ? `${st.plate.key}: ${st.row.verdict ? VERDICT_TEXT[st.row.verdict] : ''}`
        : '',
      String(plate.cutoffs.targetCt),
      String(plate.cutoffs.ipcCt),
      plate.fileName,
    ]
  }
  return [
    RESULTS_CSV_HEADER,
    ...plate.controls.map((e, i) => line(e, judged.controls[i])),
    ...plate.samples.map((e, i) => line(e, judged.samples[i])),
  ]
}
