import { Link } from 'react-router-dom';
import { collectionRate, FINANCE_MONTHS, rateTone, useFinanceDesk } from './financeContext';
import { formatMoney } from '../../utils/money';
import type { FinanceDeskReport } from '../../types';

function monthTotals(report: FinanceDeskReport, monthIndex: number) {
  return report.campuses.reduce((total, campus) => {
    const cell = campus.months[monthIndex];
    if (!cell) return total;
    total.billed += cell.billed;
    total.collected += cell.collected;
    total.outstanding += cell.outstanding;
    return total;
  }, { billed: 0, collected: 0, outstanding: 0 });
}

function versusLastMonth(current: number, previous: number): string | null {
  if (previous === 0 && current === 0) return null;
  if (previous === 0) return 'No figure last month';
  const change = Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
  if (change === 0) return 'Flat vs last month';
  return `${change > 0 ? '+' : ''}${change}% vs last month`;
}

export default function FinanceOverview() {
  const { report, year, month, setCampusId } = useFinanceDesk();
  const summary = report.summary;
  const selected = month === 'all' ? 0 : Number(month);
  const period = selected ? `${FINANCE_MONTHS[selected - 1]} ${year}` : year;
  const previous = selected > 1 ? monthTotals(report, selected - 2) : null;
  const gross = summary.billed + summary.discount - summary.fine;
  const steps = [
    { label: 'Gross fees', value: gross, tone: 'bg-slate-700' },
    ...(summary.discount > 0 ? [{ label: 'Concessions', value: -summary.discount, tone: 'bg-slate-400' }] : []),
    ...(summary.fine > 0 ? [{ label: 'Fines added', value: summary.fine, tone: 'bg-slate-500' }] : []),
    { label: 'Net demand', value: summary.billed, tone: 'bg-secondary' },
    { label: 'Collected', value: summary.collected, tone: 'bg-primary' },
    { label: 'Still due', value: summary.outstanding, tone: 'bg-amber-500' },
  ];
  const scale = Math.max(...steps.map((step) => Math.abs(step.value)), 1);

  const campusRates = report.campuses
    .map((campus) => {
      const cell = selected ? campus.months[selected - 1] : null;
      const billed = cell ? cell.billed : campus.billed;
      const collected = cell ? cell.collected : campus.collected;
      const due = cell ? cell.outstanding : campus.outstanding;
      return {
        id: campus.campusId,
        name: campus.campusName,
        billed,
        collected,
        due,
        rate: collectionRate(collected, billed),
      };
    })
    .filter((campus) => campus.billed > 0 || campus.collected > 0 || campus.due > 0)
    .sort((a, b) => a.rate - b.rate || b.due - a.due);

  const weakest = campusRates.length > 1 ? campusRates[0] : null;
  const aging = report.aging ?? [];
  const agingTotals = aging.reduce((total, campus) => ({
    current: total.current + campus.current,
    days1to30: total.days1to30 + campus.days1to30,
    days31to60: total.days31to60 + campus.days31to60,
    days61to90: total.days61to90 + campus.days61to90,
    days90plus: total.days90plus + campus.days90plus,
  }), { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, days90plus: 0 });

  const kpis = [
    { label: 'Net demand', value: summary.billed, note: previous ? versusLastMonth(summary.billed, previous.billed) : 'After concessions and fines' },
    { label: 'Collected', value: summary.collected, note: previous ? versusLastMonth(summary.collected, previous.collected) : `${summary.vouchers} vouchers` },
    { label: 'Still due', value: summary.outstanding, note: previous ? versusLastMonth(summary.outstanding, previous.outstanding) : `${summary.defaulters} students owing` },
    { label: 'Collection', value: null as number | null, note: previous && previous.billed > 0 ? `${summary.collectionRate - collectionRate(previous.collected, previous.billed) >= 0 ? '+' : ''}${Math.round((summary.collectionRate - collectionRate(previous.collected, previous.billed)) * 10) / 10} pts vs last month` : 'Collected ÷ net demand' },
  ];

  return (
    <div className="space-y-4">
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-950">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{kpi.label}</p>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-50">
              {kpi.label === 'Collection' ? `${summary.collectionRate}%` : formatMoney(kpi.value || 0)}
            </p>
            {kpi.note && <p className="mt-1 text-xs text-slate-500">{kpi.note}</p>}
          </div>
        ))}
      </section>

      {weakest && weakest.rate + 5 < summary.collectionRate && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {weakest.name} is at {weakest.rate}% for {period}. This view overall is {summary.collectionRate}%.
          <button type="button" className="ms-2 font-semibold underline" onClick={() => setCampusId(weakest.id)}>Look at this campus</button>
        </p>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-950">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Where the fee went · {period}</h2>
          <p className="mt-1 text-xs text-slate-500">Gross fees, then concessions and fines, then what was actually collected.</p>
          <div className="mt-4 space-y-2.5">
            {steps.map((step) => (
              <div key={step.label} className="grid grid-cols-[7.5rem_1fr_6.5rem] items-center gap-3 text-sm">
                <span className="text-slate-500">{step.label}</span>
                <span className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <span className={`block h-full rounded-full ${step.tone}`} style={{ width: `${Math.max(2, (Math.abs(step.value) / scale) * 100)}%` }} />
                </span>
                <span className={`text-end font-mono text-xs font-semibold ${step.value < 0 ? 'text-slate-500' : 'text-slate-800 dark:text-slate-100'}`}>
                  {step.value < 0 ? '−' : ''}{formatMoney(Math.abs(step.value))}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-950">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Campuses, weakest first</h2>
            <Link to="/finance-desk/campuses" className="text-xs font-semibold text-primary">Open MIS</Link>
          </div>
          <div className="mt-3 max-h-72 space-y-2 overflow-auto">
            {campusRates.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No fee demand for {period}</p>
            ) : campusRates.map((campus) => (
              <button
                key={campus.id || campus.name}
                type="button"
                onClick={() => setCampusId(campus.id)}
                className="grid w-full grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-3 rounded-md px-1 py-1 text-start hover:bg-slate-50 dark:hover:bg-slate-900"
              >
                <span>
                  <span className="block truncate text-sm text-slate-700 dark:text-slate-200">{campus.name}</span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, campus.rate)}%` }} />
                  </span>
                </span>
                <span className={`text-end font-mono text-xs font-semibold ${rateTone(campus.rate, campus.billed)}`}>{campus.rate}%</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-950">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Open dues by age</h2>
            <p className="mt-1 text-xs text-slate-500">As of today, across every open voucher. Not limited to {period}.</p>
          </div>
          <Link to="/finance-desk/aging" className="text-xs font-semibold text-primary">Aging sheet</Link>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-5">
          {[
            ['Not yet due', agingTotals.current],
            ['1–30 days', agingTotals.days1to30],
            ['31–60 days', agingTotals.days31to60],
            ['61–90 days', agingTotals.days61to90],
            ['90+ days', agingTotals.days90plus],
          ].map(([label, amount], index) => (
            <Link key={String(label)} to="/finance-desk/aging" className="rounded-md border border-slate-200 px-3 py-2 hover:border-primary/40 dark:border-slate-700">
              <span className="block text-[11px] text-slate-500">{label}</span>
              <span className={`mt-1 block font-mono text-sm font-semibold ${index === 4 && Number(amount) > 0 ? 'text-rose-700' : 'text-slate-800 dark:text-slate-100'}`}>{formatMoney(Number(amount))}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
