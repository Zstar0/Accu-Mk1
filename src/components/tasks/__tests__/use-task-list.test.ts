import { createElement, type ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FlagResponse, FlagSearchHit } from '@/lib/flags-api'
import type * as UseFlags from '@/hooks/use-flags'
import { flagKeys } from '@/hooks/use-flags'
import { EMPTY_FLAG_FILTER } from '@/components/flags/flag-filter'
import { useAuthStore, type AuthUser } from '@/store/auth-store'
import { useTaskList } from '@/components/tasks/use-task-list'

vi.mock('@/components/flags/ai-request-ui', () => ({ AI_REQUEST_UI: true }))

const useFlagsList = vi.fn()
const useFlagUnread = vi.fn()
const useFlagSearch = vi.fn()
vi.mock('@/hooks/use-flags', async orig => {
  const actual = (await orig()) as Record<string, unknown>
  return {
    ...actual,
    useFlagsList: (...args: unknown[]) => useFlagsList(...args),
    useFlagUnread: () => useFlagUnread(),
    useFlagSearch: (...args: unknown[]) => useFlagSearch(...args),
  }
})

const listFlags = vi.fn()
vi.mock('@/lib/flags-api', async orig => ({
  ...((await orig()) as Record<string, unknown>),
  listFlags: (...args: unknown[]) => listFlags(...args),
}))

function flag(id: number, title: string, status = 'open'): FlagResponse {
  return {
    id,
    entity_type: 'sub_sample',
    entity_id: String(id),
    kind: 'issue',
    type: 'blocker',
    status,
    title,
    created_by: 1,
    assignee_id: 1,
    created_at: '2026-06-30T12:00:00',
    updated_at: '2026-06-30T12:00:00',
    resolved_at: null,
    resolved_by: null,
    due_at: null,
    visibility: 'team',
    group_id: null,
    ai_requested_at: null,
    ai_requested_by: null,
    needs_from_you: null,
    ai_last_at: null,
  }
}

const query = (data: unknown) => ({
  data,
  isLoading: false,
  isError: false,
  isFetching: false,
  refetch: vi.fn(),
})

const ids = (flags: FlagResponse[]) => flags.map(f => f.id)

beforeEach(() => {
  useFlagsList.mockReset()
  useFlagUnread.mockReset()
  useFlagSearch.mockReset()
  useFlagsList.mockReturnValue(
    query([
      flag(1, 'Photo missing'),
      flag(2, 'Crashed out', 'resolved'),
      flag(3, 'Needs re-prep'),
    ])
  )
  useFlagUnread.mockReturnValue(query([flag(9, 'Unread one')]))
  useFlagSearch.mockReturnValue(query([]))
})

