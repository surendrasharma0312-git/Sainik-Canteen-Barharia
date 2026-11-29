import { useMemo, useState } from 'react';
import { BarChart3, Calendar, Sparkles, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getTimestampMillis } from '../services/canteenDataService';
import type { OrderSummary } from '../types/canteen';

interface SpendingTrendsCardProps {
  orders: OrderSummary[];
  onOpenOrders: () => void;
}

type RangeMode = '6m' | '12m' | 'all';

interface MonthlySpendPoint {
  key: string;
  monthLabel: string;
  fullLabel: string;
  total: number;
  orderCount: number;
  savings: number;
}

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function formatYAxisTick(value: number): string {
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) {
    const k = value / 1000;
    return `₹${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `₹${Math.round(value)}`;
}

function SpendingTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload: MonthlySpendPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  const avgInMonth = point.orderCount > 0 ? point.total / point.orderCount : 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-lg text-xs space-y-0.5">
      <p className="font-bold text-slate-900">{point.fullLabel}</p>
      <p className="font-extrabold text-emerald-700 tabular-nums">
        Monthly Total: {formatInr(point.total)}
      </p>
      <p className="text-slate-600 tabular-nums">
        {point.orderCount} {point.orderCount === 1 ? 'order' : 'orders'}
        {point.orderCount > 0 ? ` · Avg ${formatInr(avgInMonth)}` : ''}
      </p>
      {point.savings > 0 && (
        <p className="text-[11px] font-semibold text-emerald-700 tabular-nums">
          Offer savings: {formatInr(point.savings)}
        </p>
      )}
    </div>
  );
}

export function SpendingTrendsCard({ orders, onOpenOrders }: SpendingTrendsCardProps) {
  const [chartType, setChartType] = useState<'area' | 'bar'>('area');
  const [rangeMode, setRangeMode] = useState<RangeMode>('6m');

  const {
    monthlyData,
    periodTotal,
    periodOrderCount,
    periodSavings,
    avgOrderValue,
    avgMonthlySpend,
    monthDeltaPct,
    peakMonth,
  } = useMemo(() => {
    const now = new Date();
    const validOrders = orders.filter((order) => order.status !== 'Cancelled');

    let monthCount = rangeMode === '12m' ? 12 : 6;
    if (rangeMode === 'all' && validOrders.length > 0) {
      let earliestMs = now.getTime();
      for (const order of validOrders) {
        const ms = getTimestampMillis(order.createdAt);
        if (ms > 0 && ms < earliestMs) {
          earliestMs = ms;
        }
      }
      const earliest = new Date(earliestMs);
      const spanMonths =
        (now.getFullYear() - earliest.getFullYear()) * 12 +
        (now.getMonth() - earliest.getMonth()) +
        1;
      monthCount = Math.max(6, Math.min(24, spanMonths));
    }

    const showYearInAxis = monthCount > 6;
    const buckets: MonthlySpendPoint[] = [];
    const bucketMap = new Map<string, MonthlySpendPoint>();

    for (let offset = monthCount - 1; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const shortMonth = d.toLocaleDateString('en-IN', { month: 'short' });
      const shortYear = String(d.getFullYear()).slice(-2);
      const point: MonthlySpendPoint = {
        key,
        monthLabel: showYearInAxis ? `${shortMonth} '${shortYear}` : shortMonth,
        fullLabel: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
        total: 0,
        orderCount: 0,
        savings: 0,
      };
      buckets.push(point);
      bucketMap.set(key, point);
    }

    for (const order of validOrders) {
      const ms = getTimestampMillis(order.createdAt);
      if (!ms) continue;
      const dt = new Date(ms);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const target = bucketMap.get(key);
      if (target) {
        target.total += Number(order.total || 0);
        target.orderCount += 1;
        target.savings += Number(order.discountAmount || 0);
      }
    }

    const totalSpend = buckets.reduce((sum, b) => sum + b.total, 0);
    const totalOrders = buckets.reduce((sum, b) => sum + b.orderCount, 0);
    const totalSavings = buckets.reduce((sum, b) => sum + b.savings, 0);
    const avgOrder = totalOrders > 0 ? totalSpend / totalOrders : 0;

    const activeMonths = buckets.filter((b) => b.total > 0);
    const avgMonthly =
      activeMonths.length > 0 ? totalSpend / activeMonths.length : 0;

    const currentMonth = buckets[buckets.length - 1]?.total ?? 0;
    const prevMonth = buckets[buckets.length - 2]?.total ?? 0;
    const deltaPct =
      prevMonth > 0 ? Math.round(((currentMonth - prevMonth) / prevMonth) * 100) : null;

    let highest: MonthlySpendPoint | null = null;
    for (const b of buckets) {
      if (b.total > 0 && (!highest || b.total > highest.total)) {
        highest = b;
      }
    }

    return {
      monthlyData: buckets,
      periodTotal: totalSpend,
      periodOrderCount: totalOrders,
      periodSavings: totalSavings,
      avgOrderValue: avgOrder,
      avgMonthlySpend: avgMonthly,
      monthDeltaPct: deltaPct,
      peakMonth: highest,
    };
  }, [orders, rangeMode]);

  const rangeDescription =
    rangeMode === '6m'
      ? 'last 6 months'
      : rangeMode === '12m'
        ? 'last 12 months'
        : `all tracked months (${monthlyData.length} mo)`;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-emerald-700" />
            <span>Spending Trends</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Monthly Sainik Canteen order totals over the {rangeDescription} (excluding cancelled orders).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {/* Timeframe Selector */}
          <div
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            role="group"
            aria-label="Spending timeframe"
          >
            {(
              [
                { id: '6m', label: '6M' },
                { id: '12m', label: '12M' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRangeMode(opt.id)}
                className={`min-h-7 px-2.5 rounded-md text-[11px] font-bold transition-colors ${
                  rangeMode === opt.id
                    ? 'bg-white text-emerald-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Chart Mode Selector */}
          <div className="inline-flex items-center gap-1" role="group" aria-label="Chart type">
            <button
              type="button"
              onClick={() => setChartType('area')}
              className={`min-h-8 px-3 rounded-lg text-xs font-bold border transition-colors ${
                chartType === 'area'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Trend
            </button>
            <button
              type="button"
              onClick={() => setChartType('bar')}
              className={`min-h-8 px-3 rounded-lg text-xs font-bold border transition-colors inline-flex items-center gap-1 ${
                chartType === 'bar'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Bars</span>
            </button>
          </div>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
          <p className="text-[11px] font-semibold text-emerald-800">
            {rangeMode === '6m' ? '6-Month Spend' : rangeMode === '12m' ? '12-Month Spend' : 'Total Spend'}
          </p>
          <p className="text-base sm:text-lg font-extrabold text-emerald-950 tabular-nums mt-0.5">
            {formatInr(periodTotal)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <p className="text-[11px] font-semibold text-slate-600">Orders</p>
          <p className="text-base sm:text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
            {periodOrderCount}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <p className="text-[11px] font-semibold text-slate-600">Avg. Order</p>
          <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap">
            <p className="text-base sm:text-lg font-extrabold text-slate-900 tabular-nums">
              {formatInr(avgOrderValue)}
            </p>
            {monthDeltaPct !== null && (
              <span
                className={`text-[10px] font-bold tabular-nums ${
                  monthDeltaPct >= 0 ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {monthDeltaPct >= 0 ? `+${monthDeltaPct}%` : `${monthDeltaPct}%`} MoM
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Recharts Visualization */}
      <div className="w-full h-56 sm:h-64 min-h-[224px] pt-1">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={224}>
          {chartType === 'area' ? (
            <AreaChart
              data={monthlyData}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="sainikSpendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#047857" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#047857" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="monthLabel"
                tick={{ fontSize: 11, fill: '#475569', fontWeight: 600 }}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tickFormatter={formatYAxisTick}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                width={52}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ stroke: '#047857', strokeWidth: 1, strokeDasharray: '4 4' }}
                content={<SpendingTooltip />}
              />
              {avgMonthlySpend > 0 && (
                <ReferenceLine
                  y={avgMonthlySpend}
                  stroke="#94a3b8"
                  strokeDasharray="4 4"
                  ifOverflow="extendDomain"
                />
              )}
              <Area
                type="monotone"
                dataKey="total"
                name="Monthly Spend"
                stroke="#047857"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#sainikSpendFill)"
                activeDot={{ r: 5, fill: '#047857', stroke: '#ffffff', strokeWidth: 2 }}
              />
            </AreaChart>
          ) : (
            <BarChart
              data={monthlyData}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="monthLabel"
                tick={{ fontSize: 11, fill: '#475569', fontWeight: 600 }}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tickFormatter={formatYAxisTick}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                width={52}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ fill: '#ecfdf5' }}
                content={<SpendingTooltip />}
              />
              {avgMonthlySpend > 0 && (
                <ReferenceLine
                  y={avgMonthlySpend}
                  stroke="#94a3b8"
                  strokeDasharray="4 4"
                  ifOverflow="extendDomain"
                />
              )}
              <Bar
                dataKey="total"
                name="Monthly Spend"
                fill="#047857"
                radius={[8, 8, 0, 0]}
                maxBarSize={44}
              />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Period Insights Footer or Empty State */}
      {periodOrderCount === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-dashed border-slate-200 px-3.5 py-2.5 text-xs text-slate-600">
          <span>
            No completed or active orders in the {rangeDescription} yet. Your monthly totals will update automatically as you shop.
          </span>
          <button
            type="button"
            onClick={onOpenOrders}
            className="font-bold text-emerald-700 hover:underline shrink-0"
          >
            Go to Orders →
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {peakMonth && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                <span>
                  Peak month: <strong className="text-slate-900">{peakMonth.fullLabel}</strong> (
                  {formatInr(peakMonth.total)})
                </span>
              </span>
            )}
            {periodSavings > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold tabular-nums">
                <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                <span>Offer savings: {formatInr(periodSavings)}</span>
              </span>
            )}
          </div>
          {avgMonthlySpend > 0 && (
            <span className="text-slate-500 tabular-nums">
              Dashed line: {formatInr(avgMonthlySpend)}/mo avg
            </span>
          )}
        </div>
      )}
    </div>
  );
}
