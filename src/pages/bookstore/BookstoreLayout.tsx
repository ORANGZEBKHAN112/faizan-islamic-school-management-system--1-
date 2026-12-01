import { NavLink, Outlet } from 'react-router-dom';
import TranslatedPageHeader from '../../components/TranslatedPageHeader';

const tabs = [
  { to: '/bookstore/catalog', label: 'Books' },
  { to: '/bookstore/packs', label: 'Class sets' },
  { to: '/bookstore/projection', label: 'Demand' },
  { to: '/bookstore/receiving', label: 'Receiving' },
  { to: '/bookstore/transfers', label: 'Shuffling' },
  { to: '/bookstore/vouchers', label: 'Vouchers' },
  { to: '/bookstore/class-stock', label: 'Stock' },
  { to: '/bookstore/reports', label: 'Reports' },
];

export default function BookstoreLayout() {
  return (
    <div className="space-y-6">
      <TranslatedPageHeader module="bookstore" />
      <nav className="segmented">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) => `segmented-item ${isActive ? 'segmented-item-active' : ''}`}
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
