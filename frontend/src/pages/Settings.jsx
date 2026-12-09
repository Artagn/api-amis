import { useState, useEffect } from 'react';
import { Settings as SettingsIcon, Save, Key, RefreshCw, CheckCircle, AlertTriangle } from 'lucide-react';

import { apiFetch } from '../api';

function Settings({ onConfigSaved }) {
  const [appId, setAppId] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [orgCompanyCode, setOrgCompanyCode] = useState('');
  const [env, setEnv] = useState('test');
  
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  
  // Alert states
  const [alertMsg, setAlertMsg] = useState({ type: '', text: '' });


  // Load the saved configuration on mount (`loading` starts as true)
  useEffect(() => {
    let active = true;
    apiFetch('/config')
      .then((response) => response.json())
      .then((resData) => {
        if (!active || !resData.success || !resData.data) return;
        setAppId(resData.data.app_id || '');
        setAccessCode(resData.data.access_code || '');
        setOrgCompanyCode(resData.data.org_company_code || '');
        setEnv(resData.data.env || 'test');
      })
      .catch((err) => {
        console.error(err);
        if (active) setAlertMsg({ type: 'error', text: 'Không thể tải cấu hình kết nối từ server backend.' });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setAlertMsg({ type: '', text: '' });

    const payload = {
      app_id: appId,
      access_code: accessCode,
      org_company_code: orgCompanyCode,
      env
    };

    try {
      const response = await apiFetch(`/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const resData = await response.json();
      
      if (resData.success) {
        setAlertMsg({ type: 'success', text: 'Đã lưu cấu hình thành công!' });
        if (onConfigSaved) onConfigSaved();
      } else {
        setAlertMsg({ type: 'error', text: resData.error || 'Có lỗi xảy ra khi lưu cấu hình.' });
      }
    } catch (err) {
      console.error(err);
      setAlertMsg({ type: 'error', text: 'Không thể kết nối đến server backend.' });
    } finally {
      setSaving(false);
    }
  };

  // Tests the values currently in the form; nothing is saved until "Lưu cấu hình".
  const handleTestConnection = async () => {
    if (!accessCode || !orgCompanyCode) {
      setAlertMsg({ type: 'error', text: 'Nhập mã kết nối và mã công ty trước khi kiểm tra.' });
      return;
    }
    setTesting(true);
    setAlertMsg({ type: '', text: '' });
    
    try {
      const response = await apiFetch(`/config/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: appId, access_code: accessCode, org_company_code: orgCompanyCode, env })
      });
      const resData = await response.json();
      
      if (resData.success) {
        setAlertMsg({ type: 'success', text: resData.message || 'Kết nối thành công.' });
      } else {
        setAlertMsg({ 
          type: 'error', 
          text: `Kết nối thất bại: ${resData.error || 'Sai thông tin cấu hình hoặc lỗi máy chủ MISA.'}` 
        });
      }
    } catch (err) {
      console.error(err);
      setAlertMsg({ type: 'error', text: 'Lỗi kết nối mạng đến backend.' });
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
        <div className="loader"></div>
      </div>
    );
  }

  return (
    <div className="settings-container">
      {/* Title */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '32px' }}>
        <div className="stat-icon-wrapper" style={{ color: '#818cf8', background: 'rgba(99,102,241,0.1)' }}>
          <SettingsIcon size={24} />
        </div>
        <div>
          <h1 style={{ fontSize: '28px' }}>Cấu Hình Tích Hợp API MISA AMIS</h1>
          <p style={{ color: '#94a3b8', fontSize: '14px' }}>Thiết lập thông tin xác thực để đồng bộ dữ liệu với MISA AMIS Kế toán.</p>
        </div>
      </div>

      {alertMsg.text && (
        <div 
          className="glass-panel animate-fade-in" 
          style={{ 
            padding: '16px 24px', 
            background: alertMsg.type === 'success' ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)', 
            borderColor: alertMsg.type === 'success' ? 'rgba(16, 185, 129, 0.25)' : 'rgba(239, 68, 68, 0.25)', 
            color: alertMsg.type === 'success' ? '#10b981' : '#f87171', 
            marginBottom: '24px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          {alertMsg.type === 'success' ? <CheckCircle size={20} /> : <AlertTriangle size={20} />}
          <span style={{ fontSize: '14px', fontWeight: 500 }}>{alertMsg.text}</span>
        </div>
      )}

      <div className="grid-cols-2" style={{ alignItems: 'flex-start' }}>
        {/* Config Form */}
        <div className="glass-panel" style={{ padding: '32px' }}>
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <h3 style={{ fontSize: '18px', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '12px' }}>Tham số kết nối</h3>

            <div className="form-group">
              <label className="form-label">Môi trường kết nối</label>
              <select 
                className="form-control form-select" 
                value={env} 
                onChange={(e) => setEnv(e.target.value)}
                required
              >
                <option value="test">Môi trường thử nghiệm (https://testactapp.misa.vn)</option>
                <option value="prod">Môi trường chính thức (https://actapp.misa.vn)</option>
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Mã ứng dụng (app_id)</label>
              <input 
                type="text" 
                className="form-control" 
                placeholder="Nhập App ID được MISA cung cấp..."
                value={appId} 
                onChange={(e) => setAppId(e.target.value)}
                required 
              />
            </div>

            <div className="form-group">
              <label className="form-label">Mã kết nối (access_code)</label>
              <div style={{ position: 'relative' }}>
                <Key size={16} style={{ position: 'absolute', left: '16px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
                <input 
                  type="password" 
                  className="form-control" 
                  placeholder="Nhập Access Code..."
                  value={accessCode} 
                  onChange={(e) => setAccessCode(e.target.value)}
                  style={{ paddingLeft: '48px' }}
                  required 
                />
              </div>
              <span style={{ fontSize: '11px', color: '#64748b' }}>
                Lấy mã này tại phân hệ: Thiết lập → Kết nối ứng dụng → API kết nối trên AMIS Kế toán.
              </span>
            </div>

            <div className="form-group">
              <label className="form-label">Mã domain dữ liệu công ty (org_company_code)</label>
              <input 
                type="text" 
                className="form-control" 
                placeholder="Nhập tên miền dữ liệu của công ty..."
                value={orgCompanyCode} 
                onChange={(e) => setOrgCompanyCode(e.target.value)}
                required 
              />
              <span style={{ fontSize: '11px', color: '#64748b' }}>
                Thường là tên viết tắt doanh nghiệp viết liền, không dấu (ví dụ: congtydemoketnoiact).
              </span>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', gap: '16px', marginTop: '12px' }}>
              <button 
                type="submit" 
                className="btn btn-primary" 
                disabled={saving}
                style={{ flex: 1, display: 'flex', gap: '8px' }}
              >
                {saving ? (
                  <div className="loader" style={{ width: '18px', height: '18px' }}></div>
                ) : (
                  <>
                    <Save size={18} />
                    Lưu cấu hình
                  </>
                )}
              </button>

              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={handleTestConnection}
                disabled={testing || saving}
                style={{ display: 'flex', gap: '8px', color: '#818cf8', borderColor: 'rgba(99,102,241,0.2)' }}
              >
                {testing ? (
                  <div className="loader" style={{ width: '18px', height: '18px', borderWidth: '2px' }}></div>
                ) : (
                  <>
                    <RefreshCw size={18} />
                    Kiểm tra kết nối
                  </>
                )}
              </button>
            </div>
          </form>
        </div>

        {/* Info Box / Guide */}
        <div className="glass-panel" style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <h3 style={{ fontSize: '18px', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '12px' }}>Hướng dẫn tích hợp</h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '14px', lineHeight: 1.6, color: '#94a3b8' }}>
            <p>Để tích hợp hệ thống CRM Mini với AMIS Kế toán, vui lòng làm theo các bước sau:</p>
            
            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <span style={{ background: 'rgba(99,102,241,0.1)', color: '#818cf8', borderRadius: '50%', width: '24px', height: '24px', display: 'inline-flex', alignItems: 'center', justifySelf: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 'bold', fontSize: '12px' }}>1</span>
              <p>Liên hệ MISA để đăng ký ứng dụng và nhận <strong>Mã ứng dụng (app_id)</strong> của riêng doanh nghiệp bạn.</p>
            </div>

            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <span style={{ background: 'rgba(99,102,241,0.1)', color: '#818cf8', borderRadius: '50%', width: '24px', height: '24px', display: 'inline-flex', alignItems: 'center', justifySelf: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 'bold', fontSize: '12px' }}>2</span>
              <p>Đăng nhập vào AMIS Kế toán với vai trò Admin. Vào mục <strong>Thiết lập</strong> → <strong>Kết nối ứng dụng</strong> → <strong>API kết nối</strong> để kích hoạt kết nối và lấy <strong>Mã kết nối (access_code)</strong>.</p>
            </div>

            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <span style={{ background: 'rgba(99,102,241,0.1)', color: '#818cf8', borderRadius: '50%', width: '24px', height: '24px', display: 'inline-flex', alignItems: 'center', justifySelf: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 'bold', fontSize: '12px' }}>3</span>
              <p>Điền các tham số trên và <strong>Mã domain công ty</strong> vào bảng cấu hình bên cạnh rồi bấm <strong>Kiểm tra kết nối</strong>. Hệ thống thử ngay với thông tin đang nhập, <strong>chưa lưu</strong> gì.</p>
            </div>

            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <span style={{ background: 'rgba(99,102,241,0.1)', color: '#818cf8', borderRadius: '50%', width: '24px', height: '24px', display: 'inline-flex', alignItems: 'center', justifySelf: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 'bold', fontSize: '12px' }}>4</span>
              <p>Kết nối thành công thì bấm <strong>Lưu cấu hình</strong> để áp dụng. Nếu thất bại, cấu hình đang dùng vẫn giữ nguyên; sửa lại thông tin rồi kiểm tra lần nữa.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Settings;
