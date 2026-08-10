import { env } from '../config/env.js';
import { getAllowedIps } from '../services/configService.js';

// Normalizes IPv4-mapped IPv6 addresses (e.g. ::ffff:203.0.113.10 -> 203.0.113.10).
function normalizeIp(ip) {
  if (!ip) return ip;
  if (ip.startsWith('::ffff:')) return ip.slice('::ffff:'.length);
  return ip.trim();
}

// Loopback / private / link-local addresses must NEVER count as a valid office
// IP. If the backend sees one of these it means the proxy isn't forwarding the
// real client IP (X-Forwarded-For) — treating it as "office" would whitelist
// everyone. Used both to reject bad beacon reports and to fail closed.
export function isPrivateOrLoopback(ip) {
  const s = normalizeIp(ip || '');
  if (!s) return true;
  if (s === '::1' || s === 'localhost') return true;
  if (/^127\./.test(s)) return true; // IPv4 loopback
  if (/^10\./.test(s)) return true; // private
  if (/^192\.168\./.test(s)) return true; // private
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(s)) return true; // private
  if (/^169\.254\./.test(s)) return true; // link-local
  if (/^f[cd][0-9a-f]{2}:/i.test(s)) return true; // IPv6 unique-local
  if (/^fe80:/i.test(s)) return true; // IPv6 link-local
  return false;
}

// Resolves the client IP as seen by the server. When TRUST_PROXY is enabled,
// Express has already parsed X-Forwarded-For into req.ip; otherwise this is the
// socket address (e.g. the proxy's address, or loopback if same-host).
export function getClientIp(req) {
  return normalizeIp(req.ip || req.socket?.remoteAddress || '');
}

// Resolves the IP we should match against the office allowlist for an attendance
// action.
//
// - Behind a trusted proxy (TRUST_PROXY=true) we use the server-detected
//   X-Forwarded-For IP. This is the real public client IP and cannot be spoofed
//   by the browser, so it is preferred.
// - Otherwise (dev / no proxy) the server can't see the real public IP, so we
//   trust the public IP the browser reported (fetched from a public IP service).
export function resolveAttendanceIp(req, reportedIp) {
  const serverIp = getClientIp(req);
  if (env.trustProxy) return serverIp;
  return normalizeIp(reportedIp) || serverIp;
}

// Returns the office-IP status for an attendance action.
//   enforced: is an allowlist configured at all?
//   ok:       is this client allowed to mark attendance?
//   clientIp: the IP that was checked (for messages)
//
// Note: login and general app access are NOT restricted. This gates only the
// check-in / check-out actions, and there is no loopback exemption — if an
// allowlist is set, the IP must be on it.
export async function officeIpStatus(req, reportedIp) {
  // Loopback/private entries can never be valid office IPs — filter them out so a
  // poisoned allowlist (e.g. a beacon that recorded 127.0.0.1) can't whitelist all.
  const allowed = (await getAllowedIps())
    .map(normalizeIp)
    .filter((ip) => ip && !isPrivateOrLoopback(ip));
  const clientIp = resolveAttendanceIp(req, reportedIp);

  // No (valid) allowlist configured -> attendance allowed from anywhere.
  if (allowed.length === 0) return { enforced: false, ok: true, clientIp };

  // Fail closed: a loopback/private client IP means the proxy isn't forwarding
  // the real public IP, so we can't verify the office network — deny.
  if (isPrivateOrLoopback(clientIp)) return { enforced: true, ok: false, clientIp };

  const ok = allowed.includes(clientIp);
  return { enforced: true, ok, clientIp };
}
