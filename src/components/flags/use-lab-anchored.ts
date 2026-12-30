/**
 * Is a task anchored on a lab item? Such a task is always for the lab team.
 * The server decides; this only keeps the level picker from offering a refusal.
 */
import { useFlagEntityTypes } from '@/services/flag-types'
import { BUILTIN_ITEM_KINDS, useItemKinds } from '@/services/item-kinds'

/** Inverse of `is_lab_free` in backend/flags/visibility.py: no anchor, a
 *  document, or an item kind (active or retired) that is not also a registered
 *  entity type is not a lab item. Everything else is. */
export function isLabAnchored(
  entityType: string | null,
  kindSlugs: string[],
  registeredTypes: string[]
): boolean {
  if (entityType == null || entityType === 'document') return false
  // `order` is both a kind and a registered entity; the entity wins.
  return !kindSlugs.includes(entityType) || registeredTypes.includes(entityType)
}

export function useLabAnchored(entityType: string | null): boolean {
  const { data: kinds } = useItemKinds() // retired kinds included
  const { data: registeredTypes } = useFlagEntityTypes()
  return isLabAnchored(
    entityType,
    [...BUILTIN_ITEM_KINDS, ...(kinds ?? [])].map(k => k.slug),
    registeredTypes ?? []
  )
}
