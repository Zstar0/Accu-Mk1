import {
  Bar as ChartBar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { Bar } from './order-dashboard-utils'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ChartTooltip({ active, payload, label, unit }: any) {
  if (!active || !payload?.length) return null
  const value: number = payload[0]?.value ?? 0
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-xl">
      <p className="mb-1 font-medium">{label}</p>
      <p className="text-muted-foreground">
        {value} {unit}
        {value === 1 ? '' : 's'}
      </p>
    </div>
  )
}

/** One series of counts; the current day or month is the blue bar. */
export function DashboardBarChart({
  bars,
  unit,
  labelled = false,
}: {
  bars: Bar[]
  unit: string
  labelled?: boolean
}) {
  const tick = { fill: 'var(--muted-foreground)', fontSize: 10 }
  return (
    <div className="h-44">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={bars}
          margin={{ top: 16, right: 4, left: -20, bottom: 0 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--border)"
            vertical={false}
          />
          <XAxis
            dataKey="label"
            tick={tick}
            tickLine={false}
            axisLine={{ stroke: 'var(--border)' }}
          />
          <YAxis
            allowDecimals={false}
            tick={tick}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            content={<ChartTooltip unit={unit} />}
            cursor={{ fill: 'rgba(59,130,246,0.08)' }}
          />
          <ChartBar
            dataKey="value"
            radius={[4, 4, 0, 0]}
            maxBarSize={32}
            isAnimationActive={false}
          >
            {bars.map(bar => (
              <Cell key={bar.key} fill={bar.current ? '#3b82f6' : '#71717a'} />
            ))}
            {labelled && (
              <LabelList
                dataKey="value"
                position="top"
                fill="var(--muted-foreground)"
                fontSize={10}
              />
            )}
          </ChartBar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
