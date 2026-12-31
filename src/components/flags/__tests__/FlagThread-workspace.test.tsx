import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@/test/test-utils'
import type { EventResponse, FlagDetailResponse } from '@/lib/flags-api'
import { useAuthStore, type AuthUser } from '@/store/auth-store'
import { useUIStore } from '@/store/ui-store'
import { FlagThread } from '@/components/flags/FlagThread'
import { FlagsFlyout } from '@/components/flags/FlagsFlyout'

// The real hooks and client run against a stubbed fetch, so a refusal takes
// the path it takes in the app: a JSON `detail` on a non-2xx reply.
vi.setConfig({ testTimeout: 15000 })

vi.mock('@/components/flags/ai-request-ui', () => ({ AI_REQUEST_UI: true }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: toastError } }))

const ME = 1
let flag: FlagDetailResponse
let writes: { call: string; body: unknown }[]
/** Holds back the thread reload that follows a write, while set. */
let reloadGate: Promise<void> | null
let heldReloads: number
/** Answers a write: a refusal text, or undefined to accept it. */
let onWrite: (call: string, body: unknown) => string | undefined

function detail(over: Partial<FlagDetailResponse> = {}): FlagDetailResponse {
  return {
    id: 7,
    entity_type: 'general_task',
    entity_id: null,
    kind: 'issue',
    type: 'blocker',
    status: 'in_progress',
    title: 'Order the vials',
    created_by: ME,
    assignee_id: 2,
    created_at: '2026-12-30T10:00:00Z',
    updated_at: '2026-12-30T10:00:00Z',
    resolved_at: null,
    resolved_by: null,
    due_at: null,
    visibility: 'team',
    group_id: null,
    ai_requested_at: null,
    ai_requested_by: null,
    needs_from_you: null,
    ai_last_at: null,
    comments: [],
    events: [],
    watchers: [],
    entity_links: [],
    flag_links: [],
    ...over,
  }
}

const user = (id: number, first_name: string) => ({
  id,
  email: `${first_name.toLowerCase()}@lab.test`,
  first_name,
  last_name: null,
})

function respond(path: string): unknown {
  if (path === '/api/flags/7') return flag
  if (path === '/worksheets/users') return [user(1, 'Ada'), user(2, 'Ben')]
  if (path === '/api/flags/entity-types') return ['document', 'sample']
  if (path === '/api/groups/mine')
    return [{ id: 3, slug: 'leads', name: 'Leads' }]
  return []
}

beforeEach(() => {
  flag = detail()
  writes = []
  reloadGate = null
  heldReloads = 0
  onWrite = () => undefined
  toastError.mockClear()
  useAuthStore.setState({ user: { id: ME, role: 'standard' } as AuthUser })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? ''
    const method = init?.method ?? 'GET'
    if (path === '/api/flags/7' && method === 'GET' && reloadGate) {
      heldReloads += 1
      await reloadGate
    }
    if (method === 'GET' || path.endsWith('/read'))
      return Response.json(respond(path))
    const call = `${method} ${path}`
    const body: unknown = JSON.parse(String(init?.body))
    writes.push({ call, body })
    const refusal = onWrite(call, body)
    return refusal
      ? Response.json({ detail: refusal }, { status: 403 })
      : Response.json(flag)
  })
})
afterEach(() => vi.unstubAllGlobals())

async function show(over: Partial<FlagDetailResponse> = {}) {
  flag = detail(over)
  render(<FlagThread flagId={7} tabLabel="Tasks" />)
  await screen.findByRole('heading', { name: flag.title })
}
const level = () => screen.getByRole('combobox', { name: 'Who can see it' })
const aiSwitch = () => screen.getByRole('switch', { name: 'AI do it' })
// Radix Select under jsdom: fireEvent, not userEvent (no hasPointerCapture).
const openSelect = (el: HTMLElement) => fireEvent.keyDown(el, { key: 'Enter' })
const rename = (title: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
  const input = screen.getByRole('textbox', { name: 'Title' })
  fireEvent.change(input, { target: { value: title } })
  return input
}