describe('useTaskList', () => {
  it("returns the tab query's flags filtered by status", () => {
    const { result } = renderHook(() =>
      useTaskList('raised', { ...EMPTY_FLAG_FILTER, status: 'all_open' })
    )
    expect(useFlagsList).toHaveBeenCalledWith('raised', undefined)
    expect(result.current.total).toBe(3)
    expect(ids(result.current.visibleFlags)).toEqual([1, 3])
    expect(result.current.unreadCount).toBe(1)
    expect(result.current.unreadIds.has(9)).toBe(true)
  })

  it('unread tab returns the unread list', () => {
    const { result } = renderHook(() =>
      useTaskList('unread', EMPTY_FLAG_FILTER)
    )
    // Unread is FE-only: the tab query holds a valid FlagTab.
    expect(useFlagsList).toHaveBeenCalledWith('assigned', undefined)
    expect(ids(result.current.visibleFlags)).toEqual([9])
    expect(result.current.total).toBe(1)
  })

  it('a 3+ char search merges a comment-only hit', async () => {
    const hits: FlagSearchHit[] = [
      {
        flag_id: 3,
        snippet: 'swap the pipette tip',
        matched_in: ['comment'],
        title: 'Needs re-prep',
        status: 'open',
        type: 'blocker',
      },
    ]
    useFlagSearch.mockImplementation((q: string) =>
      query(q === 'pipette' ? hits : [])
    )
    const { result } = renderHook(() =>
      useTaskList('todo', { ...EMPTY_FLAG_FILTER, text: 'pipette' })
    )
    await waitFor(() => expect(ids(result.current.visibleFlags)).toEqual([3]))
    expect(useFlagSearch).toHaveBeenCalledWith('pipette')
    expect(result.current.searchMeta.get(3)?.snippet).toBe(
      'swap the pipette tip'
    )
  })

  it('To do drops tasks in review and tasks with my AI', () => {
    useFlagsList.mockReturnValue(
      query([
        flag(1, 'Mine'),
        flag(2, 'Handed back', 'review'),
        { ...flag(3, 'With AI'), ai_requested_at: '2026-12-30T00:00:00Z' },
      ])
    )
    const { result } = renderHook(() => useTaskList('todo', EMPTY_FLAG_FILTER))
    expect(ids(result.current.visibleFlags)).toEqual([1])
    expect(result.current.total).toBe(1)
  })

  it('an unread hand back lights Waiting on me, not To do', () => {
    useAuthStore.setState({ user: { id: 1 } as AuthUser })
    useFlagUnread.mockReturnValue(query([flag(9, 'Handed back', 'review')]))
    const { result } = renderHook(() => useTaskList('todo', EMPTY_FLAG_FILTER))
    expect(result.current.assignedDots).toEqual({
      waiting: true,
      todo: false,
      with_ai: false,
    })
    useAuthStore.setState({ user: null })
  })

  it('a hand back updates the Waiting on me rows and count from one fetch', async () => {
    const actual = await vi.importActual<typeof UseFlags>('@/hooks/use-flags')
    useFlagsList.mockImplementation(actual.useFlagsList)
    listFlags.mockResolvedValue([flag(1, 'First', 'review')])
    const client = new QueryClient()
    const { result } = renderHook(
      () => useTaskList('waiting', EMPTY_FLAG_FILTER),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(QueryClientProvider, { client }, children),
      }
    )
    // The other tabs' counts fetch their own lists.
    const fetches = () =>
      listFlags.mock.calls.filter(([, params]) => params?.status === 'review')
    await waitFor(() => expect(result.current.waitingCount).toBe(1))
    expect(ids(result.current.visibleFlags)).toEqual([1])
    expect(fetches()).toEqual([['assigned', { status: 'review' }]])

    // What the stream glue does on a flag event.
    listFlags.mockResolvedValue([
      flag(1, 'First', 'review'),
      flag(2, 'Second', 'review'),
    ])
    await act(() => client.invalidateQueries({ queryKey: flagKeys.lists() }))
    await waitFor(() => expect(result.current.waitingCount).toBe(2))
    expect(ids(result.current.visibleFlags)).toEqual([1, 2])
    expect(fetches()).toHaveLength(2)
  })

  it.each(['todo', 'with_ai'] as const)(
    'the %s rows and count share one fetch, and both counts show on any tab',
    async tab => {
      const actual = await vi.importActual<typeof UseFlags>('@/hooks/use-flags')
      useFlagsList.mockImplementation(actual.useFlagsList)
      const asked = { ai_requested_at: '2026-12-30T00:00:00Z' }
      const mine = [
        flag(1, 'Mine'),
        flag(2, 'Mine too', 'blocked'),
        flag(3, 'Handed back', 'review'),
        { ...flag(4, 'With AI'), ...asked },
      ]
      const list = vi.fn((_tab: string, params?: Record<string, unknown>) =>
        Promise.resolve(
          params?.status
            ? mine.filter(f => f.status === params.status)
            : params?.ai_requested
              ? mine.filter(f => f.ai_requested_at)
              : mine
        )
      )
      listFlags.mockImplementation(list)
      const client = new QueryClient()
      const { result } = renderHook(() => useTaskList(tab, EMPTY_FLAG_FILTER), {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(QueryClientProvider, { client }, children),
      })
      await waitFor(() =>
        expect(result.current).toMatchObject({
          waitingCount: 1,
          todoCount: 2,
          withAiCount: 1,
        })
      )
      expect(ids(result.current.visibleFlags)).toEqual(
        tab === 'todo' ? [1, 2] : [4]
      )
      expect(list).toHaveBeenCalledTimes(3) // one per tab, none for the rows
    }
  )

  it('activity returns an empty list', () => {
    const { result } = renderHook(() =>
      useTaskList('activity', EMPTY_FLAG_FILTER)
    )
    expect(useFlagsList).toHaveBeenCalledWith('assigned', undefined)
    expect(result.current.visibleFlags).toEqual([])
    expect(result.current.total).toBe(0)
    expect(result.current.isLoading).toBe(false)
    expect(result.current.unreadCount).toBe(1)
  })
})
