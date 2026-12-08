import { useMemo } from 'react';
import type { FinanceAgingCampus } from '../../types';
import ExcelSheet, { type SheetColumn } from './ExcelSheet';
import { sheetAmount, sheetAmountOrZero, useFinanceDesk } from './financeContext';
import { formatMoney } from '../../utils/money';

type Row = FinanceAgingCampus & { isTotal?: boolean };

const FIELDS: Array<{ id: keyof FinanceAgingCampus; header: string; urgent?: boolean }> = [
  { id: 'current', header: 'Not yet due' },
  { id: 'days1to30', header: '1–30 days' },
  { id: 'days31to60', header: '31–60 days' },
  { id: 'days61to90', header: '61–90 days' },
  { id: 'days90plus', header: '90+ days', urgent: true },
  { id: 'total', header: 'Open balance' },
];

export default function FinanceAging() {
  const { report } = useFinanceDesk();
  const rows = report.aging ?? [];
  const totals = rows.reduce((sum, row) => {
    sum.current += row.current;
    sum.days1to30 += row.days1to30;
    sum.days31to60 += row.days31to60;
    sum.days61to90 += row.days61to90;
    sum.days90plus += row.days90plus;
    sum.total += row.total;
    return sum;
  }, { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, days90plus: 0, total: 0 });

  const columns = useMemo<SheetColumn<Row>[]>(() => [
    { id: 'campus', header: 'Campus', align: 'left', width: 180, get: (row) => row.campusName },
    ...FIELDS.map((field) => ({
      id: field.id,
      header: field.header,
      align: 'right' as const,
      width: 120,
      get: (row: Row) => Number(row[field.id] || 0),
      render: (row: Row) => (
        <span className={field.urgent && Number(row[field.id]) > 0 ? 'text-rose-700' : ''}>
          {row.isTotal ? sheetAmountOrZero(Number(row[field.id] || 0)) : sheetAmount(Number(row[field.id] || 0))}
        </span>
      ),
    })),
  ], []);

  return (
    <div className="space-y-4">
      <section className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {FIELDS.map((field) => (
          <div key={field.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950">
            <p className="text-[11px] text-slate-500">{field.header}</p>
            <p className={`mt-1 font-mono text-sm font-semibold ${field.urgent && totals[field.id as keyof typeof totals] > 0 ? 'text-rose-700' : 'text-slate-900 dark:text-slate-50'}`}>
              {formatMoney(Number(totals[field.id as keyof typeof totals] || 0))}
            </p>
          </div>
        ))}
      </section>
      <p className="text-xs text-slate-500">Balances still open today, counted from each voucher’s due date. A 90+ day balance is the one to chase first. This does not follow the year filter.</p>
      <ExcelSheet<Row>
        title="Receivables aging"
        filename="finance-aging.csv"
        rows={rows}
        columns={columns}
        rowKey={(row) => row.campusId || row.campusName}
        emptyLabel="No open balances"
        pinnedRow={(visible) => ({
          campusId: 'total',
          campusName: 'Total',
          current: visible.reduce((sum, row) => sum + row.current, 0),
          days1to30: visible.reduce((sum, row) => sum + row.days1to30, 0),
          days31to60: visible.reduce((sum, row) => sum + row.days31to60, 0),
          days61to90: visible.reduce((sum, row) => sum + row.days61to90, 0),
          days90plus: visible.reduce((sum, row) => sum + row.days90plus, 0),
          total: visible.reduce((sum, row) => sum + row.total, 0),
          isTotal: true,
        })}
      />
    </div>
  );
}
