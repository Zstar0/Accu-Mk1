import type { FlagResponse, FlagTab, ListFlagsParams } from '@/lib/flags-api'
import { AI_REQUEST_UI } from '@/components/flags/ai-request-ui'
import { OPEN_STATUS_SET } from '@/components/flags/flag-status'

/** The Tasks page's tab axis. `tabQuery` maps each tab to its list query;
 *  `unread` and `activity` are FE-only tabs. */
export type TasksTab =
  | 'waiting'
  | 'todo'
  | 'with_ai'
  | 'my_groups'
  | 'raised'
  | 'watching'
  | 'all_open'
  | 'unread'
  | 'activity'

const ALL_TABS: { value: TasksTab; label: string }[] = [
  { value: 'waiting', label: 'Waiting on me' },
  { value: 'todo', label: 'To do' },
  { value: 'with_ai', label: 'With my AI' },
  { value: 'my_groups', label: 'My groups' },
  { value: 'raised', label: 'Raised by me' },
  { value: 'watching', label: 'Watching' },
  { value: 'all_open', label: 'All open' },
  { value: 'unread', label: 'Unread' },
  { value: 'activity', label: 'Activity' },
]

export const TASKS_TABS = ALL_TABS.filter(
  t => AI_REQUEST_UI || t.value !== 'with_ai'
)

export const DEFAULT_TASKS_TAB: TasksTab = 'waiting'

export interface TabQuery {
  apiTab: FlagTab
  params?: ListFlagsParams
  /** Client-side cut of the fetched list; absent keeps every row. On the three
   *  assigned-to-me tabs it states the whole rule, `params` included, because
   *  `assignedTabDots` applies it to unread tasks no server filter has cut. */
  keep?: (flag: FlagResponse) => boolean
}

/** The list query behind a tab. Waiting on me, To do and With my AI split my
 *  open tasks between them: each task sits in exactly one of the three. While
 *  `AI_REQUEST_UI` is off there is no With my AI, and To do keeps its tasks. */
export function tabQuery(tab: TasksTab): TabQuery {
  switch (tab) {
    case 'waiting':
      return {
        apiTab: 'assigned',
        params: { status: 'review' },
        keep: f => f.status === 'review',
      }
    case 'todo':
      return {
        apiTab: 'assigned',
        keep: f =>
          f.status !== 'review' && !(AI_REQUEST_UI && f.ai_requested_at),
      }
    case 'with_ai':
      return {
        apiTab: 'assigned',
        params: { ai_requested: true },
        keep: f => f.status !== 'review' && !!f.ai_requested_at,
      }
    case 'my_groups':
      return { apiTab: 'all_open', params: { visibility: 'group' } }
    case 'unread':
    case 'activity':
      // Not real API tabs: hold a valid FlagTab so the query stays
      // well-formed; its result is ignored on those tabs.
      return { apiTab: 'assigned' }
    default:
      return { apiTab: tab }
  }
}

/** Which assigned-to-me tabs hold an unread task. Uses each tab's own `keep`,
 *  so a dot never points at a tab whose list lacks the task. */
export function assignedTabDots(unread: FlagResponse[], me: number | null) {
  const mine = unread.filter(
    f => me != null && f.assignee_id === me && OPEN_STATUS_SET.has(f.status)
  )
  const holds = (tab: TasksTab) => mine.some(f => tabQuery(tab).keep?.(f))
  return {
    waiting: holds('waiting'),
    todo: holds('todo'),
    with_ai: AI_REQUEST_UI && holds('with_ai'),
  }
}
