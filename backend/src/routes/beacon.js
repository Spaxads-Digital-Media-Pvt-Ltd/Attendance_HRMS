import { Router } from 'express';
import { getConfig, updateConfig } from '../services/configService.js';
import { getClientIp, isPrivateOrLoopback } from '../middleware/ipRestriction.js';
import { env } from '../config/env.js';

const router = Router();

function normalizeIp(ip) {
  if (!ip) return ip;
  if (ip.startsWith('::ffff:')) return ip.slice('::ffff:'.length);
  return ip.trim();
}

function looksLikeIp(ip) {
  if (!ip) return false;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  if (ipv4.test(ip)) {
    return ip.split('.').every((o) => Number(o) >= 0 && Number(o) <= 255);
  }
  return ip.includes(':'); // loose IPv6 check
}

// Shared handler: validate the token, resolve the caller's office IP, store it.
async function applyBeacon(req, res, token, reportedIp) {
  const config = await getConfig({ force: true });
  if (!config.beacon_token) {
    return res.status(400).json({ error: 'Office beacon is not enabled.' });
  }
  if (!token || token !== config.beacon_token) {
    return res.status(401).json({ error: 'Invalid beacon token.' });
  }

  // Behind a trusted proxy, the server-detected IP is authoritative; otherwise
  // trust the public IP the beacon device reported.
  const serverIp = normalizeIp(getClientIp(req));
  const reported = normalizeIp(reportedIp);
  const ip = env.trustProxy ? serverIp : reported || serverIp;

  if (!looksLikeIp(ip)) {
    return res.status(400).json({ error: 'Could not determine a valid public IP.' });
  }
  // Never store a loopback/private address as the office IP — that would let the
  // whole world in. It means the proxy isn't forwarding the real client IP.
  if (isPrivateOrLoopback(ip)) {
    return res.status(400).json({
      error:
        'Refusing to set a private/loopback IP as the office IP. The proxy is not forwarding the real client IP (check X-Forwarded-For / TRUST_PROXY).',
      got: ip,
    });
  }

  const changed = config.auto_office_ip !== ip;
  await updateConfig({
    auto_office_ip: ip,
    auto_office_ip_updated_at: new Date().toISOString(),
  });

  return res.json({ ok: true, office_ip: ip, changed });
}

// POST /api/beacon/office-ip   { token, client_ip? }
// Called by the office "beacon" device (a phone kept on the office WiFi).
// Protected by a secret beacon token.
router.post('/office-ip', (req, res, next) =>
  applyBeacon(
    req,
    res,
    req.body?.token || req.headers['x-beacon-token'],
    req.body?.client_ip
  ).catch(next)
);

// GET /api/beacon/office-ip?token=...&ip=...
// Same as POST but trigger-friendly: a scheduler app or automation that can only
// "open a URL" can hit this. Optional &ip= lets the caller report its public IP.
router.get('/office-ip', (req, res, next) =>
  applyBeacon(
    req,
    res,
    req.query.token || req.headers['x-beacon-token'],
    req.query.ip
  ).catch(next)
);

export default router;
