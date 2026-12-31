import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@/test/test-utils'
import type { GroupRef } from '@/lib/api-groups'
import { VisibilitySelect } from '@/components/flags/VisibilitySelect'

let myGroups: GroupRef[] = []
vi.mock('@/services/groups', () => ({
  useMyGroups: () => ({ data: myGroups }),
}))
const LEADERSHIP = { id: 7, slug: 'leadership', name: 'Leadership' }

// Radix Select under jsdom: fireEvent, not userEvent (no hasPointerCapture).
const open = (name: string) =>
  fireEvent.keyDown(screen.getByRole('combobox', { name }), { key: 'Enter' })
const LEVEL = 'Who can see it'

describe('VisibilitySelect', () => {
  beforeEach(() => {
    myGroups = [LEADERSHIP]
  })

  it('allows only Lab team for a lab item and says why', () => {
    render(
      <VisibilitySelect
        value="team"
        groupId={null}
        onChange={vi.fn()}
        labAnchored
      />
    )
    open(LEVEL)
    for (const name of ['Private', 'Group', 'Everyone'])
      expect(screen.getByRole('option', { name })).toHaveAttribute(
        'aria-disabled',
        'true'
      )
    expect(
      screen.getByRole('option', { name: 'Lab team' })
    ).not.toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.getByText('A task tied to a lab item is always for the lab team.')
    ).toBeInTheDocument()
  })

  it('offers every level in order, with no hint, otherwise', () => {
    render(
      <VisibilitySelect
        value="team"
        groupId={null}
        onChange={vi.fn()}
        labAnchored={false}
      />
    )
    open(LEVEL)
    const options = screen.getAllByRole('option')
    expect(options.map(o => o.textContent)).toEqual([
      'Private',
      'Group',
      'Lab team',
      'Everyone',
    ])
    for (const o of options)
      expect(o).not.toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByText(/tied to a lab item/)).toBeNull()
  })

  it('asks for a group before reporting Group', () => {
    const onChange = vi.fn()
    const onPickingGroup = vi.fn()
    render(
      <VisibilitySelect
        value="team"
        groupId={null}
        onChange={onChange}
        onPickingGroup={onPickingGroup}
        labAnchored={false}
      />
    )
    open(LEVEL)
    fireEvent.click(screen.getByRole('option', { name: 'Group' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(onPickingGroup).toHaveBeenLastCalledWith(true)

    open('Which group')
    fireEvent.click(screen.getByRole('option', { name: 'Leadership' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith('group', 7)
    expect(onPickingGroup).toHaveBeenLastCalledWith(false)
    // The parent has not accepted it, so the real value shows again.
    expect(screen.getByRole('combobox', { name: LEVEL })).toHaveTextContent(
      'Lab team'
    )
  })

  it('going back to the current level reports nothing', () => {
    const onChange = vi.fn()
    render(
      <VisibilitySelect
        value="team"
        groupId={null}
        onChange={onChange}
        labAnchored={false}
      />
    )
    open(LEVEL)
    fireEvent.click(screen.getByRole('option', { name: 'Group' }))
    open(LEVEL)
    fireEvent.click(screen.getByRole('option', { name: 'Lab team' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('combobox', { name: 'Which group' })).toBeNull()
  })

  it('hides Group when the person is in no group', () => {
    myGroups = []
    render(
      <VisibilitySelect
        value="team"
        groupId={null}
        onChange={vi.fn()}
        labAnchored={false}
      />
    )
    open(LEVEL)
    expect(screen.queryByRole('option', { name: 'Group' })).toBeNull()
  })

  it('still reads Group on a task of a group the person is not in', () => {
    myGroups = []
    render(
      <VisibilitySelect
        value="group"
        groupId={9}
        onChange={vi.fn()}
        labAnchored={false}
      />
    )
    expect(screen.getByRole('combobox', { name: LEVEL })).toHaveTextContent(
      'Group'
    )
    expect(
      screen.getByRole('combobox', { name: 'Which group' })
    ).toHaveTextContent('A group you are not in')
  })
})
