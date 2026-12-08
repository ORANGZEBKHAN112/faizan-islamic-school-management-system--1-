import { useState } from 'react';
import { Building } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import TranslatedPageHeader from '../../components/TranslatedPageHeader';
import PageLoader from '../../components/ui/PageLoader';
import SearchableSelect from '../../components/ui/SearchableSelect';
import { useCollection } from '../../hooks/useCollection';
import type { Campus } from '../../types';
import { canPickCampus, campusesForUser, defaultCampusFilter, getStoredUser } from '../../utils/campusScope';
import { FINANCE_MONTHS, FinanceDeskProvider, useFinanceDesk } from './financeContext';

const screens = [
  { to: '/finance-desk', label: 'Overview', end: true },
  { to: '/finance-desk/campuses', label: 'Campus MIS', end: false },
  { to: '/finance-desk/cash', label: 'Cash book', end: false },
  { to: '/finance-desk/aging', label: 'Aging', end: false },
  { to: '/finance-desk/ledgers', label: 'Breakdown', end: false },
];

function FinanceBody() {
  const { loading } = useFinanceDesk();
  return loading ? <PageLoader label="Loading finance desk…" /> : <Outlet />;
}

export default function FinanceDeskLayout() {
  const user = getStoredUser();
  const { data: campuses } = useCollection<Campus>('campuses');
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [month, setMonth] = useState('all');
  const [campusId, setCampusId] = useState(() => (user ? defaultCampusFilter(user) : 'all'));

  return (
    <FinanceDeskProvider year={year} month={month} campusId={campusId} setYear={setYear} setMonth={setMonth} setCampusId={setCampusId}>
      <div className="space-y-5 pb-8">
        <TranslatedPageHeader
          module="financeDesk"
          filters={
            <div className="filter-bar">
              {(!user || canPickCampus(user)) && (
                <div className="flex items-center gap-2 px-1">
                  <Building className="h-4 w-4 shrink-0 text-slate-400" />
                  <SearchableSelect
                    variant="inline"
                    value={campusId}
                    onChange={setCampusId}
                    placeholder="All campuses"
                    searchPlaceholder="Search campuses…"
                    options={[
                      { value: 'all', label: 'All campuses' },
                      ...(user ? campusesForUser(user, campuses) : campuses).map((campus) => ({ value: campus.id, label: campus.campusName })),
                    ]}
                  />
                </div>
              )}
              <SearchableSelect
                variant="inline"
                value={year}
                onChange={setYear}
                searchPlaceholder="Search year…"
                options={[thisYear - 2, thisYear - 1, thisYear, thisYear + 1].map((item) => ({ value: String(item), label: String(item) }))}
              />
              <SearchableSelect
                variant="inline"
                value={month}
                onChange={setMonth}
                searchPlaceholder="Search month…"
                options={[{ value: 'all', label: 'Full year' }, ...FINANCE_MONTHS.map((name, index) => ({ value: String(index + 1), label: name }))]}
              />
            </div>
          }
        />

        <nav className="segmented">
          {screens.map((screen) => (
            <NavLink
              key={screen.to}
              to={screen.to}
              end={screen.end}
              className={({ isActive }) => `segmented-item ${isActive ? 'segmented-item-active' : ''}`}
            >
              {screen.label}
            </NavLink>
          ))}
        </nav>

        <FinanceBody />
      </div>
    </FinanceDeskProvider>
  );
}
