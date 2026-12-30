import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import * as api from '@/lib/flags-api'
import {
  flagKeys,
  useFlagSummary,
  useFlagsList,
  useEntityFlags,
  useCreateFlag,
  useAddComment,
  useChangeStatus,
  useSetVisibility,
  useSetAiRequest,
  useRetitleFlag,
  useFlagSearch,
} from '@/hooks/use-flags'

// Mock the REST layer — these tests guard query-key wiring + invalidation, not
// the network. Each fn returns a minimal valid shape.
vi.mock('@/lib/flags-api', async () => {
  const actual = (await vi.importActual('@/lib/flags-api')) as Record<
    string,
    unknown
  >
  return {
    ...actual,
    listFlags: vi.fn(async () => []),
    listEntityFlags: vi.fn(async () => []),
    getSummary: vi.fn(async () => ({ assigned_to_me: 0, by_type: {} })),
    getFlag: vi.fn(async () => ({ comments: [], events: [] })),
    createFlag: vi.fn(async () => ({ id: 1 })),
    addComment: vi.fn(async () => ({ id: 1 })),
    changeStatus: vi.fn(async () => ({ id: 1 })),
    setVisibility: vi.fn(async () => ({ id: 1 })),
    setAiRequest: vi.fn(async () => ({ id: 1 })),
    retitleFlag: vi.fn(async () => ({ id: 1 })),
    searchFlags: vi.fn(async () => []),
  }
})

const toastWarning = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { warning: toastWarning } }))

function makeWrapper(qc: QueryClient) {
  const Wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: qc }, children)
  Wrapper.displayName = 'TestWrapper'
  return Wrapper
}

describe('flagKeys', () => {
  it('produces stable, scoped query keys', () => {
    expect(flagKeys.summary()).toEqual(['flags', 'summary'])
    expect(flagKeys.list('assigned')).toEqual(['flags', 'list', 'assigned', {}])
    expect(flagKeys.detail(7)).toEqual(['flags', 7])
  })

  it('scopes the entity key under ["flags"] so the SSE glue refreshes it', () => {
    const key = flagKeys.entity('sample', '5', true)
    expect(key).toEqual(['flags', 'entity', 'sample', '5', true, false])
    // Past-inclusive variant is a distinct cache entry under the same prefix.
    expect(flagKeys.entity('sample', '5', true, true)).toEqual([
      'flags',
      'entity',
      'sample',
      '5',
      true,
      true,
    ])
    // Must live under the ['flags'] prefix the glue blanket-invalidates.
    expect(key[0]).toBe('flags')
  })
})

describe('useEntityFlags', () => {
  beforeEach(() => vi.clearAllMocks())

  it('queries the entity endpoint with includeDescendants', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderHook(
      () => useEntityFlags('sample', '5', { includeDescendants: true }),
      { wrapper: makeWrapper(qc) }
    )
    await waitFor(() =>
      expect(api.listEntityFlags).toHaveBeenCalledWith(
        'sample',
        '5',
        true,
        false
      )
    )
    qc.clear()
  })

  it('asks for past flags only when includePast is set', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderHook(() => useEntityFlags('sample', '5', { includePast: true }), {
      wrapper: makeWrapper(qc),
    })
    await waitFor(() =>
      expect(api.listEntityFlags).toHaveBeenCalledWith(
        'sample',
        '5',
        false,
        true
      )
    )
    qc.clear()
  })

  it('stays disabled (no fetch) until both ids are present', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderHook(() => useEntityFlags('sample', null), {
      wrapper: makeWrapper(qc),
    })
    // Give any (incorrect) fetch a chance to fire.
    await new Promise(r => setTimeout(r, 20))
    expect(api.listEntityFlags).not.toHaveBeenCalled()
    qc.clear()
  })
})

describe('flag queries', () => {
  beforeEach(() => vi.clearAllMocks())

  it('useFlagsList queries the requested tab', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderHook(() => useFlagsList('watching'), { wrapper: makeWrapper(qc) })
    await waitFor(() =>
      expect(api.listFlags).toHaveBeenCalledWith('watching', undefined)
    )
    qc.clear()
  })

  it('useFlagSummary reads the summary endpoint', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderHook(() => useFlagSummary(), { wrapper: makeWrapper(qc) })
    await waitFor(() => expect(api.getSummary).toHaveBeenCalledTimes(1))
    qc.clear()
  })
})

