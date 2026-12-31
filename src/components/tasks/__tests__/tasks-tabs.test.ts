import { describe, expect, it, vi } from 'vitest'
import type { FlagResponse } from '@/lib/flags-api'
import {
  DEFAULT_TASKS_TAB,
  TASKS_TABS,
  assignedTabDots,
  tabQuery,
} from '@/components/tasks/tasks-tabs'
import { parseTasksSettings } from '@/components/tasks/tasks-page-settings'

vi.mock('@/components/flags/ai-request-ui', () => ({ AI_REQUEST_UI: true }))

const flag = (over: Partial<FlagResponse>) =>
  ({ status: 'open', ai_requested_at: null, ...over }) as FlagResponse

describe('tasks tabs', () => {
  it('lists the tabs in order', () => {
    expect(TASKS_TABS.map(t => t.label)).toEqual([
      'Waiting on me',
      'To do',
      'With my AI',
      'My groups',
      'Raised by me',
      'Watching',
      'All open',
      'Unread',
      'Activity',
    ])
  })

  it('opens on Waiting on me and maps each tab to its query', () => {
    expect(DEFAULT_TASKS_TAB).toBe('waiting')
    expect(tabQuery('waiting')).toMatchObject({
      apiTab: 'assigned',
      params: { status: 'review' },
    })
    expect(tabQuery('with_ai')).toMatchObject({
      apiTab: 'assigned',
      params: { ai_requested: true },
    })
    expect(tabQuery('my_groups')).toEqual({
      apiTab: 'all_open',
      params: { visibility: 'group' },
    })
    expect(tabQuery('raised')).toEqual({ apiTab: 'raised' })
    expect(tabQuery('watching')).toEqual({ apiTab: 'watching' })
    expect(tabQuery('all_open')).toEqual({ apiTab: 'all_open' })
  })

  it('an assigned task sits in exactly one of the three personal tabs', () => {
    const asked = '2026-12-30T00:00:00Z'
    const todo = tabQuery('todo')
    expect(todo.apiTab).toBe('assigned')
    expect(todo.params).toBeUndefined()
    expect(todo.keep?.(flag({}))).toBe(true)
    expect(todo.keep?.(flag({ status: 'review' }))).toBe(false)
    expect(todo.keep?.(flag({ ai_requested_at: asked }))).toBe(false)

    const withAi = tabQuery('with_ai')
    expect(withAi.keep?.(flag({ ai_requested_at: asked }))).toBe(true)
    expect(
      withAi.keep?.(flag({ status: 'review', ai_requested_at: asked }))
    ).toBe(false)
    expect(withAi.keep?.(flag({}))).toBe(false)

    const waiting = tabQuery('waiting')
    expect(waiting.keep?.(flag({ status: 'review' }))).toBe(true)
    expect(
      waiting.keep?.(flag({ status: 'review', ai_requested_at: asked }))
    ).toBe(true)
    expect(waiting.keep?.(flag({}))).toBe(false)
    expect(waiting.keep?.(flag({ ai_requested_at: asked }))).toBe(false)
  })

  it('an unread task lights only the tab that lists it', () => {
    const ME = 5
    const asked = '2026-12-30T00:00:00Z'
    const lit = (over: Partial<FlagResponse>) =>
      Object.entries(assignedTabDots([flag({ assignee_id: ME, ...over })], ME))
        .filter(([, on]) => on)
        .map(([tab]) => tab)

    expect(lit({ status: 'review' })).toEqual(['waiting'])
    expect(lit({ status: 'review', ai_requested_at: asked })).toEqual([
      'waiting',
    ])
    expect(lit({ ai_requested_at: asked })).toEqual(['with_ai'])
    expect(lit({})).toEqual(['todo'])
    expect(lit({ status: 'blocked' })).toEqual(['todo'])
    expect(lit({ status: 'resolved' })).toEqual([])
    expect(lit({ status: 'review', assignee_id: 9 })).toEqual([])
  })

  it('a saved "assigned" tab loads as the default', () => {
    expect(parseTasksSettings({ v: 1, tab: 'assigned' }).tab).toBe('waiting')
  })
})
