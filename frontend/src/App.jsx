import React, { useState, useEffect } from 'react';
import { LayoutDashboard, FilePlus, ClipboardList, Settings as SettingsIcon, AlertTriangle, CheckCircle } from 'lucide-react';

import Dashboard from './pages/Dashboard';
import CreateOrder from './pages/CreateOrder';
import Orders from './pages/Orders';
import Settings from './pages/Settings';

const BACKEND_URL = 'http://localhost:5000/api';

function App() {
  const [currentPage, setCurrentPage] = useState('dashboard');
  const [connectionConfigured, setConnectionConfigured] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);

  // Check if connection credentials are set on mount
  useEffect(() => {
    checkConnectionStatus();
  }, [currentPage]); // recheck when switching pages in case config updated

  const checkConnectionStatus = async () => {
    try {
      const response = await fetch(`${BACKEND_URL}/config`);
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

  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard':
        return <Dashboard setCurrentPage={setCurrentPage} />;
      case 'create-order':
        return <CreateOrder setCurrentPage={setCurrentPage} />;
      case 'orders':
        return <Orders />;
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
                onClick={() => setCurrentPage('orders')}
              >
                <ClipboardList size={18} />
                Đơn Hàng CRM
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
        {!loadingConfig && !connectionConfigured && currentPage !== 'settings' && (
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