describe('flag mutations invalidate the right keys', () => {
  beforeEach(() => vi.clearAllMocks())

  it('useCreateFlag refetches the list + summary', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const wrapper = makeWrapper(qc)

    const { result } = renderHook(
      () => ({
        list: useFlagsList('all_open'),
        summary: useFlagSummary(),
        create: useCreateFlag(),
      }),
      { wrapper }
    )

    await waitFor(() => {
      expect(api.listFlags).toHaveBeenCalledTimes(1)
      expect(api.getSummary).toHaveBeenCalledTimes(1)
    })

    await act(async () => {
      await result.current.create.mutateAsync({
        entity_type: 'sub_sample',
        entity_id: '1',
        type: 'blocker',
        title: 'x',
      })
    })

    await waitFor(() => {
      expect(api.listFlags).toHaveBeenCalledTimes(2)
      expect(api.getSummary).toHaveBeenCalledTimes(2)
    })
    qc.clear()
  })

  it('useAddComment refetches only the thread, not the lists', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const wrapper = makeWrapper(qc)

    const { result } = renderHook(
      () => ({
        list: useFlagsList('assigned'),
        comment: useAddComment(7),
      }),
      { wrapper }
    )

    await waitFor(() => expect(api.listFlags).toHaveBeenCalledTimes(1))

    await act(async () => {
      await result.current.comment.mutateAsync({
        body: 'hello',
        mentionIds: [],
      })
    })

    // Comment touches the thread detail only — the list stays put.
    expect(api.listFlags).toHaveBeenCalledTimes(1)
    expect(api.addComment).toHaveBeenCalledWith(7, 'hello', [])
    qc.clear()
  })

  it('useChangeStatus refetches the list + summary', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const wrapper = makeWrapper(qc)

    const { result } = renderHook(
      () => ({
        list: useFlagsList('all_open'),
        summary: useFlagSummary(),
        status: useChangeStatus(7),
      }),
      { wrapper }
    )

    await waitFor(() => {
      expect(api.listFlags).toHaveBeenCalledTimes(1)
      expect(api.getSummary).toHaveBeenCalledTimes(1)
    })

    await act(async () => {
      await result.current.status.mutateAsync('in_progress')
    })

    await waitFor(() => {
      expect(api.listFlags).toHaveBeenCalledTimes(2)
      expect(api.getSummary).toHaveBeenCalledTimes(2)
    })
    expect(api.changeStatus).toHaveBeenCalledWith(7, 'in_progress')
    qc.clear()
  })
})

describe('task setting mutations refresh what a status change does', () => {
  beforeEach(() => vi.clearAllMocks())

  /** The query keys one mutation invalidates. */
  async function invalidated(
    useHook: () => { mutateAsync: (vars: never) => Promise<unknown> },
    vars: unknown
  ) {
    const qc = new QueryClient()
    const spy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(useHook, { wrapper: makeWrapper(qc) })
    await act(async () => {
      await result.current.mutateAsync(vars as never)
    })
    return spy.mock.calls.map(([filters]) => filters?.queryKey)
  }

  it('visibility, AI request and title', async () => {
    const expected = await invalidated(() => useChangeStatus(7), 'review')
    expect(expected).toEqual([
      flagKeys.detail(7),
      flagKeys.lists(),
      flagKeys.summary(),
    ])
    expect(
      await invalidated(() => useSetVisibility(7), {
        visibility: 'group',
        group_id: 3,
      })
    ).toEqual(expected)
    expect(api.setVisibility).toHaveBeenCalledWith(7, 'group', 3)
    expect(await invalidated(() => useSetAiRequest(7), true)).toEqual(expected)
    expect(api.setAiRequest).toHaveBeenCalledWith(7, true)
    expect(await invalidated(() => useRetitleFlag(7), 'New')).toEqual(expected)
    expect(api.retitleFlag).toHaveBeenCalledWith(7, 'New')
  })
})

describe('useAddComment reports dropped mentions', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    [
      [4],
      ['1 person you mentioned cannot see this task and was not notified.'],
    ],
    [
      [4, 5],
      ['2 people you mentioned cannot see this task and were not notified.'],
    ],
    [[], []],
    [undefined, []],
  ])('%j', async (dropped, notices) => {
    vi.mocked(api.addComment).mockResolvedValueOnce({
      id: 1,
      dropped_mentions: dropped,
    } as api.CommentResponse)
    const { result } = renderHook(() => useAddComment(7), {
      wrapper: makeWrapper(new QueryClient()),
    })
    await act(async () => {
      await result.current.mutateAsync({ body: 'hello', mentionIds: [4, 5] })
    })
    expect(toastWarning.mock.calls.map(c => c[0])).toEqual(notices)
  })
})

describe('useFlagSearch', () => {
  beforeEach(() => vi.clearAllMocks())

  it('stays disabled (no fetch) below 3 chars', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderHook(() => useFlagSearch('ph'), { wrapper: makeWrapper(qc) })
    await new Promise(r => setTimeout(r, 20))
    expect(api.searchFlags).not.toHaveBeenCalled()
    qc.clear()
  })

  it('queries once at 3+ chars', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderHook(() => useFlagSearch('precip'), { wrapper: makeWrapper(qc) })
    await waitFor(() => expect(api.searchFlags).toHaveBeenCalledWith('precip'))
    qc.clear()
  })
})
