import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { SlaCell } from '@/components/reports/ReadyToPublishReport'
import type { SlaAtRiskReport, SlaAtRiskRow } from '@/lib/api'
import { shortOrder } from '@/lib/endo-worksheet'
import { cn } from '@/lib/utils'
import { useUIStore } from '@/store/ui-store'
import { groupAtRisk, type AtRiskOrder } from './order-dashboard-utils'
import { SectionState } from './SectionState'

const ORDERS_SHOWN = 25
const TESTS_SHOWN = 4

export function WaitingOn({ row }: { row: SlaAtRiskRow }) {
  if (row.ready)
    return (
      <Badge
        variant="outline"
        className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
      >
        Ready to publish
      </Badge>
    )
  if (!row.waiting_on.length)
    return (
      <span className="text-xs text-muted-foreground">No tests recorded</span>
    )
  const rest = row.waiting_on.slice(TESTS_SHOWN)
  return (
    <span className="inline-flex flex-wrap gap-1">
      {row.waiting_on.slice(0, TESTS_SHOWN).map(name => (
        <Badge key={name} variant="secondary" className="font-normal">
          {name}
        </Badge>
      ))}
      {rest.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={`${rest.length} more tests`}
              className="rounded-md border px-2 py-0.5 text-xs"
              onClick={e => e.stopPropagation()}
            >
              +{rest.length}
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs text-xs">
            {rest.join(', ')}
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  )
}

/** The click bubbles to the row; the button gives the keyboard a target. */
function CellButton({
  children,
  onClick,
}: {
  children: string
  onClick?: (e: React.MouseEvent) => void
}) {
  return (
    <button
      type="button"
      className="font-mono hover:underline"
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function OrderRows({ group }: { group: AtRiskOrder }) {
  const openOrder = useUIStore(state => state.navigateToOrderStatus)
  const openSample = useUIStore(state => state.navigateToSample)
  const [worst] = group.rows
  if (!worst) return null

  // One sample: its SLA is the order's, so one row says it all.
  const single = group.rows.length === 1
  const open = group.order
    ? // Order Status filters on the bare number, not "WP-1234".
      () => openOrder(shortOrder(group.order))
    : () => openSample(worst.sample_id)
  return (
    <>
      <TableRow className="cursor-pointer border-b-0 border-t" onClick={open}>
        <TableCell className="font-semibold">
          {group.order && <CellButton>{group.order}</CellButton>}
          {single && (
            <span
              className={
                group.order ? 'ml-2 font-normal text-muted-foreground' : ''
              }
            >
              <CellButton
                onClick={e => {
                  e.stopPropagation()
                  openSample(worst.sample_id)
                }}
              >
                {worst.sample_id}
              </CellButton>
            </span>
          )}
        </TableCell>
        <TableCell className="whitespace-normal">
          <span className="mr-2 font-semibold">
            {group.client || 'No customer name'}
          </span>
          {single && <WaitingOn row={worst} />}
        </TableCell>
        <TableCell className="text-right">
          <SlaCell row={worst} />
        </TableCell>
      </TableRow>
      {!single &&
        group.rows.map(row => (
          <TableRow
            key={row.sample_id}
            className="cursor-pointer border-0"
            onClick={() => openSample(row.sample_id)}
          >
            <TableCell className="py-1 pl-6 text-muted-foreground">
              <CellButton>{row.sample_id}</CellButton>
            </TableCell>
            <TableCell className="whitespace-normal py-1">
              <WaitingOn row={row} />
            </TableCell>
            <TableCell className="py-1 text-right">
              <SlaCell row={row} />
            </TableCell>
          </TableRow>
        ))}
    </>
  )
}

function OrdersTable({ groups }: { groups: AtRiskOrder[] }) {
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? groups : groups.slice(0, ORDERS_SHOWN)
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Order / sample</TableHead>
            <TableHead>Customer / waiting on</TableHead>
            <TableHead className="text-right">SLA</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map(group => (
            <OrderRows key={group.key} group={group} />
          ))}
        </TableBody>
      </Table>
      {groups.length > ORDERS_SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 w-full text-xs"
          onClick={() => setShowAll(v => !v)}
        >
          {showAll
            ? `Show the worst ${ORDERS_SHOWN}`
            : `Show all ${groups.length} orders`}
        </Button>
      )}
    </>
  )
}

export function SlaAtRiskCard({
  data,
  isPending,
  isError,
}: {
  data: SlaAtRiskReport | undefined
  isPending: boolean
  isError: boolean
}) {
  const navigateTo = useUIStore(state => state.navigateTo)
  const [showOld, setShowOld] = useState(false)
  const groups = groupAtRisk(data?.rows ?? [])
  const old = data?.old ?? []
  const samples = data?.rows.length ?? 0
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-base">SLA At Risk</CardTitle>
        <CardDescription>
          {data && !isError
            ? `${groups.length} order${groups.length === 1 ? '' : 's'}, ${samples} sample${samples === 1 ? '' : 's'}. Worst first.`
            : 'Late or close to their SLA'}
        </CardDescription>
        <CardAction>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1 text-xs"
            onClick={() => navigateTo('accumark-tools', 'order-status')}
          >
            Order Status
            <ChevronRight className="h-3 w-3" />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <SectionState isPending={isPending} isError={isError}>
          {groups.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {old.length
                ? 'Nothing from the last 30 days is late or at risk'
                : 'Nothing is late or at risk'}
            </p>
          ) : (
            <OrdersTable groups={groups} />
          )}
          {old.length > 0 && (
            <div className="mt-3 border-t pt-3">
              <button
                type="button"
                aria-expanded={showOld}
                className="flex w-full items-center gap-1 text-left text-sm hover:underline"
                onClick={() => setShowOld(v => !v)}
              >
                <ChevronRight
                  className={cn(
                    'h-4 w-4 transition-transform',
                    showOld && 'rotate-90'
                  )}
                />
                Open more than 30 days ({old.length} sample
                {old.length === 1 ? '' : 's'})
              </button>
              {showOld && <OrdersTable groups={groupAtRisk(old)} />}
            </div>
          )}
        </SectionState>
      </CardContent>
    </Card>
  )
}
