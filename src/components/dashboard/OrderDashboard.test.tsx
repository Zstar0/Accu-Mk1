import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ExplorerOrder, SlaAtRiskReport, SlaAtRiskRow } from '@/lib/api'
import * as api from '@/lib/api'
import { useUIStore } from '@/store/ui-store'
import { OrderDashboard } from './OrderDashboard'
import {
  chartIsCut,
  groupAtRisk,
  newCustomersByMonth,
  ordersByDay,
} from './order-dashboard-utils'

vi.mock(import('@/lib/api'), async importOriginal => ({
  ...(await importOriginal()),
  getSlaAtRisk: vi.fn(),
  getExplorerOrders: vi.fn(),
  getCustomerCohorts: vi.fn(),
  getSlaPerformance: vi.fn(),
  getScheduledPublishes: vi.fn(),
  getReadyToPublishSummary: vi.fn(),
}))

function risk(
  sample_id: string,
  order: string,
  over: Partial<SlaAtRiskRow> = {}
): SlaAtRiskRow {
  return {
    sample_id,
    order,
    status: 'sample_received',
    client: 'Acme',
    email: null,
    created_at: null,
    received_at: '2026-09-02T12:00:00',
    lot: null,
    analytes: [],
    reasons: [],
    flags: [],
    lines: { total: 2, verified: 1, pending: ['STER-PCR'] },
    priority: 'normal',
    sla: {
      tier: 'Standard',
      target_minutes: 1440,
      business_hours_only: true,
      elapsed_minutes: 1500,
      remaining_minutes: -60,
      breached: true,
      color: 'red',
    },
    hold: null,
    waiting_on: ['Sterility PCR'],
    ready: false,
    ...over,
  }
}

function order(id: string, over: Partial<ExplorerOrder> = {}): ExplorerOrder {
  return {
    id,
    order_id: id,
    order_number: `WP-${id}`,
    status: 'accepted',
    samples_expected: 1,
    samples_delivered: 0,
    error_message: null,
    payload: { billing: { email: `${id}@example.com` } },
    sample_results: null,
    created_at: new Date().toISOString(),
    updated_at: '',
    completed_at: null,
    wp_order_status: null,
    ...over,
  }
}

const report = (
  rows: SlaAtRiskRow[],
  old: SlaAtRiskRow[] = []
): SlaAtRiskReport => ({
  generated_at: '',
  rows,
  old,
  parked: [
    {
      sample_id: 'P-9',
      order: 'WP-9',
      client: null,
      label: 'On Hold',
      color: '#64748b',
      title: 'Label mismatch',
      since: null,
    },
  ],
  totals: {
    late: rows.length,
    at_risk: 0,
    orders: 1,
    old: old.length,
    parked: 1,
  },
})

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <OrderDashboard />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

const kpi = (label: string) =>
  screen.getByText(label).parentElement as HTMLElement

const card = (title: string) => {
  const el = screen.getByText(title).closest<HTMLElement>('[data-slot="card"]')
  if (!el) throw new Error(`no card titled ${title}`)
  return within(el)
}

beforeEach(() => {
  vi.mocked(api.getSlaAtRisk).mockResolvedValue(
    report([risk('P-1', 'WP-71'), risk('P-2', 'WP-71'), risk('P-3', 'WP-72')])
  )
  vi.mocked(api.getExplorerOrders).mockResolvedValue([
    order('80', { created_at: '2026-01-01T00:00:00Z' }),
    order('81', { status: 'failed' }),
    order('82', {
      status: 'failed',
      payload: { billing: { email: 'aperture0@gmail.com' } },
    }),
  ])
  vi.mocked(api.getCustomerCohorts).mockResolvedValue({
    tz: 'America/Los_Angeles',
    synced_at: '2026-12-28T00:00:00Z',
    months: [],
    rows: [],
  })
  const stats = { n: 10, ontime: 7, late: 3, med: 0, p75: 0, p90: 0, max: 0 }
  vi.mocked(api.getSlaPerformance).mockResolvedValue({
    kpi: { last30: { ...stats, rate: 71.2 }, prev30: { ...stats, rate: 64 } },
  } as api.SlaPerfReport)
  vi.mocked(api.getScheduledPublishes).mockResolvedValue({
    generated_at: '',
    lab_timezone: '',
    rows: [],
    totals: { pending: 0, firing: 0, failed: 4, published: 0, cancelled: 0 },
  })
  vi.mocked(api.getReadyToPublishSummary).mockResolvedValue({
    generated_at: '',
    totals: {
      rows: 14,
      orders: 9,
      all_verified: 11,
      flag_ready: 0,
      flag_partial: 3,
      breached: 0,
      held: 0,
    },
  })
})

