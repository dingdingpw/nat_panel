const { assertPort, cidrHost, id } = require('../common');
const { db, toMysqlDateTime } = require('../db');
const { agentCall } = require('./agent-client');
const { logOperation } = require('./logs');

function mapNode(row) {
  return {
    id: row.id,
    name: row.name,
    publicIp: row.public_ip,
    agentUrl: row.agent_url,
    agentToken: row.agent_token,
    natCidr: row.nat_cidr,
    portStart: row.port_start,
    portEnd: row.port_end,
    totalCpu: row.total_cpu,
    totalMemoryMb: row.total_memory_mb,
    totalDiskGb: row.total_disk_gb,
    health: row.health,
    status: row.status,
    lastSeenAt: row.last_seen_at,
    lastError: row.last_error,
    metrics: typeof row.metrics_json === 'string' ? JSON.parse(row.metrics_json) : row.metrics_json,
    createdAt: row.created_at
  };
}

function publicNode(node) {
  const { agentToken, ...safe } = node;
  return safe;
}

async function listNodes() {
  const [rows] = await db().query('SELECT * FROM nodes ORDER BY created_at ASC');
  return rows.map(mapNode);
}

async function getNode(id) {
  const [rows] = await db().execute('SELECT * FROM nodes WHERE id = ?', [id]);
  return rows[0] ? mapNode(rows[0]) : null;
}

async function createNode(body) {
  const node = {
    id: id('node'),
    name: String(body.name),
    publicIp: String(body.publicIp),
    agentUrl: String(body.agentUrl).replace(/\/$/, ''),
    agentToken: String(body.agentToken),
    natCidr: String(body.natCidr),
    portStart: assertPort(body.portStart),
    portEnd: assertPort(body.portEnd),
    totalCpu: Number(body.totalCpu || 0),
    totalMemoryMb: Number(body.totalMemoryMb || 0),
    totalDiskGb: Number(body.totalDiskGb || 0)
  };
  if (node.portEnd < node.portStart) throw new Error('端口池结束端口必须大于开始端口');
  const info = await agentCall(node, '/api/info', {});
  node.totalCpu ||= info.cpus || 0;
  node.totalMemoryMb ||= info.memoryMb || 0;
  node.totalDiskGb ||= Math.floor((info.disk?.total || 0) / 1024 / 1024 / 1024);
  await db().execute(
    `INSERT INTO nodes (id, name, public_ip, agent_url, agent_token, nat_cidr, port_start, port_end, total_cpu, total_memory_mb, total_disk_gb, health, status, last_seen_at, metrics_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online', 'active', NOW(), ?, NOW())`,
    [node.id, node.name, node.publicIp, node.agentUrl, node.agentToken, node.natCidr, node.portStart, node.portEnd, node.totalCpu, node.totalMemoryMb, node.totalDiskGb, JSON.stringify(info)]
  );
  await logOperation({ action: 'node.add', status: 'ok', message: `添加物理机 ${node.name}`, nodeId: node.id, output: info });
  return { node: publicNode({ ...node, health: 'online', metrics: info }), info };
}

async function updateNode(nodeId, body) {
  const current = await getNode(nodeId);
  if (!current) throw new Error('物理机不存在');
  const node = {
    name: body.name !== undefined ? String(body.name) : current.name,
    publicIp: body.publicIp !== undefined ? String(body.publicIp) : current.publicIp,
    agentUrl: body.agentUrl !== undefined ? String(body.agentUrl).replace(/\/$/, '') : current.agentUrl,
    agentToken: body.agentToken ? String(body.agentToken) : current.agentToken,
    natCidr: body.natCidr !== undefined ? String(body.natCidr) : current.natCidr,
    portStart: body.portStart !== undefined && body.portStart !== '' ? assertPort(body.portStart) : current.portStart,
    portEnd: body.portEnd !== undefined && body.portEnd !== '' ? assertPort(body.portEnd) : current.portEnd,
    totalCpu: body.totalCpu !== undefined && body.totalCpu !== '' ? Number(body.totalCpu) : current.totalCpu,
    totalMemoryMb: body.totalMemoryMb !== undefined && body.totalMemoryMb !== '' ? Number(body.totalMemoryMb) : current.totalMemoryMb,
    totalDiskGb: body.totalDiskGb !== undefined && body.totalDiskGb !== '' ? Number(body.totalDiskGb) : current.totalDiskGb,
    status: body.status !== undefined ? String(body.status) : current.status
  };
  if (node.portEnd < node.portStart) throw new Error('端口池结束端口必须大于开始端口');
  await db().execute(
    `UPDATE nodes SET name = ?, public_ip = ?, agent_url = ?, agent_token = ?, nat_cidr = ?, port_start = ?, port_end = ?, total_cpu = ?, total_memory_mb = ?, total_disk_gb = ?, status = ?, updated_at = NOW() WHERE id = ?`,
    [node.name, node.publicIp, node.agentUrl, node.agentToken, node.natCidr, node.portStart, node.portEnd, node.totalCpu, node.totalMemoryMb, node.totalDiskGb, node.status, nodeId]
  );
  await logOperation({ action: 'node.update', status: 'ok', message: `更新物理机 ${node.name}`, nodeId });
  return publicNode(await getNode(nodeId));
}

