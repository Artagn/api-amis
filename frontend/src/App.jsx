import { useState, useEffect } from 'react';
import { LayoutDashboard, FilePlus, ClipboardList, Settings as SettingsIcon, AlertTriangle, Key, Wallet, BarChart3 } from 'lucide-react';

import Dashboard from './pages/Dashboard';
import CreateOrder from './pages/CreateOrder';
import Orders from './pages/Orders';
import Settings from './pages/Settings';
import Payments from './pages/Payments';
import Reports from './pages/Reports';
import { apiFetch, getApiKey, setApiKey, AUTH_REQUIRED_EVENT } from './api';

function ApiKeyScreen({ onSubmit, hadKey }) {
  const [value, setValue] = useState('');
  return (
    <div className="glass-panel animate-fade-in" style={{ maxWidth: 480, margin: '80px auto', padding: 32 }}>
      <h2 style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <Key size={22} /> Nhập API key
      </h2>
      <p style={{ color: '#94a3b8', fontSize: 14, marginBottom: 20 }}>
        {hadKey ? 'API key hiện tại không hợp lệ. ' : ''}
        Backend yêu cầu API key. Lấy giá trị <code>CRM_API_KEY</code> trong file <code>backend/.env</code>.
      </p>
      <form onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSubmit(value.trim()); }}>
        <input
          type="password"
          className="form-control"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="CRM_API_KEY"
          autoFocus
          style={{ width: '100%', marginBottom: 16 }}
        />
        <button type="submit" className="btn btn-primary" disabled={!value.trim()}>Lưu và tiếp tục</button>
      </form>
    </div>
  );
}

