import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@/test/test-utils'

vi.mock('@/components/flags/ai-request-ui', () => ({ AI_REQUEST_UI: true }))
// Mock the user directory + create mutation so the compose doesn't hit the net.
vi.mock('@/components/flags/flag-users', () => ({
  useFlagUsers: () => new Map(),
  nameForUser: (_m: unknown, id: number | null) =>
    id == null ? 'Unassigned' : `User ${id}`,
}))
const create = vi.fn()
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notifications', () => ({
  notifications: { error: notifyError },
}))
vi.mock('@/hooks/use-flags', async orig => {
  const actual = (await orig()) as Record<string, unknown>
  return {
    ...actual,
    useCreateFlag: () => ({ mutate: create, isPending: false }),
  }
})
// Two active types scoped to the sample entity.
vi.mock('@/services/flag-types', async orig => {
  const actual = (await orig()) as Record<string, unknown>
  return {
    ...actual,
    useFlagTypes: () => ({
      data: [
        {
          id: 1,
          slug: 'blocker',
          label: 'Blocker',
          color: '#e5484d',
          kind: 'issue',
          is_blocking: true,
          is_active: true,
          sort_order: 0,
          entity_types: [],
          is_builtin: true,
        },
      ],
    }),
  }
})
// Active item kinds offered in the anchor selector.
vi.mock('@/services/item-kinds', async orig => {
  const actual = (await orig()) as Record<string, unknown>
  return {
    ...actual,
    useItemKinds: () => ({
      data: [
        {
          id: 1,
          slug: 'general_task',
          label: 'General Task',
          color: '#6b7280',
          is_active: true,
          is_builtin: true,
          sort_order: 0,
        },
        {
          id: 2,
          slug: 'purchase_task',
          label: 'Purchase Task',
          color: '#111111',
          is_active: true,
          is_builtin: false,
          sort_order: 1,
        },
      ],
    }),
  }
})

vi.mock('@/services/groups', () => ({
  useMyGroups: () => ({
    data: [{ id: 7, slug: 'leadership', name: 'Leadership' }],
  }),
}))

// Radix Select under jsdom: fireEvent, not userEvent (no hasPointerCapture).
function pick(combobox: HTMLElement, option: string) {
  fireEvent.keyDown(combobox, { key: 'Enter' })
  fireEvent.click(screen.getByRole('option', { name: option }))
}
const levelSelect = () =>
  screen.getByRole('combobox', { name: 'Who can see it' })
const LAB_HINT = 'A task tied to a lab item is always for the lab team.'

describe('RaiseFlagButton candidates (order sample picker)', () => {
  beforeEach(() => create.mockReset())

  it('shows a "Which sample?" select when given >1 candidate', async () => {
    const { RaiseFlagButton } =
      await import('@/components/flags/RaiseFlagButton')
    render(
      <RaiseFlagButton
        candidates={[
          { entityType: 'sample', entityId: 'P-0001', label: 'P-0001' },
          { entityType: 'sample', entityId: 'P-0002', label: 'P-0002' },
        ]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /raise a flag/i }))
    expect(await screen.findByText('Which sample?')).toBeInTheDocument()
  })

  it('skips the picker and prefills when given exactly one candidate', async () => {
    const { RaiseFlagButton } =
      await import('@/components/flags/RaiseFlagButton')
    render(
      <RaiseFlagButton
        candidates={[
          { entityType: 'sample', entityId: 'P-0001', label: 'P-0001' },
        ]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /raise a flag/i }))
    const title = await screen.findByPlaceholderText('What needs attention?')
    // No picker — single candidate is prefilled.
    expect(screen.queryByText('Which sample?')).toBeNull()
    // …and no manual item fields either.
    expect(screen.queryByText('Item id')).toBeNull()

    fireEvent.change(title, { target: { value: 'Needs re-prep' } })
    fireEvent.click(screen.getByRole('button', { name: 'Raise flag' }))

    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      entity_type: 'sample',
      entity_id: 'P-0001',
      title: 'Needs re-prep',
    })
  })
})

