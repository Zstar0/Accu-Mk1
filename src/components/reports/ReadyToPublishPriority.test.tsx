import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ReadyRow } from '@/lib/api'
import * as api from '@/lib/api'
import { getPriorities, type Priority } from '@/lib/api-priorities'
import { ReadyToPublishReport } from '@/components/reports/ReadyToPublishReport'

vi.mock(import('@/lib/api'), async importOriginal => ({
  ...(await importOriginal()),
  getReadyToPublish: vi.fn(),
}))

vi.mock(import('@/lib/api-priorities'), async importOriginal => ({
  ...(await importOriginal()),
  getPriorities: vi.fn(),
}))

// Its rollup and flag types are their own queries; not under test here.
vi.mock('@/components/flags/FlagIndicator', () => ({
  FlagIndicator: () => null,
}))

const PRIORITIES: Priority[] = [
  {
    key: 'expedited',
    name: 'Expedited',
    rank: 20,
    icon: 'chevrons-up',
    color: 'red',
    pulse: true,
    is_default: false,
    is_active: true,
    sla_tier_id: null,
    explicit_count: 0,
  },
  {
    key: 'default',
    name: 'Default',
    rank: 0,
    icon: 'minus',
    color: 'zinc',
    pulse: false,
    is_default: true,
    is_active: true,
    sla_tier_id: null,
    explicit_count: 0,
  },
]

const row = (
  sample_id: string,
  effective_priority: ReadyRow['effective_priority']
): ReadyRow => ({
  sample_id,
  status: 'verified',
  client: 'Acme',
  order: 'WP-7001',
  email: null,
  created_at: null,
  received_at: '2026-09-02T12:00:00',
  lot: null,
  analytes: ['BPC-157'],
  reasons: ['all_verified'],
  flags: [],
  lines: { total: 1, verified: 1, pending: [] },
  priority: 'normal',
  effective_priority,
  sla: null,
  hold: null,
})

describe('Ready to Publish priority', () => {
  it('names an Expedited sample and leaves a default one unmarked', async () => {
    vi.mocked(getPriorities).mockResolvedValue(PRIORITIES)
    vi.mocked(api.getReadyToPublish).mockResolvedValue({
      generated_at: '',
      rows: [
        row('P-5014', {
          key: 'expedited',
          rank: 20,
          source_level: 'order',
          source_id: 'WP-7001',
        }),
        row('P-5015', {
          key: 'default',
          rank: 0,
          source_level: 'default',
          source_id: null,
        }),
      ],
      totals: {
        rows: 2,
        orders: 1,
        all_verified: 2,
        flag_ready: 0,
        flag_partial: 0,
        breached: 0,
        held: 0,
      },
      flag_types: [],
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ReadyToPublishReport />
        </TooltipProvider>
      </QueryClientProvider>
    )

    const marker = await screen.findByRole('img', {
      name: 'Expedited via order WP-7001',
    })
    expect(marker).toHaveTextContent('Expedited')

    const [expedited, plain] = screen.getAllByTestId('rtp-row')
    expect(expedited).toContainElement(marker)
    expect(plain).toHaveTextContent('P-5015')
    expect(within(plain as HTMLElement).queryByRole('img')).toBeNull()
  })
})
