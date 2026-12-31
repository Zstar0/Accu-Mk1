/**
 * TanStack Query hooks for the Flag System.
 *
 * Server data only (the state-onion's outer ring). UI open/thread state lives
 * in `ui-store`; live deltas arrive via `flag-stream`. Query keys are stable so
 * the SSE glue can blanket-invalidate `['flags']` on any event.
 */

import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  listFlags,
  listEntityFlags,
  getFlag,
  getSummary,
  getActivity,
  getUnread,
  createFlag,
  addComment,
  assignFlag,
  changeStatus,
  addWatcher,
  removeWatcher,
  addReaction,
  removeReaction,
  setDue,
  setVisibility,
  setAiRequest,
  retitleFlag,
  searchFlags,
  entitySearch,
  armWatch,
  cancelWatch,
  listWatches,
  type FlagTab,
  type ListFlagsParams,
  type FlagStatus,
  type FlagVisibility,
  type CreateFlagBody,
  type ActivityPage,
  type ArmWatchBody,
} from '@/lib/flags-api'

// --- query keys (exported so tests + the SSE glue share the literals) ---

export const flagKeys = {
  all: ['flags'] as const,
  summary: () => ['flags', 'summary'] as const,
  lists: () => ['flags', 'list'] as const,
  list: (tab: FlagTab, params?: ListFlagsParams) =>
    ['flags', 'list', tab, params ?? {}] as const,
  // Entity-scoped flags (open only, or every status with includePast). Under
  // ['flags', …] so the SSE glue's blanket invalidate(['flags']) refreshes every
  // EntityFlagButton on any flag event. includePast stays LAST: the glue's
  // rollup predicate reads includeDescendants at index 4.
  entity: (
    entityType: string,
    entityId: string,
    includeDescendants: boolean,
    includePast = false
  ) =>
    [
      'flags',
      'entity',
      entityType,
      entityId,
      includeDescendants,
      includePast,
    ] as const,
  // Prefix over EVERY variant (descendants, past) of ONE entity's flags. The SSE
  // glue invalidates this to refetch just the affected entity's button(s) —
  // scoping away the per-vial EntityFlagButton refetch storm.
  entityScope: (entityType: string, entityId: string) =>
    ['flags', 'entity', entityType, entityId] as const,
  // Open flags of every anchor on one board (planning boards slice 4). Under
  // ['flags', 'board'] so the stream glue refreshes mounted boards with its standard set.
  boards: () => ['flags', 'board'] as const,
  board: (slug: string) => ['flags', 'board', slug] as const,
  activity: () => ['flags', 'activity'] as const,
  unread: () => ['flags', 'unread'] as const,
  search: (q: string) => ['flags', 'search', q] as const,
  entitySearch: (entityType: string, q: string) =>
    ['flags', 'entity-search', entityType, q] as const,
  detail: (id: number) => ['flags', id] as const,
  watches: (flagId: number) => ['flags', 'watches', flagId] as const,
}

// --- queries ---

/** Header-button counts. Cheap; refetched on every flag event. */
export function useFlagSummary() {
  return useQuery({
    queryKey: flagKeys.summary(),
    queryFn: getSummary,
    staleTime: 10_000,
  })
}

/** One triage tab's flag list. */
export function useFlagsList(tab: FlagTab, params?: ListFlagsParams) {
  return useQuery({
    queryKey: flagKeys.list(tab, params),
    queryFn: () => listFlags(tab, params),
    staleTime: 5_000,
  })
}

/** Open flags on one entity (optionally rolling up its descendants; with
 *  `includePast`, resolved/closed ones too). Drives the stateful
 *  EntityFlagButton; disabled until both ids are present. */
export function useEntityFlags(
  entityType: string | null | undefined,
  entityId: string | null | undefined,
  opts?: { includeDescendants?: boolean; includePast?: boolean }
) {
  const includeDescendants = opts?.includeDescendants ?? false
  const includePast = opts?.includePast ?? false
  return useQuery({
    queryKey: flagKeys.entity(
      entityType ?? '',
      entityId ?? '',
      includeDescendants,
      includePast
    ),
    queryFn: () =>
      listEntityFlags(
        entityType as string,
        entityId as string,
        includeDescendants,
        includePast
      ),
    enabled: !!entityType && !!entityId,
    staleTime: 5_000,
  })
}

/** One flag's full thread (comments + events). */
export function useFlag(id: number | null) {
  return useQuery({
    queryKey: flagKeys.detail(id ?? -1),
    queryFn: () => getFlag(id as number),
    enabled: id != null,
  })
}

/** Flags with unread notifications for me. Under ['flags', …] so the glue's
 *  blanket invalidate refreshes it live. */
export function useFlagUnread() {
  return useQuery({
    queryKey: flagKeys.unread(),
    queryFn: getUnread,
    staleTime: 5_000,
  })
}

/** Entity-link typeahead hits for `q` scoped to `entityType`. Disabled below 2
 *  chars (the picker also debounces). Keyed on both type + query so switching
 *  the entity-type Select refetches rather than showing stale rows. */
export function useEntitySearch(entityType: string, q: string) {
  const trimmed = q.trim()
  return useQuery({
    queryKey: flagKeys.entitySearch(entityType, trimmed),
    queryFn: () => entitySearch(entityType, trimmed),
    enabled: trimmed.length >= 2,
    staleTime: 5_000,
  })
}

/** Comment/title search hits for `q`. Disabled below 3 chars (the flyout also
 *  debounces the input). Under ['flags', …] so the SSE glue's blanket
 *  invalidate keeps results fresh as comments arrive live. */
