import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  VISIBILITY_LABELS,
  VISIBILITY_ORDER,
  isRestricted,
} from '@/components/flags/flag-visibility'
import { apiFetch } from '@/lib/api'
import {
  listFlags,
  retitleFlag,
  setAiRequest,
  setVisibility,
} from '@/lib/flags-api'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn(async () => []) }))

describe('flag visibility', () => {
  beforeEach(() => vi.mocked(apiFetch).mockClear())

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
  it('rename, AI request and level send the right URL, verb and body', () => {
    retitleFlag(7, 'New')
    setAiRequest(7, false)
    setVisibility(7, 'group', 3)
    expect(
      vi
        .mocked(apiFetch)
        .mock.calls.map(([url, init]) => [
          init?.method,
          url,
          JSON.parse(String(init?.body)),
        ])
    ).toEqual([
      ['PATCH', '/api/flags/7', { title: 'New' }],
      ['POST', '/api/flags/7/ai-request', { on: false }],
      ['POST', '/api/flags/7/visibility', { visibility: 'group', group_id: 3 }],
    ])
  })
})
