import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { PcrResults } from '@/components/hplc/PcrResults'
import { usePcrResults } from '@/hooks/use-pcr-results'
import * as api from '@/lib/api'
import type { PcrResultPlateRow, PcrResultsResponse } from '@/lib/api'
import { layoutPlates, type PcrSample } from '@/lib/pcr-plate'
import {
  parseExport,
  RESULT_DEFAULTS,
  type PcrPlatePayload,
} from '@/lib/pcr-results'
import { fakeExport, makeXls, type FakeRow } from '@/test/qs-export'

vi.mock('@/lib/api', async original => ({
  ...(await original<typeof api>()),
  getPcrResults: vi.fn(),
  addPcrResultPlate: vi.fn(),
  updatePcrResultPlate: vi.fn(),
  removePcrResultPlate: vi.fn(),
  setPcrCutoffs: vi.fn(),
}))

const U = 'Undetermined'
const NPC: FakeRow = { id: 'NPC', bac: [U, 29], fun: [U, 30.9] }
const OK = (id: string): FakeRow => ({ id, bac: [U, 28.5], fun: [U, 27.8] })
const FAIL = (id: string): FakeRow => ({ ...OK(id), bac: [31.2, 27.4] })
const A = 'P-0001-S01'
const B = 'P-0002-S01'

/** A stand-in server: keeps plates, refuses a stale revision as it does. */
let server: PcrResultsResponse
const row = (
  id: number,
  plate: PcrPlatePayload,
  more: Partial<PcrResultPlateRow> = {}
): PcrResultPlateRow => ({
  id,
  worksheet_id: 7,
  revision: 1,
  applied_at: '2026-11-12T00:00:00.000Z',
  applied_by: 'Ana One',
  plate,
  ...more,
})
const plateOf = (rows: FakeRow[], name = 'run 1', day = '06') => ({
  ...parseExport(
    fakeExport({ rows, name, created: `2026-11-${day} 11:00:00 AM PST` }),
    `${name}.xls`
  ),
  cutoffs: RESULT_DEFAULTS,
})

beforeEach(() => {
  vi.clearAllMocks()
  server = { plates: [], cutoffs: RESULT_DEFAULTS }
  vi.mocked(api.getPcrResults).mockImplementation(async () =>
    structuredClone(server)
  )
  vi.mocked(api.addPcrResultPlate).mockImplementation(async (_ws, plate) => {
    const made = row(server.plates.length + 1, plate)
    server.plates.push(made)
    return structuredClone(made)
  })
  vi.mocked(api.updatePcrResultPlate).mockImplementation(
    async (_ws, id, plate, revision) => {
      const was = server.plates.find(p => p.id === id)
      if (was?.revision !== revision)
        throw new api.PcrResultsError('Someone else changed these results', 409)
      Object.assign(was, { plate, revision: revision + 1 })
      return structuredClone(was)
    }
  )
})

function Harness({ isCompleted }: { isCompleted: boolean }) {
  const store = usePcrResults(7, 2)
  const sample = (n: number, id: string): PcrSample => ({
    itemId: n,
    id,
    order: '9001',
    identity: 'BPC-157',
    received: null,
    priority: 'default',
    assessment: { due: null, urgency: '', flagged: false, reasons: [] },
    frozen: null,
  })
  return (
    <PcrResults
      store={store}
      layout={layoutPlates([sample(1, A), sample(2, B)], { kind: 'mid' })}
      sampleIds={[A, B]}
      runDate="2026-11-06"
      isCompleted={isCompleted}
    />
  )
}
async function open(isCompleted = false) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness isCompleted={isCompleted} />
    </QueryClientProvider>
  )
  if (!isCompleted) await screen.findByLabelText('QuantStudio results export')
}
/** jsdom's File has no arrayBuffer. */
function choose(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const file = new File([bytes], name)
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => bytes.buffer,
  })
  fireEvent.change(screen.getByLabelText('QuantStudio results export'), {
    target: { files: [file] },
  })
}
const drop = (rows: FakeRow[], name = 'run 1') =>
  choose(`${name}.xls`, makeXls(fakeExport({ rows, name })))
const type = (label: string, text: string) => {
  const box = screen.getByLabelText(label)
  fireEvent.change(box, { target: { value: text } })
  fireEvent.blur(box)
}
const lineOf = (id: string) => {
  const tr = screen.getByRole('cell', { name: id }).closest('tr')
  if (!tr) throw new Error(`no row for ${id}`)
  return within(tr)
}

