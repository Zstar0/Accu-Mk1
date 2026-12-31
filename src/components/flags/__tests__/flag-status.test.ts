import { describe, expect, it } from 'vitest'
import {
  OPEN_STATUS_SET,
  STATUS_DOT,
  STATUS_LABELS,
  STATUS_ORDER,
  statusLabel,
} from '@/components/flags/flag-status'

describe('flag statuses', () => {
  it('review is an open status with a label, a colour and a place in the order', () => {
    expect(STATUS_LABELS.review).toBe('Review')
    expect(STATUS_DOT.review).toBe('#a855f7')
    expect(STATUS_ORDER).toEqual([
      'open',
      'in_progress',
      'blocked',
      'review',
      'resolved',
      'closed',
    ])
    // The thread's status picker iterates the label keys, so their order is UI order.
    expect(Object.keys(STATUS_LABELS)).toEqual(STATUS_ORDER)
    expect(OPEN_STATUS_SET.has('review')).toBe(true)
  })

  it('an unknown status shows as its raw text', () => {
    expect(statusLabel('some_future_status')).toBe('some_future_status')
  })
})
