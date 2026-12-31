import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@/test/test-utils'
import { useUIStore } from '@/store/ui-store'
import type { FlagType } from '@/lib/flags-api'
import { FlagsFlyout } from '@/components/flags/FlagsFlyout'
import { RaiseFlagButton } from '@/components/flags/RaiseFlagButton'
import { CrmActivityPanel } from '@/components/customers/CrmActivityPanel'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'

// The compose inside a modal host, the flags flyout above all, against the same
// button on an ordinary page.
vi.setConfig({ testTimeout: 15000 })

vi.mock('@/components/flags/ai-request-ui', () => ({ AI_REQUEST_UI: true }))
const create = vi.hoisted(() => vi.fn())
vi.mock('@/components/flags/flag-users', () => ({
  useFlagUsers: () => new Map([[5, { id: 5 }]]),
  nameForUser: (_m: unknown, id: number | null) =>
    id == null ? 'Unassigned' : `User ${id}`,
  initialsForUser: () => 'U',
  avatarColor: () => '#888888',
  avatarUrlForUser: () => null,
}))
vi.mock('@/hooks/use-flags', async orig => {
  const none = () => ({
    data: [],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })
  return {
    ...((await orig()) as Record<string, unknown>),
    useFlagsList: none,
    useEntityFlags: none,
    useCreateFlag: () => ({ mutate: create, isPending: false }),
  }
})
vi.mock('@/services/flag-types', async orig => ({
  ...((await orig()) as Record<string, unknown>),
  useFlagTypes: () => ({
    data: ['blocker', 'question'].map(
      slug => ({ slug, label: slug, color: '#111', entity_types: [] }) as never
    ) as FlagType[],
  }),
  useFlagEntityTypes: () => ({ data: ['sample'] }),
}))
vi.mock('@/services/groups', () => ({
  useMyGroups: () => ({ data: [{ id: 7, slug: 'leads', name: 'Leads' }] }),
}))

const button = (name: string) => screen.getByRole('button', { name })
const dialog = () =>
  screen
    .getByPlaceholderText('What needs attention?')
    .closest('[role="dialog"]') as HTMLElement
const composeIsOpen = () =>
  screen.queryByPlaceholderText('What needs attention?') != null
const flyoutIsOpen = () => useUIStore.getState().flagsFlyoutOpen

// Radix Select under jsdom: fireEvent, not userEvent (no hasPointerCapture).
function pick(current: string, option: string) {
  const select = screen
    .getAllByRole('combobox')
    .find(c => c.textContent === current) as HTMLElement
  fireEvent.keyDown(select, { key: 'Enter' })
  fireEvent.click(screen.getByRole('option', { name: option }))
}

/** Is a downward wheel over `el` left to the browser? `el` overflows by 100. */
function wheelScrolls(el: HTMLElement) {
  el.style.overflowY = 'auto'
  Object.defineProperty(el, 'scrollHeight', { value: 300 })
  Object.defineProperty(el, 'clientHeight', { value: 200 })
  // fireEvent returns false when a listener cancelled the event.
  return fireEvent.wheel(el, { deltaY: 40 })
}

beforeEach(() => {
  create.mockClear()
  useUIStore.setState({
    flagsFlyoutOpen: true,
    flagsThreadId: null,
    flagsEntityFilter: null,
    flagsSamplesFilter: null,
  })
})