describe('FlagThread title', () => {
  it('saves a rename on Enter', async () => {
    await show()
    onWrite = () => {
      flag = detail({ title: 'Order more vials' })
      return undefined
    }
    fireEvent.keyDown(rename('  Order more vials '), { key: 'Enter' })
    expect(
      await screen.findByRole('heading', { name: 'Order more vials' })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(writes).toEqual([
        { call: 'PATCH /api/flags/7', body: { title: 'Order more vials' } },
      ])
    )
  })

  it('sends nothing for an empty or unchanged title, or on Escape', async () => {
    await show()
    fireEvent.keyDown(rename('   '), { key: 'Enter' })
    fireEvent.keyDown(rename('Order the vials'), { key: 'Enter' })
    fireEvent.keyDown(rename('Something else'), { key: 'Escape' })
    expect(
      screen.getByRole('heading', { name: 'Order the vials' })
    ).toBeInTheDocument()
    expect(writes).toEqual([])
  })

  it('is for the raiser, the assignee or an admin', async () => {
    const as = (id: number, role: string) =>
      act(() => useAuthStore.setState({ user: { id, role } as AuthUser }))
    const button = () => screen.queryByRole('button', { name: 'Rename' })
    as(9, 'standard')
    await show()
    expect(button()).toBeNull()
    for (const [id, role] of [
      [1, 'standard'],
      [2, 'standard'],
      [9, 'admin'],
    ] as const) {
      as(id, role)
      expect(button()).not.toBeNull()
      as(9, 'standard')
      expect(button()).toBeNull()
    }
  })

  it('Escape cancels the rename and leaves the flyout open', async () => {
    useUIStore.setState({ flagsFlyoutOpen: true, flagsThreadId: 7 })
    render(<FlagsFlyout />)
    await screen.findByRole('heading', { name: 'Order the vials' })
    fireEvent.keyDown(rename('Something else'), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull()
    expect(useUIStore.getState().flagsFlyoutOpen).toBe(true)

    // Any other Escape still closes it.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Rename' }), {
      key: 'Escape',
    })
    expect(useUIStore.getState().flagsFlyoutOpen).toBe(false)
  })
})

describe('FlagThread level', () => {
  it('sends the picked level', async () => {
    await show()
    onWrite = () => {
      flag = detail({ visibility: 'private' })
      return undefined
    }
    openSelect(level())
    fireEvent.click(screen.getByRole('option', { name: 'Private' }))
    await waitFor(() => expect(level()).toHaveTextContent('Private'))
    expect(writes).toEqual([
      {
        call: 'POST /api/flags/7/visibility',
        body: { visibility: 'private', group_id: null },
      },
    ])
  })

  it('offers only the lab team on a task anchored on a lab item', async () => {
    await show({ entity_type: 'sample', entity_id: 'P-0001' })
    expect(
      screen.getByText('A task tied to a lab item is always for the lab team.')
    ).toBeInTheDocument()
  })
})

describe('FlagThread AI do it', () => {
  it('shows the new assignee without a reload when turned on', async () => {
    await show({ assignee_id: null })
    expect(screen.getByText('Unassigned')).toBeInTheDocument()
    onWrite = () => {
      flag = detail({
        assignee_id: ME,
        ai_requested_at: '2026-12-30T11:00:00Z',
      })
      return undefined
    }
    fireEvent.click(aiSwitch())
    await waitFor(() => expect(aiSwitch()).toBeChecked())
    expect(screen.queryByText('Unassigned')).toBeNull()
    expect(
      screen.getAllByRole('combobox').some(c => c.textContent === 'Ada')
    ).toBe(true)
    expect(writes).toEqual([
      { call: 'POST /api/flags/7/ai-request', body: { on: true } },
    ])
  })

  it('is disabled on a resolved or closed task', async () => {
    await show({ status: 'resolved' })
    expect(aiSwitch()).toBeDisabled()
  })
})

describe('FlagThread shows the new value from the reply to the reload', () => {
  /** Run a change whose reload hangs, look, let the reload land, look again. */
  async function duringReload(
    after: Partial<FlagDetailResponse>,
    change: () => void,
    look: (reloading: boolean) => void
  ) {
    let release: () => void = () => undefined
    reloadGate = new Promise<void>(resolve => (release = resolve))
    onWrite = () => {
      flag = detail(after)
      return undefined
    }
    change()
    await waitFor(() => expect(heldReloads).toBe(1))
    // Let the reply settle the mutation, if it is going to.
    await act(() => new Promise(resolve => setTimeout(resolve, 30)))
    look(true)
    await act(async () => release())
    await waitFor(() => look(false))
  }

  it('level', async () => {
    await show()
    await duringReload(
      { visibility: 'private' },
      () => {
        openSelect(level())
        fireEvent.click(screen.getByRole('option', { name: 'Private' }))
      },
      reloading => {
        expect(level()).toHaveTextContent('Private')
        expect(level().hasAttribute('disabled')).toBe(reloading)
      }
    )
  })

  it('AI do it', async () => {
    await show()
    await duringReload(
      { ai_requested_at: '2026-12-30T11:00:00Z' },
      () => fireEvent.click(aiSwitch()),
      reloading => {
        expect(aiSwitch()).toBeChecked()
        expect(aiSwitch().hasAttribute('disabled')).toBe(reloading)
      }
    )
  })

  it('title', async () => {
    await show()
    await duringReload(
      { title: 'Order more vials' },
      () =>
        fireEvent.keyDown(rename('Order more vials'), {
          key: 'Enter',
        }),
      () =>
        expect(
          screen.getByRole('heading', { name: 'Order more vials' })
        ).toBeInTheDocument()
    )
  })
})

