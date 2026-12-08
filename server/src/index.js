// Server entry point
import { cfg } from './config.js';
import { connectWithRetry, isDbConnected } from './db.js';
import { app, log } from './app.js';
import { User } from './models.js';
import { hash } from './auth.js';
import { seedDemo } from './seed.js';

// Start HTTP server so health probes and error pages work immediately
app.listen(cfg.PORT, () => {
  console.log(`\nLeadFlow API  -> http://localhost:${cfg.PORT}/api/v1/health\nLeadFlow Web  -> ${cfg.CLIENT_ORIGIN}\n`);
});

// Connect to MongoDB with controlled retries
const connected = await connectWithRetry(3, 1000);

if (connected) {
  try {
    if (!await User.exists({ $or: [{ role: 'admin' }, { role: 'superadmin' }] }) && cfg.ADMIN_PASSWORD) {
      await User.create({
        name: 'Admin',
        username: cfg.ADMIN_USERNAME,
        role: 'superadmin',
        isSuperAdmin: true,
        passwordHash: await hash(cfg.ADMIN_PASSWORD),
        mustChangePassword: true
      });
      log.info('First super admin created from .env');
    }
    if (process.argv.includes('--seed-demo') && !cfg.isProd) {
      await seedDemo();
    }
  } catch (err) {
    log.error({ err: err.message }, 'Failed during post-connection initialization');
  }
} else {
  console.error('\n⚠️ WARNING: Database connection failed during startup. Running in degraded mode. Database-dependent endpoints will return HTTP 503 until connection is established.\n');
}
