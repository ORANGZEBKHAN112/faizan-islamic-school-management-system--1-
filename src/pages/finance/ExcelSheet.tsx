import { useMemo, useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';

export type SheetColumn<T> = {
  id: string;
  header: string;
  align?: 'left' | 'right';
  width?: number;
  emphasize?: boolean;
  get: (row: T) => string | number;
  render?: (row: T) => ReactNode;
};

type SortState = { id: string; dir: 'asc' | 'desc' } | null;

function columnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function compareValues(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function matchesFilter(query: string, raw: string | number): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return String(raw).toLowerCase().includes(needle);
}

function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
  const escape = (value: string | number) => {
    const text = String(value ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = rows.map((row) => row.map(escape).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function ExcelSheet<T>({
  title,
  filename,
  rows,
  columns,
  rowKey,
  toolbar,
  pinnedRow,
  emptyLabel = 'No rows match these filters',
}: {
  title: string;
  filename: string;
  rows: T[];
  columns: SheetColumn<T>[];
  rowKey: (row: T) => string;
  toolbar?: ReactNode;
  pinnedRow?: (visible: T[]) => T;
  emptyLabel?: string;
}) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<SortState>(null);
  const [active, setActive] = useState<{ row: number; col: number } | null>(null);

  const visible = useMemo(() => {
    const filtered = rows.filter((row) => columns.every((column) => matchesFilter(filters[column.id] || '', column.get(row))));
    if (!sort) return filtered;
    const column = columns.find((item) => item.id === sort.id);
    if (!column) return filtered;
    const next = [...filtered];
    next.sort((a, b) => {
      const result = compareValues(column.get(a), column.get(b));
      return sort.dir === 'asc' ? result : -result;
    });
    return next;
  }, [rows, columns, filters, sort]);

  const total = pinnedRow?.(visible) ?? null;
  const activeColumn = active ? columns[active.col] : null;
  const activeRow = active && active.row < visible.length ? visible[active.row] : null;
  const activeValue = activeColumn && activeRow ? activeColumn.get(activeRow) : '';
  const columnSum = activeColumn
    ? visible.reduce((sum, row) => {
      const value = activeColumn.get(row);
      return typeof value === 'number' ? sum + value : sum;
    }, 0)
    : null;

  const toggleSort = (id: string) => {
    setSort((current) => {
      if (current?.id !== id) return { id, dir: 'asc' };
      if (current.dir === 'asc') return { id, dir: 'desc' };
      return null;
    });
  };

  const exportSheet = () => {
    const body = visible.map((row) => columns.map((column) => column.get(row)));
    const footer = total ? [columns.map((column) => column.get(total))] : [];
    downloadCsv(filename, [columns.map((column) => column.header), ...body, ...footer]);
    toast.success('Sheet exported');
  };

  return (
    <section className="overflow-hidden rounded-lg border border-slate-300 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-950">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h2>
          {toolbar}
        </div>
        <button type="button" onClick={exportSheet} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100">
          <Download className="h-3.5 w-3.5" />
          Export
        </button>
      </div>

      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950">
        <span className="w-14 shrink-0 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-center font-mono text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
          {active ? `${columnLetter(active.col)}${active.row + 1}` : '—'}
        </span>
        <span className="text-xs font-semibold text-slate-400">fx</span>
        <div className="min-h-7 flex-1 truncate rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
          {activeValue === '' ? '' : String(activeValue)}
        </div>
      </div>

      <div className="max-h-[calc(100vh-320px)] min-h-[420px] overflow-auto">
        <table className="w-max min-w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-900">
            <tr>
              <th className="sticky left-0 z-30 w-10 border border-slate-300 bg-slate-100 px-1 py-1 text-center text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-900">#</th>
              {columns.map((column, index) => (
                <th
                  key={column.id}
                  style={{ minWidth: column.width ?? 108 }}
                  className={`border border-slate-300 px-1 py-1 dark:border-slate-700 ${column.emphasize ? 'bg-primary/10' : 'bg-slate-100 dark:bg-slate-900'} ${index === 0 ? 'sticky left-10 z-30' : ''}`}
                >
                  <button type="button" onClick={() => toggleSort(column.id)} className={`flex w-full items-center gap-1 px-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 ${column.align === 'right' ? 'justify-end' : 'justify-start'}`}>
                    <span className="font-mono text-[10px] text-slate-400">{columnLetter(index)}</span>
                    <span className="truncate">{column.header}</span>
                    <span className="text-[10px] text-slate-400">{sort?.id === column.id ? (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
                  </button>
                </th>
              ))}
            </tr>
            <tr>
              <th className="sticky left-0 z-30 border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-950" />
              {columns.map((column, index) => (
                <th key={`${column.id}-filter`} className={`border border-slate-300 bg-white p-1 dark:border-slate-700 dark:bg-slate-950 ${index === 0 ? 'sticky left-10 z-30' : ''}`}>
                  <input
                    value={filters[column.id] || ''}
                    onChange={(event) => setFilters((current) => ({ ...current, [column.id]: event.target.value }))}
                    placeholder="Filter"
                    className="h-7 w-full rounded border border-slate-200 bg-white px-1.5 text-xs font-normal text-slate-700 outline-none focus:border-primary dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} className="border border-slate-200 px-3 py-10 text-center text-sm text-slate-400 dark:border-slate-800">
                  {emptyLabel}
                </td>
              </tr>
            ) : visible.map((row, rowIndex) => (
              <tr key={rowKey(row)} className="hover:bg-primary/5">
                <td className="sticky left-0 z-10 border border-slate-200 bg-slate-50 px-1 text-center font-mono text-[11px] text-slate-400 dark:border-slate-800 dark:bg-slate-900">{rowIndex + 1}</td>
                {columns.map((column, colIndex) => {
                  const selected = active?.row === rowIndex && active?.col === colIndex;
                  return (
                    <td
                      key={column.id}
                      onClick={() => setActive({ row: rowIndex, col: colIndex })}
                      className={`cursor-cell border border-slate-200 px-2 py-1 font-mono text-slate-800 dark:border-slate-800 dark:text-slate-100 ${column.align === 'right' ? 'text-end' : 'text-start'} ${column.emphasize ? 'bg-primary/5' : ''} ${colIndex === 0 ? 'sticky left-10 z-10 bg-white font-sans font-medium dark:bg-slate-950' : ''} ${selected ? 'shadow-[inset_0_0_0_2px_#00a99d]' : ''}`}
                    >
                      {column.render ? column.render(row) : column.get(row)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          {total && (
            <tfoot className="sticky bottom-0 z-20">
              <tr>
                <td className="sticky left-0 z-30 border border-slate-300 bg-slate-200 px-1 text-center text-[11px] font-semibold text-slate-600 dark:border-slate-600 dark:bg-slate-800">Σ</td>
                {columns.map((column, index) => (
                  <td key={column.id} className={`border border-slate-300 bg-slate-200 px-2 py-1.5 font-mono text-[13px] font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-50 ${column.align === 'right' ? 'text-end' : 'text-start'} ${index === 0 ? 'sticky left-10 z-30 font-sans' : ''}`}>
                    {column.render ? column.render(total) : column.get(total)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-100 px-3 py-1.5 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-900">
        <span>{visible.length} of {rows.length} rows</span>
        <span className="font-mono">
          {activeColumn && visible.some((row) => typeof activeColumn.get(row) === 'number') ? `${activeColumn.header} sum ${Number(columnSum).toLocaleString('en-PK', { maximumFractionDigits: 2 })}` : 'Select a number column to see its sum'}
        </span>
      </div>
    </section>
  );
}
