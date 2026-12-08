import { useMemo, useState } from 'react';
import type { FinanceDeskCampusRow } from '../../types';
import ExcelSheet, { type SheetColumn } from './ExcelSheet';
import { collectionRate, FINANCE_MONTHS, rateTone, sheetAmount, sheetAmountOrZero, useFinanceDesk } from './financeContext';

type Mode = 'summary' | 'monthly';

type Row = {
  id: string;
  campus: string;
  month: string;
  demand: number;
  concessions: number;
  collected: number;
  due: number;
  rate: number;
  owing: number;
  isTotal?: boolean;
};

function figures(campus: FinanceDeskCampusRow, monthIndex: number | null) {
  if (monthIndex == null) {
    return {
      demand: campus.billed,
      concessions: campus.months.reduce((sum, cell) => sum + cell.discount, 0),
      collected: campus.collected,
      due: campus.outstanding,
      owing: campus.defaulters,
    };
  }
  const cell = campus.months[monthIndex];
  return {
    demand: cell?.billed || 0,
    concessions: cell?.discount || 0,
    collected: cell?.collected || 0,
    due: cell?.outstanding || 0,
    owing: 0,
  };
}

function rateCell(row: Row) {
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-slate-100 sm:block dark:bg-slate-800">
        <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, row.rate)}%` }} />
      </span>
      <span className={rateTone(row.rate, row.demand)}>{row.rate ? `${row.rate}%` : ''}</span>
    </span>
  );
}

export default function FinanceCampusSheet() {
  const { report, year, month } = useFinanceDesk();
  const [mode, setMode] = useState<Mode>('summary');
  const selected = month === 'all' ? null : Number(month) - 1;
  const period = selected == null ? year : `${FINANCE_MONTHS[selected]} ${year}`;

  const rows = useMemo<Row[]>(() => {
    if (mode === 'summary') {
      return report.campuses
        .map((campus) => {
          const values = figures(campus, selected);
          return {
            id: campus.campusId || campus.campusName,
            campus: campus.campusName,
            month: selected == null ? 'Year' : FINANCE_MONTHS[selected],
            ...values,
            rate: collectionRate(values.collected, values.demand),
          };
        })
        .filter((row) => row.demand || row.collected || row.due)
        .sort((a, b) => a.rate - b.rate || b.due - a.due);
    }
    return report.campuses.flatMap((campus) => campus.months
      .filter((cell) => selected == null || cell.month === selected + 1)
      .filter((cell) => cell.billed || cell.collected || cell.outstanding || cell.discount)
      .map((cell) => ({
        id: `${campus.campusId}-${cell.month}`,
        campus: campus.campusName,
        month: FINANCE_MONTHS[cell.month - 1] || '',
        demand: cell.billed,
        concessions: cell.discount,
        collected: cell.collected,
        due: cell.outstanding,
        owing: 0,
        rate: collectionRate(cell.collected, cell.billed),
      })));
  }, [report.campuses, mode, selected]);

  const columns = useMemo<SheetColumn<Row>[]>(() => {
    const money = (pick: (row: Row) => number): Pick<SheetColumn<Row>, 'align' | 'get' | 'render'> => ({
      align: 'right',
      get: pick,
      render: (row) => row.isTotal ? sheetAmountOrZero(pick(row)) : sheetAmount(pick(row)),
    });
    const base: SheetColumn<Row>[] = [
      { id: 'campus', header: 'Campus', align: 'left', width: 180, get: (row) => row.campus },
    ];
    if (mode === 'monthly') base.push({ id: 'month', header: 'Month', width: 90, get: (row) => row.month });
    base.push(
      { id: 'demand', header: 'Demand', ...money((row) => row.demand) },
      { id: 'concessions', header: 'Concessions', ...money((row) => row.concessions) },
      { id: 'collected', header: 'Collected', ...money((row) => row.collected) },
      { id: 'due', header: 'Outstanding', ...money((row) => row.due) },
      {
        id: 'rate',
        header: 'Collection %',
        align: 'right',
        width: 140,
        get: (row) => row.rate,
        render: (row) => row.isTotal ? (row.rate ? `${row.rate}%` : '') : rateCell(row),
      },
    );
    if (mode === 'summary' && selected == null) {
      base.push({ id: 'owing', header: 'Students owing', align: 'right', width: 130, get: (row) => row.owing, render: (row) => row.owing ? String(row.owing) : '' });
    }
    return base;
  }, [mode, selected]);

  return (
    <ExcelSheet<Row>
      title={`Campus MIS · ${period}`}
      filename={`campus-mis-${year}-${mode}.csv`}
      rows={rows}
      columns={columns}
      rowKey={(row) => row.id}
      emptyLabel="No campus demand for this period"
      toolbar={(
        <div className="flex gap-1">
          {([['summary', 'One row per campus'], ['monthly', 'Campus and month']] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`rounded-md px-2 py-1 text-xs font-semibold ${mode === id ? 'bg-secondary text-white' : 'text-slate-500 hover:bg-white dark:hover:bg-slate-800'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      pinnedRow={(visible) => {
        const demand = visible.reduce((sum, row) => sum + row.demand, 0);
        const collected = visible.reduce((sum, row) => sum + row.collected, 0);
        return {
          id: 'total',
          campus: 'Total',
          month: '',
          demand,
          concessions: visible.reduce((sum, row) => sum + row.concessions, 0),
          collected,
          due: visible.reduce((sum, row) => sum + row.due, 0),
          rate: collectionRate(collected, demand),
          owing: visible.reduce((sum, row) => sum + row.owing, 0),
          isTotal: true,
        };
      }}
    />
  );
}
