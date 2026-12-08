import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { User } from './types';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import CampusManagement from './pages/CampusManagement';
import ClassManagement from './pages/ClassManagement';
import StudentManagement from './pages/StudentManagement';
import FeeManagement from './pages/FeeManagement';
import FeeSettings from './pages/FeeSettings';
import QuickPaySetup from './pages/QuickPaySetup';
import AttendancePage from './pages/Attendance';
import Expenses from './pages/Expenses';
import Reports from './pages/Reports';
import FinanceDeskLayout from './pages/finance/FinanceDeskLayout';
import FinanceOverview from './pages/finance/FinanceOverview';
import FinanceCampusSheet from './pages/finance/FinanceCampusSheet';
import FinanceCashSheet from './pages/finance/FinanceCashSheet';
import FinanceLedgers from './pages/finance/FinanceLedgers';
import FinanceAging from './pages/finance/FinanceAging';
import UserManagement from './pages/UserManagement';
import RoleManagement from './pages/RoleManagement';
import StaffManagement from './pages/StaffManagement';
import StudentPortal from './pages/StudentPortal';
import Exams from './pages/Exams';
import MarksEntry from './pages/MarksEntry';
import InventoryManagement from './pages/InventoryManagement';
import BookstoreLayout from './pages/bookstore/BookstoreLayout';
import BookstoreDashboard from './pages/bookstore/BookstoreDashboard';
import BookCatalog from './pages/bookstore/BookCatalog';
import BookPacks from './pages/bookstore/BookPacks';
import BookStock from './pages/bookstore/BookStock';
import BookTransfers from './pages/bookstore/BookTransfers';
import BookSales from './pages/bookstore/BookSales';
import BookReturns from './pages/bookstore/BookReturns';
import SaleReceipt from './pages/bookstore/SaleReceipt';
import BookstoreReports from './pages/bookstore/BookstoreReports';
import CourseProjection from './pages/bookstore/CourseProjection';
import CourseOrders from './pages/bookstore/CourseOrders';
import WarehouseDispatchPage from './pages/bookstore/WarehouseDispatchPage';
import CampusReceivingPage from './pages/bookstore/CampusReceivingPage';
import CourseInventory from './pages/bookstore/CourseInventory';
import CourseVouchers from './pages/bookstore/CourseVouchers';
import CourseAdjustments from './pages/bookstore/CourseAdjustments';
import AdmissionManagement from './pages/AdmissionManagement';
import Documents from './pages/Documents';
import ExamAttendance from './pages/ExamAttendance';
import PublicAdmissionApply from './pages/PublicAdmissionApply';
import PublicAdmissionTrack from './pages/PublicAdmissionTrack';
import Chat from './pages/Chat';
import NoAccessPage from './pages/NoAccessPage';
import Layout from './components/Layout';
import { ConfirmProvider } from './context/ConfirmContext';
import { PermissionProvider } from './context/PermissionContext';
import { I18nProvider, useI18n } from './context/I18nContext';
import { verifySession } from './services/dataService';
import { hasPermission, firstAccessiblePath } from './config/permissions';