describe('FlagThread refusals show the server message and the real value', () => {
  const REASON = 'not allowed to do that'
  const refused = () =>
    waitFor(() => expect(toastError).toHaveBeenCalledExactlyOnceWith(REASON))

  it('level', async () => {
    await show()
    onWrite = () => REASON
    openSelect(level())
    fireEvent.click(await screen.findByRole('option', { name: 'Group' }))
    openSelect(screen.getByRole('combobox', { name: 'Which group' }))
    fireEvent.click(screen.getByRole('option', { name: 'Leads' }))
    await refused()
    expect(writes[0]?.body).toEqual({ visibility: 'group', group_id: 3 })
    expect(level()).toHaveTextContent('Lab team')
    expect(screen.queryByRole('combobox', { name: 'Which group' })).toBeNull()
  })

  it('AI do it', async () => {
    await show()
    onWrite = () => REASON
    fireEvent.click(aiSwitch())
    await refused()
    expect(aiSwitch()).not.toBeChecked()
  })

  it('rename', async () => {
    await show()
    onWrite = () => REASON
    fireEvent.keyDown(rename('Better title'), { key: 'Enter' })
    await refused()
    expect(
      screen.getByRole('heading', { name: 'Order the vials' })
    ).toBeInTheDocument()
  })

  it('assignee and watcher', async () => {
    await show()
    onWrite = () => REASON
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))
    await refused()
    toastError.mockClear()
    const assignee = screen
      .getAllByRole('combobox')
      .find(c => c.textContent === 'Ben') as HTMLElement
    openSelect(assignee)
    fireEvent.click(screen.getByRole('option', { name: 'Ada' }))
    await refused()
  })
})

describe('FlagThread status', () => {
  const ASK = 'Pick one of the two quotes'

  it('leads with the ask while in review, and only then', async () => {
    await show({ status: 'review', needs_from_you: ASK })
    expect(screen.getByText(`Needs from you: ${ASK}`)).toBeInTheDocument()
  })

  it('shows no ask outside review', async () => {
    await show({ needs_from_you: ASK })
    expect(screen.queryByText(/Needs from you/)).toBeNull()
  })

  it.each([
    ['open', true],
    ['resolved', false],
    ['closed', false],
  ])('on a task that is %s, offering Review is %s', async (status, offered) => {
    await show({ status })
    openSelect(screen.getAllByRole('combobox')[0] as HTMLElement)
    const list = within(screen.getByRole('listbox'))
    expect(list.queryByRole('option', { name: 'Review' }) != null).toBe(offered)
    expect(list.getAllByRole('option')).toHaveLength(offered ? 6 : 5)
  })
})

describe('FlagThread history', () => {
  it.each<[Partial<EventResponse>, string]>([
    [
      {
        event_type: 'visibility_changed',
        from_value: 'team',
        to_value: 'private',
      },
      'Ada changed who can see this from Lab team to Private',
    ],
    [
      {
        event_type: 'visibility_changed',
        from_value: 'private',
        to_value: 'group:3',
      },
      'Ada changed who can see this from Private to Group',
    ],
    [
      {
        event_type: 'visibility_changed',
        from_value: 'group:3',
        to_value: 'group:4',
      },
      'Ada moved this to another group',
    ],
    [
      {
        event_type: 'status_changed',
        from_value: 'in_progress',
        to_value: 'review',
        details: { needs_from_you: 'Pick one of the two quotes' },
      },
      'Status → Review · Ada · Needs from you: Pick one of the two quotes',
    ],
    [
      { event_type: 'status_changed', to_value: 'blocked', details: {} },
      'Status → Blocked · Ada',
    ],
    [{ event_type: 'ai_requested' }, 'Ada turned on AI do it'],
    [{ event_type: 'ai_request_cleared' }, 'AI do it turned off · Ada'],
    [
      { event_type: 'retitled', from_value: 'Old', to_value: 'New' },
      'Ada renamed this from “Old” to “New”',
    ],
    [{ event_type: 'some_new_event' }, 'Ada · some new event'],
  ])('%o', async (event, text) => {
    await show({
      events: [
        {
          id: 1,
          actor_id: ME,
          event_type: '',
          from_value: null,
          to_value: null,
          details: null,
          created_at: '2026-12-30T10:00:00Z',
          ...event,
        },
      ],
    })
    expect(
      await screen.findByText(t => t.startsWith(`${text} · `))
    ).toBeInTheDocument()
    expect(screen.queryAllByText(/Needs from you/)).toHaveLength(
      text.includes('Needs from you') ? 1 : 0
    )
  })
})
