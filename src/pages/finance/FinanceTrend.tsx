import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART_GRID } from '../../utils/chartTheme';
import { formatMoney, formatMoneyCompact } from '../../utils/money';

export type TrendPoint = Record<string, string | number>;

export type TrendSeries = {
  key: string;
  color: string;
  kind: 'area' | 'line';
  dash?: string;
};

function ChartTip({ active, payload, label }: { active?: boolean; payload?: Array<{ name?: string; value?: number | string; color?: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md dark:border-slate-700 dark:bg-slate-900">
      <div className="mb-1 font-semibold text-slate-700 dark:text-slate-200">{label}</div>
      {payload.map((item) => (
        <div key={item.name} className="flex items-center justify-between gap-6 py-0.5">
          <span style={{ color: item.color }}>{item.name}</span>
          <span className="font-mono text-slate-800 dark:text-slate-100">{formatMoney(Number(item.value || 0))}</span>
        </div>
      ))}
    </div>
  );
}

export default function FinanceTrend({
  title,
  caption,
  data,
  series,
}: {
  title: string;
  caption: string;
  data: TrendPoint[];
  series: TrendSeries[];
}) {
  return (
    <section className="rounded-lg border border-slate-300 bg-white p-4 dark:border-slate-700 dark:bg-slate-950">
      <div className="mb-3">
        <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h2>
        <p className="mt-1 text-xs text-slate-500">{caption}</p>
      </div>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={CHART_GRID} vertical={false} />
            <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={(value) => formatMoneyCompact(Number(value))} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={68} />
            <Tooltip content={<ChartTip />} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {series.map((item) => item.kind === 'area' ? (
              <Area key={item.key} type="monotone" dataKey={item.key} stroke={item.color} fill={item.color} fillOpacity={0.12} strokeWidth={1.5} />
            ) : (
              <Line key={item.key} type="monotone" dataKey={item.key} stroke={item.color} strokeWidth={2.25} strokeDasharray={item.dash} dot={false} />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
