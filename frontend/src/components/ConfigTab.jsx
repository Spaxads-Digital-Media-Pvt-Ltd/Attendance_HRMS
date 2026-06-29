import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
import { getPublicIp } from '../publicIp.js';

export default function ConfigTab() {
  // Lock state
  const [passwordSet, setPasswordSet] = useState(null); // null = loading
  const [unlocked, setUnlocked] = useState(false);
  const [settingsPw, setSettingsPw] = useState(''); // the password kept in memory once unlocked
  const [pwInput, setPwInput] = useState('');
  const [pwInput2, setPwInput2] = useState('');
  const [lockError, setLockError] = useState('');
  const [lockBusy, setLockBusy] = useState(false);

  // Settings fields (only meaningful once unlocked)
  const [apiKey, setApiKey] = useState('');
  const [apiKeySet, setApiKeySet] = useState(false);
  const [checkinUrl, setCheckinUrl] = useState('');
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [ipsText, setIpsText] = useState('');
  const [myIp, setMyIp] = useState(null);
  const [myIpLoading, setMyIpLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [beacon, setBeacon] = useState({ token: null, autoIp: null, updatedAt: null });
  const [beaconBusy, setBeaconBusy] = useState(false);

  const pwHeader = { 'x-settings-password': settingsPw };

  const beaconUrl = beacon.token
    ? `${window.location.origin}/beacon?token=${beacon.token}`
    : '';
  const beaconStale =
    beacon.token &&
    beacon.updatedAt &&
    Date.now() - new Date(beacon.updatedAt).getTime() > 2 * 60 * 60 * 1000;
  const beaconPostUrl = `${window.location.origin}/api/beacon/office-ip`;
  const beaconBody = beacon.token ? `{"token":"${beacon.token}"}` : '';
  const beaconGetUrl = beacon.token ? `${beaconPostUrl}?token=${beacon.token}` : '';

  const currentIps = ipsText.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const myIpInList = myIp && currentIps.includes(myIp);

  function copy(text, label) {
    navigator.clipboard?.writeText(text);
    setNotice(`${label} copied.`);
  }
  function addMyIp() {
    if (!myIp || myIpInList) return;
    setIpsText((prev) => (prev.trim() ? `${prev.trim()}\n${myIp}` : myIp));
  }

  // Load lock status on mount.
  const loadStatus = useCallback(async () => {
    try {
      const { config } = await api('/admin/config');
      setPasswordSet(config.settings_password_set);
    } catch (err) {
      setLockError(err.message);
    }
  }, []);
  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  // Detect admin's current public IP (only useful when unlocked).
  useEffect(() => {
    if (!unlocked) return;
    let cancelled = false;
    getPublicIp().then((ip) => {
      if (!cancelled) {
        setMyIp(ip);
        setMyIpLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [unlocked]);

  function applyConfig(config) {
    setApiKeySet(config.api_key_set);
    setCheckinUrl(config.checkin_url || '');
    setCheckoutUrl(config.checkout_url || '');
    setIpsText((config.allowed_ips || []).join('\n'));
    setBeacon({
      token: config.beacon_token || null,
      autoIp: config.auto_office_ip || null,
      updatedAt: config.auto_office_ip_updated_at || null,
    });
  }

  async function onUnlock(e) {
    e.preventDefault();
    setLockBusy(true);
    setLockError('');
    try {
      const { config } = await api('/admin/settings/unlock', {
        method: 'POST',
        body: { password: pwInput },
      });
      setSettingsPw(pwInput);
      applyConfig(config);
      setUnlocked(true);
      setPwInput('');
    } catch (err) {
      setLockError(err.message);
    } finally {
      setLockBusy(false);
    }
  }

  async function onSetPassword(e) {
    e.preventDefault();
    setLockBusy(true);
    setLockError('');
    if (pwInput.length < 6) {
      setLockBusy(false);
      setLockError('Password must be at least 6 characters.');
      return;
    }
    if (pwInput !== pwInput2) {
      setLockBusy(false);
      setLockError('Passwords do not match.');
      return;
    }
    try {
      await api('/admin/settings/password', { method: 'POST', body: { next: pwInput } });
      // Immediately unlock with the new password.
      const { config } = await api('/admin/settings/unlock', {
        method: 'POST',
        body: { password: pwInput },
      });
      setSettingsPw(pwInput);
      applyConfig(config);
      setPasswordSet(true);
      setUnlocked(true);
      setPwInput('');
      setPwInput2('');
    } catch (err) {
      setLockError(err.message);
    } finally {
      setLockBusy(false);
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const allowed_ips = ipsText.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    const body = { checkin_url: checkinUrl.trim(), checkout_url: checkoutUrl.trim(), allowed_ips };
    if (apiKey.trim()) body.api_key = apiKey.trim();
    try {
      const { config } = await api('/admin/config', { method: 'PUT', body, headers: pwHeader });
      setApiKey('');
      applyConfig(config);
      setNotice('Settings saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function regenerateBeacon() {
    setBeaconBusy(true);
    setError('');
    try {
      await api('/admin/beacon/regenerate', { method: 'POST', headers: pwHeader });
      const { config } = await api('/admin/settings/unlock', {
        method: 'POST',
        body: { password: settingsPw },
      });
      applyConfig(config);
    } catch (err) {
      setError(err.message);
    } finally {
      setBeaconBusy(false);
    }
  }

  async function disableBeacon() {
    if (!confirm('Disable the office beacon and clear its auto IP?')) return;
    setBeaconBusy(true);
    setError('');
    try {
      await api('/admin/beacon/disable', { method: 'POST', headers: pwHeader });
      const { config } = await api('/admin/settings/unlock', {
        method: 'POST',
        body: { password: settingsPw },
      });
      applyConfig(config);
    } catch (err) {
      setError(err.message);
    } finally {
      setBeaconBusy(false);
    }
  }

  // ---------- Locked views ----------
  if (passwordSet === null) {
    return <section className="card"><p className="muted">Loading…</p></section>;
  }

  if (!unlocked && passwordSet === false) {
    return (
      <section className="card lock-card">
        <div className="lock-icon">🔒</div>
        <h2>Protect Settings</h2>
        <p className="muted">
          These settings contain the Bharat Payroll API key and the office beacon
          link. Set a <strong>settings password</strong> so only authorised staff
          (IT) can view or change them — HR and managers won't see the secrets.
        </p>
        {lockError && <div className="alert alert-error">{lockError}</div>}
        <form onSubmit={onSetPassword} className="form" style={{ maxWidth: 360 }}>
          <label>
            New settings password
            <input type="password" value={pwInput} onChange={(e) => setPwInput(e.target.value)} autoComplete="new-password" required />
          </label>
          <label>
            Confirm password
            <input type="password" value={pwInput2} onChange={(e) => setPwInput2(e.target.value)} autoComplete="new-password" required />
          </label>
          <button className="btn btn-primary" type="submit" disabled={lockBusy}>
            {lockBusy ? 'Saving…' : 'Set password & open settings'}
          </button>
        </form>
      </section>
    );
  }

  if (!unlocked) {
    return (
      <section className="card lock-card">
        <div className="lock-icon">🔒</div>
        <h2>Settings are protected</h2>
        <p className="muted">
          Enter the settings password to view and manage the Bharat Payroll API key,
          URLs and the office beacon link.
        </p>
        {lockError && <div className="alert alert-error">{lockError}</div>}
        <form onSubmit={onUnlock} className="form" style={{ maxWidth: 360 }}>
          <label>
            Settings password
            <input type="password" value={pwInput} onChange={(e) => setPwInput(e.target.value)} autoComplete="off" required />
          </label>
          <button className="btn btn-primary" type="submit" disabled={lockBusy}>
            {lockBusy ? 'Unlocking…' : 'Unlock settings'}
          </button>
        </form>
      </section>
    );
  }

  // ---------- Unlocked view ----------
  return (
    <section className="card">
      <div className="list-head">
        <h2 style={{ margin: 0 }}>Bharat Payroll (HRMS) & Network Settings</h2>
        <button className="btn btn-sm btn-ghost" onClick={() => { setUnlocked(false); setSettingsPw(''); }}>
          🔒 Lock
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <form onSubmit={onSubmit} className="form">
        <label>
          API Key{' '}
          <span className="muted">
            {apiKeySet ? '(a key is stored — leave blank to keep it)' : '(not set)'}
          </span>
          <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
            placeholder={apiKeySet ? '•••••••• stored' : 'Enter API key'} autoComplete="off" />
        </label>
        <label>
          Check-In API URL
          <input value={checkinUrl} onChange={(e) => setCheckinUrl(e.target.value)}
            placeholder="https://<base>/qxbox/api/attendance/client/check_in/" />
        </label>
        <label>
          Check-Out API URL
          <input value={checkoutUrl} onChange={(e) => setCheckoutUrl(e.target.value)}
            placeholder="https://<base>/qxbox/api/attendance/client/check_out/" />
        </label>

        <div className="ip-helper">
          <div>
            <strong>Your current public IP:</strong>{' '}
            {myIpLoading ? <span className="muted">detecting…</span> : myIp ? (
              <>
                <code>{myIp}</code>{' '}
                {myIpInList ? (
                  <span className="badge st-out-done">in the list ✓</span>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={addMyIp}>+ Add to allowed list</button>
                )}
              </>
            ) : <span className="muted">could not detect</span>}
          </div>
        </div>

        <label>
          Allowed Office IPs <span className="muted">(one per line)</span>
          <textarea className="mono" rows={4} value={ipsText} onChange={(e) => setIpsText(e.target.value)}
            placeholder="(empty — check-in allowed from ANY network)" />
        </label>

        <div className="btn-row">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>

      <hr className="divider" />

      <h2>Auto Office IP (Office Beacon)</h2>
      <p className="muted">
        Keep a phone on the office WiFi with the beacon link open — it reports the
        office IP at 8 AM, every hour, and instantly when the WiFi reconnects.
      </p>
      {beaconStale && (
        <div className="alert alert-error">
          ⚠️ The beacon hasn't reported in over 2 hours. Check the office phone.
        </div>
      )}
      <div className="ip-helper">
        <div className="row">
          <span>Current auto office IP</span>
          <span>{beacon.autoIp ? <code>{beacon.autoIp}</code> : <span className="muted">not set yet</span>}</span>
        </div>
        <div className="row">
          <span>Last reported</span>
          <span className="muted">{beacon.updatedAt ? new Date(beacon.updatedAt).toLocaleString() : 'never'}</span>
        </div>
      </div>

      {beacon.token ? (
        <>
          <label>
            Beacon link <span className="muted">(open on the office phone & leave it open)</span>
            <input readOnly value={beaconUrl} onFocus={(e) => e.target.select()} />
          </label>
          <div className="btn-row">
            <button type="button" className="btn btn-sm" onClick={() => copy(beaconUrl, 'Beacon link')}>Copy link</button>
            <button type="button" className="btn btn-sm" onClick={regenerateBeacon} disabled={beaconBusy}>Regenerate link</button>
            <button type="button" className="btn btn-sm btn-danger" onClick={disableBeacon} disabled={beaconBusy}>Disable beacon</button>
          </div>

          <hr className="divider" />
          <h3 style={{ margin: '0 0 6px' }}>Native scheduler (runs even with the browser closed)</h3>
          <p className="muted">
            Use a scheduler app (Android Tasker / iOS Shortcuts) on the office phone,
            at 8:00 AM repeating every 60 min, with these values:
          </p>
          <label>
            Request URL (POST)
            <div className="copy-field">
              <input readOnly value={beaconPostUrl} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn btn-sm" onClick={() => copy(beaconPostUrl, 'URL')}>Copy</button>
            </div>
          </label>
          <label>
            Body (JSON)
            <div className="copy-field">
              <input readOnly value={beaconBody} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn btn-sm" onClick={() => copy(beaconBody, 'Body')}>Copy</button>
            </div>
          </label>
          <p className="muted">Or a one-tap GET link:</p>
          <div className="copy-field">
            <input readOnly value={beaconGetUrl} onFocus={(e) => e.target.select()} />
            <button type="button" className="btn btn-sm" onClick={() => copy(beaconGetUrl, 'Trigger URL')}>Copy</button>
          </div>
        </>
      ) : (
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={regenerateBeacon} disabled={beaconBusy}>
            {beaconBusy ? 'Enabling…' : 'Enable office beacon & get link'}
          </button>
        </div>
      )}
    </section>
  );
}