async function deleteNode(nodeId) {
  const node = await getNode(nodeId);
  if (!node) throw new Error('物理机不存在');
  const [[instanceRows], [mappingRows], [reservationRows]] = await Promise.all([
    db().execute('SELECT COUNT(*) count FROM instances WHERE node_id = ?', [nodeId]),
    db().execute('SELECT COUNT(*) count FROM port_mappings WHERE node_id = ?', [nodeId]),
    db().execute('SELECT COUNT(*) count FROM port_reservations WHERE node_id = ?', [nodeId])
  ]);
  const instances = Number(instanceRows[0]?.count || 0);
  const mappings = Number(mappingRows[0]?.count || 0);
  const reservations = Number(reservationRows[0]?.count || 0);
  if (instances || mappings || reservations) {
    const error = new Error(`物理机仍有关联数据：实例 ${instances} 个，端口映射 ${mappings} 个，端口预留 ${reservations} 个。请先清空实例数据。`);
    error.statusCode = 400;
    throw error;
  }
  await db().execute('DELETE FROM nodes WHERE id = ?', [nodeId]);
  await logOperation({ action: 'node.delete', status: 'ok', message: `删除物理机 ${node.name}`, nodeId });
  return { ok: true };
}

function cidrCapacity(cidr) {
  const bits = Number(String(cidr).split('/')[1]);
  if (!Number.isInteger(bits)) return 248;
  return Math.max(0, 2 ** (32 - bits) - 3);
}

async function allocations(nodeId) {
  const [[instanceSum], [portRows], [ipRows]] = await Promise.all([
    db().query("SELECT COALESCE(SUM(cpu),0) cpu, COALESCE(SUM(memory_mb),0) memoryMb, COALESCE(SUM(disk_gb),0) diskGb, COUNT(*) instances FROM instances WHERE node_id = ? AND status != 'deleted'", [nodeId]),
    db().query('SELECT COUNT(*) ports FROM (SELECT ssh_port public_port FROM instances WHERE node_id = ? UNION SELECT public_port FROM port_mappings WHERE node_id = ?) x', [nodeId, nodeId]),
    db().query("SELECT COUNT(DISTINCT ip_index) ips FROM instances WHERE node_id = ? AND status != 'deleted'", [nodeId])
  ]);
  return { cpu: Number(instanceSum[0].cpu), memoryMb: Number(instanceSum[0].memoryMb), diskGb: Number(instanceSum[0].diskGb), instances: Number(instanceSum[0].instances), ports: Number(portRows[0].ports), ips: Number(ipRows[0].ips) };
}

async function remaining(node) {
  const used = await allocations(node.id);
  const totalPorts = node.portEnd - node.portStart + 1;
  const totalIps = cidrCapacity(node.natCidr);
  return { allocated: used, totalCpu: node.totalCpu, totalMemoryMb: node.totalMemoryMb, totalDiskGb: node.totalDiskGb, freeCpu: Math.max(0, node.totalCpu - used.cpu), freeMemoryMb: Math.max(0, node.totalMemoryMb - used.memoryMb), freeDiskGb: Math.max(0, node.totalDiskGb - used.diskGb), freePorts: Math.max(0, totalPorts - used.ports), freeIps: Math.max(0, totalIps - used.ips) };
}

async function listNodesWithRemaining() {
  const nodes = await listNodes();
  return Promise.all(nodes.map(async (node) => ({ ...publicNode(node), remaining: await remaining(node) })));
}

async function usedPorts(nodeId) {
  const [rows] = await db().query('SELECT ssh_port public_port FROM instances WHERE node_id = ? UNION SELECT public_port FROM port_mappings WHERE node_id = ? UNION SELECT public_port FROM port_reservations WHERE node_id = ?', [nodeId, nodeId, nodeId]);
  return new Set(rows.map((row) => row.public_port));
}

