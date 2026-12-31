/**
 * The Tasks page's list: the active tab's flags with the page's filters and
 * comment search applied, plus the unread state that drives row markers and
 * tab dots. Activity renders the event feed, so its list is empty.
 */
import { useAuthStore } from '@/store/auth-store'
import { useFlagsList, useFlagUnread, useFlagSearch } from '@/hooks/use-flags'
import { AI_REQUEST_UI } from '@/components/flags/ai-request-ui'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { unreadBuckets } from '@/components/flags/unread-buckets'
import {
  filterFlags,
  type FlagFilterState,
} from '@/components/flags/flag-filter'
import {
  mergeSearchHits,
  type FlagSearchMeta,
} from '@/components/flags/flag-search'
import type { FlagResponse } from '@/lib/flags-api'
import {
  assignedTabDots,
  tabQuery,
  type TasksTab,
} from '@/components/tasks/tasks-tabs'

export interface TaskList {
  total: number
  visibleFlags: FlagResponse[]
  searchMeta: Map<number, FlagSearchMeta>
  isLoading: boolean
  isError: boolean
  refetch: () => void
  searchPending: boolean
  unreadIds: Set<number>
  unreadCount: number
  /** Rows on Waiting on me, whatever tab is open. */
  waitingCount: number
  /** Rows on To do, whatever tab is open. */
  todoCount: number
  /** Rows on With my AI, whatever tab is open; 0 while that tab is hidden. */
  withAiCount: number
  buckets: ReturnType<typeof unreadBuckets>
  /** Unread dots for the tabs that split the `assigned` bucket. */
  assignedDots: ReturnType<typeof assignedTabDots>
}

/** Shared empty map for the non-search branch (avoids a new Map() per render). */
const EMPTY_SEARCH_META = new Map<number, FlagSearchMeta>()

/** How many rows a tab has. Same query key as the tab itself, so on that tab the
 *  count and the rows share one fetch and update together. */
function useTabCount(tab: TasksTab): number {
  const { apiTab, params, keep } = tabQuery(tab)
  const { data } = useFlagsList(apiTab, params)
  return (keep ? data?.filter(keep) : data)?.length ?? 0
}

// ponytail: duplicates FlagsFlyout's un-scoped derivation; switch the flyout to this hook in a later change.
export function useTaskList(tab: TasksTab, filter: FlagFilterState): TaskList {
  const me = useAuthStore(state => state.user?.id ?? null)
  const isActivity = tab === 'activity'
  const isUnread = tab === 'unread'

  const { apiTab, params, keep } = tabQuery(tab)
  const listQuery = useFlagsList(apiTab, params)
  const waitingCount = useTabCount('waiting')
  const todoCount = useTabCount('todo')
  // Hidden tab: ask for To do again, which adds no fetch.
  const aiCount = useTabCount(AI_REQUEST_UI ? 'with_ai' : 'todo')
  // One unread query: the Unread tab's list, row markers and tab dots.
  const unreadQuery = useFlagUnread()
  const unreadFlags = unreadQuery.data ?? []
  const unreadIds = new Set(unreadFlags.map(f => f.id))
  const buckets = unreadBuckets(unreadFlags, me)

  const query = isUnread ? unreadQuery : listQuery
  const fetched = isActivity ? [] : query.data
  const flags = keep ? fetched?.filter(keep) : fetched

  // Client-side triage filters layered on the fetched list (no API change).
  const total = flags?.length ?? 0
  const clientVisible = flags ? filterFlags(flags, filter) : []

  // Comment search: for a 3+ char query (debounced) also fetch server matches
  // and merge in the comment-only hits the client filter dropped.
  const liveText = filter.text.trim()
  const debouncedText = useDebouncedValue(liveText, 300)
  const searchActive =
    !isActivity && liveText.length >= 3 && debouncedText.length >= 3
  const searchQuery = useFlagSearch(searchActive ? debouncedText : '')
  const hits = searchQuery.data ?? []

  const { flags: visibleFlags, searchMeta } = searchActive
    ? mergeSearchHits(flags ?? [], clientVisible, hits)
    : { flags: clientVisible, searchMeta: EMPTY_SEARCH_META }

  return {
    total,
    visibleFlags,
    searchMeta,
    isLoading: !isActivity && query.isLoading,
    isError: !isActivity && query.isError,
    refetch: query.refetch,
    // Don't flash "no matches" while a comment query is still in flight.
    searchPending: searchActive && searchQuery.isFetching,
    unreadIds,
    unreadCount: unreadFlags.length,
    waitingCount,
    todoCount,
    withAiCount: AI_REQUEST_UI ? aiCount : 0,
    buckets,
    assignedDots: assignedTabDots(unreadFlags, me),
  }
}