export function useFlagSearch(q: string) {
  const trimmed = q.trim()
  return useQuery({
    queryKey: flagKeys.search(trimmed),
    queryFn: () => searchFlags(trimmed),
    enabled: trimmed.length >= 3,
    staleTime: 5_000,
  })
}

/** The relevance activity feed — newest-first, keyset-paginated. Under
 *  ['flags', …] so the SSE glue's blanket invalidate refreshes it too. */
export function useFlagActivity() {
  return useInfiniteQuery({
    queryKey: flagKeys.activity(),
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      getActivity(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ActivityPage) => last.next_cursor ?? undefined,
    staleTime: 5_000,
  })
}

// --- invalidation helpers ---

/** Lists + summary change together whenever a flag's triage-relevant fields
 *  (status, assignee, existence) change. */
function invalidateListsAndSummary(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: flagKeys.lists() })
  qc.invalidateQueries({ queryKey: flagKeys.summary() })
}

/** Thread + lists + summary. Return it from `onSuccess`: the mutation then stays
 *  pending until the thread has reloaded, so a control showing its `variables`
 *  while pending never falls back to the old value in between. */
function reloadThreadAndLists(qc: QueryClient, flagId: number) {
  const reloaded = qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
  invalidateListsAndSummary(qc)
  return reloaded
}

// --- mutations ---

/** Raise a new flag → refresh every list + the summary badge. */
export function useCreateFlag() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateFlagBody) => createFlag(body),
    onSuccess: () => invalidateListsAndSummary(qc),
  })
}

/** Append a comment (with optional @mentions) → only the open thread changes.
 *  On a private or group task the server drops a mention of someone who cannot
 *  see it; the author is told, since that person got nothing. */
export function useAddComment(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      body,
      mentionIds,
    }: {
      body: string
      mentionIds?: number[]
    }) => addComment(flagId, body, mentionIds),
    onSuccess: comment => {
      const dropped = comment.dropped_mentions?.length ?? 0
      if (dropped > 0)
        toast.warning(
          dropped === 1
            ? '1 person you mentioned cannot see this task and was not notified.'
            : `${dropped} people you mentioned cannot see this task and were not notified.`
        )
      return qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
    },
  })
}

/** Assign / unassign → thread + lists + summary. */
export function useAssignFlag(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (assigneeId: number | null) => assignFlag(flagId, assigneeId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
      invalidateListsAndSummary(qc)
    },
  })
}

/** Change status → thread + lists + summary. */
export function useChangeStatus(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (toStatus: FlagStatus) => changeStatus(flagId, toStatus),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
      invalidateListsAndSummary(qc)
    },
  })
}

/** Change who can see a task → thread + lists + summary. */
export function useSetVisibility(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      visibility,
      group_id,
    }: {
      visibility: FlagVisibility
      group_id?: number | null
    }) => setVisibility(flagId, visibility, group_id),
    onSuccess: () => reloadThreadAndLists(qc, flagId),
  })
}

/** Turn "AI do it" on or off → thread + lists + summary. */
export function useSetAiRequest(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (on: boolean) => setAiRequest(flagId, on),
    onSuccess: () => reloadThreadAndLists(qc, flagId),
  })
}

/** Rename → thread + lists + summary. */
export function useRetitleFlag(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (title: string) => retitleFlag(flagId, title),
    onSuccess: () => reloadThreadAndLists(qc, flagId),
  })
}

/** Set / change / clear the due date → thread + lists (overdue accents) + summary. */
export function useSetDue(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dueAt: string | null) => setDue(flagId, dueAt),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
      invalidateListsAndSummary(qc)
    },
  })
}

/** Watch a flag → thread (watcher count) + the Watching list. */
export function useAddWatcher(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (userId: number) => addWatcher(flagId, userId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
      qc.invalidateQueries({ queryKey: flagKeys.lists() })
    },
  })
}

/** Unwatch a flag → thread (watcher count) + the Watching list. */
export function useRemoveWatcher(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (userId: number) => removeWatcher(flagId, userId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
      qc.invalidateQueries({ queryKey: flagKeys.lists() })
    },
  })
}

/** Toggle a reaction on a comment → refresh the open thread. */
export function useAddReaction(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ commentId, emoji }: { commentId: number; emoji: string }) =>
      addReaction(commentId, emoji),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) }),
  })
}

export function useRemoveReaction(flagId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ commentId, emoji }: { commentId: number; emoji: string }) =>
      removeReaction(commentId, emoji),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) }),
  })
}

// --- state-change watches (Plan 6) --------------------------------------

/** Armed watches on one thread. Under ['flags', …] for live blanket-invalidate. */
export function useFlagWatches(flagId: number | null) {
  return useQuery({
    queryKey: flagKeys.watches(flagId ?? -1),
    queryFn: () => listWatches(flagId as number),
    enabled: flagId != null,
    staleTime: 5_000,
  })
}

/** Arm a watch → refresh the thread's watch chips + its detail. */
export function useArmWatch(flagId?: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: ArmWatchBody) => armWatch(body),
    onSuccess: () => {
      if (flagId != null) {
        qc.invalidateQueries({ queryKey: flagKeys.watches(flagId) })
        qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
      }
    },
  })
}

/** Cancel a watch → same refresh. */
export function useCancelWatch(flagId?: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => cancelWatch(id),
    onSuccess: () => {
      if (flagId != null) {
        qc.invalidateQueries({ queryKey: flagKeys.watches(flagId) })
        qc.invalidateQueries({ queryKey: flagKeys.detail(flagId) })
      }
    },
  })
}
