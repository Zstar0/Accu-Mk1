import { useState } from 'react'
import { Download, Trash2, Upload } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import type { PcrResultsStore, PcrStoredPlate } from '@/hooks/use-pcr-results'
import { toCsv, type PcrLayout } from '@/lib/pcr-plate'
import {
  applyPreview,
  fmtCt,
  handLost,
  handPlate,
  idKey,
  judgePlate,
  mergeHand,
  orderPlates,
  parseExport,
  resultsCsvRows,
  TARGET_NAME,
  VERDICT_TEXT,
  type PcrCutoffs,
  type PcrEntry,
  type PcrJudgedRow,
  type PcrPlateResult,
  type PcrReadPlate,
  type PcrTargetView,
  type PcrVerdict,
} from '@/lib/pcr-results'
import { readXls } from '@/lib/pcr-xls'
import { downloadTextFile } from '@/lib/print-document'
import {
  Banner,
  PcrResultsPlate,
  PlateBanners,
  RESULT_TD,
  RESULT_TH,
  VerdictPill,
} from './PcrResultsPlate'

const HEADING =
  'text-[9.5px] font-semibold uppercase tracking-[0.13em] text-muted-foreground'
/** A real export is 60 to 90 KB. */
const MAX_BYTES = 20 * 1024 * 1024

/**
 * Results from the QuantStudio export (Dennis, 2026-11-11): drop the raw .xls,
 * see what applying it would do, apply it, and every sample reads Pass, Fail
 * or Invalid by the lab's cutoffs. Reading the file is pcr-xls.ts and every
 * rule is pcr-results.ts; nothing is judged here. The results stay on the
 * worksheet: no analysis row is written, so nothing here reaches a COA.
 */
