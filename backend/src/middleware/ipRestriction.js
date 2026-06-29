import { env } from '../config/env.js';
import { getAllowedIps } from '../services/configService.js';

// Normalizes IPv4-mapped IPv6 addresses (e.g. ::ffff:203.0.113.10 -> 203.0.113.10).
function normalizeIp(ip) {
  if (!ip) return ip;
  if (ip.startsWith('::ffff:')) return ip.slice('::ffff:'.length);
  return ip.trim();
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
  const allowed = (await getAllowedIps()).map(normalizeIp);
  const clientIp = resolveAttendanceIp(req, reportedIp);

  // No allowlist configured -> attendance allowed from anywhere.
  if (allowed.length === 0) return { enforced: false, ok: true, clientIp };

  const ok = Boolean(clientIp) && allowed.includes(clientIp);
  return { enforced: true, ok, clientIp };
}
