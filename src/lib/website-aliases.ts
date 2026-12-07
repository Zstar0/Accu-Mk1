import type { WebsiteAliases } from './api'

/** Remove one customer from an alias's limit. An empty list means "every
 *  customer", so removing the LAST customer takes the alias off the website
 *  instead of silently opening a private name to everyone. */
export function removeAliasCustomer(
  site: WebsiteAliases,
  alias: string,
  customerId: number
): WebsiteAliases {
  const left = (site[alias] ?? []).filter(c => c.id !== customerId)
  if (left.length > 0) return { ...site, [alias]: left }
  return Object.fromEntries(Object.entries(site).filter(([a]) => a !== alias))
}

/** Switch an alias on or off for the website. Switching back on restores the
 *  customer limit it had when it was switched off (`remembered`), so an
 *  off/on never widens a limited alias. */
export function toggleWebsiteAlias(
  site: WebsiteAliases,
  alias: string,
  on: boolean,
  remembered: WebsiteAliases
): WebsiteAliases {
  if (on) return { ...site, [alias]: remembered[alias] ?? [] }
  return Object.fromEntries(Object.entries(site).filter(([a]) => a !== alias))
}
