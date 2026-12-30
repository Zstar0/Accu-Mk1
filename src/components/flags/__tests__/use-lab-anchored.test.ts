import { describe, expect, it } from 'vitest'
import { isLabAnchored } from '@/components/flags/use-lab-anchored'

describe('isLabAnchored', () => {
  const kinds = ['general_task', 'purchase_task', 'order']
  const registered = ['sample', 'sub_sample', 'order', 'document', 'board']
  const lab = (type: string | null) => isLabAnchored(type, kinds, registered)

  it('mirrors is_lab_free in backend/flags/visibility.py', () => {
    expect(lab(null)).toBe(false)
    expect(lab('document')).toBe(false)
    expect(lab('purchase_task')).toBe(false)
    expect(lab('sample')).toBe(true)
    expect(lab('board')).toBe(true)
    // Both an item kind and a registered entity: the entity wins.
    expect(lab('order')).toBe(true)
    // Neither: refused, like the server.
    expect(lab('something_new')).toBe(true)
  })
})
