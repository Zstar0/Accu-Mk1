import type { CustomerCohorts, ExplorerOrder, SlaAtRiskRow } from '@/lib/api'

export const ORDERS_LOADED = 200
const CHART_DAYS = 14

// backend/test_accounts.py, which already hides these from the SLA list, plus
// aperture0. Keep the first four in step with it.
const TEST_EMAILS = new Set([
  'forrestp@outlook.com',
  'forrest@valenceanalytical.com',
  'levi@valenceanalytical.com',
  'drpeptide@harmonypeptide.com',
  'aperture0@gmail.com',
])

export function getOrderEmail(order: ExplorerOrder): string | null {
  const payload = order.payload as Record<string, unknown> | null
  if (!payload?.billing || typeof payload.billing !== 'object') return null
  return ((payload.billing as Record<string, unknown>)?.email as string) ?? null
}

export function isTestOrder(order: ExplorerOrder): boolean {
  const email = getOrderEmail(order)
  return email != null && TEST_EMAILS.has(email.toLowerCase())
}

export function isFailedOrder(order: ExplorerOrder): boolean {
  return order.status === 'failed' || order.status === 'partial_failure'
}

export interface AtRiskOrder {
  key: string
  /** Empty when the sample has no order number. */
  order: string
  client: string | null
  rows: SlaAtRiskRow[]
}

/** Group by order, keeping the server's worst-first order. Samples with no
 *  order number stay separate: they have nothing to do with each other. */
export function groupAtRisk(rows: SlaAtRiskRow[]): AtRiskOrder[] {
  const groups = new Map<string, AtRiskOrder>()
  for (const row of rows) {
    const key = row.order || `sample:${row.sample_id}`
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else
      groups.set(key, {
        key,
        order: row.order,
        client: row.client || row.email,
        rows: [row],
      })
  }
  return [...groups.values()]
}

export interface Bar {
  key: string
  label: string
  value: number
  /** Today, or the month still in progress. */
  current: boolean
}

/** YYYY-MM-DD in the viewer's own zone, so "today" does not flip at UTC midnight. */
const dayKey = (d: Date) => d.toLocaleDateString('en-CA')

export function ordersByDay(orders: ExplorerOrder[], now = new Date()): Bar[] {
  const counts = new Map<string, number>()
  for (const o of orders) {
    const key = dayKey(new Date(o.created_at))
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Array.from({ length: CHART_DAYS }, (_, i) => {
    const d = new Date(now)
    d.setDate(d.getDate() - (CHART_DAYS - 1 - i))
    const key = dayKey(d)
    return {
      key,
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      value: counts.get(key) ?? 0,
      current: i === CHART_DAYS - 1,
    }
  })
}

/** The loaded orders do not reach back to the chart's first day, so its
 *  earliest bars are short. `loaded` is every order fetched, tests included. */
export function chartIsCut(loaded: ExplorerOrder[], bars: Bar[]): boolean {
  const first = bars[0]
  if (loaded.length < ORDERS_LOADED || !first) return false
  return loaded.every(o => dayKey(new Date(o.created_at)) >= first.key)
}

/** The last six lab months. The report skips months with no new customers. */
export function newCustomersByMonth(
  data: CustomerCohorts,
  now = new Date()
): Bar[] {
  const sizes = new Map(data.rows.map(r => [r.cohort, r.size]))
  const [year = 0, month = 1] = now
    .toLocaleDateString('en-CA', { timeZone: data.tz })
    .split('-')
    .map(Number)
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 1 - (5 - i), 1))
    const key = d.toISOString().slice(0, 7)
    return {
      key,
      label: d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
      value: sizes.get(key) ?? 0,
      current: i === 5,
    }
  })
}
