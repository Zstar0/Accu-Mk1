import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { PcrStoredPlate } from '@/hooks/use-pcr-results'
import {
  CALL_TEXT,
  clearHand,
  fmtCt,
  idKey,
  judgePlate,
  parseCtInput,
  PCR_TARGETS,
  setHand,
  setPlateCreated,
  TARGET_NAME,
  VERDICT_TEXT,
  type Ct,
  type PcrCall,
  type PcrCutoffs,
  type PcrEntry,
  type PcrHandChange,
  type PcrJudgedPlate,
  type PcrJudgedRow,
  type PcrPlateResult,
  type PcrReadPlate,
  type PcrStanding,
  type PcrTarget,
  type PcrVerdict,
} from '@/lib/pcr-results'

export const RESULT_TH =
  'bg-muted/60 px-2 pb-[7px] pt-2 text-left align-bottom text-[9.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground whitespace-nowrap border-b'
export const RESULT_TD =
  'border-b border-border/60 px-2 py-[5px] align-top text-[13px]'
const WHY = 'mt-0.5 text-[11px] leading-tight text-muted-foreground'
const LINK = 'text-[11px] underline underline-offset-2 hover:text-foreground'

const PILL: Record<PcrVerdict, string> = {
  pass: 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  fail: 'border-red-600/50 bg-red-500/10 text-red-800 dark:text-red-300',
  invalid:
    'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  nocontrol:
    'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
}

