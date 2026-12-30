import { describe, expect, it, vi } from 'vitest'
import {
  VISIBILITY_LABELS,
  VISIBILITY_ORDER,
  isRestricted,
} from '@/components/flags/flag-visibility'
import { apiFetch } from '@/lib/api'
import { listFlags } from '@/lib/flags-api'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn(async () => []) }))

describe('flag visibility', () => {
  it('names the four levels', () => {
    expect(VISIBILITY_ORDER.map(v => VISIBILITY_LABELS[v])).toEqual([
      'Private',
      'Group',
      'Lab team',
      'Everyone',
    ])
    expect(
      isRestricted('private') && isRestricted('group') && !isRestricted('team')
    ).toBe(true)
    // Mirrors the backend: any level that is not open is restricted.
    expect(isRestricted('everyone')).toBe(false)
    expect(isRestricted('some_future_level')).toBe(true)
  })

  it('listFlags sends the workspace filters only when set, false included', () => {
    listFlags('all_open')
    listFlags('all_open', {
      assignee_id: 7,
      ai_requested: false,
      visibility: 'group',
      group_id: 3,
    })
    expect(vi.mocked(apiFetch).mock.calls.map(c => c[0])).toEqual([
      '/api/flags?tab=all_open',
      '/api/flags?tab=all_open&assignee_id=7&ai_requested=false&visibility=group&group_id=3',
    ])
  })
})
