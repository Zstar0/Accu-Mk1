import { describe, expect, it } from 'vitest'
import { render, screen } from '@/test/test-utils'
import type { FlagResponse } from '@/lib/flags-api'
import { TitleCell } from '@/components/flags/flag-table-cells'

const NOW = '2026-12-30T00:00:00Z'

const flag = (over: Partial<FlagResponse>) =>
  ({
    id: 1,
    title: 'Pricing page rewrite',
    status: 'open',
    visibility: 'team',
    needs_from_you: null,
    ai_requested_at: null,
    ai_last_at: null,
    ...over,
  }) as FlagResponse

describe('TitleCell', () => {
  it('shows the ask, the lock and the AI chip', () => {
    render(
      <TitleCell
        flag={flag({
          status: 'review',
          needs_from_you: 'pick A or B',
          visibility: 'private',
          ai_last_at: NOW,
        })}
      />
    )
    const ask = screen.getByText('Needs from you: pick A or B')
    expect(ask).toHaveAttribute('title', 'pick A or B')
    expect(ask).toHaveClass('truncate')
    expect(screen.getByLabelText('Private')).toBeInTheDocument()
    expect(screen.getByText('AI')).toBeInTheDocument()
  })

  it('shows no ask line outside review', () => {
    render(<TitleCell flag={flag({ needs_from_you: 'stale' })} />)
    expect(screen.queryByText(/Needs from you/)).toBeNull()
  })

  it('shows no ask line in review without an ask', () => {
    render(<TitleCell flag={flag({ status: 'review' })} />)
    expect(screen.queryByText(/Needs from you/)).toBeNull()
  })

  it('marks a group task, and an open AI request wins over the AI chip', () => {
    render(
      <TitleCell
        flag={flag({
          visibility: 'group',
          ai_requested_at: NOW,
          ai_last_at: NOW,
        })}
      />
    )
    expect(screen.getByLabelText('Group')).toBeInTheDocument()
    expect(screen.getByText('AI do it')).toBeInTheDocument()
    expect(screen.queryByText('AI')).toBeNull()
  })

  it('a plain team task has no markers', () => {
    render(<TitleCell flag={flag({})} />)
    expect(screen.getByText('Pricing page rewrite')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText(/^AI/)).toBeNull()
  })
})
