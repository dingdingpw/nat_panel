const { assertPort, id, randomPassword } = require('../common');
const { db, toMysqlDateTime } = require('../db');
const { agentCall } = require('./agent-client');
const { logOperation } = require('./logs');
const { allocateIp, allocatePort, allocatePorts, getNode, pickNode, publicNode } = require('./nodes');
const ports = require('./ports');

function mapInstance(row) {
  return {
    id: row.id,
    nodeId: row.node_id,
    userId: row.user_id,
    orderId: row.order_id,
    name: row.name,
    containerName: row.container_name,
    image: row.image,
    ipIndex: row.ip_index,
    internalIp: row.internal_ip,
    sshPort: row.ssh_port,
    cpu: row.cpu,
    memoryMb: row.memory_mb,
    diskGb: row.disk_gb,
    trafficLimitGb: row.traffic_limit_gb,
    bandwidthInMbit: row.bandwidth_in_mbit,
    bandwidthOutMbit: row.bandwidth_out_mbit,
    trafficMonth: row.traffic_month,
    monthTrafficBytes: Number(row.month_traffic_bytes || 0),
    lastTrafficBytes: Number(row.last_traffic_bytes || 0),
    rootPassword: row.root_password,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at
  };
}

async function listInstances() {
  const [rows] = await db().query('SELECT * FROM instances ORDER BY created_at DESC');
  return rows.map(mapInstance);
}

async function getInstance(instanceId) {
  const [rows] = await db().execute('SELECT * FROM instances WHERE id = ?', [instanceId]);
  return rows[0] ? mapInstance(rows[0]) : null;
}

function parseInitialPorts(value) {
  if (!value) return [];
  return String(value).split(',').map((item) => item.trim()).filter(Boolean).map((item) => {
    const [portPart, protocolPart] = item.split('/');
    return { internalPort: assertPort(portPart), protocol: (protocolPart || 'tcp').toLowerCase() };
  });
}

async function createInstance(body) {
  const node = await pickNode(body.nodeId);
  if (!node) throw new Error('没有可用物理机');
  const { ipIndex, internalIp } = await allocateIp(node);
  const sshPort = await allocatePort(node);
  const rootPassword = body.rootPassword ? String(body.rootPassword) : randomPassword();
  const instance = {
    id: id('inst'),
    nodeId: node.id,
    userId: body.userId || null,
    orderId: body.orderId || null,
    name: String(body.name),
    containerName: `nat-${Date.now().toString(36)}`,
    image: String(body.image),
    ipIndex,
    internalIp,
    sshPort,
    cpu: Number(body.cpu),
    memoryMb: Number(body.memoryMb),
    diskGb: Number(body.diskGb),
    trafficLimitGb: Number(body.trafficLimitGb || 0),
    bandwidthInMbit: Number(body.bandwidthInMbit || 0),
    bandwidthOutMbit: Number(body.bandwidthOutMbit || 0),
    trafficMonth: new Date().toISOString().slice(0, 7),
    monthTrafficBytes: 0,
    rootPassword,
    status: 'creating',
    expiresAt: body.expiresAt ? toMysqlDateTime(body.expiresAt) : null
  };
  await insertInstance(instance);
  await logOperation({ action: 'instance.create.start', status: 'ok', message: `开始创建实例 ${instance.name}`, nodeId: node.id, instanceId: instance.id });
  try {
    const output = await agentCall(node, '/api/instances/create', instance);
    if (instance.bandwidthInMbit || instance.bandwidthOutMbit) {
      await agentCall(node, '/api/instances/bandwidth', { containerName: instance.containerName, ingressMbit: instance.bandwidthInMbit, egressMbit: instance.bandwidthOutMbit });
    }
    const quotaPorts = await allocatePorts(node, Number(body.extraPortQuota || 0));
    for (const publicPort of quotaPorts) await reservePort({ nodeId: node.id, userId: instance.userId, instanceId: instance.id, publicPort });
    for (const mapping of parseInitialPorts(body.initialPorts)) await ports.createMapping({ instanceId: instance.id, ...mapping });
    await db().execute("UPDATE instances SET status = 'running' WHERE id = ?", [instance.id]);
    instance.status = 'running';
    await logOperation({ action: 'instance.create', status: 'ok', message: `创建实例 ${instance.name}`, nodeId: node.id, instanceId: instance.id, output });
    return { instance, node: publicNode(node), output };
  } catch (error) {
    await db().execute("UPDATE instances SET status = 'error', updated_at = NOW() WHERE id = ?", [instance.id]);
    await logOperation({ action: 'instance.create', status: 'error', message: error.message, nodeId: node.id, instanceId: instance.id });
    throw error;
  }
}

async function reservePort({ nodeId, userId, instanceId, publicPort }) {
  await db().execute('INSERT INTO port_reservations (id, node_id, user_id, instance_id, public_port, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())', [id('rport'), nodeId, userId || '', instanceId, publicPort, 'reserved']);
}

