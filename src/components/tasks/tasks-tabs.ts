import type { FlagResponse, FlagTab, ListFlagsParams } from '@/lib/flags-api'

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

export const TASKS_TABS: { value: TasksTab; label: string }[] = [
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

export const DEFAULT_TASKS_TAB: TasksTab = 'waiting'

export interface TabQuery {
  apiTab: FlagTab
  params?: ListFlagsParams
  /** Client-side cut of the fetched list; absent keeps every row. */
  keep?: (flag: FlagResponse) => boolean
}

/** The list query behind a tab. Waiting on me, To do and With my AI split my
 *  open tasks between them: each task sits in exactly one of the three. */
export function tabQuery(tab: TasksTab): TabQuery {
  switch (tab) {
    case 'waiting':
      return { apiTab: 'assigned', params: { status: 'review' } }
    case 'todo':
      return {
        apiTab: 'assigned',
        keep: f => f.status !== 'review' && !f.ai_requested_at,
      }
    case 'with_ai':
      return {
        apiTab: 'assigned',
        params: { ai_requested: true },
        keep: f => f.status !== 'review',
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
