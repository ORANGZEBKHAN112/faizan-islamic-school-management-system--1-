import { useMemo, useState } from 'react';
import ExcelSheet, { type SheetColumn } from './ExcelSheet';
import { FINANCE_MONTHS, collectionRate, sheetAmount, sheetAmountOrZero, useFinanceDesk } from './financeContext';

type Ledger = 'classes' | 'types' | 'heads' | 'methods' | 'expenses';

const LEDGERS: Array<{ id: Ledger; label: string }> = [
  { id: 'classes', label: 'By class' },
  { id: 'types', label: 'By fee type' },
  { id: 'heads', label: 'Fee heads' },
  { id: 'methods', label: 'Payment method' },
  { id: 'expenses', label: 'Expenses' },
];

type Row = {
  id: string;
  a: string;
  b: string;
  c: number;
  d: number;
  e: number;
  f: number;
  isTotal?: boolean;
};

function amount(row: Row, value: number) {
  return row.isTotal ? sheetAmountOrZero(value) : sheetAmount(value);
}

export default function FinanceLedgers() {
  const { report, year, month } = useFinanceDesk();
  const [ledger, setLedger] = useState<Ledger>('classes');
  const period = month !== 'all' ? `${FINANCE_MONTHS[Number(month) - 1]} ${year}` : year;

  const model = useMemo(() => {
    if (ledger === 'classes') {
      const rows: Row[] = report.classes.map((row, index) => ({
        id: `${row.campusName}-${row.className}-${row.sectionName || index}`,
        a: row.campusName,
        b: `${row.className}${row.sectionName ? ` · ${row.sectionName}` : ''}`,
        c: row.students,
        d: row.billed,
        e: row.collected,
        f: row.outstanding,
      }));
      const columns: SheetColumn<Row>[] = [
        { id: 'campus', header: 'Campus', align: 'left', width: 160, get: (row) => row.a },
        { id: 'class', header: 'Class', align: 'left', width: 180, get: (row) => row.b },
        { id: 'students', header: 'Students', align: 'right', get: (row) => row.c, render: (row) => amount(row, row.c) },
        { id: 'demand', header: 'Demand', align: 'right', get: (row) => row.d, render: (row) => amount(row, row.d) },
        { id: 'recovered', header: 'Recovered', align: 'right', get: (row) => row.e, render: (row) => amount(row, row.e) },
        { id: 'due', header: 'Due', align: 'right', get: (row) => row.f, render: (row) => amount(row, row.f) },
        { id: 'rate', header: 'Recovered %', align: 'right', get: (row) => collectionRate(row.e, row.d), render: (row) => { const rate = collectionRate(row.e, row.d); return rate ? `${rate}%` : ''; } },
      ];
      return { rows, columns };
    }
    if (ledger === 'types') {
      const rows: Row[] = report.feeTypes.map((row) => ({ id: row.feeType, a: row.feeType, b: '', c: row.vouchers, d: row.billed, e: row.collected, f: row.outstanding }));
      const columns: SheetColumn<Row>[] = [
        { id: 'type', header: 'Fee type', align: 'left', width: 180, get: (row) => row.a },
        { id: 'vouchers', header: 'Vouchers', align: 'right', get: (row) => row.c, render: (row) => amount(row, row.c) },
        { id: 'demand', header: 'Demand', align: 'right', get: (row) => row.d, render: (row) => amount(row, row.d) },
        { id: 'recovered', header: 'Recovered', align: 'right', get: (row) => row.e, render: (row) => amount(row, row.e) },
        { id: 'due', header: 'Due', align: 'right', get: (row) => row.f, render: (row) => amount(row, row.f) },
        { id: 'rate', header: 'Recovered %', align: 'right', get: (row) => collectionRate(row.e, row.d), render: (row) => { const rate = collectionRate(row.e, row.d); return rate ? `${rate}%` : ''; } },
      ];
      return { rows, columns };
    }
    if (ledger === 'heads') {
      const rows: Row[] = report.heads.map((row) => ({ id: row.head, a: row.head, b: '', c: row.amount, d: 0, e: 0, f: 0 }));
      const columns: SheetColumn<Row>[] = [
        { id: 'head', header: 'Fee head', align: 'left', width: 200, get: (row) => row.a },
        { id: 'amount', header: 'Amount on vouchers', align: 'right', width: 160, get: (row) => row.c, render: (row) => amount(row, row.c) },
      ];
      return { rows, columns };
    }
    if (ledger === 'methods') {
      const rows: Row[] = report.methods.map((row) => ({ id: row.method, a: row.method, b: '', c: row.vouchers, d: row.amount, e: 0, f: 0 }));
      const columns: SheetColumn<Row>[] = [
        { id: 'method', header: 'Last payment method', align: 'left', width: 220, get: (row) => row.a },
        { id: 'vouchers', header: 'Vouchers', align: 'right', get: (row) => row.c, render: (row) => amount(row, row.c) },
        { id: 'amount', header: 'Amount', align: 'right', get: (row) => row.d, render: (row) => amount(row, row.d) },
      ];
      return { rows, columns };
    }
    const rows: Row[] = report.expenses.map((row, index) => ({ id: `${row.campusName}-${row.category}-${index}`, a: row.campusName, b: row.category, c: row.amount, d: 0, e: 0, f: 0 }));
    const columns: SheetColumn<Row>[] = [
      { id: 'campus', header: 'Campus', align: 'left', width: 180, get: (row) => row.a },
      { id: 'category', header: 'Category', align: 'left', width: 180, get: (row) => row.b },
      { id: 'amount', header: 'Amount', align: 'right', get: (row) => row.c, render: (row) => amount(row, row.c) },
    ];
    return { rows, columns };
  }, [ledger, report]);

  return (
    <ExcelSheet<Row>
      title={`${LEDGERS.find((item) => item.id === ledger)?.label} · ${period}`}
      filename={`finance-${ledger}-${year}.csv`}
      rows={model.rows}
      columns={model.columns}
      rowKey={(row) => row.id}
      emptyLabel="Nothing in this ledger for the selected period"
      toolbar={(
        <div className="flex flex-wrap gap-1">
          {LEDGERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setLedger(item.id)}
              className={`rounded-md px-2 py-1 text-xs font-semibold ${ledger === item.id ? 'bg-secondary text-white' : 'text-slate-500 hover:bg-white dark:hover:bg-slate-800'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
      pinnedRow={(visible) => ({
        id: 'total',
        a: 'Total',
        b: '',
        c: visible.reduce((sum, row) => sum + row.c, 0),
        d: visible.reduce((sum, row) => sum + row.d, 0),
        e: visible.reduce((sum, row) => sum + row.e, 0),
        f: visible.reduce((sum, row) => sum + row.f, 0),
        isTotal: true,
      })}
    />
  );
}