async function insertInstance(instance) {
  await db().execute(
    `INSERT INTO instances (id, node_id, user_id, order_id, name, container_name, image, ip_index, internal_ip, ssh_port, cpu, memory_mb, disk_gb, traffic_limit_gb, bandwidth_in_mbit, bandwidth_out_mbit, traffic_month, month_traffic_bytes, root_password, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [instance.id, instance.nodeId, instance.userId, instance.orderId, instance.name, instance.containerName, instance.image, instance.ipIndex, instance.internalIp, instance.sshPort, instance.cpu, instance.memoryMb, instance.diskGb, instance.trafficLimitGb, instance.bandwidthInMbit, instance.bandwidthOutMbit, instance.trafficMonth, instance.monthTrafficBytes, instance.rootPassword, instance.status, instance.expiresAt]
  );
}

async function suspendTraffic(instance, reason = 'traffic') {
  const node = await getNode(instance.nodeId);
  if (!node) throw new Error('物理机不存在');
  const status = reason === 'expired' ? 'expired' : 'traffic_limited';
  await db().execute('UPDATE instances SET status = ?, updated_at = NOW() WHERE id = ?', [status, instance.id]);
  const output = await agentCall(node, '/api/instances/suspend-traffic', instance);
  await logOperation({ action: reason === 'expired' ? 'instance.expire.suspend' : 'instance.traffic.suspend', status: 'ok', message: `暂停实例网络 ${instance.name}`, nodeId: node.id, instanceId: instance.id, output });
  return output;
}

async function resumeTraffic(instance, reason = 'traffic_reset') {
  const node = await getNode(instance.nodeId);
  if (!node) throw new Error('物理机不存在');
  const output = await agentCall(node, '/api/instances/resume-traffic', instance);
  await db().execute("UPDATE instances SET status = 'running', updated_at = NOW() WHERE id = ?", [instance.id]);
  await logOperation({ action: reason === 'traffic_reset' ? 'instance.traffic.resume' : 'instance.resume', status: 'ok', message: `恢复实例网络 ${instance.name}`, nodeId: node.id, instanceId: instance.id, output });
  return output;
}

async function renewInstance(instanceId, product) {
  const instance = await getInstance(instanceId);
  if (!instance) throw new Error('实例不存在');
  const base = instance.expiresAt && new Date(instance.expiresAt) > new Date() ? new Date(instance.expiresAt) : new Date();
  const expiresAt = require('./orders').expiresAtFor(product, base);
  await db().execute("UPDATE instances SET expires_at = ?, status = 'running', updated_at = NOW() WHERE id = ?", [toMysqlDateTime(expiresAt), instance.id]);
  if (['expired', 'traffic_limited'].includes(instance.status)) await resumeTraffic({ ...instance, expiresAt }, 'renew');
  await logOperation({ action: 'instance.renew', status: 'ok', message: `续费实例 ${instance.name} 至 ${toMysqlDateTime(expiresAt)}`, nodeId: instance.nodeId, instanceId: instance.id });
  return { ...instance, expiresAt, status: 'running' };
}

async function deleteInstance(instanceId) {
  const instance = await getInstance(instanceId);
  if (!instance) throw new Error('实例不存在');
  const node = await getNode(instance.nodeId);
  if (!node) throw new Error('物理机不存在');
  const mappingOutputs = await ports.deleteInstanceMappings(instance.id);
  const output = await agentCall(node, '/api/instances/delete', instance);
  await db().execute('DELETE FROM port_mappings WHERE instance_id = ?', [instance.id]);
  await db().execute('DELETE FROM port_reservations WHERE instance_id = ?', [instance.id]);
  if (instance.orderId) await db().execute("UPDATE orders SET instance_id = NULL, updated_at = NOW() WHERE id = ?", [instance.orderId]);
  await db().execute('DELETE FROM instances WHERE id = ?', [instance.id]);
  await logOperation({ action: 'instance.delete', status: 'ok', message: `删除实例 ${instance.name}`, nodeId: node.id, instanceId: instance.id, output: { instance: output, mappings: mappingOutputs } });
  return { ok: true, output, mappingOutputs };
}

async function clearNodeInstances(nodeId) {
  const [rows] = await db().execute('SELECT id FROM instances WHERE node_id = ? ORDER BY created_at DESC', [nodeId]);
  const results = [];
  for (const row of rows) {
    try {
      results.push({ id: row.id, ...(await deleteInstance(row.id)) });
    } catch (error) {
      results.push({ id: row.id, ok: false, error: error.message });
    }
  }
  const [orphanMappings] = await db().execute('SELECT id FROM port_mappings WHERE node_id = ?', [nodeId]);
  for (const row of orphanMappings) {
    try {
      await ports.deleteMapping(row.id);
    } catch (error) {
      results.push({ mappingId: row.id, ok: false, error: error.message });
    }
  }
  await db().execute('DELETE FROM port_mappings WHERE node_id = ?', [nodeId]);
  await db().execute('DELETE FROM port_reservations WHERE node_id = ?', [nodeId]);
  await logOperation({ action: 'node.clear.instances', status: results.some((item) => !item.ok) ? 'partial' : 'ok', message: `清空物理机开通数据 ${nodeId}`, nodeId, output: results });
  return { ok: true, results };
}

module.exports = { clearNodeInstances, createInstance, deleteInstance, getInstance, listInstances, mapInstance, renewInstance, resumeTraffic, suspendTraffic };
