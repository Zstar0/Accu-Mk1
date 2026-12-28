import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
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
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  getCustomerCohorts,
  getExplorerOrders,
  getSlaAtRisk,
  type ExplorerOrder,
} from '@/lib/api'
import { useUIStore } from '@/store/ui-store'
import { KpiRow, NeedsAttentionCard } from './AttentionCards'
import { DashboardBarChart } from './DashboardBarChart'
import {
  chartIsCut,
  getOrderEmail,
  isFailedOrder,
  isTestOrder,
  newCustomersByMonth,
  ORDERS_LOADED,
  ordersByDay,
} from './order-dashboard-utils'
import { SectionState } from './SectionState'
import { SlaAtRiskCard } from './SlaAtRiskCard'

const RECENT_SHOWN = 25

function StatusBadge({ status }: { status: string }) {
  const variants: Record<
    string,
    {
      variant: 'default' | 'secondary' | 'destructive' | 'outline'
      className?: string
    }
  > = {
    pending: { variant: 'secondary' },
    processing: { variant: 'secondary', className: 'animate-pulse' },
    accepted: { variant: 'default', className: 'bg-green-600' },
    failed: { variant: 'destructive' },
    partial_failure: { variant: 'destructive' },
  }
  const config = variants[status] || { variant: 'outline' as const }
  return (
    <Badge
      variant={config.variant}
      className={`text-xs ${config.className || ''}`}
    >
      {status.replace(/_/g, ' ')}
    </Badge>
  )
}

function RecentOrders({ orders }: { orders: ExplorerOrder[] }) {
  const openOrder = useUIStore(state => state.navigateToOrderStatus)
  if (orders.length === 0)
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No orders yet
      </p>
    )
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Order</TableHead>
          <TableHead>Email</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Samples</TableHead>
          <TableHead className="text-right">Placed</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map(o => (
          <TableRow
            key={o.id}
            className="cursor-pointer"
            onClick={() => openOrder(o.order_id)}
          >
            <TableCell>
              <button type="button" className="font-mono hover:underline">
                {o.order_number || o.order_id}
              </button>
            </TableCell>
            <TableCell>{getOrderEmail(o) ?? 'No email'}</TableCell>
            <TableCell>
              <StatusBadge status={o.status} />
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {o.samples_delivered}/{o.samples_expected}
            </TableCell>
            <TableCell className="text-right text-muted-foreground">
              {new Date(o.created_at).toLocaleString('en-US', {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

/** The lab's landing page: what is late, what can go out, what is stuck.
 *  Every section has its own query, so one failed source leaves the rest up. */
export function OrderDashboard() {
  const navigateTo = useUIStore(state => state.navigateTo)
  const atRisk = useQuery({
    queryKey: ['reports', 'sla-at-risk'],
    queryFn: getSlaAtRisk,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  const loaded = useQuery({
    queryKey: ['explorer', 'orders', 'dashboard'],
    queryFn: () => getExplorerOrders(undefined, ORDERS_LOADED, 0),
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  // Monthly counts barely move, and the server takes seconds to build them.
  const cohorts = useQuery({
    queryKey: ['customers', 'cohorts'],
    queryFn: () => getCustomerCohorts(true),
    staleTime: 1_800_000,
    gcTime: 1_800_000,
    refetchInterval: 1_800_000,
  })

  const orders = useMemo(
    () =>
      (loaded.data ?? [])
        .filter(o => !isTestOrder(o))
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [loaded.data]
  )
  const days = ordersByDay(orders)
  const today = days.at(-1)?.value ?? 0
  const months = cohorts.data ? newCustomersByMonth(cohorts.data) : []

  return (
    <ScrollArea className="h-full">
      <div className="flex flex-col gap-6 p-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Order Dashboard</h1>
          <p className="text-muted-foreground">
            What needs attention in the lab right now
          </p>
        </div>

        <KpiRow atRisk={atRisk.data} atRiskFailed={atRisk.isError} />

        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-6">
            <SlaAtRiskCard
              data={atRisk.data}
              isPending={atRisk.isPending}
              isError={atRisk.isError}
            />
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="text-base">Recent orders</CardTitle>
                <CardDescription>Newest first, any status</CardDescription>
                <CardAction>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1 text-xs"
                    onClick={() =>
                      navigateTo('accumark-tools', 'order-explorer')
                    }
                  >
                    Order Explorer
                    <ChevronRight className="h-3 w-3" />
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent>
                <SectionState
                  isPending={loaded.isPending}
                  isError={loaded.isError}
                >
                  <RecentOrders orders={orders.slice(0, RECENT_SHOWN)} />
                </SectionState>
              </CardContent>
            </Card>
          </div>

          <div className="flex min-w-0 flex-col gap-6">
            <NeedsAttentionCard
              failedOrders={
                loaded.isError
                  ? null
                  : loaded.data && orders.filter(isFailedOrder).length
              }
              atRisk={atRisk.data}
              atRiskFailed={atRisk.isError}
            />
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="text-base">
                  Orders, last 14 days
                </CardTitle>
                <CardDescription>
                  {loaded.data && !loaded.isError
                    ? `${today} today.${
                        chartIsCut(loaded.data, days)
                          ? ' Only the newest 200 orders are counted, so the earliest days are incomplete.'
                          : ''
                      }`
                    : 'Orders placed per day'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <SectionState
                  isPending={loaded.isPending}
                  isError={loaded.isError}
                >
                  <DashboardBarChart bars={days} unit="order" />
                </SectionState>
              </CardContent>
            </Card>
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="text-base">
                  New customers by month
                </CardTitle>
                <CardDescription>
                  First testing order, launch accounts left out. The blue month
                  is still in progress.
                </CardDescription>
                <CardAction>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1 text-xs"
                    onClick={() =>
                      navigateTo('accumark-tools', 'customer-insights')
                    }
                  >
                    Insights
                    <ChevronRight className="h-3 w-3" />
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent>
                <SectionState
                  isPending={cohorts.isPending}
                  // Never synced means unknown, not zero new customers.
                  isError={cohorts.isError || cohorts.data?.synced_at === null}
                >
                  <DashboardBarChart
                    bars={months}
                    unit="new customer"
                    labelled
                  />
                </SectionState>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </ScrollArea>
  )
}
