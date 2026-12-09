import React, { useState, useEffect } from 'react';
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

function canAccessTab(user: User, tab: string): boolean {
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
  const [verifyingAuth, setVerifyingAuth] = useState(true);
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
    const verifyExistingSession = async () => {
      const savedUser = localStorage.getItem('veoma_user');
      const savedToken = localStorage.getItem('veoma_token');
      if (!savedUser || !savedToken) {
        if (active) {
          setCurrentUser(null);
          setVerifyingAuth(false);
        }
        return;
      }

      try {
        const verifiedUser = await apiClient.getCurrentUser();
        if (verifiedUser && verifiedUser.is_active !== false) {
          localStorage.setItem('veoma_user', JSON.stringify(verifiedUser));
          if (active) setCurrentUser(verifiedUser);
        } else {
          localStorage.removeItem('veoma_user');
          localStorage.removeItem('veoma_token');
          if (active) setCurrentUser(null);
        }
      } catch {
        localStorage.removeItem('veoma_user');
        localStorage.removeItem('veoma_token');
        if (active) setCurrentUser(null);
      } finally {
        if (active) setVerifyingAuth(false);
      }
    };

    verifyExistingSession();

    const handleAuthChange = () => {
      localStorage.removeItem('veoma_token');
      localStorage.removeItem('veoma_user');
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

  const handleSelectTab = (tab: string) => {
    if (currentUser && canAccessTab(currentUser, tab)) {
      setActiveTab(tab);
    } else {
      setActiveTab('dashboard');
    }
  };

  if (verifyingAuth) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center text-white text-sm">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-slate-300 text-xs tracking-wide uppercase">Verifying session...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginModal onLoginSuccess={handleLoginSuccess} />;
  }

  const resolvedTab = canAccessTab(currentUser, activeTab) ? activeTab : 'dashboard';

  return (
    <>
      <Layout
        user={currentUser}
        activeTab={resolvedTab}
        setActiveTab={handleSelectTab}
        onLogout={handleLogout}
        onOpenNewOrder={() => setCreateOrderModalOpen(true)}
        onOpenQuickExpense={() => setQuickExpenseModalOpen(true)}
        onNavigateToCustomerRegistry={handleNavigateToCustomerRegistry}
      >
        {resolvedTab === 'dashboard' && <DashboardView />}
        {resolvedTab === 'orders' && (
          <OrdersView
            currentUser={currentUser}
            refreshKey={ordersRefreshKey}
            onOpenCreateOrder={() => setCreateOrderModalOpen(true)}
            onNavigateToCustomerRegistry={handleNavigateToCustomerRegistry}
          />
        )}
        {resolvedTab === 'customers' && (
          <CustomersView
            initialOpenRegister={openCustomerModal}
            onRegisterClosed={() => setOpenCustomerModal(false)}
            onNavigateToOrders={() => handleSelectTab('orders')}
          />
        )}
        {resolvedTab === 'expenses' && (
          <ExpensesView
            currentUser={currentUser}
            isQuickModalOpen={quickExpenseModalOpen}
            onCloseQuickModal={() => setQuickExpenseModalOpen(false)}
          />
        )}
        {resolvedTab === 'workshops' && <WorkshopsView />}
        {resolvedTab === 'inventory' && <InventoryView currentUser={currentUser} />}
        {resolvedTab === 'printers' && <PrintersView currentUser={currentUser} />}
        {resolvedTab === 'gst' && <GSTView />}
        {resolvedTab === 'finance' && <FinanceView currentUser={currentUser} />}
        {resolvedTab === 'reports' && <ReportsView />}
        {resolvedTab === 'users' && <UserManagementView />}
        {resolvedTab === 'audit' && <AuditLogsView />}
        {resolvedTab === 'settings' && <SettingsView />}
      </Layout>

      {/* Global Order Creation Modal */}
      <CreateOrderModal
        isOpen={createOrderModalOpen}
        onClose={() => setCreateOrderModalOpen(false)}
        onOrderCreated={() => {
          setOrdersRefreshKey((k) => k + 1);
          handleSelectTab('orders');
        }}
      />

      {/* Global Quick Expense Modal if not on expenses tab */}
      {resolvedTab !== 'expenses' && (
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