describe('PcrResults', () => {
  it('a dropped export is shown first and saved only on Apply', async () => {
    await open()
    drop([NPC, OK(A), FAIL(B)])
    const preview = within(
      await screen.findByRole('region', { name: /Preview/ })
    )
    expect(preview.getByText('Pass')).toBeTruthy()
    expect(preview.getByText('bacterial detected')).toBeTruthy()
    expect(api.addPcrResultPlate).not.toHaveBeenCalled()

    fireEvent.click(preview.getByRole('button', { name: 'Apply 2 results' }))
    await screen.findByText('Applied run 1: 2 samples.')
    expect(lineOf(A).getByText('Pass')).toBeTruthy()
    expect(lineOf(B).getByText('Fail')).toBeTruthy()
    // what is stored is readings: no call, no verdict, and not when or by whom
    expect(Object.keys(server.plates[0]?.plate ?? {}).sort()).toEqual([
      'controls',
      'cutoffs',
      'experiment',
      'fileName',
      'hasWells',
      'key',
      'samples',
      'warnings',
      'wellCheck',
    ])
  })

  it("an export with none of this worksheet's samples cannot be applied", async () => {
    await open()
    drop([NPC, OK('P-9999')])
    await screen.findByText('Wrong worksheet?')
    const apply = screen.getByRole('button', { name: 'Apply 1 result' })
    expect(apply).toHaveProperty('disabled', true)
  })

  it('says which samples are missing from the export or the worksheet', async () => {
    await open()
    drop([NPC, OK(A), OK('R&D water')])
    expect(
      await screen.findByText(/not on this worksheet: R&D water/)
    ).toBeTruthy()
    expect(screen.getByText(new RegExp(`not in the export: ${B}`))).toBeTruthy()
  })

  it('refuses the Data Results copy by name', async () => {
    await open()
    choose('x Data Results.xlsx', new Uint8Array([0x50, 0x4b, 3, 4]))
    expect(await screen.findByText(/not the Data Results copy/)).toBeTruthy()
  })

  it('two quick changes both land, the second on top of the first', async () => {
    server.plates = [row(1, plateOf([NPC, OK(A), OK(B)]))]
    await open()
    await screen.findByLabelText(/P-0001-S01 bacterial Ct/)
    type(`${A} bacterial Ct (well B6)`, '30')
    type(`${B} fungal Ct (well C7)`, '31')
    await waitFor(() => expect(server.plates[0]?.revision).toBe(3))
    const [a, b] = server.plates[0]?.plate.samples ?? []
    expect([a?.bac[0]?.hand?.ct, b?.fun[0]?.hand?.ct]).toEqual([30, 31])
    await waitFor(() => expect(screen.getAllByText('Fail').length).toBe(2))
    expect(lineOf(A).getByText('by hand')).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', { name: `Undo the bacterial change on ${A}` })
    )
    await waitFor(() => expect(lineOf(A).getByText('Pass')).toBeTruthy())
  })

  it('a change someone else beat is refused, and their version is shown', async () => {
    server.plates = [row(1, plateOf([NPC, OK(A), OK(B)]))]
    await open()
    await screen.findByLabelText(/P-0001-S01 bacterial Ct/)
    server.plates = [row(1, plateOf([NPC, OK(A), FAIL(B)]), { revision: 5 })]
    type(`${A} bacterial Ct (well B6)`, '30')
    await screen.findByText('Someone else changed these results')
    await waitFor(() => expect(lineOf(B).getByText('Fail')).toBeTruthy())
    expect(screen.getByLabelText(`${A} bacterial Ct (well B6)`)).toHaveProperty(
      'value',
      U
    )
  })

  it('a change waiting behind a refused one is made on the reloaded results', async () => {
    server.plates = [row(1, plateOf([NPC, OK(A), OK(B)]))]
    await open()
    await screen.findByLabelText(/P-0001-S01 bacterial Ct/)
    server.plates = [row(1, plateOf([NPC, OK(A), OK(B)]), { revision: 5 })]
    type(`${A} bacterial Ct (well B6)`, '30')
    type(`${B} bacterial Ct (well C6)`, '31')
    await waitFor(() => expect(server.plates[0]?.revision).toBe(6))
    const [a, b] = server.plates[0]?.plate.samples ?? []
    expect([a?.bac[0]?.hand, b?.bac[0]?.hand?.ct]).toEqual([undefined, 31])
  })

  it('the CSV waits for what was just typed', async () => {
    server.plates = [row(1, plateOf([NPC, OK(A)]))]
    await open()
    await screen.findByLabelText(/P-0001-S01 bacterial Ct/)
    const save = vi.mocked(api.updatePcrResultPlate)
    const now = save.getMockImplementation()
    let release: () => void = () => undefined
    const held = new Promise<void>(resolve => (release = resolve))
    save.mockImplementation(async (...args) => {
      await held
      if (!now) throw new Error('no server')
      return now(...args)
    })
    type(`${A} bacterial Ct (well B6)`, '30')
    const saving = await screen.findByRole('button', { name: 'Saving…' })
    expect(saving).toHaveProperty('disabled', true)
    release()
    const csv = await screen.findByRole('button', { name: 'Results CSV' })
    expect(csv).toHaveProperty('disabled', false)
    expect(lineOf(A).getByText('Fail')).toBeTruthy()
  })

  it('something that is not a Ct is refused and put back', async () => {
    server.plates = [row(1, plateOf([NPC, OK(A)]))]
    await open()
    await screen.findByLabelText(/P-0001-S01 bacterial Ct/)
    type(`${A} bacterial Ct (well B6)`, 'abc')
    await screen.findByText(/Nothing was changed/)
    await waitFor(() =>
      expect(
        screen.getByLabelText(`${A} bacterial Ct (well B6)`)
      ).toHaveProperty('value', U)
    )
    expect(api.updatePcrResultPlate).not.toHaveBeenCalled()
  })

  it('a rerun on another worksheet stands, and says so here', async () => {
    server.plates = [
      row(1, plateOf([NPC, FAIL(A)])),
      row(2, plateOf([NPC, OK(A)], 'run 2', '09'), { worksheet_id: 12 }),
    ]
    await open()
    const link = await screen.findByRole('button', {
      name: 'replaced by run 2 (WS-12): Pass',
    })
    expect(screen.queryByRole('button', { name: /^run 2/ })).toBeNull()
    fireEvent.click(link)
    const history = screen.getByRole('list', { name: /Every result for/ })
    expect(within(history).getAllByRole('listitem').length).toBe(2)
  })

  it('the same export dropped again has nothing to apply; a corrected one keeps hand changes', async () => {
    const plate = plateOf([NPC, FAIL(A), OK(B)])
    const well = plate.samples[0]?.bac[0]
    if (well)
      well.hand = {
        call: 'ND',
        stamps: { call: { at: 'T', by: 'Ana One' } },
      }
    server.plates = [row(1, plate)]
    await open()
    drop([NPC, FAIL(A), OK(B)])
    await screen.findByText(/already applied, with the same readings/)
    drop([NPC, { ...OK(A), bac: [30.5, 27] }, OK(B)])
    await screen.findByText(/applied before with different readings/)
    fireEvent.click(screen.getByRole('button', { name: 'Apply 2 results' }))
    await screen.findByText('Applied run 1: 2 samples.')
    expect(server.plates.length).toBe(1)
    expect(server.plates[0]?.plate.samples[0]?.bac[0]).toMatchObject({
      ct: 30.5,
      hand: { call: 'ND', stamps: { call: { by: 'Ana One' } } },
    })
  })

  it('results by hand for a chosen sample: the NPC comes along', async () => {
    await open()
    fireEvent.click(
      screen.getByRole('button', { name: 'Enter results by hand' })
    )
    fireEvent.click(screen.getByRole('checkbox', { name: B }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Start with 1 sample + the NPC' })
    )
    await screen.findByText('No verdict yet')
    for (const id of ['NPC', B])
      for (const t of ['bacterial', 'fungal']) {
        const before = server.plates[0]?.revision ?? 0
        fireEvent.change(
          screen.getByLabelText(new RegExp(`^${id} ${t} call`)),
          { target: { value: 'ND' } }
        )
        await waitFor(() => expect(server.plates[0]?.revision).toBe(before + 1))
      }
    await waitFor(() => expect(lineOf(B).getByText('Pass')).toBeTruthy())
    expect(server.plates[0]?.plate.samples.map(s => s.id)).toEqual([B])
  })

  it('a completed worksheet shows its results and changes nothing', async () => {
    server.plates = [row(1, plateOf([NPC, FAIL(A)]))]
    await open(true)
    await screen.findByText('bacterial detected')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(screen.queryByLabelText('QuantStudio results export')).toBeNull()
  })
})
