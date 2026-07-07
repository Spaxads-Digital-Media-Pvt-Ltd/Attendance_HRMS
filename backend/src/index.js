import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { getClientIp } from './middleware/ipRestriction.js';
import authRoutes from './routes/auth.js';
import attendanceRoutes from './routes/attendance.js';
import adminRoutes from './routes/admin.js';
import beaconRoutes from './routes/beacon.js';
import trainingRoutes from './routes/training.js';
import { beaconPageHtml } from './beaconPage.js';
import { startAutoCheckoutCron } from './jobs/autoCheckout.js';

const app = express();

// When behind a proxy / load balancer, trust X-Forwarded-For so req.ip is the
// real client IP rather than the proxy's address.
if (env.trustProxy) {
  app.set('trust proxy', true);
}

app.use(
  cors({
    origin: env.corsOrigin,
    credentials: true,
  })
);
app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ ok: true, clientIp: getClientIp(req) });
});

// Note: the app and login are reachable from anywhere. The office-IP rule is
// enforced only on the check-in / check-out actions (see routes/attendance.js),
// and work-from-home employees are exempt.

// The office-beacon page: open this on a phone kept on the office WiFi. It
// periodically reports the office's public IP. Served same-origin so its POST to
// /api/beacon avoids CORS.
app.get('/beacon', (req, res) => {
  res.type('html').send(beaconPageHtml());
});

app.use('/api/auth', authRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/beacon', beaconRoutes);
app.use('/api/training', trainingRoutes);

// 404 for unknown API routes.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Central error handler.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err);
  const status = err.status && Number.isInteger(err.status) ? err.status : 500;
  res.status(status).json({
    error: err.message || 'Internal server error',
    ...(err.payload ? { details: err.payload } : {}),
  });
});

app.listen(env.port, () => {
  console.log(`Attendance backend listening on http://localhost:${env.port}`);
  console.log(`Payroll stub mode: ${env.payrollStubMode ? 'ON' : 'OFF'}`);
  console.log(`Trust proxy: ${env.trustProxy ? 'ON' : 'OFF'}`);
  startAutoCheckoutCron();
});
