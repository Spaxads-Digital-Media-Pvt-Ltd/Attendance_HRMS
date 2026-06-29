// Determines which "portal" this SPA is serving based on the hostname.
//
//   admin.<domain>      -> 'admin'    (admin panel only)
//   attendance.<domain> -> 'employee' (employee check-in only)
//   anything else        -> 'all'     (local dev / single host: role-based)
//
// The same build is deployed to both subdomains; behaviour is decided at runtime.
export function getPortal() {
  const host = (typeof window !== 'undefined' && window.location.hostname) || '';
  if (host.startsWith('admin.')) return 'admin';
  if (host.startsWith('attendance.')) return 'employee';
  return 'all';
}

// The sibling portal's URL, used to tell a user they're on the wrong subdomain.
export function siblingPortalUrl(targetPortal) {
  if (typeof window === 'undefined') return '';
  const { protocol, hostname, port } = window.location;
  const parts = hostname.split('.');
  // Replace the leading "admin"/"attendance" label, or prepend it.
  if (parts[0] === 'admin' || parts[0] === 'attendance') parts.shift();
  const label = targetPortal === 'admin' ? 'admin' : 'attendance';
  const newHost = [label, ...parts].join('.');
  return `${protocol}//${newHost}${port ? `:${port}` : ''}`;
}

export const PORTAL = getPortal();