describe('RaiseFlagButton item kinds (general-task anchor)', () => {
  beforeEach(() => create.mockReset())

  it('defaults a generic compose to the General Task kind and posts its slug', async () => {
    const { RaiseFlagButton } =
      await import('@/components/flags/RaiseFlagButton')
    render(<RaiseFlagButton />)

    fireEvent.click(screen.getByRole('button', { name: /raise a flag/i }))
    const title = await screen.findByPlaceholderText('What needs attention?')
    // No manual id form by default — the anchor is a kind.
    expect(screen.queryByText('Item id')).toBeNull()

    fireEvent.change(title, { target: { value: 'Sweep the bench' } })
    fireEvent.click(screen.getByRole('button', { name: 'Raise flag' }))

    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      entity_type: 'general_task',
      entity_id: null,
      title: 'Sweep the bench',
    })
  })
})

describe('RaiseFlagButton level and AI do it', () => {
  beforeEach(() => create.mockReset())

  async function openWith(
    title: string,
    props: { entityType?: string; entityId?: string } = {}
  ) {
    const { RaiseFlagButton } =
      await import('@/components/flags/RaiseFlagButton')
    render(<RaiseFlagButton {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /raise a flag/i }))
    fireEvent.change(
      await screen.findByPlaceholderText('What needs attention?'),
      { target: { value: title } }
    )
  }
  const submit = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Raise flag' }))

  it('sends visibility and ai_requested', async () => {
    await openWith('Draft the review')
    pick(levelSelect(), 'Private')
    fireEvent.click(screen.getByRole('switch', { name: 'AI do it' }))
    submit()

    expect(create.mock.calls[0]?.[0]).toMatchObject({
      visibility: 'private',
      group_id: null,
      ai_requested: true,
    })
  })

  it('defaults to the lab team with no AI request', async () => {
    await openWith('Sweep the bench')
    submit()
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      visibility: 'team',
      group_id: null,
      ai_requested: false,
    })
  })

  it('cannot be submitted while Group is chosen but no group is', async () => {
    await openWith('Plan the offsite')
    pick(levelSelect(), 'Group')
    // Submitting now would post the previous level, not the one on screen.
    expect(screen.getByRole('button', { name: 'Raise flag' })).toBeDisabled()

    pick(screen.getByRole('combobox', { name: 'Which group' }), 'Leadership')
    submit()
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      visibility: 'group',
      group_id: 7,
    })
  })

  it('caps the dialog at the height Radix reports, with overflow scrolling', async () => {
    await openWith('Sweep the bench')
    // jsdom has no layout: this pins the classes, not the scrolling.
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass(
      'max-h-(--radix-popover-content-available-height)',
      'overflow-y-auto'
    )
    for (const name of ['Raise flag', 'Cancel'])
      expect(dialog).toContainElement(screen.getByRole('button', { name }))
  })

  it('Cancel drops a half-made Group choice', async () => {
    await openWith('Plan the offsite')
    pick(levelSelect(), 'Group')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    fireEvent.click(screen.getByRole('button', { name: /raise a flag/i }))
    expect(levelSelect()).toHaveTextContent('Lab team')
    expect(screen.getByRole('button', { name: 'Raise flag' })).toBeEnabled()
  })

  it('goes back to the lab team when the anchor becomes a lab item', async () => {
    await openWith('Check this vial')
    pick(levelSelect(), 'Private')
    expect(screen.queryByText(LAB_HINT)).toBeNull()

    const [anchor] = screen.getAllByRole('combobox')
    pick(anchor as HTMLElement, 'Specific item…')
    expect(levelSelect()).toHaveTextContent('Lab team')
    expect(screen.getByText(LAB_HINT)).toBeInTheDocument()

    // Back on a general kind it stays the lab team: nothing is restored.
    pick(anchor as HTMLElement, 'Purchase Task')
    expect(screen.queryByText(LAB_HINT)).toBeNull()
    expect(levelSelect()).toHaveTextContent('Lab team')
  })

  it('a document takes any level, a sample only the lab team', async () => {
    await openWith('Revise', { entityType: 'document', entityId: 'SOP-0001' })
    expect(screen.queryByText(LAB_HINT)).toBeNull()
    cleanup()
    await openWith('Retest', { entityType: 'sample', entityId: 'P-0001' })
    expect(screen.getByText(LAB_HINT)).toBeInTheDocument()
  })

  it("shows the server's message when the create is refused", async () => {
    await openWith('Tied to a lab item')
    submit()
    const { onError } = create.mock.calls[0]?.[1] as {
      onError: (e: Error) => void
    }
    onError(
      Object.assign(new Error('POST /api/flags failed: 400'), {
        detail: 'not a member of that group',
      })
    )
    expect(notifyError).toHaveBeenCalledWith(
      'Could not raise flag',
      'not a member of that group'
    )
  })
})
