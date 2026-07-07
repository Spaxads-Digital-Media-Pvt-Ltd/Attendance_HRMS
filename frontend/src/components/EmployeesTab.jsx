import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';

const EMPTY = {
  name: '',
  email: '',
  emp_id: '',
  password: '',
  payroll_employee_ref: '',
  role: 'employee',
  department: '',
  work_from_home: false,
};

export default function EmployeesTab() {
  const [employees, setEmployees] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Bulk import
  const [bulkText, setBulkText] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState(null);
  const [bulkError, setBulkError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const { employees } = await api('/admin/employees');
      setEmployees(employees);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openAdd() {
    setEditingId(null);
    setForm(EMPTY);
    setError('');
    setNotice('');
    setShowForm(true);
  }

  function startEdit(emp) {
    setEditingId(emp.id);
    setForm({
      name: emp.name,
      email: emp.email,
      emp_id: emp.emp_id,
      password: '',
      payroll_employee_ref: emp.payroll_employee_ref || '',
      role: emp.role,
      department: emp.department || '',
      work_from_home: Boolean(emp.work_from_home),
    });
    setError('');
    setNotice('');
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setForm(EMPTY);
  }

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = { ...form };
      if (editingId) {
        if (!payload.password) delete payload.password;
        await api(`/admin/employees/${editingId}`, { method: 'PUT', body: payload });
        setNotice('Employee updated.');
      } else {
        await api('/admin/employees', { method: 'POST', body: payload });
        setNotice('Employee created.');
      }
      closeForm();
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(emp) {
    if (!confirm(`Delete ${emp.name}? This also removes their attendance.`)) return;
    setError('');
    try {
      await api(`/admin/employees/${emp.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleWfh(emp) {
    setError('');
    try {
      await api(`/admin/employees/${emp.id}`, {
        method: 'PUT',
        body: { work_from_home: !emp.work_from_home },
      });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Interns have no Employee ID / Bharat Payroll ref and aren't sent to Bharat Payroll.
  const isIntern = form.role === 'intern';

  // ---- Bulk import ----
  function parseBulk(text) {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const out = [];
    for (const line of lines) {
      if (/^name\s*,\s*email\b/i.test(line)) continue;
      const cols = line.split(',').map((c) => c.trim());
      const [name, email, emp_id, password, role, payroll_employee_ref] = cols;
      out.push({
        name,
        email,
        emp_id,
        password,
        role: role || 'employee',
        payroll_employee_ref: payroll_employee_ref || '',
      });
    }
    return out;
  }

  async function onBulkImport(e) {
    e.preventDefault();
    setBulkError('');
    setBulkResult(null);
    const employees = parseBulk(bulkText);
    if (employees.length === 0) {
      setBulkError('Nothing to import. Add one employee per line.');
      return;
    }
    setBulkBusy(true);
    try {
      const result = await api('/admin/employees/bulk', {
        method: 'POST',
        body: { employees },
      });
      setBulkResult(result);
      if (result.created > 0) {
        await load();
        if (result.failed === 0) setBulkText('');
      }
    } catch (err) {
      setBulkError(err.message);
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <>
      <section className="card">
        <div className="list-head">
          <h2 style={{ margin: 0 }}>Employees ({employees.length})</h2>
          <button className="btn btn-primary" onClick={openAdd}>
            + Add Employee
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}

        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Emp ID</th>
              <th>Role</th>
              <th>WFH</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {employees.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">
                  No employees yet. Click “+ Add Employee”.
                </td>
              </tr>
            ) : (
              employees.map((emp) => (
                <tr key={emp.id}>
                  <td>{emp.name}</td>
                  <td>{emp.email}</td>
                  <td>{emp.emp_id || <span className="muted">—</span>}</td>
                  <td>
                    <span className={`badge ${emp.role === 'admin' ? 'badge-admin' : ''}`}>
                      {emp.role}
                    </span>
                  </td>
                  <td>
                    <label className="wfh-toggle" title="Allow check-in from any IP">
                      <input
                        type="checkbox"
                        checked={Boolean(emp.work_from_home)}
                        onChange={() => toggleWfh(emp)}
                      />
                    </label>
                  </td>
                  <td className="row-actions">
                    <button className="btn btn-sm" onClick={() => startEdit(emp)}>
                      Edit
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => onDelete(emp)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Bulk Import Employees</h2>
        <p className="muted">
          One employee per line, comma-separated:{' '}
          <code>name, email, emp_id, password, role, payroll_ref</code>. The last
          two columns are optional (role defaults to <code>employee</code>). A
          header row is ignored.
        </p>
        {bulkError && <div className="alert alert-error">{bulkError}</div>}
        {bulkResult && (
          <div className={`alert ${bulkResult.failed === 0 ? 'alert-success' : 'alert-error'}`}>
            Imported {bulkResult.created}, failed {bulkResult.failed}.
            {bulkResult.failed > 0 && (
              <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                {bulkResult.results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <li key={r.row}>
                      Row {r.row}: {r.error}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}
        <form onSubmit={onBulkImport} className="form">
          <textarea
            className="mono"
            rows={7}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={
              'name, email, emp_id, password, role\n' +
              'Asha Rao, asha@acme.com, EMP101, secret123, employee\n' +
              'Vivek N, vivek@acme.com, EMP102, secret123'
            }
          />
          <div className="btn-row">
            <button className="btn btn-primary" type="submit" disabled={bulkBusy}>
              {bulkBusy ? 'Importing…' : 'Import employees'}
            </button>
          </div>
        </form>
      </section>

      {showForm && (
        <div className="modal-overlay" onClick={closeForm}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ margin: 0 }}>
                {editingId ? 'Edit Employee' : 'Add Employee'}
              </h2>
              <button className="modal-close" onClick={closeForm} aria-label="Close">
                ×
              </button>
            </div>
            {error && <div className="alert alert-error">{error}</div>}
            <form onSubmit={onSubmit} className="form">
              <label>
                Name
                <input value={form.name} onChange={set('name')} required />
              </label>
              <label>
                Email
                <input type="email" value={form.email} onChange={set('email')} required />
              </label>
              <label>
                Employee ID{' '}
                {isIntern && <span className="muted">(optional for interns)</span>}
                <input
                  value={form.emp_id}
                  onChange={set('emp_id')}
                  required={!isIntern}
                />
              </label>
              <label>
                Password {editingId && <span className="muted">(leave blank to keep)</span>}
                <input
                  type="password"
                  value={form.password}
                  onChange={set('password')}
                  required={!editingId}
                />
              </label>
              {!isIntern && (
                <label>
                  Bharat Payroll ref
                  <input
                    value={form.payroll_employee_ref}
                    onChange={set('payroll_employee_ref')}
                    placeholder="payroll_employee_ref"
                  />
                </label>
              )}
              <label>
                Department <span className="muted">(optional; used for training assignment)</span>
                <input value={form.department} onChange={set('department')} placeholder="e.g. Sales" />
              </label>
              <label>
                Role
                <select value={form.role} onChange={set('role')}>
                  <option value="employee">employee</option>
                  <option value="admin">admin</option>
                  <option value="intern">intern</option>
                </select>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.work_from_home}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, work_from_home: e.target.checked }))
                  }
                />
                Work From Home <span className="muted">(can check in from any IP)</span>
              </label>
              <div className="btn-row">
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  {editingId ? 'Save changes' : 'Create employee'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={closeForm}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
