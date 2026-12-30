import { renderHook, act } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  useFlagFilter,
  defaultFlagFilter,
} from '@/components/flags/use-flag-filter'

beforeEach(() => localStorage.clear())

describe('useFlagFilter', () => {
  it('defaults personal tabs to all_open, others to all', () => {
    expect(defaultFlagFilter('assigned').status).toBe('all_open')
    expect(defaultFlagFilter('raised').status).toBe('all_open')
    expect(defaultFlagFilter('watching').status).toBe('all_open')
    expect(defaultFlagFilter('all_open').status).toBe('all')
  })

  it('counts the Tasks page tabs that split my own tasks as personal', () => {
    for (const tab of ['waiting', 'todo', 'with_ai'])
      expect(defaultFlagFilter(tab).status).toBe('all_open')
    expect(defaultFlagFilter('my_groups').status).toBe('all')
  })

  it('persists per tab and restores', () => {
    const { result, rerender } = renderHook(({ tab }) => useFlagFilter(tab), {
      initialProps: { tab: 'raised' },
    })
    act(() => result.current[1]({ ...result.current[0], type: 'blocker' }))
    rerender({ tab: 'assigned' })
    expect(result.current[0].type).toBe('all') // other tab untouched
    rerender({ tab: 'raised' })
    expect(result.current[0].type).toBe('blocker') // restored
    expect(result.current[0].status).toBe('all_open')
  })

  it('ignores corrupt storage', () => {
    localStorage.setItem('flags:filter:raised', '{not json')
    const { result } = renderHook(() => useFlagFilter('raised'))
    expect(result.current[0].status).toBe('all_open')
  })

  // Regression: the original hook re-read localStorage inside render
  // memoization; React Compiler cached that impure read keyed on `tab` alone,
  // so a same-tab set persisted to storage but never re-rendered — filters
  // only "applied" after a full reload. Assert the same-tab path directly.
  it('reflects a same-tab set immediately, without a tab switch', () => {
    const { result } = renderHook(() => useFlagFilter('raised'))
    act(() => result.current[1]({ ...result.current[0], status: 'resolved' }))
    expect(result.current[0].status).toBe('resolved')
    act(() => result.current[1]({ ...result.current[0], type: 'blocker' }))
    expect(result.current[0].type).toBe('blocker')
    expect(result.current[0].status).toBe('resolved') // earlier set survives
  })

  it('keeps free text live but session-only', () => {
    const { result } = renderHook(() => useFlagFilter('raised'))
    act(() => result.current[1]({ ...result.current[0], text: 'abc' }))
    expect(result.current[0].text).toBe('abc')
    expect(localStorage.getItem('flags:filter:raised')).not.toContain('abc')
  })

  it('scope keeps a separate storage key with the same defaults', () => {
    const { result } = renderHook(() => useFlagFilter('assigned', 'tasks'))
    expect(result.current[0].status).toBe('all_open')
    act(() => result.current[1]({ ...result.current[0], status: 'all' }))
    expect(localStorage.getItem('tasks:filter:assigned')).toContain(
      '"status":"all"'
    )
    expect(localStorage.getItem('flags:filter:assigned')).toBeNull()
  })
})