function canAccess(user: User | null, module: string, action: 'view' | 'create' | 'update' | 'delete' = 'view') {
  return hasPermission(user?.permissions, module, action, user?.role);
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const storedUser = localStorage.getItem('user');
      const token = localStorage.getItem('token');

      if (!storedUser || !token) {
        if (!cancelled) setLoading(false);
        return;
      }

      try {
        const verifiedUser = await verifySession();
        if (!cancelled) {
          setUser(verifiedUser);
          if (verifiedUser) {
            localStorage.setItem('user', JSON.stringify(verifiedUser));
          }
        }
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const isStudentPortal = user?.role === 'Student';
  const homePath = user ? firstAccessiblePath(user.permissions, user.role) : null;

  return (
    <I18nProvider>
      <AppShell user={user} loading={loading} homePath={homePath} isStudentPortal={isStudentPortal} />
    </I18nProvider>
  );
}

function AppShell({
  user,
  loading,
  homePath,
  isStudentPortal,
}: {
  user: User | null;
  loading: boolean;
  homePath: string | null;
  isStudentPortal: boolean;
}) {
  const { t, isRtl } = useI18n();

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-slate-50 dark:bg-slate-950 gap-4">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" />
        <p className="text-sm font-medium text-slate-500">{t('app.loading')}</p>
      </div>
    );
  }

  return (
    <PermissionProvider permissions={user?.permissions} role={user?.role}>
      <ConfirmProvider>
        <Router>
          <Toaster position={isRtl ? 'top-left' : 'top-right'} richColors closeButton />
          <Routes>
            <Route path="/login" element={!user ? <Login /> : <Navigate to="/" />} />
            <Route path="/apply" element={<PublicAdmissionApply />} />
            <Route path="/track" element={<PublicAdmissionTrack />} />

            <Route path="/" element={user ? <Layout user={user} /> : <Navigate to="/login" />}>
              <Route
                index
                element={
                  !homePath
                    ? <NoAccessPage user={user!} />
                    : homePath !== '/'
                      ? <Navigate to={homePath} replace />
                      : isStudentPortal
                        ? <StudentPortal user={user!} />
                        : <Dashboard user={user!} />
                }
              />

              {canAccess(user, 'users') && <Route path="users" element={<UserManagement />} />}
              {canAccess(user, 'roles') && <Route path="roles" element={<RoleManagement />} />}
              {canAccess(user, 'inventory') && <Route path="inventory" element={<InventoryManagement />} />}
              {canAccess(user, 'bookstore') && (
                <Route path="bookstore" element={<BookstoreLayout />}>
                  <Route index element={<Navigate to="class-stock" replace />} />
                  <Route path="overview" element={<BookstoreDashboard />} />
                  <Route path="projection" element={<CourseProjection />} />
                  <Route path="orders" element={<CourseOrders />} />
                  <Route path="dispatch" element={<WarehouseDispatchPage />} />
                  <Route path="receiving" element={<CampusReceivingPage />} />
                  <Route path="class-stock" element={<CourseInventory />} />
                  <Route path="catalog" element={<BookCatalog />} />
                  <Route path="packs" element={<BookPacks />} />
                  <Route path="stock" element={<BookStock />} />
                  <Route path="transfers" element={<BookTransfers />} />
                  <Route path="vouchers" element={<CourseVouchers />} />
                  <Route path="sales" element={<BookSales />} />
                  <Route path="adjustments" element={<CourseAdjustments />} />
                  <Route path="returns" element={<BookReturns />} />
                  <Route path="receipt/:saleId" element={<SaleReceipt />} />
                  <Route path="reports" element={<BookstoreReports />} />
                </Route>
              )}
              {canAccess(user, 'bookstore') && <Route path="books" element={<Navigate to="/bookstore/catalog" replace />} />}
              {canAccess(user, 'campuses') && <Route path="campuses" element={<CampusManagement />} />}
              {canAccess(user, 'fee-settings') && <Route path="fee-settings" element={<FeeSettings />} />}
              {canAccess(user, 'classes') && <Route path="classes" element={<ClassManagement />} />}
              {canAccess(user, 'students') && <Route path="students" element={<StudentManagement />} />}
              {canAccess(user, 'admissions') && <Route path="admissions" element={<AdmissionManagement />} />}
              {canAccess(user, 'documents') && <Route path="documents" element={<Documents />} />}
              {canAccess(user, 'staff') && <Route path="staff" element={<StaffManagement />} />}
              {canAccess(user, 'exams') && <Route path="exams" element={<Exams />} />}
              {canAccess(user, 'exams') && <Route path="marks-entry" element={<MarksEntry />} />}
              {canAccess(user, 'exam-attendance') && <Route path="exam-attendance" element={<ExamAttendance />} />}
              {canAccess(user, 'fees') && <Route path="fees" element={<FeeManagement />} />}
              {canAccess(user, 'expenses') && <Route path="expenses" element={<Expenses />} />}
              {canAccess(user, 'reports') && <Route path="reports" element={<Reports />} />}
              {canAccess(user, 'finance-desk') && (
                <Route path="finance-desk" element={<FinanceDeskLayout />}>
                  <Route index element={<FinanceOverview />} />
                  <Route path="campuses" element={<FinanceCampusSheet />} />
                  <Route path="cash" element={<FinanceCashSheet />} />
                  <Route path="aging" element={<FinanceAging />} />
                  <Route path="ledgers" element={<FinanceLedgers />} />
                </Route>
              )}
              {canAccess(user, 'quickpay') && <Route path="quickpay" element={<QuickPaySetup />} />}
              {canAccess(user, 'attendance') && <Route path="attendance" element={<AttendancePage />} />}
              {canAccess(user, 'chat') && <Route path="chat" element={<Chat />} />}
            </Route>

            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </Router>
      </ConfirmProvider>
    </PermissionProvider>
  );
}