export function PcrResults({
  store,
  layout,
  sampleIds,
  runDate,
  isCompleted,
}: {
  store: PcrResultsStore
  layout: PcrLayout
  /** Full sample IDs on this worksheet. */
  sampleIds: string[]
  /** 'YYYY-MM-DD' the run was made; '' until the lab calendar has loaded. */
  runDate: string
  isCompleted: boolean
}) {
  const [preview, setPreview] = useState<PcrReadPlate | null>(null)
  const [picking, setPicking] = useState<number | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const say = (text: string, bad = false) => setNote({ text, bad })
  /** Run a save; its reason is shown when it is refused. */
  async function save(work: () => Promise<unknown>, done?: string) {
    setNote(null)
    try {
      await work()
      if (done) say(done)
      return true
    } catch (e) {
      say(e instanceof Error ? e.message : 'That could not be saved.', true)
      return false
    }
  }

  async function readFile(files: FileList | null) {
    const file = files?.[0]
    if (!file) return
    setPreview(null)
    setNote(null)
    try {
      if ((files?.length ?? 0) > 1)
        throw new Error('Drop one export at a time.')
      if (file.size > MAX_BYTES)
        throw new Error('That file is too large to be a QuantStudio export.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      setPreview(parseExport(readXls(bytes), file.name))
      setPicking(null)
    } catch (e) {
      say(e instanceof Error ? e.message : 'That file could not be read.', true)
    }
  }

  async function apply(plate: PcrPlateResult, existing: PcrStoredPlate | null) {
    setBusy(true)
    const key = existing?.key ?? plate.key
    const n = plate.samples.length
    const ok = await save(
      () =>
        existing
          ? // Merged as it is sent: a change by hand may have landed since.
            store.change(existing.plateId, p => mergeHand(p, plate))
          : store.add(plate),
      `Applied ${key}: ${n} sample${n === 1 ? '' : 's'}.`
    )
    setBusy(false)
    if (!ok) return
    setPreview(null)
    setSelected(key)
  }

  async function startByHand(plateNo: number, only: string[]) {
    const now = new Date()
    const two = (n: number) => String(n).padStart(2, '0')
    const day =
      runDate ||
      `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
    const created = `${day} ${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`
    const ok = await save(async () => {
      const plate = handPlate(layout, plateNo, { created, only })
      await store.add({
        ...plate,
        appliedAt: now.toISOString(),
        cutoffs: cutoffsOf(store.cutoffs),
      })
      setSelected(plate.key)
    }, 'Started. Set each call, the NPC first.')
    if (ok) setPicking(null)
  }

  const own = orderPlates(store.plates.filter(p => !p.foreign)).reverse()
  const shown = own.find(p => p.key === selected) ?? own[0]
  const sheetIds = new Set(sampleIds.map(idKey))
  const editable = !isCompleted && store.ready
  // Nothing to show on a finished worksheet that never had results.
  if (isCompleted && store.ready && !own.length) return null

  return (
    <section
      aria-label="Results"
      className="overflow-hidden rounded-[5px] border bg-card shadow-sm"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/60 px-3.5 py-2">
        <h3 className={HEADING}>Results</h3>
        <span className="text-xs text-muted-foreground">
          From the QuantStudio export. Kept on this worksheet only: nothing here
          fills in a result or reaches a COA.
        </span>
      </header>
      <div className="space-y-3 p-3.5">
        {store.isError && (
          <Banner tone="bad">
            The results could not be loaded. Reload the page to try again.
          </Banner>
        )}
        {editable && (
          <>
            <DropZone onFiles={files => void readFile(files)} />
            {!preview && picking === null && layout.plates.length > 0 && (
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                No export for a plate, or only a few to enter?
                {layout.plates
                  .filter(p => p.sampleCount > 0)
                  .map(p => (
                    <Button
                      key={p.plate}
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => setPicking(p.plate)}
                    >
                      Enter results by hand
                      {layout.plateCount > 1 && `: plate ${p.plate}`}
                    </Button>
                  ))}
              </p>
            )}
          </>
        )}
        {note && (
          <p
            role="status"
            className={`text-xs ${note.bad ? 'font-medium text-red-700 dark:text-red-300' : 'text-muted-foreground'}`}
          >
            {note.text}
          </p>
        )}
        {editable && picking !== null && (
          <HandPicker
            key={picking}
            layout={layout}
            plateNo={picking}
            onCancel={() => setPicking(null)}
            onStart={ids => startByHand(picking, ids)}
          />
        )}
        {editable && preview && (
          <Preview
            read={preview}
            store={store}
            sampleIds={sampleIds}
            busy={busy}
            onApply={(plate, existing) => void apply(plate, existing)}
            onDiscard={() => {
              setPreview(null)
              setNote(null)
            }}
          />
        )}
        {own.length > 0 && shown && (
          <>
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              {own.map(p => (
                <PlateButton
                  key={p.key}
                  plate={p}
                  on={p === shown}
                  onClick={() => setSelected(p.key)}
                />
              ))}
              <span className="flex-1" />
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                // Not until what was just typed is saved, or the file lacks it.
                disabled={store.saving}
                onClick={() =>
                  downloadTextFile(
                    `results-${shown.key}.csv`.replace(/[^\w.-]+/g, '-'),
                    toCsv(resultsCsvRows(shown, store.standing))
                  )
                }
              >
                <Download className="h-3.5 w-3.5" />
                {store.saving ? 'Saving…' : 'Results CSV'}
              </Button>
              {editable && (
                <RemoveButton
                  plate={shown}
                  onRemove={() =>
                    void save(
                      () => store.remove(shown.plateId),
                      `Removed ${shown.key}.`
                    )
                  }
                />
              )}
            </div>
            <PcrResultsPlate
              key={shown.plateId}
              plate={shown}
              standing={store.standing}
              cutoffs={store.cutoffs}
              sheetIds={sheetIds}
              readOnly={!editable}
              onChange={async make => {
                await save(() => store.change(shown.plateId, make))
              }}
              onNote={say}
            />
          </>
        )}
        {editable && (
          <Cutoffs
            key={`${store.cutoffs.targetCt}-${store.cutoffs.ipcCt}`}
            store={store}
            onSave={cutoffs =>
              void save(
                () => store.saveCutoffs(cutoffs),
                'Cutoffs saved for every PCR worksheet. Plates already applied keep theirs until you re-judge them.'
              )
            }
          />
        )}
      </div>
    </section>
  )
}

/** The two numbers alone, without who set them. */
const cutoffsOf = ({ targetCt, ipcCt }: PcrCutoffs): PcrCutoffs => ({
  targetCt,
  ipcCt,
})

function DropZone({ onFiles }: { onFiles: (files: FileList | null) => void }) {
  const [over, setOver] = useState(false)
  return (
    <label
      className={`flex cursor-pointer flex-col items-center gap-1 rounded-[5px] border border-dashed px-4 py-4 text-center text-sm transition-colors focus-within:border-teal-500 hover:border-teal-500 ${over ? 'border-teal-500 bg-teal-500/10' : ''}`}
      onDragOver={e => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={e => {
        e.preventDefault()
        setOver(false)
        onFiles(e.dataTransfer.files)
      }}
    >
      <Upload className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      <span className="font-medium">
        Drop the QuantStudio .xls here, or click to choose it
      </span>
      <span className="text-xs text-muted-foreground">
        The raw export, not the Data Results copy. You see every result before
        anything is saved.
      </span>
      <input
        type="file"
        accept=".xls"
        aria-label="QuantStudio results export"
        className="sr-only"
        onChange={e => {
          onFiles(e.target.files)
          e.target.value = '' // the same file can be chosen again
        }}
      />
    </label>
  )
}

function PlateButton({
  plate,
  on,
  onClick,
}: {
  plate: PcrStoredPlate
  on: boolean
  onClick: () => void
}) {
  const judged = judgePlate(plate, plate.cutoffs)
  const count = (v: PcrVerdict) =>
    judged.samples.filter(r => r.verdict === v).length
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`rounded-[4px] border px-2.5 py-1 text-left text-xs ${on ? 'border-teal-600 bg-teal-500/10' : 'hover:bg-muted'}`}
    >
      <b className="block font-mono">{plate.key}</b>
      <span className="text-muted-foreground">
        {count('pass')} pass · {count('fail')} fail · {count('invalid')} invalid
        {count('nocontrol') > 0 && ` · ${count('nocontrol')} no control`}
      </span>
    </button>
  )
}

function RemoveButton({
  plate,
  onRemove,
}: {
  plate: PcrStoredPlate
  onRemove: () => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs">
          <Trash2 className="h-3.5 w-3.5" />
          Remove
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove these results?</AlertDialogTitle>
          <AlertDialogDescription>
            {plate.key} comes off this worksheet with its {plate.samples.length}{' '}
            sample result
            {plate.samples.length === 1 ? '' : 's'} and any changes made by
            hand. An earlier result for the same sample stands again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep them</AlertDialogCancel>
          <AlertDialogAction onClick={onRemove}>Remove</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** What the dropped file holds and what Apply would do. Nothing is stored. */
function Preview({
  read,
  store,
  sampleIds,
  busy,
  onApply,
  onDiscard,
}: {
  read: PcrReadPlate
  store: PcrResultsStore
  sampleIds: string[]
  busy: boolean
  /** A new plate as it will be stored, or the fresh readings of one on file. */
  onApply: (plate: PcrPlateResult, existing: PcrStoredPlate | null) => void
  onDiscard: () => void
}) {
  const fresh: PcrPlateResult = {
    ...read,
    // Only breaks a tie between two plates set up at the same second.
    appliedAt: '9999',
    cutoffs: cutoffsOf(store.cutoffs),
  }
  const plan = applyPreview(fresh, store.plates)
  const existing =
    (plan.file !== 'new' && store.plates.find(p => p.key === plan.key)) || null
  const plate: PcrPlateResult = existing
    ? mergeHand(existing, fresh)
    : {
        ...fresh,
        key: plan.key,
        ...(plan.clash ? { baseKey: fresh.key } : {}),
      }
  const lost = existing ? handLost(existing, fresh) : []
  const judged = judgePlate(plate, plate.cutoffs)

  const inFile = new Set(plate.samples.map(e => idKey(e.id)))
  const onSheet = new Set(sampleIds.map(idKey))
  const strangers = plate.samples.filter(e => !onSheet.has(idKey(e.id)))
  const missing = sampleIds.filter(id => !inFile.has(idKey(id)))
  const wrongSheet = strangers.length === plate.samples.length
  const n = plate.samples.length

  const what = (entry: PcrEntry, i: number): string => {
    const act = plan.rows[i]
    const last = store.standing.get(idKey(entry.id))?.at(-1)
    if (!act || act.act === 'first' || !act.other)
      return 'first result for this sample'
    const was =
      last?.plate.key === act.other && last.row.verdict
        ? ` (${VERDICT_TEXT[last.row.verdict]})`
        : ''
    return act.act === 'rerun'
      ? `rerun: replaces ${act.other}${was}, which stays in the history`
      : `older than ${act.other}${was}; the later one stands`
  }
  const line = (entry: PcrEntry, row: PcrJudgedRow | undefined, then: string) =>
    row && (
      <tr key={`${then === CONTROL}-${entry.id}`}>
        <td
          className={`${RESULT_TD} whitespace-nowrap font-mono text-[12.5px]`}
        >
          {entry.id}
        </td>
        <td className={`${RESULT_TD} max-w-[180px]`}>
          <span className="block truncate" title={entry.identity}>
            {entry.identity || '-'}
          </span>
        </td>
        <Reading view={row.bac} />
        <Reading view={row.fun} />
        <td className={RESULT_TD}>
          {row.verdict && <VerdictPill verdict={row.verdict} />}
          {row.reason && (
            <span className="ml-1.5 text-[11px] text-muted-foreground">
              {row.reason}
            </span>
          )}
        </td>
        <td className={`${RESULT_TD} text-xs text-muted-foreground`}>{then}</td>
      </tr>
    )

  return (
    <div
      role="region"
      aria-label="Preview of the dropped export"
      className="space-y-2 rounded-[5px] border border-teal-600/50 p-3"
    >
      <p className="text-xs">
        <b className="font-mono">{plate.key}</b>{' '}
        <span className="text-muted-foreground">
          · set up {plate.experiment.created || '?'} · run end{' '}
          {plate.experiment.runEnd || '?'} ·{' '}
          {plate.experiment.instrument || 'instrument not named'} · file{' '}
          {plate.fileName}
        </span>
      </p>
      {wrongSheet ? (
        <Banner tone="bad">
          <b>Wrong worksheet?</b> None of the samples in this export is on this
          worksheet, so it cannot be applied here.
        </Banner>
      ) : (
        <>
          {strangers.length > 0 && (
            <Banner tone="warn">
              In the export but not on this worksheet:{' '}
              {strangers.map(e => e.id).join(', ')}.
            </Banner>
          )}
          {missing.length > 0 && (
            <Banner tone="warn">
              On this worksheet but not in the export: {missing.join(', ')}.
            </Banner>
          )}
        </>
      )}
      {plan.file === 'same' && (
        <Banner tone="warn">
          This export is already applied, with the same readings. Nothing to do.
        </Banner>
      )}
      {plan.clash && (
        <Banner tone="warn">
          Another export named {read.key} is already applied and has none of
          these samples. This is a different plate, so it is kept beside that
          one. Nothing on file is replaced.
        </Banner>
      )}
      {plan.file === 'changed' && (
        <Banner tone="warn">
          This plate was applied before with different readings. Apply replaces
          them; changes made by hand are kept, and the plate stays judged with
          the cutoffs it had. What you see below is what will be stored.
        </Banner>
      )}
      {plan.removed.length > 0 && (
        <Banner tone="bad">
          On file but not in this export, so Apply removes them:{' '}
          {plan.removed.join(', ')}.
        </Banner>
      )}
      {lost.length > 0 && (
        <Banner tone="bad">
          Changes made by hand that cannot be carried over, because the sample
          or its well is not in this export:{' '}
          {lost.map(l => `${l.id} (${TARGET_NAME[l.target]})`).join(', ')}.
        </Banner>
      )}
      <PlateBanners plate={plate} judged={judged} />
      <div className="max-h-[420px] overflow-auto rounded-[4px] border">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={RESULT_TH}>Sample ID</th>
              <th className={RESULT_TH}>Identity</th>
              <th className={RESULT_TH}>Bacterial Ct · IPC Ct</th>
              <th className={RESULT_TH}>Fungal Ct · IPC Ct</th>
              <th className={RESULT_TH}>Reads as</th>
              <th className={RESULT_TH}>What Apply does</th>
            </tr>
          </thead>
          <tbody>
            {plate.controls.map((e, i) => line(e, judged.controls[i], CONTROL))}
            {plate.samples.map((e, i) =>
              line(e, judged.samples[i], what(e, i))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="bg-teal-600 text-white hover:bg-teal-600/90"
          disabled={busy || wrongSheet || plan.file === 'same'}
          onClick={() => onApply(existing ? fresh : plate, existing)}
        >
          Apply {n} result{n === 1 ? '' : 's'}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onDiscard}>
          Discard
        </Button>
        <span className="text-xs text-muted-foreground">
          Nothing is saved until you press Apply.
        </span>
      </div>
    </div>
  )
}

const CONTROL = 'the plate control'

function Reading({ view }: { view: PcrTargetView }) {
  return (
    <td
      className={`${RESULT_TD} whitespace-nowrap font-mono text-[12px] tabular-nums`}
    >
      {!view.wells.length && '-'}
      {view.wells.map((w, i) => (
        <div key={i}>
          {fmtCt(w.ct)} · {fmtCt(w.ipc)}
        </div>
      ))}
    </td>
  )
}

/** Tick the samples to enter by hand (Dennis, 2026-11-12). */
function HandPicker({
  layout,
  plateNo,
  onCancel,
  onStart,
}: {
  layout: PcrLayout
  plateNo: number
  onCancel: () => void
  onStart: (ids: string[]) => Promise<void>
}) {
  const [find, setFind] = useState('')
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const rows = (
    layout.plates.find(p => p.plate === plateNo)?.placements ?? []
  ).filter(p => !p.isControl)
  const q = find.trim().toLowerCase()
  const visible = rows.filter(p =>
    `${p.id} ${p.identity} ${p.row}${p.col}`.toLowerCase().includes(q)
  )
  // Counted on the plate as it is now: a sample removed meanwhile drops out.
  const chosen = rows.filter(p => ticked.has(p.id)).map(p => p.id)
  return (
    <div className="space-y-2 rounded-[5px] border border-teal-600/50 p-3">
      <p className="text-xs font-medium">
        Results by hand
        {layout.plateCount > 1 && `, plate ${plateNo}`}: tick the samples to
        enter
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          autoFocus
          value={find}
          placeholder="Find a Sample ID or identity"
          aria-label="Find a Sample ID or identity"
          className="h-7 w-64 rounded-[3px] border bg-card px-2 text-xs"
          onChange={e => setFind(e.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-[11px]"
          onClick={() =>
            setTicked(new Set([...ticked, ...visible.map(p => p.id)]))
          }
        >
          Tick all shown
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-[11px]"
          onClick={() => setTicked(new Set())}
        >
          Untick all
        </Button>
      </div>
      <div className="max-h-60 overflow-y-auto rounded-[4px] border">
        {visible.map(p => (
          <label
            key={p.id}
            className="flex items-center gap-2 border-b border-border/60 px-2 py-1 text-xs last:border-b-0 hover:bg-muted/60"
          >
            <Checkbox
              checked={ticked.has(p.id)}
              aria-label={p.id}
              onCheckedChange={on => {
                const next = new Set(ticked)
                if (on === true) next.add(p.id)
                else next.delete(p.id)
                setTicked(next)
              }}
            />
            <span className="w-8 font-mono text-muted-foreground">
              {p.row}
              {p.col}
            </span>
            <span className="font-mono">{p.id}</span>
            <span className="truncate text-muted-foreground">{p.identity}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="bg-teal-600 text-white hover:bg-teal-600/90"
          disabled={busy || !chosen.length}
          onClick={async () => {
            setBusy(true)
            await onStart(chosen)
            setBusy(false)
          }}
        >
          {chosen.length
            ? `Start with ${chosen.length} sample${chosen.length === 1 ? '' : 's'} + the NPC`
            : 'Tick at least one sample'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <span className="text-xs text-muted-foreground">
          The NPC is always included. Samples left unticked keep the result they
          have.
        </span>
      </div>
    </div>
  )
}

/** The lab's two cutoffs, one labelled row each (Dennis, 2026-11-12). */
function Cutoffs({
  store,
  onSave,
}: {
  store: PcrResultsStore
  onSave: (cutoffs: PcrCutoffs) => void
}) {
  const saved = store.cutoffs
  const [target, setTarget] = useState(String(saved.targetCt))
  const [ipc, setIpc] = useState(String(saved.ipcCt))
  const num = (t: string) => (t.trim() === '' ? NaN : Number(t.trim()))
  const next = { targetCt: num(target), ipcCt: num(ipc) }
  const values = [next.targetCt, next.ipcCt]
  const usable = values.every(v => v > 0 && v <= 50)
  const changed = next.targetCt !== saved.targetCt || next.ipcCt !== saved.ipcCt
  const rows = [
    {
      name: 'Target Ct cutoff',
      value: target,
      set: setTarget,
      means: 'A bacterial or fungal Ct below this is Detected.',
    },
    {
      name: 'IPC Ct cutoff',
      value: ipc,
      set: setIpc,
      means: 'An IPC Ct below this makes the well valid.',
    },
  ]
  return (
    <div className="space-y-1.5 border-t pt-3">
      <p className={HEADING}>Cutoffs</p>
      {rows.map(r => (
        <label key={r.name} className="flex items-center gap-2 text-xs">
          <span className="w-28">{r.name}</span>
          <input
            type="text"
            inputMode="decimal"
            value={r.value}
            className="h-6 w-14 rounded-[3px] border bg-card px-1 text-right font-mono text-[12.5px]"
            onChange={e => r.set(e.target.value)}
          />
          <span className="text-muted-foreground">{r.means}</span>
        </label>
      ))}
      {changed && usable && values.some(v => v < 30 || v > 40) && (
        <Banner tone="warn">
          A cutoff outside 30 to 40 is unusual for this assay. Check it before
          saving.
        </Banner>
      )}
      {!usable && (
        <Banner tone="warn">
          A cutoff has to be a number above 0 and no more than 50. Not saved.
        </Banner>
      )}
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        {changed && (
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={!usable}
            onClick={() => onSave(next)}
          >
            Save for every PCR worksheet
          </Button>
        )}
        {saved.setAt
          ? `Set by ${saved.setBy}, ${new Date(saved.setAt).toLocaleDateString()}.`
          : 'The lab default.'}
      </p>
    </div>
  )
}
