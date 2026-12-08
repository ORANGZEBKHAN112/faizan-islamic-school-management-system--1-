import { useMemo } from 'react';
import ExcelSheet, { type SheetColumn } from './ExcelSheet';
import FinanceTrend from './FinanceTrend';
import { FINANCE_MONTHS, sheetAmount, sheetAmountOrZero, useFinanceDesk } from './financeContext';
import { CHART_DANGER, CHART_SECONDARY } from '../../utils/chartTheme';

type Row = {
  id: string;
  campus: string;
  month: string;
  recovered: number;
  due: number;
  cash: number;
  expenses: number;
  net: number;
  isTotal?: boolean;
};

const money = (row: Row, value: number, danger = false) => (
  <span className={danger && value < 0 ? 'text-danger' : ''}>{row.isTotal ? sheetAmountOrZero(value) : sheetAmount(value)}</span>
);

export default function FinanceCashSheet() {
  const { report, year, month } = useFinanceDesk();
  const selected = month === 'all' ? 0 : Number(month);

  const rows = useMemo<Row[]>(() => report.campuses.flatMap((campus) => campus.months
    .filter((cell) => !selected || cell.month === selected)
    .filter((cell) => cell.collected || cell.outstanding || cell.cashIn || cell.reversals || cell.expenses)
    .map((cell) => {
      const cash = cell.cashIn - cell.reversals;
      return {
        id: `${campus.campusId}-${cell.month}`,
        campus: campus.campusName,
        month: FINANCE_MONTHS[cell.month - 1] || String(cell.month),
        recovered: cell.collected,
        due: cell.outstanding,
        cash,
        expenses: cell.expenses,
        net: cash - cell.expenses,
      };
    })), [report.campuses, selected]);

  const trend = FINANCE_MONTHS.map((name, index) => ({
    month: name,
    Cash: report.campuses.reduce((sum, campus) => sum + (campus.months[index]?.cashIn || 0) - (campus.months[index]?.reversals || 0), 0),
    Expenses: report.campuses.reduce((sum, campus) => sum + (campus.months[index]?.expenses || 0), 0),
  }));

  const columns: SheetColumn<Row>[] = [
    { id: 'campus', header: 'Campus', align: 'left', width: 180, get: (row) => row.campus },
    { id: 'month', header: 'Month', width: 90, get: (row) => row.month },
    { id: 'recovered', header: 'Recovered', align: 'right', get: (row) => row.recovered, render: (row) => money(row, row.recovered) },
    { id: 'due', header: 'Due', align: 'right', get: (row) => row.due, render: (row) => money(row, row.due) },
    { id: 'cash', header: 'Cash in', align: 'right', get: (row) => row.cash, render: (row) => money(row, row.cash) },
    { id: 'expenses', header: 'Expenses', align: 'right', get: (row) => row.expenses, render: (row) => money(row, row.expenses) },
    { id: 'net', header: 'Net', align: 'right', get: (row) => row.net, render: (row) => money(row, row.net, true) },
  ];

  return (
    <div className="space-y-4">
      <FinanceTrend
        title={`Cash and expenses · ${year}`}
        caption={report.cashSource === 'audit'
          ? 'Cash is the school share received that month, after reversals. Expenses are what was recorded in the same month.'
          : 'Cash is not available until payments are written to the fee log. Expenses still come from the expense book.'}
        data={trend}
        series={[
          { key: 'Cash', color: CHART_SECONDARY, kind: 'area' },
          { key: 'Expenses', color: CHART_DANGER, kind: 'line' },
        ]}
      />
      <ExcelSheet<Row>
        title={selected ? `Cash book · ${FINANCE_MONTHS[selected - 1]} ${year}` : `Cash book · ${year}`}
        filename={`cash-sheet-${year}.csv`}
        rows={rows}
        columns={columns}
        rowKey={(row) => row.id}
        emptyLabel="No cash or expense rows for this period"
        pinnedRow={(visible) => ({
          id: 'total',
          campus: 'Total',
          month: '',
          recovered: visible.reduce((sum, row) => sum + row.recovered, 0),
          due: visible.reduce((sum, row) => sum + row.due, 0),
          cash: visible.reduce((sum, row) => sum + row.cash, 0),
          expenses: visible.reduce((sum, row) => sum + row.expenses, 0),
          net: visible.reduce((sum, row) => sum + row.net, 0),
          isTotal: true,
        })}
      />
    </div>
  );
}
