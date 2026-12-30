import { useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { FlagVisibility } from '@/lib/flags-api'
import { useMyGroups } from '@/services/groups'
import {
  VISIBILITY_LABELS,
  VISIBILITY_ORDER,
} from '@/components/flags/flag-visibility'

/**
 * Who can see a task. Choosing `Group` reveals a second select, and `onChange`
 * fires only once a group is picked there. Always shows `value` otherwise, so a
 * change the parent does not accept falls back to the real level.
 */
export function VisibilitySelect({
  value,
  groupId,
  onChange,
  onPickingGroup,
  labAnchored,
  disabled,
}: {
  value: FlagVisibility
  groupId: number | null
  onChange: (v: FlagVisibility, groupId: number | null) => void
  /** True while `Group` is on screen but not reported yet. A form must not
   *  submit then: it still holds the previous level. */
  onPickingGroup?: (picking: boolean) => void
  labAnchored: boolean
  disabled?: boolean
}) {
  const { data: groups } = useMyGroups()
  const [picking, setPicking] = useState(false)
  const changePicking = (next: boolean) => {
    setPicking(next)
    onPickingGroup?.(next)
  }

  const shown = picking ? 'group' : value
  const levels = VISIBILITY_ORDER.filter(
    v => v !== 'group' || shown === 'group' || !!groups?.length
  )
  const isMine = groups?.some(g => g.id === groupId) ?? false

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={shown}
          disabled={disabled}
          onValueChange={next => {
            const level = next as FlagVisibility
            changePicking(level === 'group' && value !== 'group')
            if (level !== 'group' && level !== value) onChange(level, null)
          }}
        >
          <SelectTrigger
            aria-label="Who can see it"
            className="h-8 w-auto gap-1.5 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {levels.map(v => (
              <SelectItem
                key={v}
                value={v}
                disabled={labAnchored && v !== 'team'}
              >
                {VISIBILITY_LABELS[v]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {shown === 'group' && (
          <Select
            value={!picking && isMine ? String(groupId) : ''}
            disabled={disabled || !groups?.length}
            onValueChange={id => {
              changePicking(false)
              onChange('group', Number(id))
            }}
          >
            <SelectTrigger
              aria-label="Which group"
              className="h-8 w-auto gap-1.5 text-xs"
            >
              <SelectValue
                placeholder={
                  picking || !groups
                    ? 'Choose a group'
                    : 'A group you are not in'
                }
              />
            </SelectTrigger>
            <SelectContent>
              {groups?.map(g => (
                <SelectItem key={g.id} value={String(g.id)}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {labAnchored && (
        <p className="text-xs text-muted-foreground">
          A task tied to a lab item is always for the lab team.
        </p>
      )}
    </div>
  )
}
