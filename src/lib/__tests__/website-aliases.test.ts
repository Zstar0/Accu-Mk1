import { describe, expect, it } from 'vitest'
import { removeAliasCustomer, toggleWebsiteAlias } from '../website-aliases'

const ann = { id: 42, label: 'Ann' }
const bob = { id: 7, label: 'Bob' }

describe('removeAliasCustomer', () => {
  it('keeps the limit when other customers remain', () => {
    expect(removeAliasCustomer({ 'RT-3': [ann, bob] }, 'RT-3', 42)).toEqual({
      'RT-3': [bob],
    })
  })

  it('takes the alias off the website when the last customer is removed, never opens it to everyone', () => {
    const next = removeAliasCustomer({ 'RT-3': [ann], 'GLP-3': [] }, 'RT-3', 42)
    expect(next).toEqual({ 'GLP-3': [] })
    expect('RT-3' in next).toBe(false)
  })
})

describe('toggleWebsiteAlias', () => {
  it('switching on a new alias offers it to every customer', () => {
    expect(toggleWebsiteAlias({}, 'GLP-3', true, {})).toEqual({ 'GLP-3': [] })
  })

  it('switching off removes the alias and leaves the others', () => {
    expect(
      toggleWebsiteAlias({ 'RT-3': [ann], 'GLP-3': [] }, 'RT-3', false, {})
    ).toEqual({
      'GLP-3': [],
    })
  })

  it('switching back on restores the customer limit it had', () => {
    expect(toggleWebsiteAlias({}, 'RT-3', true, { 'RT-3': [ann] })).toEqual({
      'RT-3': [ann],
    })
  })
})