function App() {
  const [currentPage, setCurrentPage] = useState('dashboard');
  const [ordersFilter, setOrdersFilter] = useState('all');
  const [editingOrder, setEditingOrder] = useState(null);

  const openOrders = (filter = 'all') => {
    setOrdersFilter(filter);
    setCurrentPage('orders');
  };
  const startEditOrder = (order) => {
    setEditingOrder(order);
    setCurrentPage('edit-order');
  };
  const finishEditOrder = () => {
    setEditingOrder(null);
    openOrders('all');
  };
  const [connectionConfigured, setConnectionConfigured] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [needsApiKey, setNeedsApiKey] = useState(false);

  // Any 401 from the backend asks for the API key again
  useEffect(() => {
    const onAuthRequired = () => setNeedsApiKey(true);
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  }, []);


  const handleApiKeySubmit = (key) => {
    setApiKey(key);
    setNeedsApiKey(false);
    checkConnectionStatus();
  };

  const checkConnectionStatus = async () => {
    try {
      const response = await apiFetch('/config');
      if (response.status === 401) {
        setNeedsApiKey(true);
        return;
      }
      setNeedsApiKey(false);
      const resData = await response.json();
      if (resData.success && resData.data) {
        // We consider it configured if it has org_company_code and has_access_code is true
        setConnectionConfigured(
          !!resData.data.org_company_code && 
          resData.data.has_access_code === true
        );
      }
    } catch (err) {
      console.warn('Failed to contact backend config API:', err.message);
      setConnectionConfigured(false);
    } finally {
      setLoadingConfig(false);
    }
  };

  // Check if connection credentials are set on mount
  useEffect(() => {
    checkConnectionStatus();
  }, [currentPage]); // recheck when switching pages in case config updated

  const renderPage = () => {
    if (needsApiKey) {
      return <ApiKeyScreen onSubmit={handleApiKeySubmit} hadKey={!!getApiKey()} />;
    }
    switch (currentPage) {
      case 'dashboard':
        return <Dashboard setCurrentPage={setCurrentPage} onOpenOrders={openOrders} />;
      case 'create-order':
        return <CreateOrder setCurrentPage={setCurrentPage} />;
      case 'edit-order':
        return editingOrder
          ? <CreateOrder key={editingOrder.id} setCurrentPage={setCurrentPage} editingOrder={editingOrder} onDone={finishEditOrder} />
          : <Orders key="orders" onEditOrder={startEditOrder} />;
      case 'orders':
        return <Orders key={`orders-${ordersFilter}`} initialFilter={ordersFilter} onEditOrder={startEditOrder} />;
      case 'payments':
        return <Payments />;
      case 'reports':
        return <Reports />;
      case 'settings':
        return <Settings onConfigSaved={checkConnectionStatus} />;
      default:
        return <Dashboard setCurrentPage={setCurrentPage} />;
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar Navigation */}
      <aside className="sidebar">
        <div className="logo-area">
          <ClipboardList size={28} className="text-indigo-400" style={{ color: '#818cf8' }} />
          <span className="logo-text">AMIS CRM Mini</span>
        </div>
        
        <nav style={{ flex: 1 }}>
          <ul className="nav-links">
            <li>
              <a 
                className={`nav-item ${currentPage === 'dashboard' ? 'active' : ''}`}
                onClick={() => setCurrentPage('dashboard')}
              >
                <LayoutDashboard size={18} />
                Dashboard
              </a>
            </li>
            <li>
              <a 
                className={`nav-item ${currentPage === 'create-order' ? 'active' : ''}`}
                onClick={() => setCurrentPage('create-order')}
              >
                <FilePlus size={18} />
                Tạo Đơn Hàng
              </a>
            </li>
            <li>
              <a 
                className={`nav-item ${currentPage === 'orders' ? 'active' : ''}`}
                onClick={() => openOrders('all')}
              >
                <ClipboardList size={18} />
                Đơn Hàng CRM
              </a>
            </li>
            <li>
              <a 
                className={`nav-item ${currentPage === 'payments' ? 'active' : ''}`}
                onClick={() => setCurrentPage('payments')}
              >
                <Wallet size={18} />
                Thanh Toán
              </a>
            </li>
            <li>
              <a 
                className={`nav-item ${currentPage === 'reports' ? 'active' : ''}`}
                onClick={() => setCurrentPage('reports')}
              >
                <BarChart3 size={18} />
                Báo Cáo
              </a>
            </li>
            <li>
              <a 
                className={`nav-item ${currentPage === 'settings' ? 'active' : ''}`}
                onClick={() => setCurrentPage('settings')}
              >
                <SettingsIcon size={18} />
                Cài Đặt
              </a>
            </li>
          </ul>
        </nav>
        
        <div style={{ marginTop: 'auto', fontSize: '12px', color: '#64748b', textAlign: 'center' }}>
          MISA Integration v1.0.0
        </div>
      </aside>

      {/* Main Panel */}
      <main className="main-content">
        {/* Sticky Connection Health Alert */}
        {!needsApiKey && !loadingConfig && !connectionConfigured && currentPage !== 'settings' && (
          <div 
            className="glass-panel animate-fade-in" 
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              gap: '16px', 
              padding: '16px 24px', 
              marginBottom: '32px', 
              background: 'rgba(239, 68, 68, 0.08)', 
              borderColor: 'rgba(239, 68, 68, 0.25)' 
            }}
          >
            <AlertTriangle style={{ color: '#ef4444' }} size={24} />
            <div style={{ flex: 1 }}>
              <h4 style={{ color: '#ef4444', marginBottom: '2px', fontSize: '15px' }}>Chưa cấu hình API MISA AMIS</h4>
              <p style={{ color: '#94a3b8', fontSize: '13px' }}>
                Hệ thống chưa thiết lập thông tin kết nối với AMIS Kế toán. Vui lòng vào Cài Đặt để cập nhật.
              </p>
            </div>
            <button 
              className="btn btn-secondary btn-sm"
              onClick={() => setCurrentPage('settings')}
              style={{ color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.25)' }}
            >
              Cấu hình ngay
            </button>
          </div>
        )}

        {/* Dynamic Page Render */}
        <div className="animate-fade-in">
          {renderPage()}
        </div>
      </main>
    </div>
  );
}

export default App;
