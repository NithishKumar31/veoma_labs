import React, { useState, useEffect } from 'react';
import { ShieldAlert, RefreshCw } from 'lucide-react';
import { Layout } from './components/Layout';
import { LoginModal } from './components/LoginModal';
import { DashboardView } from './components/DashboardView';
import { OrdersView } from './components/OrdersView';
import { CustomersView } from './components/CustomersView';
import { ExpensesView } from './components/ExpensesView';
import { WorkshopsView } from './components/WorkshopsView';
import { InventoryView } from './components/InventoryView';
import { PrintersView } from './components/PrintersView';
import { GSTView } from './components/GSTView';
import { FinanceView } from './components/FinanceView';
import { ReportsView } from './components/ReportsView';
import { UserManagementView } from './components/UserManagementView';
import { AuditLogsView } from './components/AuditLogsView';
import { SettingsView } from './components/SettingsView';
import { CreateOrderModal } from './components/CreateOrderModal';
import { apiClient } from './services/api';
import { User } from './types';

function hasTabAccess(user: User, tab: string): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  const perms = user.permissions || {};
  switch (tab) {
    case 'dashboard':
    case 'orders':
    case 'customers':
    case 'expenses':
    case 'inventory':
    case 'printers':
      return true;
    case 'workshops':
      return Boolean(perms.can_manage_workshops);
    case 'gst':
      return Boolean(perms.can_view_gst);
    case 'finance':
      return Boolean(perms.can_view_salaries);
    case 'reports':
      return Boolean(perms.can_view_profits);
    case 'users':
    case 'audit':
    case 'settings':
      return false;
    default:
      return false;
  }
}

export function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeTab, setActiveTab] = useState<string>('dashboard');

  // Global Modals
  const [createOrderModalOpen, setCreateOrderModalOpen] = useState(false);
  const [quickExpenseModalOpen, setQuickExpenseModalOpen] = useState(false);
  const [openCustomerModal, setOpenCustomerModal] = useState(false);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);

  const handleNavigateToCustomerRegistry = () => {
    setActiveTab('customers');
  };

  useEffect(() => {
    let active = true;
    const verifySession = async () => {
      const savedUser = localStorage.getItem('veoma_user');
      const savedToken = localStorage.getItem('veoma_token');
      if (!savedUser || !savedToken) {
        if (active) setAuthChecking(false);
        return;
      }
      try {
        const verifiedUser = await apiClient.getCurrentUser();
        if (verifiedUser && verifiedUser.is_active !== false && verifiedUser.email) {
          localStorage.setItem('veoma_user', JSON.stringify(verifiedUser));
          if (active) setCurrentUser(verifiedUser);
        } else {
          throw new Error('Unauthorized session');
        }
      } catch {
        localStorage.removeItem('veoma_user');
        localStorage.removeItem('veoma_token');
        if (active) setCurrentUser(null);
      } finally {
        if (active) setAuthChecking(false);
      }
    };

    verifySession();

    const handleAuthChange = () => {
      setCurrentUser(null);
    };

    window.addEventListener('veoma_auth_change', handleAuthChange);
    return () => {
      active = false;
      window.removeEventListener('veoma_auth_change', handleAuthChange);
    };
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

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4 text-white">
        <div className="text-center space-y-3">
          <RefreshCw className="w-8 h-8 animate-spin text-cyan-400 mx-auto" />
          <p className="text-xs font-medium text-slate-300 tracking-wide">Verifying authorized session...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginModal onLoginSuccess={handleLoginSuccess} />;
  }

  const renderRestrictedView = () => (
    <div className="bg-white rounded-2xl border border-rose-200 p-10 text-center max-w-md mx-auto my-10 shadow-xs space-y-3">
      <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
      <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
      <p className="text-xs text-slate-500">
        Your account ({currentUser.email}) does not have permission to view this section. Contact the Super Admin if you need access.
      </p>
      <button
        type="button"
        onClick={() => setActiveTab('dashboard')}
        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold cursor-pointer"
      >
        Return to Dashboard
      </button>
    </div>
  );

  const authorized = hasTabAccess(currentUser, activeTab);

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
        {!authorized ? (
          renderRestrictedView()
        ) : (
          <>
            {activeTab === 'dashboard' && <DashboardView />}
            {activeTab === 'orders' && (
              <OrdersView
                currentUser={currentUser}
                refreshKey={ordersRefreshKey}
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
          </>
        )}
      </Layout>

      {/* Global Order Creation Modal */}
      <CreateOrderModal
        isOpen={createOrderModalOpen}
        onClose={() => setCreateOrderModalOpen(false)}
        onOrderCreated={() => {
          setOrdersRefreshKey((k) => k + 1);
          setActiveTab('orders');
        }}
      />

      {/* Global Quick Expense Modal if not on expenses tab */}
      {activeTab !== 'expenses' && (
        <ExpensesView
          currentUser={currentUser}
          isQuickModalOpen={quickExpenseModalOpen}
          onCloseQuickModal={() => setQuickExpenseModalOpen(false)}
        />
      )}
    </>
  );
}

export default App;
