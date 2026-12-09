// Shared client for the CRM backend. Adds the X-API-Key header to every request.
// The key is entered once by the user and kept in this browser's localStorage;
// it is never bundled into the frontend build.

export const BACKEND_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const STORAGE_KEY = 'crm_api_key';
export const AUTH_REQUIRED_EVENT = 'crm-auth-required';

export function getApiKey() {
  try {
    return localStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setApiKey(key) {
  try {
    if (key) localStorage.setItem(STORAGE_KEY, key);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage unavailable (private mode): key only lives for this page load
  }
}

/**
 * fetch() wrapper: `path` is relative to BACKEND_URL (e.g. '/orders').
 * On 401 it notifies the app so it can ask for the API key again.
 */
export async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const key = getApiKey();
  if (key) headers['X-API-Key'] = key;

  const response = await fetch(`${BACKEND_URL}${path}`, { ...options, headers });
  if (response.status === 401) {
    window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT));
  }
  return response;
}
