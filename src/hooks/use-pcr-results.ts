import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  addPcrResultPlate,
  getPcrResults,
  removePcrResultPlate,
  setPcrCutoffs,
  updatePcrResultPlate,
  type PcrResultPlateRow,
  type PcrResultsResponse,
} from '@/lib/api'
import {
  RESULT_DEFAULTS,
  standingResults,
  type PcrCutoffs,
  type PcrPlatePayload,
  type PcrPlateResult,
} from '@/lib/pcr-results'

const DEFAULT_SETTING: PcrResultsResponse['cutoffs'] = RESULT_DEFAULTS

/** An applied plate with its place on the server. */
export interface PcrStoredPlate extends PcrPlateResult {
  plateId: number
  revision: number
  appliedBy: string
  /** Applied on another worksheet: it counts for which result stands, and is
   *  changed only there. */
  foreign: boolean
}

function storedPlate(
  row: PcrResultPlateRow,
  worksheetId: number
): PcrStoredPlate {
  const { baseKey, ...plate } = row.plate
  const foreign = row.worksheet_id !== worksheetId
  return {
    ...plate,
    // Named by its worksheet, and without the name it was read under, so an
    // export dropped here is never taken for a plate that lives there.
    ...(foreign
      ? { key: `${plate.key} (WS-${row.worksheet_id})` }
      : baseKey
        ? { baseKey }
        : {}),
    plateId: row.id,
    revision: row.revision,
    appliedAt: row.applied_at,
    appliedBy: row.applied_by,
    foreign,
  }
}

/** What the server stores of a plate: everything but its place there. */
function payloadOf(
  plate: PcrPlateResult & Partial<PcrStoredPlate>
): PcrPlatePayload {
  const {
    plateId: _id,
    revision: _revision,
    appliedAt: _at,
    appliedBy: _by,
    foreign: _foreign,
    ...payload
  } = plate
  return payload
}

/**
 * The PCR results of a worksheet and every change to them. Changes are sent
 * one at a time, each made on the plate as the server last confirmed it, so
 * typing down a column never sends one edit on top of a stale copy. A change
 * someone else got in first comes back as an error, with the results reloaded.
 */
export function usePcrResults(worksheetId: number, sampleCount: number) {
  const queryClient = useQueryClient()
  const prefix = ['pcr-results', worksheetId]
  const query = useQuery({
    // A sample added to the worksheet can bring results from another one.
    queryKey: [...prefix, sampleCount],
    queryFn: () => getPcrResults(worksheetId),
    placeholderData: keepPreviousData,
  })
  const write = (change: (old: PcrResultsResponse) => PcrResultsResponse) =>
    queryClient.setQueriesData<PcrResultsResponse>(
      { queryKey: prefix },
      old => old && change(old)
    )
  const putRow = (row: PcrResultPlateRow) =>
    write(old => ({
      ...old,
      plates: old.plates.some(p => p.id === row.id)
        ? old.plates.map(p => (p.id === row.id ? row : p))
        : [...old.plates, row],
    }))
  const current = (plateId: number): PcrStoredPlate => {
    const row = queryClient
      .getQueriesData<PcrResultsResponse>({ queryKey: prefix })
      .flatMap(([, data]) => data?.plates ?? [])
      .filter(p => p.id === plateId)
      // A cached list from before a sample was added may hold an older copy.
      .sort((a, b) => b.revision - a.revision)[0]
    if (!row) throw new Error('These results are no longer on the worksheet.')
    return storedPlate(row, worksheetId)
  }
  /** Read again, dropping any read still on its way: one sent before a save
   *  landed would put the older results back on the screen. */
  const refresh = () => queryClient.invalidateQueries({ queryKey: prefix })
  const shared = {
    scope: { id: `pcr-results-${worksheetId}` },
    // Returned, so it is awaited: the next change in line is then made on what
    // the server holds, not refused as well for the same out-of-date copy.
    onError: () => refresh(),
  }

  const add = useMutation({
    ...shared,
    mutationFn: (plate: PcrPlateResult) =>
      addPcrResultPlate(worksheetId, payloadOf(plate)),
    onSuccess: row => {
      putRow(row)
      void refresh()
    },
  })
  const change = useMutation({
    ...shared,
    mutationFn: async ({
      plateId,
      make,
    }: {
      plateId: number
      make: (plate: PcrStoredPlate) => PcrPlateResult
    }) => {
      const was = current(plateId)
      const next = payloadOf(make(was))
      // Nothing to say: the value typed is the one already there.
      if (JSON.stringify(next) === JSON.stringify(payloadOf(was))) return null
      return updatePcrResultPlate(worksheetId, plateId, next, was.revision)
    },
    onSuccess: row => {
      if (!row) return
      putRow(row)
      void refresh()
    },
  })
  const remove = useMutation({
    ...shared,
    mutationFn: async (plateId: number) => {
      await removePcrResultPlate(
        worksheetId,
        plateId,
        current(plateId).revision
      )
      return plateId
    },
    onSuccess: id => {
      write(old => ({ ...old, plates: old.plates.filter(p => p.id !== id) }))
      void refresh()
    },
  })
  const saveCutoffs = useMutation({
    ...shared,
    mutationFn: (cutoffs: PcrCutoffs) => setPcrCutoffs(cutoffs),
    onSuccess: cutoffs => {
      write(old => ({ ...old, cutoffs }))
      void refresh()
    },
  })

  const plates = (query.data?.plates ?? []).map(r =>
    storedPlate(r, worksheetId)
  )
  return {
    ready: query.data !== undefined,
    /** A change is being saved or is waiting its turn. */
    saving: add.isPending || change.isPending || remove.isPending,
    isError: query.isError,
    plates,
    standing: standingResults(plates),
    cutoffs: query.data?.cutoffs ?? DEFAULT_SETTING,
    add: add.mutateAsync,
    change: (plateId: number, make: (p: PcrStoredPlate) => PcrPlateResult) =>
      change.mutateAsync({ plateId, make }),
    remove: remove.mutateAsync,
    saveCutoffs: saveCutoffs.mutateAsync,
  }
}

export type PcrResultsStore = ReturnType<typeof usePcrResults>