describe('OrderDashboard', () => {
  it('shows the cards', async () => {
    setup()
    expect(await screen.findByText('71%')).toBeInTheDocument()
    expect(
      screen.getByText('+7 points vs 64% the 30 days before')
    ).toBeInTheDocument()
    expect(await screen.findByText('plus 3 partial')).toBeInTheDocument()
    expect(screen.getByText('11')).toBeInTheDocument()
  })

  it('puts late and at risk under their own labels', async () => {
    vi.mocked(api.getSlaAtRisk).mockResolvedValue({
      ...report([]),
      totals: { late: 5, at_risk: 4, orders: 9, old: 0, parked: 1 },
    })
    setup()
    await screen.findByText('Nothing is late or at risk')
    expect(kpi('Late')).toHaveTextContent(/^Late5/)
    expect(kpi('At risk')).toHaveTextContent(/^At risk4/)
  })

  it('shows no counts while loading', () => {
    vi.mocked(api.getSlaAtRisk).mockReturnValue(new Promise(() => undefined))
    vi.mocked(api.getReadyToPublishSummary).mockReturnValue(
      new Promise(() => undefined)
    )
    setup()
    for (const label of ['Late', 'At risk', 'Ready to publish'])
      expect(kpi(label).textContent).not.toMatch(/\d/)
  })

  it('drops the ready count when a later refresh fails', async () => {
    const client = setup()
    await screen.findByText('plus 3 partial')
    vi.mocked(api.getReadyToPublishSummary).mockRejectedValue(new Error('down'))
    await client.refetchQueries({ queryKey: ['reports', 'ready-to-publish'] })
    await vi.waitFor(() =>
      expect(kpi('Ready to publish')).toHaveTextContent('Unavailable')
    )
  })

  it('does not chart zero customers when none were ever synced', async () => {
    vi.mocked(api.getCustomerCohorts).mockResolvedValue({
      tz: 'America/Los_Angeles',
      synced_at: null,
      months: [],
      rows: [],
    })
    setup()
    expect(
      await card('New customers by month').findByText(/Unavailable/)
    ).toBeInTheDocument()
  })

  it('opens the extra tests without leaving the page', async () => {
    vi.mocked(api.getSlaAtRisk).mockResolvedValue(
      report([risk('P-1', 'WP-1', { waiting_on: ['a', 'b', 'c', 'd', 'e'] })])
    )
    useUIStore.setState({ activeSubSection: 'orders' })
    setup()
    await userEvent.click(
      await screen.findByRole('button', { name: '1 more tests' })
    )
    expect(useUIStore.getState().activeSubSection).toBe('orders')
  })

  it('groups a multi-sample order and keeps a one-sample order on one row', async () => {
    setup()
    await screen.findByText('WP-71')
    // Header, WP-71 with its two samples, and WP-72 on a single row.
    expect(card('SLA At Risk').getAllByRole('row')).toHaveLength(5)
    const single = screen.getByText('WP-72').closest('tr') as HTMLElement
    expect(within(single).getByText('P-3')).toBeInTheDocument()
    expect(within(single).getByText('Sterility PCR')).toBeInTheDocument()
  })

  it('opens the order without its WP- prefix, and the sample', async () => {
    setup()
    await userEvent.click(await screen.findByText('WP-72'))
    expect(useUIStore.getState().orderStatusPrefill).toEqual({ orderId: '72' })
    await userEvent.click(screen.getByText('P-3'))
    expect(useUIStore.getState().sampleDetailsTargetId).toBe('P-3')
    expect(useUIStore.getState().activeSubSection).toBe('sample-details')
  })

  it('says ready only when the server does', async () => {
    vi.mocked(api.getSlaAtRisk).mockResolvedValue(
      report([
        risk('P-1', 'WP-1', { waiting_on: [], ready: true }),
        risk('P-2', 'WP-2', { waiting_on: [], ready: false }),
      ])
    )
    setup()
    const ready = (await screen.findByText('WP-1')).closest('tr') as HTMLElement
    const empty = screen.getByText('WP-2').closest('tr') as HTMLElement
    expect(within(ready).getByText('Ready to publish')).toBeInTheDocument()
    expect(within(empty).getByText('No tests recorded')).toBeInTheDocument()
  })

  it('lists failures and parked samples, without test orders', async () => {
    setup()
    await screen.findByText('P-9')
    const attention = card('Needs attention')
    expect(attention.getByText('Label mismatch')).toBeInTheDocument()
    expect(
      await attention.findByRole('button', { name: /Failed orders.*1$/ })
    ).toBeInTheDocument()
    expect(
      await attention.findByRole('button', {
        name: /Failed scheduled publishes.*4$/,
      })
    ).toBeInTheDocument()
    const recent = card('Recent orders')
    expect(recent.queryByText('WP-82')).toBeNull()
    expect(recent.getAllByText(/^WP-/).map(el => el.textContent)).toEqual([
      'WP-81',
      'WP-80',
    ])
  })

  it('shows Unavailable, never zero, and leaves the other sections up', async () => {
    const down = new Error('down')
    vi.mocked(api.getSlaAtRisk).mockRejectedValue(down)
    vi.mocked(api.getReadyToPublishSummary).mockRejectedValue(down)
    vi.mocked(api.getSlaPerformance).mockRejectedValue(down)
    vi.mocked(api.getScheduledPublishes).mockRejectedValue(down)
    setup()
    expect(await screen.findByText('WP-81')).toBeInTheDocument()
    // Four cards, two attention lines.
    await vi.waitFor(() =>
      expect(screen.getAllByText('Unavailable')).toHaveLength(6)
    )
    expect(
      card('SLA At Risk').getByText(/Retrying automatically/)
    ).toBeInTheDocument()
    expect(screen.queryByText('Nothing is late or at risk')).toBeNull()
  })

  it('says so when nothing is at risk', async () => {
    vi.mocked(api.getSlaAtRisk).mockResolvedValue(report([]))
    setup()
    expect(
      await screen.findByText('Nothing is late or at risk')
    ).toBeInTheDocument()
  })

  it('keeps old samples counted but closed until asked', async () => {
    vi.mocked(api.getSlaAtRisk).mockResolvedValue(
      report([risk('P-1', 'WP-1')], [risk('P-2', 'WP-2'), risk('P-3', '')])
    )
    setup()
    const toggle = await screen.findByRole('button', {
      name: 'Open more than 30 days (2 samples)',
    })
    expect(kpi('Late')).toHaveTextContent(/^Late1.*plus 2 older than 30 days/)
    expect(screen.queryByText('P-2')).toBeNull()
    await userEvent.click(toggle)
    expect(screen.getByText('P-2')).toBeInTheDocument()
    expect(screen.getByText('P-3')).toBeInTheDocument()
  })

  it('caps the list at 25 orders until asked', async () => {
    vi.mocked(api.getSlaAtRisk).mockResolvedValue(
      report(Array.from({ length: 30 }, (_, i) => risk(`P-${i}`, `WP-${i}`)))
    )
    setup()
    const more = await screen.findByRole('button', {
      name: 'Show all 30 orders',
    })
    expect(card('SLA At Risk').getAllByRole('row')).toHaveLength(26)
    await userEvent.click(more)
    expect(card('SLA At Risk').getAllByRole('row')).toHaveLength(31)
  })
})

