/** Presentation for a task's visibility level, one source of truth. */

import type { FlagVisibility } from '@/lib/flags-api'

export const VISIBILITY_LABELS: Record<FlagVisibility, string> = {
  private: 'Private',
  group: 'Group',
  team: 'Lab team',
  everyone: 'Everyone',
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
