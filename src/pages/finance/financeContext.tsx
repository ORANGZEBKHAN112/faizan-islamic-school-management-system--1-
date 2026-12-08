import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { dataService } from '../../services/dataService';
import type { FinanceDeskReport } from '../../types';

export const FINANCE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function emptyFinanceReport(year: string): FinanceDeskReport {
  return {
    year: Number(year) || new Date().getFullYear(),
    month: null,
    cashSource: 'none',
    summary: {
      billed: 0, collected: 0, outstanding: 0, cashIn: 0, reversals: 0, netCashIn: 0,
      gatewayCharges: 0, expenses: 0, netAfterExpenses: 0, collectionRate: 0,
      vouchers: 0, students: 0, defaulters: 0, discount: 0, fine: 0,
    },
    untimed: { billed: 0, collected: 0, outstanding: 0, vouchers: 0 },
    campuses: [],
    heads: [],
    feeTypes: [],
    methods: [],
    classes: [],
    expenses: [],
    aging: [],
  };
}

type FinanceDeskContextValue = {
  report: FinanceDeskReport;
  loading: boolean;
  year: string;
  month: string;
  campusId: string;
  setYear: (year: string) => void;
  setMonth: (month: string) => void;
  setCampusId: (campusId: string) => void;
};

const FinanceDeskContext = createContext<FinanceDeskContextValue | null>(null);

export function FinanceDeskProvider({
  year,
  month,
  campusId,
  setYear,
  setMonth,
  setCampusId,
  children,
}: {
  year: string;
  month: string;
  campusId: string;
  setYear: (year: string) => void;
  setMonth: (month: string) => void;
  setCampusId: (campusId: string) => void;
  children: ReactNode;
}) {
  const [report, setReport] = useState<FinanceDeskReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const data = await dataService.fetchFinanceDesk({
          campusId: campusId !== 'all' ? campusId : undefined,
          year,
          month: month !== 'all' ? month : undefined,
        });
        if (!cancelled) setReport({ ...data, aging: data.aging ?? [] });
      } catch (err) {
        console.error(err);
        if (!cancelled) {
          setReport(null);
          toast.error('Failed to load finance desk');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [year, month, campusId]);

  const value = useMemo<FinanceDeskContextValue>(() => ({
    report: report ?? emptyFinanceReport(year),
    loading,
    year,
    month,
    campusId,
    setYear,
    setMonth,
    setCampusId,
  }), [report, loading, year, month, campusId, setYear, setMonth, setCampusId]);

  return <FinanceDeskContext.Provider value={value}>{children}</FinanceDeskContext.Provider>;
}

export function useFinanceDesk() {
  const value = useContext(FinanceDeskContext);
  if (!value) throw new Error('useFinanceDesk must be used inside Finance Desk');
  return value;
}

export function collectionRate(collected: number, billed: number): number {
  if (billed <= 0) return 0;
  return Math.round((collected / billed) * 1000) / 10;
}

export function sheetAmount(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '';
  return value.toLocaleString('en-PK', { maximumFractionDigits: value % 1 === 0 ? 0 : 2 });
}

export function rateTone(rate: number, billed: number): string {
  if (billed <= 0) return 'text-slate-400';
  if (rate >= 90) return 'text-emerald-700';
  if (rate >= 70) return 'text-amber-700';
  return 'text-rose-700';
}

export function sheetAmountOrZero(value: number): string {
  if (!Number.isFinite(value)) return '';
  return value.toLocaleString('en-PK', { maximumFractionDigits: value % 1 === 0 ? 0 : 2 });
}
