import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';

export default function TestApiTab() {
  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useState('');
  const [action, setAction] = useState('checkIn');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadEmployees = useCallback(async () => {
    try {
      const { employees } = await api('/admin/employees');
      setEmployees(employees);
      if (employees.length && !employeeId) setEmployeeId(employees[0].id);
    } catch (err) {
      setError(err.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadEmployees();
  }, [loadEmployees]);

  async function onSend(e) {
    e.preventDefault();
    if (!employeeId) {
      setError('Select an employee first.');
      return;
    }
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const res = await api('/admin/payroll/test', {
        method: 'POST',
        body: { employee_id: employeeId, action },
      });
      setResult(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const ok = result && result.response && result.response.ok;

  const requestText = result
    ? `${result.request.method} ${result.request.url}\n` +
      `Authorization: ${result.request.headers.Authorization}\n\n` +
      JSON.stringify(result.request.body, null, 2)
    : '';

  return (
    <section className="card">
      <h2>Test Bharat Payroll API</h2>
      <div className="alert alert-warning">
        ⚠️ This sends a <strong>real</strong> request to Bharat Payroll using the
        configured URL &amp; API key, and on success it also updates the employee's
        session in this app (a check-out here stops their running timer; a check-in
        starts one). Use this to verify the API or to fix a stuck session.
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      <form onSubmit={onSend} className="form">
        <label>
          Employee
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            {employees.length === 0 && <option value="">No employees</option>}
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.name} — {emp.emp_id}
                {emp.payroll_employee_ref ? ` (ref ${emp.payroll_employee_ref})` : ''}
              </option>
            ))}
          </select>
        </label>

        <label>
          Action
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="checkIn">Check In</option>
            <option value="checkOut">Check Out</option>
          </select>
        </label>

        <div className="btn-row">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send test request'}
          </button>
        </div>
      </form>

      {result && (
        <div className="test-result">
          <p>
            Sent <code>employee</code> ={' '}
            <strong>{String(result.employee_number_sent)}</strong> · took{' '}
            {result.durationMs} ms
          </p>

          {result.networkError ? (
            <div className="alert alert-error">
              Could not reach the API: {result.networkError}
            </div>
          ) : (
            <div className={`alert ${ok ? 'alert-success' : 'alert-error'}`}>
              HTTP {result.response.status} — {ok ? 'Success' : 'Error response'}
            </div>
          )}

          {result.localSync && (
            <div className={`alert ${result.localSync.changed ? 'alert-success' : 'alert-warning'}`}>
              App session:{' '}
              {result.localSync.error
                ? `could not update (${result.localSync.error})`
                : result.localSync.action === 'checked_out'
                ? 'employee checked out — their timer has stopped.'
                : result.localSync.action === 'checked_in'
                ? 'employee checked in — their timer has started.'
                : result.localSync.action === 'already_checked_in'
                ? 'employee was already checked in (no change).'
                : 'employee was not checked in (no change).'}
            </div>
          )}

          <h3>Request sent</h3>
          <pre className="code-block">{requestText}</pre>

          {result.response && (
            <>
              <h3>Response</h3>
              <pre className="code-block">
                {JSON.stringify(result.response.body, null, 2)}
              </pre>
            </>
          )}
        </div>
      )}
    </section>
  );
}
