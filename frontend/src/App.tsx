import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Layout } from './components/Layout';
import { LoginModal } from './components/LoginModal';
import { DashboardView } from './components/DashboardView';
import { User } from './types';

// Lazy-loaded on-demand for maximum initial loading speed & instant page transitions
const OrdersView = lazy(() => import('./components/OrdersView').then((m) => ({ default: m.OrdersView })));
const CustomersView = lazy(() => import('./components/CustomersView').then((m) => ({ default: m.CustomersView })));
const ExpensesView = lazy(() => import('./components/ExpensesView').then((m) => ({ default: m.ExpensesView })));
const WorkshopsView = lazy(() => import('./components/WorkshopsView').then((m) => ({ default: m.WorkshopsView })));
const InventoryView = lazy(() => import('./components/InventoryView').then((m) => ({ default: m.InventoryView })));
const PrintersView = lazy(() => import('./components/PrintersView').then((m) => ({ default: m.PrintersView })));
const GSTView = lazy(() => import('./components/GSTView').then((m) => ({ default: m.GSTView })));
const FinanceView = lazy(() => import('./components/FinanceView').then((m) => ({ default: m.FinanceView })));
const ReportsView = lazy(() => import('./components/ReportsView').then((m) => ({ default: m.ReportsView })));
const UserManagementView = lazy(() => import('./components/UserManagementView').then((m) => ({ default: m.UserManagementView })));
const AuditLogsView = lazy(() => import('./components/AuditLogsView').then((m) => ({ default: m.AuditLogsView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
const CreateOrderModal = lazy(() => import('./components/CreateOrderModal').then((m) => ({ default: m.CreateOrderModal })));

const ViewFallback = () => (
  <div className="flex items-center justify-center p-12 text-slate-400">
    <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
  </div>
);

export function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<string>('dashboard');

  // Global Modals
  const [createOrderModalOpen, setCreateOrderModalOpen] = useState(false);
  const [quickExpenseModalOpen, setQuickExpenseModalOpen] = useState(false);
  const [openCustomerModal, setOpenCustomerModal] = useState(false);

  const handleNavigateToCustomerRegistry = () => {
    setActiveTab('customers');
  };

  useEffect(() => {
    const savedUser = localStorage.getItem('veoma_user');
    const savedToken = localStorage.getItem('veoma_token');
    if (savedUser && savedToken) {
      try {
        setCurrentUser(JSON.parse(savedUser));
      } catch {
        localStorage.removeItem('veoma_user');
        localStorage.removeItem('veoma_token');
      }
    }

    const handleAuthChange = () => {
      setCurrentUser(null);
    };

    window.addEventListener('veoma_auth_change', handleAuthChange);
    return () => window.removeEventListener('veoma_auth_change', handleAuthChange);
  }, []);

  const handleLoginSuccess = (user: User) => {
    setCurrentUser(user);
    setActiveTab('dashboard');
  };

  const handleLogout = () => {
    localStorage.removeItem('veoma_token');
    localStorage.removeItem('veoma_user');
    setCurrentUser(null);
  };

  if (!currentUser) {
    return <LoginModal onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <>
      <Layout
        user={currentUser}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onLogout={handleLogout}
        onOpenNewOrder={() => setCreateOrderModalOpen(true)}
        onOpenQuickExpense={() => setQuickExpenseModalOpen(true)}
        onNavigateToCustomerRegistry={handleNavigateToCustomerRegistry}
      >
        <Suspense fallback={<ViewFallback />}>
          {activeTab === 'dashboard' && <DashboardView />}
          {activeTab === 'orders' && (
            <OrdersView
              currentUser={currentUser}
              onOpenCreateOrder={() => setCreateOrderModalOpen(true)}
              onNavigateToCustomerRegistry={handleNavigateToCustomerRegistry}
            />
          )}
          {activeTab === 'customers' && (
            <CustomersView
              initialOpenRegister={openCustomerModal}
              onRegisterClosed={() => setOpenCustomerModal(false)}
              onNavigateToOrders={() => setActiveTab('orders')}
            />
          )}
          {activeTab === 'expenses' && (
            <ExpensesView
              currentUser={currentUser}
              isQuickModalOpen={quickExpenseModalOpen}
              onCloseQuickModal={() => setQuickExpenseModalOpen(false)}
            />
          )}
          {activeTab === 'workshops' && <WorkshopsView />}
          {activeTab === 'inventory' && <InventoryView currentUser={currentUser} />}
          {activeTab === 'printers' && <PrintersView currentUser={currentUser} />}
          {activeTab === 'gst' && <GSTView />}
          {activeTab === 'finance' && <FinanceView currentUser={currentUser} />}
          {activeTab === 'reports' && <ReportsView />}
          {activeTab === 'users' && <UserManagementView />}
          {activeTab === 'audit' && <AuditLogsView />}
          {activeTab === 'settings' && <SettingsView />}
        </Suspense>
      </Layout>

      {/* Global Order Creation Modal */}
      <Suspense fallback={null}>
        {createOrderModalOpen && (
          <CreateOrderModal
            isOpen={createOrderModalOpen}
            onClose={() => setCreateOrderModalOpen(false)}
            onOrderCreated={() => {
              setActiveTab('orders');
            }}
          />
        )}
      </Suspense>

      {/* Global Quick Expense Modal if not on expenses tab */}
      {activeTab !== 'expenses' && quickExpenseModalOpen && (
        <Suspense fallback={null}>
          <ExpensesView
            currentUser={currentUser}
            isQuickModalOpen={quickExpenseModalOpen}
            onCloseQuickModal={() => setQuickExpenseModalOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}

export default App;
