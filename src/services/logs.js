const { id } = require('../common');
const { db } = require('../db');

async function logOperation({ action, status, message, nodeId = null, instanceId = null, output = null }) {
  await db().execute(
    'INSERT INTO operation_logs (id, action, status, message, node_id, instance_id, output_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())',
    [id('op'), action, status, message || null, nodeId, instanceId, output ? JSON.stringify(output) : null]
  );
}

async function listLogs(limit = 200) {
  const [rows] = await db().query('SELECT * FROM operation_logs ORDER BY created_at DESC LIMIT ?', [limit]);
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    status: row.status,
    message: row.message,
    nodeId: row.node_id,
    instanceId: row.instance_id,
    output: row.output_json,
    createdAt: row.created_at
  }));
}

module.exports = { listLogs, logOperation };
