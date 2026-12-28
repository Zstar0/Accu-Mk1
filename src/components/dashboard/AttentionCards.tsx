import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useReadyToPublishCount } from '@/hooks/use-ready-to-publish-count'
import {
  getScheduledPublishes,
  getSlaPerformance,
  type SlaAtRiskReport,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { useUIStore } from '@/store/ui-store'

const PARKED_SHOWN = 5

/** `null` = the source failed, `undefined` = still loading. */
type Known<T> = T | null | undefined

function known<T>(value: T | undefined, isError: boolean): Known<T> {
  return isError ? null : value
}

function Kpi({
  label,
  value,
  detail,
  tone,
  onClick,
}: {
  label: string
  value: Known<string | number>
  detail: ReactNode
  tone?: string
  onClick?: () => void
}) {
  const body = (
    <>
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {onClick && <ChevronRight className="h-3 w-3" />}
      </span>
      {value === null ? (
        <span className="block py-2 text-sm text-muted-foreground">
          Unavailable
        </span>
      ) : (
        <>
          <span
            className={cn('block text-3xl font-semibold tabular-nums', tone)}
          >
            {value ?? '...'}
          </span>
          <span className="block text-xs text-muted-foreground">{detail}</span>
        </>
      )}
    </>
  )
  const box = 'block rounded-xl border bg-card p-4 text-left shadow-sm'
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(box, 'hover:bg-muted/40')}
    >
      {body}
    </button>
  ) : (
    <div className={box}>{body}</div>
  )
}

export function KpiRow({
  atRisk,
  atRiskFailed,
}: {
  atRisk: SlaAtRiskReport | undefined
  atRiskFailed: boolean
}) {
  const navigateTo = useUIStore(state => state.navigateTo)
  const publish = useReadyToPublishCount()
  // A 30 day rate barely moves, and the report takes the server
  // seconds to build, so every open tab asks for it only twice an hour.
  const perf = useQuery({
    queryKey: ['reports', 'sla-performance', {}],
    queryFn: () => getSlaPerformance(),
    staleTime: 1_800_000,
    gcTime: 1_800_000,
    refetchInterval: 1_800_000,
  })
  const last = perf.data?.kpi.last30
  const prior = perf.data?.kpi.prev30
  const points =
    last?.n && prior?.n ? Math.round(last.rate) - Math.round(prior.rate) : null
  const totals = atRisk?.totals
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi
        label="Late"
        value={known(totals?.late, atRiskFailed)}
        detail={
          totals?.old
            ? `samples past SLA, plus ${totals.old} older than 30 days`
            : 'samples past SLA'
        }
        tone={totals?.late ? 'text-red-600 dark:text-red-400' : undefined}
      />
      <Kpi
        label="At risk"
        value={known(totals?.at_risk, atRiskFailed)}
        detail="samples close to their SLA"
        tone={
          totals?.at_risk ? 'text-amber-600 dark:text-amber-400' : undefined
        }
      />
      <Kpi
        label="Ready to publish"
        value={known(
          publish.known ? publish.ready : undefined,
          Boolean(publish.failed)
        )}
        detail={publish.known ? `plus ${publish.partial} partial` : 'samples'}
        onClick={() => navigateTo('reports', 'ready-to-publish')}
      />
      <Kpi
        label="On time, last 30 days"
        value={known(
          last && (last.n ? `${Math.round(last.rate)}%` : 'No data'),
          perf.isError
        )}
        detail={
          points === null || !prior
            ? 'of samples with a first COA'
            : `${points > 0 ? '+' : ''}${points} points vs ${Math.round(prior.rate)}% the 30 days before`
        }
        onClick={() => navigateTo('reports', 'sla-performance')}
      />
    </div>
  )
}

function AttentionLine({
  title,
  detail,
  count,
  onClick,
  children,
}: {
  title: string
  detail: string
  count: Known<number>
  onClick?: () => void
  children?: ReactNode
}) {
  const heading = (
    <span className="flex w-full items-start justify-between gap-3 text-left">
      <span>
        <span className="block text-sm">{title}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
      <span
        className={cn(
          'font-semibold tabular-nums',
          count === null ? 'text-xs text-muted-foreground' : 'text-lg',
          onClick && count ? 'text-red-600 dark:text-red-400' : ''
        )}
      >
        {count === null ? 'Unavailable' : (count ?? '...')}
      </span>
    </span>
  )
  return (
    <div className="border-t py-3 first:border-t-0 first:pt-0">
      {onClick ? (
        <button
          type="button"
          className="w-full hover:opacity-80"
          onClick={onClick}
        >
          {heading}
        </button>
      ) : (
        heading
      )}
      {children}
    </div>
  )
}

export function NeedsAttentionCard({
  failedOrders,
  atRisk,
  atRiskFailed,
}: {
  failedOrders: Known<number>
  atRisk: SlaAtRiskReport | undefined
  atRiskFailed: boolean
}) {
  const navigateTo = useUIStore(state => state.navigateTo)
  const openSample = useUIStore(state => state.navigateToSample)
  const [showAll, setShowAll] = useState(false)
  const scheduled = useQuery({
    queryKey: ['reports', 'scheduled-publishes', 'dashboard'],
    queryFn: () => getScheduledPublishes(),
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  const parked = atRiskFailed ? [] : (atRisk?.parked ?? [])
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-base">Needs attention</CardTitle>
      </CardHeader>
      <CardContent>
        <AttentionLine
          title="Failed orders"
          detail="Did not fully reach the lab. Newest 200 orders checked."
          count={failedOrders}
          onClick={() => navigateTo('accumark-tools', 'order-explorer')}
        />
        <AttentionLine
          title="Failed scheduled publishes"
          detail="The COA was due out and did not send"
          count={known(scheduled.data?.totals.failed, scheduled.isError)}
          onClick={() => navigateTo('reports', 'scheduled-publishes')}
        />
        <AttentionLine
          title="On hold or waiting on customer"
          detail="Not counted as late or at risk"
          count={known(atRisk?.totals.parked, atRiskFailed)}
        >
          <ul className="mt-2 space-y-1">
            {(showAll ? parked : parked.slice(0, PARKED_SHOWN)).map(p => (
              <li key={p.sample_id} className="text-xs">
                <button
                  type="button"
                  className="mr-2 font-mono hover:underline"
                  onClick={() => openSample(p.sample_id)}
                >
                  {p.sample_id}
                </button>
                <Badge
                  variant="outline"
                  className="mr-2 text-[10px]"
                  style={{ borderColor: p.color || undefined }}
                >
                  {p.label}
                </Badge>
                <span className="text-muted-foreground">{p.title}</span>
              </li>
            ))}
          </ul>
          {parked.length > PARKED_SHOWN && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 h-7 px-0 text-xs"
              onClick={() => setShowAll(v => !v)}
            >
              {showAll ? 'Show fewer' : `Show all ${parked.length}`}
            </Button>
          )}
        </AttentionLine>
      </CardContent>
    </Card>
  )
}