async function allocatePort(node) {
  const used = await usedPorts(node.id);
  const available = [];
  for (let port = node.portStart; port <= node.portEnd; port += 1) if (!used.has(port)) available.push(port);
  if (available.length) return available[Math.floor(Math.random() * available.length)];
  throw new Error('物理机端口池已满');
}

async function allocatePorts(node, count) {
  count = Number(count || 0);
  if (count <= 0) return [];
  const used = await usedPorts(node.id);
  const starts = [];
  for (let start = node.portStart; start <= node.portEnd - count + 1; start += 1) {
    let free = true;
    for (let offset = 0; offset < count; offset += 1) {
      if (used.has(start + offset)) {
        free = false;
        break;
      }
    }
    if (free) starts.push(start);
  }
  if (!starts.length) throw new Error('物理机端口池没有足够的连续端口');
  const start = starts[Math.floor(Math.random() * starts.length)];
  return Array.from({ length: count }, (_, index) => start + index);
}

async function allocateIp(node) {
  const [rows] = await db().execute('SELECT ip_index FROM instances WHERE node_id = ?', [node.id]);
  const used = new Set(rows.map((row) => row.ip_index));
  for (let index = 2; index < 250; index += 1) if (!used.has(index)) return { ipIndex: index, internalIp: cidrHost(node.natCidr, index) };
  throw new Error('物理机 NAT 网段可用 IP 已满');
}

async function pickNode(requestedNodeId) {
  if (requestedNodeId) return getNode(requestedNodeId);
  const nodes = (await listNodes()).filter((node) => node.status !== 'disabled' && node.health !== 'offline');
  const scored = await Promise.all(nodes.map(async (node) => ({ node, remaining: await remaining(node) })));
  scored.sort((a, b) => (b.remaining.freeMemoryMb + b.remaining.freeDiskGb * 128 + b.remaining.freeCpu * 512) - (a.remaining.freeMemoryMb + a.remaining.freeDiskGb * 128 + a.remaining.freeCpu * 512));
  return scored[0]?.node || null;
}

async function refreshNodeMetrics() {
  const nodes = await listNodes();
  for (const node of nodes) {
    try {
      const metrics = await agentCall(node, '/api/metrics', {});
      await db().execute(db().sql.touchNodeOnline, [JSON.stringify(metrics), metrics.cpus || 0, metrics.memoryMb || 0, Math.floor((metrics.disk?.total || 0) / 1024 / 1024 / 1024), node.id]);
      await syncTraffic(node, metrics);
    } catch (error) {
      await db().execute("UPDATE nodes SET health = 'offline', last_error = ? WHERE id = ?", [error.message, node.id]);
    }
  }
}

async function syncTraffic(node, metrics) {
  const counters = metrics.trafficCounters || {};
  const month = new Date().toISOString().slice(0, 7);
  const [rows] = await db().execute('SELECT * FROM instances WHERE node_id = ?', [node.id]);
  for (const instance of rows) {
    if (instance.status === 'expired') continue;
    const current = Number(counters[instance.container_name] || 0);
    const previous = Number(instance.last_traffic_bytes || 0);
    const delta = current >= previous ? current - previous : current;
    const monthBytes = instance.traffic_month === month ? Number(instance.month_traffic_bytes || 0) + delta : delta;
    let status = instance.status;
    if (instance.traffic_month !== month && status === 'traffic_limited') {
      await require('./instances').resumeTraffic(require('./instances').mapInstance({ ...instance, month_traffic_bytes: 0, last_traffic_bytes: current }), 'traffic_reset').catch((error) => logOperation({ action: 'instance.traffic.resume', status: 'error', message: error.message, nodeId: node.id, instanceId: instance.id }));
      status = 'running';
    }
    if (instance.traffic_limit_gb && monthBytes > instance.traffic_limit_gb * 1024 ** 3 && status !== 'traffic_limited') {
      await require('./instances').suspendTraffic(require('./instances').mapInstance(instance), 'traffic').catch((error) => logOperation({ action: 'instance.traffic.suspend', status: 'error', message: error.message, nodeId: node.id, instanceId: instance.id }));
      status = 'traffic_limited';
    }
    await db().execute('UPDATE instances SET traffic_month = ?, month_traffic_bytes = ?, last_traffic_bytes = ?, status = ? WHERE id = ?', [month, monthBytes, current, status, instance.id]);
  }
}

module.exports = { allocateIp, allocatePort, allocatePorts, createNode, deleteNode, getNode, listNodes, listNodesWithRemaining, pickNode, publicNode, refreshNodeMetrics, remaining, updateNode };
