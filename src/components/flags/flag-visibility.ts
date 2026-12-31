/** Presentation for a task's visibility level, one source of truth. */

import type { FlagVisibility } from '@/lib/flags-api'

export const VISIBILITY_LABELS: Record<FlagVisibility, string> = {
  private: 'Private',
  group: 'Group',
  team: 'Lab team',
  everyone: 'Everyone',
}

/** Label for a level as the event log stores it: `team`, `group:7`. A level
 *  this build doesn't know reads as its raw text. */
export function levelLabel(value: string | null): string {
  const level = (value ?? '').split(':')[0]
  return VISIBILITY_LABELS[level as FlagVisibility] ?? value ?? ''
}

/** Narrowest first. */
export const VISIBILITY_ORDER: FlagVisibility[] = [
  'private',
  'group',
  'team',
  'everyone',
]

/** True for any level that is not open. Mirrors backend OPEN_LEVELS, so an
 *  unknown level counts as restricted. */
export function isRestricted(v: string): boolean {
  return v !== 'team' && v !== 'everyone'
}
