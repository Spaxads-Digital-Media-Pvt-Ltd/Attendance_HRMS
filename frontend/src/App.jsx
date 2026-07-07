import { Routes, Route, Navigate, Link, useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { PORTAL, siblingPortalUrl } from './portal.js';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Admin from './pages/Admin.jsx';
import SetPassword from './pages/SetPassword.jsx';
import EmployeeTraining from './pages/EmployeeTraining.jsx';

// Does this logged-in employee belong on the current portal/subdomain?
function portalAllows(role) {
  if (PORTAL === 'admin') return role === 'admin';
  if (PORTAL === 'employee') return role !== 'admin';
  return true; // 'all' (local dev / single host)
}

function WrongPortal({ role }) {
  const { logout } = useAuth();
  const target = role === 'admin' ? 'admin' : 'employee';
  const url = siblingPortalUrl(target);
  return (
    <div className="center">
      <div className="card login-card">
        <h1>Wrong portal</h1>
        <p className="muted">
          {role === 'admin'
            ? 'This is the employee portal. Admins should use the admin site.'
            : 'This is the admin portal. Employees should use the attendance site.'}
        </p>
        {url && (
          <a className="btn btn-primary" href={url}>
            Go to {target === 'admin' ? 'admin' : 'attendance'} site
          </a>
        )}
        <button className="btn btn-ghost" onClick={logout} style={{ marginTop: 8 }}>
          Log out
        </button>
      </div>
    </div>
  );
}

function RequireAuth({ children, adminOnly = false }) {
  const { employee, loading } = useAuth();
  if (loading) return <div className="center muted">Loading…</div>;
  if (!employee) return <Navigate to="/login" replace />;
  if (!portalAllows(employee.role)) return <WrongPortal role={employee.role} />;
  // First-login: must set their own password before doing anything else.
  if (employee.must_change_password) return <SetPassword />;
  if (adminOnly && employee.role !== 'admin') return <Navigate to="/" replace />;
  return children;
}

function Header() {
  const { employee, logout } = useAuth();
  const navigate = useNavigate();
  if (!employee || !portalAllows(employee.role) || employee.must_change_password)
    return null;
  const isAdmin = employee.role === 'admin';
  return (
    <header className="header">
      <div className="brand">
        <img
          src="/logo.png"
          className="brand-logo"
          alt="Spaxads"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = '/favicon.svg';
          }}
        />
        <span className="brand-name">Spaxads Digital Media Pvt Ltd</span>
      </div>
      <nav className="nav">
        {/* Admins manage only; employees check in/out + watch training. */}
        {isAdmin ? (
          <Link to="/admin"></Link>
        ) : (
          <>
            <Link to="/">Dashboard</Link>
            <Link to="/training">Training Videos</Link>
          </>
        )}
      </nav>
      <div className="header-right">
        <span className="avatar">{(employee.name || '?').charAt(0).toUpperCase()}</span>
        <span className="welcome">{employee.name}</span>
        <button
          className="btn btn-ghost"
          onClick={() => {
            logout();
            navigate('/login');
          }}
        >
          Log out
        </button>
      </div>
    </header>
  );
}

// Home route: admins go to the admin panel (they don't check in);
// employees get the check-in dashboard.
function HomeRoute() {
  const { employee } = useAuth();
  if (employee.role === 'admin') return <Navigate to="/admin" replace />;
  return <Dashboard />;
}

export default function App() {
  return (
    <div className="app">
      <Header />
      <main className="main">
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <HomeRoute />
              </RequireAuth>
            }
          />
          <Route
            path="/training"
            element={
              <RequireAuth>
                <EmployeeTraining />
              </RequireAuth>
            }
          />
          <Route
            path="/admin"
            element={
              <RequireAuth adminOnly>
                <Admin />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <footer className="app-footer">
        © {new Date().getFullYear()} Spaxads Digital Media Pvt Ltd · All rights reserved
      </footer>
    </div>
  );
}