export function VerdictPill({
  verdict,
  title,
}: {
  verdict: PcrVerdict
  title?: string
}) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-[3px] border px-1.5 py-px text-[11px] font-semibold ${PILL[verdict]}`}
      title={title}
    >
      {VERDICT_TEXT[verdict]}
    </span>
  )
}

const TONE = {
  ok: PILL.pass,
  warn: PILL.invalid,
  bad: PILL.fail,
}
export function Banner({
  tone,
  children,
}: {
  tone: keyof typeof TONE
  children: ReactNode
}) {
  return (
    <p className={`rounded-[4px] border px-2.5 py-1.5 text-xs ${TONE[tone]}`}>
      {children}
    </p>
  )
}

/** Whether the plate's NPC lets its results count, and what the file itself
 *  has to say (wells out of step, rows left out). */
export function PlateBanners({
  plate,
  judged,
}: {
  plate: PcrReadPlate
  judged: PcrJudgedPlate
}) {
  const { control, controls } = judged
  const reading = (t: PcrTarget) =>
    controls
      .flatMap(c => c[t].wells)
      .map(w =>
        w.ct === null ? 'set by hand' : `${fmtCt(w.ct)} (IPC ${fmtCt(w.ipc)})`
      )
      .join(', ')
  const check = plate.wellCheck
  return (
    <>
      {!control.present || control.bac.none || control.fun.none ? (
        <Banner tone="warn">
          {control.present
            ? 'The NPC has no result for both targets yet. Nothing on this plate can read Pass until it does.'
            : 'No NPC on this plate. Nothing on it can read Pass.'}
        </Banner>
      ) : control.bac.ok && control.fun.ok ? (
        <Banner tone="ok">
          <b>NPC is clean.</b> Bacterial {reading('bac')}, fungal{' '}
          {reading('fun')}. Results on this plate count.
        </Banner>
      ) : (
        PCR_TARGETS.filter(t => !control[t].ok).map(t => {
          const other = t === 'bac' ? 'fun' : 'bac'
          return (
            <Banner key={t} tone="bad">
              <b>NPC failed for {TARGET_NAME[t]}.</b>{' '}
              {control[t].why.join('; ')}. Every {TARGET_NAME[t]} result on this
              plate is invalid.
              {control[other].ok && ` The ${TARGET_NAME[other]} results stand.`}
            </Banner>
          )
        })
      )}
      {check && check.mismatched > 0 && (
        <Banner tone="warn">
          <b>Wells do not match.</b> {check.mismatched} of {check.total} results
          are listed against a different well than this file&apos;s own Sample
          Setup. It looks sorted after export. Results are matched by Sample ID.
        </Banner>
      )}
      {plate.warnings.map(w => (
        <Banner key={w} tone="warn">
          {w}
        </Banner>
      ))}
    </>
  )
}

/** A Ct as typed: Enter or leaving the box saves, Escape puts it back. What
 *  was typed stays on screen until the save lands or is refused. */
function CtBox({
  value,
  label,
  byHand,
  onCommit,
}: {
  value: Ct
  label: string
  byHand: boolean
  onCommit: (text: string) => Promise<void>
}) {
  const shown =
    value === null
      ? ''
      : String(
          typeof value === 'number' ? Math.round(value * 1000) / 1000 : value
        )
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      type="text"
      aria-label={label}
      title={`${label}. Type a number or Undetermined.`}
      spellCheck={false}
      autoComplete="off"
      value={draft ?? shown}
      className={`h-6 w-[6.2rem] rounded-[3px] border bg-transparent px-1 font-mono text-[12px] tabular-nums focus:border-teal-500 focus:outline-none ${byHand ? 'border-amber-500 bg-amber-500/10' : 'border-transparent hover:border-border'}`}
      onChange={e => setDraft(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setDraft(null)
      }}
      onBlur={() => {
        if (draft === null) return
        if (draft.trim() === shown) {
          setDraft(null)
          return
        }
        const sent = draft
        // Only what was sent is cleared, not something typed since.
        void onCommit(sent).finally(() =>
          setDraft(d => (d === sent ? null : d))
        )
      }}
    />
  )
}

type Change = (make: (p: PcrStoredPlate) => PcrPlateResult) => Promise<void>

/** One target of one row: the readings of its wells, then their calls. */
function TargetCells({
  entry,
  target,
  row,
  control,
  readOnly,
  onChange,
  onNote,
}: {
  entry: PcrEntry
  target: PcrTarget
  row: PcrJudgedRow
  control: boolean
  readOnly: boolean
  onChange: Change
  onNote: (text: string, bad?: boolean) => void
}) {
  const view = row[target]
  const wells = entry[target]
  const name = TARGET_NAME[target]
  const who = { control, id: entry.id, target }
  const set = (
    index: number,
    field: PcrHandChange['field'],
    value: PcrHandChange['value']
  ) => onChange(p => setHand(p, { ...who, index, field, value }))
  const typed = async (index: number, field: 'ct' | 'ipc', text: string) => {
    const value = parseCtInput(text)
    if (value === undefined)
      onNote(
        'Type a Ct as a number, or Undetermined. Nothing was changed.',
        true
      )
    else await set(index, field, value)
  }
  const hands = wells.flatMap(w => (w.hand ? [w.hand] : []))
  const stamps = hands.flatMap(h =>
    (['ct', 'ipc', 'call'] as const).flatMap(field => {
      const s = h[field] === undefined ? undefined : h.stamps?.[field]
      return s ? [{ ...s, field }] : []
    })
  )
  const fileWells = wells.filter(w => w.ct !== null)
  return (
    <>
      <td className={`${RESULT_TD} whitespace-nowrap`}>
        {!wells.length && '-'}
        {wells.map((w, i) => {
          const v = view.wells[i]
          if (!v) return null
          if (readOnly)
            return (
              <div key={i} className="font-mono text-[12px] tabular-nums">
                {fmtCt(v.ct)} · {fmtCt(v.ipc)}
              </div>
            )
          const at = w.pos ? ` (well ${w.pos})` : ''
          return (
            <div key={i} className="flex gap-1">
              <CtBox
                value={v.ct}
                label={`${entry.id} ${name} Ct${at}`}
                byHand={w.hand?.ct !== undefined}
                onCommit={text => typed(i, 'ct', text)}
              />
              <CtBox
                value={v.ipc}
                label={`${entry.id} ${name} IPC Ct${at}`}
                byHand={w.hand?.ipc !== undefined}
                onCommit={text => typed(i, 'ipc', text)}
              />
            </div>
          )
        })}
      </td>
      <td className={RESULT_TD}>
        {wells.map((w, i) => {
          const call = view.wells[i]?.call ?? null
          if (readOnly) return <div key={i}>{call ? CALL_TEXT[call] : '-'}</div>
          return (
            <NativeSelect
              key={i}
              aria-label={`${entry.id} ${name} call${w.pos ? ` (well ${w.pos})` : ''}`}
              className={`h-6 py-0 pl-1.5 pr-8 text-xs ${call === 'D' ? 'font-semibold text-red-700 dark:text-red-300' : call === 'INV' ? 'text-amber-700 dark:text-amber-300' : ''}`}
              value={call ?? ''}
              onChange={e =>
                void set(i, 'call', e.target.value as PcrCall | '')
              }
            >
              {!call && <NativeSelectOption value="">-</NativeSelectOption>}
              {(['ND', 'D', 'INV'] as const).map(c => (
                <NativeSelectOption key={c} value={c}>
                  {CALL_TEXT[c]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )
        })}
        {view.why && <div className={WHY}>{view.why}</div>}
        {hands.length > 0 && (
          <div className={`${WHY} max-w-[15rem] whitespace-normal`}>
            <span
              className="font-semibold text-amber-700 dark:text-amber-300"
              title={stamps
                .map(
                  s =>
                    `${s.field === 'ct' ? 'Ct' : s.field === 'ipc' ? 'IPC Ct' : 'Call'}: ${s.by}, ${new Date(s.at).toLocaleString()}`
                )
                .join('\n')}
            >
              by hand
            </span>{' '}
            {[...new Set(stamps.map(s => s.by))].join(', ')}
            {view.fileCall &&
              `; file reads ${CALL_TEXT[view.fileCall]}, Ct ${fileWells.map(w => fmtCt(w.ct)).join('; ')}, IPC ${fileWells.map(w => fmtCt(w.ipc)).join('; ')}`}{' '}
            {!readOnly && (
              <button
                type="button"
                className={LINK}
                aria-label={`Undo the ${name} change on ${entry.id}`}
                title="Put this back to what the file read"
                onClick={() => void onChange(p => clearHand(p, who))}
              >
                undo
              </button>
            )}
          </div>
        )}
      </td>
    </>
  )
}

/** The verdict, and what became of it when the sample was run more than once. */
function VerdictCell({
  row,
  plateKey,
  standing,
  onSheet,
}: {
  row: PcrJudgedRow
  plateKey: string
  standing: PcrStanding
  onSheet: boolean
}) {
  const [open, setOpen] = useState(false)
  const results = standing.get(idKey(row.id)) ?? []
  const stands = results.at(-1)
  const replaced = !!row.verdict && !!stands && stands.plate.key !== plateKey
  return (
    <td className={RESULT_TD}>
      {row.verdict ? (
        <span className={replaced ? 'opacity-50' : ''}>
          <VerdictPill verdict={row.verdict} />
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">No verdict yet</span>
      )}
      {row.reason && <div className={WHY}>{row.reason}</div>}
      {!onSheet && <div className={WHY}>not on this worksheet</div>}
      {row.verdict && results.length > 1 && (
        <button
          type="button"
          className={`${LINK} block text-left text-muted-foreground`}
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
        >
          {replaced && stands?.row.verdict
            ? `replaced by ${stands.plate.key}: ${VERDICT_TEXT[stands.row.verdict]}`
            : 'rerun; this one stands'}
        </button>
      )}
      {open && (
        <ol
          className={`${WHY} space-y-0.5 border-l pl-2`}
          aria-label={`Every result for ${row.id}, oldest first`}
        >
          {results.map(r => (
            <li key={r.plate.key}>
              {r.plate.experiment.created.slice(0, 16)} · {r.plate.key}:{' '}
              <b>{r.row.verdict && VERDICT_TEXT[r.row.verdict]}</b>
              {r.row.reason && ` (${r.row.reason})`}
              {r === stands && ', stands'}
            </li>
          ))}
        </ol>
      )}
    </td>
  )
}

/** One applied plate: every Ct, IPC Ct and call can be changed by hand, marked
 *  as such with the file's own reading beside it (Dennis, 2026-11-11). */
export function PcrResultsPlate({
  plate,
  standing,
  cutoffs,
  sheetIds,
  readOnly,
  onChange,
  onNote,
}: {
  plate: PcrStoredPlate
  standing: PcrStanding
  /** The lab's current cutoffs; the plate keeps its own until re-judged. */
  cutoffs: PcrCutoffs
  /** idKeys of the samples on this worksheet. */
  sheetIds: Set<string>
  readOnly: boolean
  onChange: Change
  onNote: (text: string, bad?: boolean) => void
}) {
  const judged = judgePlate(plate, plate.cutoffs)
  const { targetCt, ipcCt } = plate.cutoffs
  const x = plate.experiment
  const outdated = targetCt !== cutoffs.targetCt || ipcCt !== cutoffs.ipcCt
  const line = (
    entry: PcrEntry,
    row: PcrJudgedRow | undefined,
    control: boolean
  ) =>
    row && (
      <tr
        key={`${control}-${entry.id}`}
        className={control ? 'bg-[#d9d9d9]/60 dark:bg-zinc-700/60' : ''}
      >
        <td
          className={`${RESULT_TD} whitespace-nowrap font-mono text-[12.5px]`}
        >
          {entry.id}
        </td>
        <td className={`${RESULT_TD} max-w-[160px]`}>
          <span className="block truncate" title={entry.identity}>
            {entry.identity || '-'}
          </span>
        </td>
        {PCR_TARGETS.map(target => (
          <TargetCells
            key={target}
            entry={entry}
            target={target}
            row={row}
            control={control}
            readOnly={readOnly}
            onChange={onChange}
            onNote={onNote}
          />
        ))}
        {control ? (
          <td className={`${RESULT_TD} text-xs text-muted-foreground`}>
            plate control
          </td>
        ) : (
          <VerdictCell
            row={row}
            plateKey={plate.key}
            standing={standing}
            onSheet={sheetIds.has(idKey(entry.id))}
          />
        )}
      </tr>
    )
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {plate.byHand
          ? 'Started by hand'
          : `Set up ${x.created || '?'} · run end ${x.runEnd || '?'} · ${x.instrument || 'instrument not named'} · file ${plate.fileName}`}
        {' · '}applied by {plate.appliedBy},{' '}
        {new Date(plate.appliedAt).toLocaleString()}
      </p>
      {plate.byHand && !readOnly && (
        <RunSetUp
          key={x.created}
          created={x.created}
          onSave={text => {
            if (setPlateCreated(plate, text))
              void onChange(p => setPlateCreated(p, text) ?? p)
            else
              onNote(
                'Type the date and time as 2026-11-06 09:00. Nothing was changed.',
                true
              )
          }}
        />
      )}
      {outdated && !readOnly ? (
        <Banner tone="warn">
          Judged with target below {targetCt}, IPC below {ipcCt}. The current
          setting is {cutoffs.targetCt} / {cutoffs.ipcCt}.{' '}
          <button
            type="button"
            className="font-semibold underline underline-offset-2"
            onClick={() =>
              void onChange(p => ({
                ...p,
                cutoffs: { targetCt: cutoffs.targetCt, ipcCt: cutoffs.ipcCt },
              }))
            }
          >
            Re-judge with the current cutoffs
          </button>
        </Banner>
      ) : (
        <p className="text-xs text-muted-foreground">
          Judged with target below {targetCt}, IPC below {ipcCt}.
        </p>
      )}
      <PlateBanners plate={plate} judged={judged} />
      <div className="overflow-x-auto rounded-[4px] border">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={RESULT_TH}>Sample ID</th>
              <th className={RESULT_TH}>Identity</th>
              <th className={RESULT_TH}>Bacterial Ct · IPC Ct</th>
              <th className={RESULT_TH}>Bacterial</th>
              <th className={RESULT_TH}>Fungal Ct · IPC Ct</th>
              <th className={RESULT_TH}>Fungal</th>
              <th className={RESULT_TH}>Verdict</th>
            </tr>
          </thead>
          <tbody>
            {plate.controls.map((e, i) => line(e, judged.controls[i], true))}
            {plate.samples.map((e, i) => line(e, judged.samples[i], false))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** When a by-hand plate was run. A later plate replaces an earlier one's
 *  result, so one entered after the fact needs its real date. */
function RunSetUp({
  created,
  onSave,
}: {
  created: string
  onSave: (text: string) => void
}) {
  const [text, setText] = useState(created.slice(0, 16))
  const changed = text.trim() !== created.slice(0, 16)
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <label className="flex items-center gap-1.5">
        Run set up
        <input
          type="text"
          value={text}
          spellCheck={false}
          className="h-6 w-36 rounded-[3px] border bg-card px-1 font-mono text-[12px] text-foreground"
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && changed) onSave(text)
            if (e.key === 'Escape') setText(created.slice(0, 16))
          }}
        />
      </label>
      {changed && (
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-[11px]"
          onClick={() => onSave(text)}
        >
          Save date
        </Button>
      )}
      <span>
        A later plate replaces an earlier one&apos;s result, so this must be
        when the plate was run.
      </span>
    </div>
  )
}