describe('compose inside the flags flyout', () => {
  /** `which` is the index among the flyout's raise buttons. */
  async function openCompose(which = 0) {
    render(<FlagsFlyout />)
    const raise = await screen.findAllByRole('button', {
      name: /raise a flag|add flag/i,
    })
    fireEvent.click(raise[which] as HTMLElement)
    fireEvent.change(
      await screen.findByPlaceholderText('What needs attention?'),
      { target: { value: 'Order vials' } }
    )
  }

  it.each([
    ['the header', {}, 0],
    [
      'the header, one item',
      { flagsEntityFilter: { type: 'sample', id: 'P-1' } },
      0,
    ],
    [
      'the empty list, one item',
      { flagsEntityFilter: { type: 'sample', id: 'P-1' } },
      1,
    ],
    [
      'the header, an order',
      { flagsSamplesFilter: { sampleIds: ['P-1'], label: 'Order 1' } },
      0,
    ],
    [
      'the empty list, an order',
      { flagsSamplesFilter: { sampleIds: ['P-1'], label: 'Order 1' } },
      1,
    ],
  ])('the wheel scrolls it, opened from %s', async (_site, state, which) => {
    useUIStore.setState(state as never)
    await openCompose(which)
    expect(wheelScrolls(dialog())).toBe(true)
  })

  it('its selects and switch work, and Enter submits', async () => {
    await openCompose()
    pick('blocker', 'question')
    pick('Unassigned', 'User 5')
    pick('Lab team', 'Group')
    pick('Choose a group', 'Leads')
    fireEvent.click(screen.getByRole('switch', { name: 'AI do it' }))
    fireEvent.keyDown(screen.getByPlaceholderText('What needs attention?'), {
      key: 'Enter',
    })
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      type: 'question',
      title: 'Order vials',
      assignee_id: 5,
      visibility: 'group',
      group_id: 7,
      ai_requested: true,
    })
  })

  it('Escape closes an open select, then the compose, never the flyout', async () => {
    await openCompose()
    const type = screen
      .getAllByRole('combobox')
      .find(c => c.textContent === 'blocker') as HTMLElement
    fireEvent.keyDown(type, { key: 'Enter' })
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(composeIsOpen()).toBe(true)

    fireEvent.keyDown(dialog(), { key: 'Escape' })
    expect(composeIsOpen()).toBe(false)
    expect(flyoutIsOpen()).toBe(true)
  })

  it('Cancel closes it and leaves the flyout open', async () => {
    await openCompose()
    fireEvent.click(button('Cancel'))
    expect(composeIsOpen()).toBe(false)
    expect(flyoutIsOpen()).toBe(true)
  })

  it('an outside click closes it and leaves the flyout open', async () => {
    await openCompose()
    // Radix starts listening for outside clicks a tick after it opens.
    await waitFor(() => {
      fireEvent.pointerDown(document.body)
      fireEvent.click(document.body)
      expect(composeIsOpen()).toBe(false)
    })
    expect(flyoutIsOpen()).toBe(true)
  })
})

describe('compose inside any other modal host', () => {
  it.each([
    [
      'a dialog',
      () => (
        <Dialog open>
          <DialogContent>
            <DialogTitle>Vials</DialogTitle>
            <RaiseFlagButton />
          </DialogContent>
        </Dialog>
      ),
    ],
    [
      'a sheet',
      () => (
        <Sheet open>
          <SheetContent>
            <SheetTitle>Worksheet</SheetTitle>
            <RaiseFlagButton />
          </SheetContent>
        </Sheet>
      ),
    ],
    [
      'the CRM panel',
      () => (
        <CrmActivityPanel
          customerKey="wp:1"
          item={{ id: 'acti_1', type: 'note', title: 'Call' } as never}
          onClose={vi.fn()}
        />
      ),
    ],
  ])('the wheel scrolls it in %s', async (_host, host) => {
    render(host())
    fireEvent.click(
      await screen.findByRole('button', { name: /raise a flag/i })
    )
    await screen.findByPlaceholderText('What needs attention?')
    expect(wheelScrolls(dialog())).toBe(true)
  })
})

describe('compose on an ordinary page', () => {
  it('stays non-modal inside a popover that is not modal itself', async () => {
    render(
      <>
        <button type="button">Behind</button>
        <Popover>
          <PopoverTrigger>More</PopoverTrigger>
          <PopoverContent>
            <RaiseFlagButton />
          </PopoverContent>
        </Popover>
      </>
    )
    fireEvent.click(button('More'))
    fireEvent.click(await screen.findByRole('button', { name: 'Raise a flag' }))
    await screen.findByPlaceholderText('What needs attention?')
    expect(button('Behind')).toBeInTheDocument()
  })

  it('leaves the page behind it usable', async () => {
    render(
      <>
        <div data-testid="page">
          <button type="button">Behind</button>
        </div>
        <RaiseFlagButton />
      </>
    )
    fireEvent.click(button('Raise a flag'))
    await screen.findByPlaceholderText('What needs attention?')
    expect(wheelScrolls(screen.getByTestId('page'))).toBe(true)
    expect(document.body.style.pointerEvents).not.toBe('none')
    // A modal popover would hide this from the accessibility tree.
    expect(button('Behind')).toBeInTheDocument()
  })
})
