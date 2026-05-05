const { db } = require('../db');
const instances = require('./instances');
const { logOperation } = require('./logs');

let running = false;

async function scan(config = {}) {
  if (running) return { ok: true, skipped: true };
  running = true;
  try {
    const policy = String(config.lifecycle?.expiredInstancePolicy || 'suspend');
    const [rows] = await db().execute("SELECT * FROM instances WHERE expires_at IS NOT NULL AND expires_at <= NOW() AND status NOT IN ('creating', 'deleted', 'expired') ORDER BY expires_at ASC LIMIT 50");
    const results = [];
    for (const row of rows) {
      const instance = instances.mapInstance(row);
      try {
        if (policy === 'delete') {
          results.push({ id: instance.id, action: 'delete', ...(await instances.deleteInstance(instance.id)) });
        } else {
          await instances.suspendTraffic(instance, 'expired');
          results.push({ id: instance.id, action: 'suspend', ok: true });
        }
      } catch (error) {
        results.push({ id: instance.id, ok: false, error: error.message });
        await logOperation({ action: 'instance.expire', status: 'error', message: error.message, nodeId: instance.nodeId, instanceId: instance.id });
      }
    }
    return { ok: true, results };
  } finally {
    running = false;
  }
}

module.exports = { scan };
