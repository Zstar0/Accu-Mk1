import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@/test/test-utils'
import type { FlagResponse } from '@/lib/flags-api'
import { useAuthStore, type AuthUser } from '@/store/auth-store'
import { FlagThread } from '@/components/flags/FlagThread'
import { RaiseFlagButton } from '@/components/flags/RaiseFlagButton'
import { TasksPage } from '@/components/tasks/TasksPage'
import {
  TASKS_TABS,
  assignedTabDots,
  tabQuery,
} from '@/components/tasks/tasks-tabs'
import { parseTasksSettings } from '@/components/tasks/tasks-page-settings'

// What people see while AI_REQUEST_UI is off. The constant is not mocked, so
// this covers what ships; delete this file when the constant is turned on.
vi.setConfig({ testTimeout: 15000 })

const ME = 1
const ASKED = {
  id: 7,
  entity_type: 'general_task',
  entity_id: null,
  kind: 'issue',
  type: 'blocker',
  status: 'in_progress',
  title: 'Asked through the API',
  created_by: ME,
  assignee_id: ME,
  created_at: '2026-12-30T10:00:00Z',
  updated_at: '2026-12-30T10:00:00Z',
  due_at: null,
  visibility: 'team',
  group_id: null,
  ai_requested_at: '2026-12-30T11:00:00Z',
  needs_from_you: null,
  ai_last_at: null,
} as FlagResponse
let listCalls: string[]

beforeEach(() => {
  listCalls = []
  useAuthStore.setState({ user: { id: ME, role: 'standard' } as AuthUser })
  vi.stubGlobal('fetch', async (url: string) => {
    const [path, qs = ''] = url.replace(/^https?:\/\/[^/]+/, '').split('?')
    if (path === '/api/flags') {
      listCalls.push(qs)
      return Response.json(qs.includes('status=review') ? [] : [ASKED])
    }
    if (path === '/api/flags/7')
      return Response.json({
        ...ASKED,
        comments: [],
        events: [],
        watchers: [],
        entity_links: [],
        flag_links: [],
      })
    if (path === '/api/ui-settings/tasks.page')
      return Response.json({ key: 'tasks.page', value: { tab: 'with_ai' } })
    return Response.json([])
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  useAuthStore.setState({ user: null })
})

it('the New task dialog has no AI switch', async () => {
  render(<RaiseFlagButton />)
  fireEvent.click(screen.getByRole('button', { name: /raise a flag/i }))
  expect(await screen.findByText('Who can see it')).toBeInTheDocument()
  expect(screen.queryByRole('switch')).toBeNull()
})

it('the thread has no AI switch', async () => {
  render(<FlagThread flagId={7} tabLabel="Tasks" />)
  expect(
    await screen.findByRole('combobox', { name: 'Who can see it' })
  ).toBeInTheDocument()
  expect(screen.queryByRole('switch')).toBeNull()
})

it('a saved With my AI tab opens the default, and To do counts the task', async () => {
  render(<TasksPage />)
  const todo = await screen.findByRole('tab', { name: /^To do\s*1$/ })
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(
    'Waiting on me'
  )
  expect(
    within(screen.getByRole('tablist')).queryByText('With my AI')
  ).toBeNull()
  // The hidden tab costs no request.
  expect(listCalls.sort()).toEqual([
    'tab=assigned',
    'tab=assigned&status=review',
  ])
  expect(todo).toBeInTheDocument()
})

it('no task falls out of every tab, and the dot follows the list', () => {
  expect(TASKS_TABS.map(t => t.value)).not.toContain('with_ai')
  expect(parseTasksSettings({ v: 1, tab: 'with_ai' }).tab).toBe('waiting')
  expect(tabQuery('todo').params).toBeUndefined()
  expect(tabQuery('todo').keep?.(ASKED)).toBe(true)
  expect(tabQuery('todo').keep?.({ ...ASKED, status: 'review' })).toBe(false)
  expect(assignedTabDots([ASKED], ME)).toEqual({
    waiting: false,
    todo: true,
    with_ai: false,
  })
})