describe('order dashboard utils', () => {
  it('keeps samples with no order number apart', () => {
    expect(groupAtRisk([risk('P-1', ''), risk('P-2', '')])).toHaveLength(2)
  })

  it('fills months that had no new customers', () => {
    const bars = newCustomersByMonth(
      {
        tz: 'America/Los_Angeles',
        synced_at: null,
        months: [],
        rows: [
          { cohort: '2026-12', size: 3, cells: [] },
          { cohort: '2026-10', size: 5, cells: [] },
          { cohort: '2026-01', size: 9, cells: [] },
        ],
      },
      // Still December in the lab.
      new Date('2027-01-01T03:00:00Z')
    )
    expect(bars.map(b => [b.key, b.value])).toEqual([
      ['2026-07', 0],
      ['2026-08', 0],
      ['2026-09', 0],
      ['2026-10', 5],
      ['2026-11', 0],
      ['2026-12', 3],
    ])
    expect(bars.at(-1)?.current).toBe(true)
  })

  it('counts today and says when 200 orders do not cover the chart', () => {
    const many = Array.from({ length: 200 }, (_, i) => order(String(i)))
    const bars = ordersByDay(many)
    expect(bars).toHaveLength(14)
    expect(bars.at(-1)?.value).toBe(200)
    expect(chartIsCut(many, bars)).toBe(true)
    expect(chartIsCut(many.slice(1), bars)).toBe(false)
  })
})
