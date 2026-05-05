const { assertPort, id } = require('../common');
const { db } = require('../db');
const { agentCall } = require('./agent-client');
const { logOperation } = require('./logs');
const { getNode, allocatePort } = require('./nodes');

function mapPort(row) {
  return { id: row.id, nodeId: row.node_id, instanceId: row.instance_id, containerName: row.container_name, internalIp: row.internal_ip, publicPort: row.public_port, internalPort: row.internal_port, protocol: row.protocol, comment: row.comment, createdAt: row.created_at };
}

async function listMappings() {
  const [rows] = await db().query('SELECT * FROM port_mappings ORDER BY created_at DESC');
  return rows.map(mapPort);
}

async function createMapping(body) {
  const instances = require('./instances');
  const instance = await instances.getInstance(body.instanceId);
  if (!instance) throw new Error('实例不存在');
  const node = await getNode(instance.nodeId);
  if (!node) throw new Error('物理机不存在');
  const protocol = String(body.protocol || 'tcp').toLowerCase();
  if (!['tcp', 'udp'].includes(protocol)) throw new Error('协议必须是 tcp 或 udp');
  const publicPort = body.publicPort ? assertPort(body.publicPort) : await allocatePort(node);
  const mapping = { id: id('port'), nodeId: node.id, instanceId: instance.id, containerName: instance.containerName, internalIp: instance.internalIp, publicPort, internalPort: assertPort(body.internalPort), protocol, comment: body.comment || `pm-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}` };
  const output = await agentCall(node, '/api/ports/add', mapping);
  await db().execute(
    'INSERT INTO port_mappings (id, node_id, instance_id, container_name, internal_ip, public_port, internal_port, protocol, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())',
    [mapping.id, mapping.nodeId, mapping.instanceId, mapping.containerName, mapping.internalIp, mapping.publicPort, mapping.internalPort, mapping.protocol, mapping.comment]
  );
  await logOperation({ action: 'port.add', status: 'ok', message: `${publicPort}->${mapping.internalIp}:${mapping.internalPort}/${protocol}`, nodeId: node.id, instanceId: instance.id, output });
  return mapping;
}

async function createUserMapping(userId, body) {
  const instances = require('./instances');
  const instance = await instances.getInstance(body.instanceId);
  if (!instance || instance.userId !== userId) {
    const error = new Error('实例不存在');
    error.statusCode = 404;
    throw error;
  }
  const publicPort = assertPort(body.publicPort);
  const [reservations] = await db().execute("SELECT * FROM port_reservations WHERE user_id = ? AND instance_id = ? AND public_port = ? AND status = 'reserved'", [userId, instance.id, publicPort]);
  if (!reservations[0]) {
    const error = new Error('该公网端口不在你的额外端口池，或已经被使用');
    error.statusCode = 400;
    throw error;
  }
  const mapping = await createMapping({ instanceId: instance.id, publicPort, internalPort: body.internalPort, protocol: body.protocol || 'tcp', comment: `user-${userId}` });
  await db().execute("UPDATE port_reservations SET status = 'mapped', mapping_id = ?, updated_at = NOW() WHERE id = ?", [mapping.id, reservations[0].id]);
  return mapping;
}

async function createUserDualMapping(userId, body) {
  const first = await createUserMapping(userId, { ...body, protocol: 'tcp' });
  const second = await createMapping({ instanceId: body.instanceId, publicPort: body.publicPort, internalPort: body.internalPort, protocol: 'udp', comment: `user-${userId}` });
  return { tcp: first, udp: second };
}

async function deleteMapping(mappingId) {
  const [rows] = await db().execute('SELECT * FROM port_mappings WHERE id = ?', [mappingId]);
  if (!rows[0]) throw new Error('端口映射不存在');
  const mapping = mapPort(rows[0]);
  const node = await getNode(mapping.nodeId);
  if (!node) throw new Error('物理机不存在');
  const output = await agentCall(node, '/api/ports/delete', mapping);
  await db().execute('DELETE FROM port_mappings WHERE id = ?', [mapping.id]);
  await db().execute("UPDATE port_reservations SET status = 'reserved', mapping_id = NULL, updated_at = NOW() WHERE mapping_id = ?", [mapping.id]);
  await logOperation({ action: 'port.delete', status: 'ok', message: String(mapping.publicPort), nodeId: node.id, instanceId: mapping.instanceId, output });
  return { ok: true, output };
}

async function deleteInstanceMappings(instanceId) {
  const [rows] = await db().execute('SELECT * FROM port_mappings WHERE instance_id = ? ORDER BY created_at DESC', [instanceId]);
  const outputs = [];
  for (const row of rows) {
    try {
      const result = await deleteMapping(row.id);
      outputs.push(result.output);
    } catch (error) {
      outputs.push({ error: error.message, mappingId: row.id });
    }
  }
  await db().execute('DELETE FROM port_reservations WHERE instance_id = ?', [instanceId]);
  return outputs;
}

module.exports = { createMapping, createUserDualMapping, createUserMapping, deleteInstanceMappings, deleteMapping, listMappings };
