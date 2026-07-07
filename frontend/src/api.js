// Thin fetch wrapper. Uses relative /api paths so Vite's dev proxy (and a
// same-origin production deploy) forward requests to the backend.
const TOKEN_KEY = 'attendance_token';
const LOGIN_IP_KEY = 'attendance_login_ip';
const LOGIN_AT_KEY = 'attendance_login_at';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

// The public IP captured at login, matched against the office allowlist for
// check-in/out. Cleared on logout / auto-logout.
export function getLoginIp() {
  return localStorage.getItem(LOGIN_IP_KEY);
}
export function setLoginIp(ip) {
  if (ip) localStorage.setItem(LOGIN_IP_KEY, ip);
  else localStorage.removeItem(LOGIN_IP_KEY);
}

// Timestamp (ms) of when the employee logged in, so the 5-minute auto-logout
// survives a page refresh instead of restarting.
export function getLoginAt() {
  const v = localStorage.getItem(LOGIN_AT_KEY);
  return v ? Number(v) : null;
}
export function setLoginAt(ts) {
  if (ts) localStorage.setItem(LOGIN_AT_KEY, String(ts));
  else localStorage.removeItem(LOGIN_AT_KEY);
}

// Uploads multipart/form-data (e.g. a training video) with progress reporting.
// Uses XMLHttpRequest because fetch can't report upload progress. `onProgress`
// receives a 0–100 percentage.
export function apiUpload(path, formData, { onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${path}`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onload = () => {
      let data = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = { raw: xhr.responseText };
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const error = new Error((data && data.error) || `Upload failed (${xhr.status})`);
        error.status = xhr.status;
        error.data = data;
        reject(error);
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(formData);
  });
}

export async function api(path, { method = 'GET', body, auth = true, headers: extraHeaders } = {}) {
  const headers = { ...(extraHeaders || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!res.ok) {
    const message = (data && data.error) || `Request failed (${res.status})`;
    const error = new Error(message);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}
