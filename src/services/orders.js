const crypto = require('crypto');
const { id } = require('../common');
const { db, toMysqlDateTime } = require('../db');
const instances = require('./instances');
const { getProduct } = require('./products');

const provisioning = new Set();

function mapOrder(row) {
  return {
    id: row.id,
    userId: row.user_id,
    productId: row.product_id,
    product: typeof row.product_snapshot === 'string' ? JSON.parse(row.product_snapshot) : row.product_snapshot,
    amount: Number(row.amount || 0),
    status: row.status,
    payType: row.pay_type,
    tradeNo: row.trade_no,
    instanceId: row.instance_id,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    paidAt: row.paid_at
  };
}

function expiresAtFor(product, from = new Date()) {
  const date = new Date(from);
  const cycle = String(product.billingCycle || product.billing_cycle || 'monthly');
  if (cycle === 'hourly') date.setHours(date.getHours() + 1);
  else if (cycle === 'once') date.setFullYear(date.getFullYear() + 100);
  else date.setMonth(date.getMonth() + 1);
  return date.toISOString();
}

async function createOrder(user, productId, nodeId = '', instanceId = '') {
  const product = await getProduct(productId);
  if (!product || product.status !== 'active') {
    const error = new Error('商品不存在或已下架');
    error.statusCode = 404;
    throw error;
  }
  const productType = product.productType || 'instance';
  if (productType !== 'instance') {
    const instance = await instances.getInstance(instanceId);
    if (!instance || instance.userId !== user.id) {
      const error = new Error('请选择要加购的实例');
      error.statusCode = 400;
      throw error;
    }
    const snapshot = { ...product, targetInstanceId: instance.id, targetInstanceName: instance.name };
    const orderId = id('ord');
    await db().execute(
      `INSERT INTO orders (id, user_id, product_id, product_snapshot, amount, status, instance_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, NOW(), NOW())`,
      [orderId, user.id, product.id, JSON.stringify(snapshot), product.price, instance.id]
    );
    return getOrderForUser(user.id, orderId);
  }
  let selectedNode = null;
  if (nodeId) {
    const nodes = require('./nodes');
    selectedNode = await nodes.getNode(nodeId);
    if (!selectedNode || selectedNode.status === 'disabled' || selectedNode.health === 'offline') {
      const error = new Error('所选物理机不可用');
      error.statusCode = 400;
      throw error;
    }
  }
  const snapshot = selectedNode ? { ...product, selectedNodeId: selectedNode.id, selectedNodeName: selectedNode.name, selectedNodePublicIp: selectedNode.publicIp } : product;
  const orderId = id('ord');
  await db().execute(
    `INSERT INTO orders (id, user_id, product_id, product_snapshot, amount, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', NOW(), NOW())`,
    [orderId, user.id, product.id, JSON.stringify(snapshot), product.price]
  );
  return getOrderForUser(user.id, orderId);
}

async function createRenewOrder(user, instanceId) {
  const instance = await instances.getInstance(instanceId);
  if (!instance || instance.userId !== user.id) {
    const error = new Error('实例不存在');
    error.statusCode = 404;
    throw error;
  }
  const sourceOrder = instance.orderId ? await getOrder(instance.orderId) : null;
  const product = sourceOrder?.product || null;
  if (!product?.id) throw new Error('找不到实例原套餐，无法续费');
  const snapshot = { ...product, renewInstanceId: instance.id, renewInstanceName: instance.name };
  const orderId = id('ord');
  await db().execute(
    `INSERT INTO orders (id, user_id, product_id, product_snapshot, amount, status, instance_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, NOW(), NOW())`,
    [orderId, user.id, product.id, JSON.stringify(snapshot), product.price, instance.id]
  );
  return getOrderForUser(user.id, orderId);
}

async function listOrders(userId) {
  const [rows] = await db().execute('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC', [userId]);
  return rows.map(mapOrder);
}

async function listAllOrders() {
  const [rows] = await db().query('SELECT orders.*, users.email user_email FROM orders LEFT JOIN users ON users.id = orders.user_id ORDER BY orders.created_at DESC');
  return rows.map((row) => ({ ...mapOrder(row), userEmail: row.user_email }));
}

async function getOrderForUser(userId, orderId) {
  const [rows] = await db().execute('SELECT * FROM orders WHERE id = ? AND user_id = ?', [orderId, userId]);
  return rows[0] ? mapOrder(rows[0]) : null;
}

async function getOrder(orderId) {
  const [rows] = await db().execute('SELECT * FROM orders WHERE id = ?', [orderId]);
  return rows[0] ? mapOrder(rows[0]) : null;
}

function epaySign(params, key) {
  const text = Object.keys(params).filter((name) => params[name] !== '' && params[name] !== undefined && params[name] !== null && name !== 'sign' && name !== 'sign_type').sort().map((name) => `${name}=${params[name]}`).join('&') + key;
  return crypto.createHash('md5').update(text).digest('hex');
}

async function createPayUrl(config, user, orderId, type = 'alipay') {
  const order = await getOrderForUser(user.id, orderId);
  if (!order) {
    const error = new Error('订单不存在');
    error.statusCode = 404;
    throw error;
  }
  if (order.status !== 'pending') return { paid: true, order };
  const remotePaid = await queryRemotePaid(config, order).catch(() => false);
  if (remotePaid) return { paid: true, ...(await markOrderPaid(order.id)) };
  if (!config.epay?.apiUrl || !config.epay?.pid || !config.epay?.key) {
    const error = new Error('易支付配置未完成');
    error.statusCode = 500;
    throw error;
  }
  const baseUrl = String(config.site?.baseUrl || '').replace(/\/$/, '');
  const params = {
    pid: config.epay.pid,
    type,
    out_trade_no: order.id,
    notify_url: config.epay.notifyUrl || `${baseUrl}/api/pay/notify`,
    return_url: config.epay.returnUrl || `${baseUrl}/api/pay/return`,
    name: order.product.name,
    money: order.amount.toFixed(2),
    clientip: '',
    device: 'pc'
  };
  params.sign = epaySign(params, config.epay.key);
  params.sign_type = 'MD5';
  await db().execute('UPDATE orders SET pay_type = ?, trade_no = ?, updated_at = NOW() WHERE id = ?', [type, order.id, order.id]);
  return { payUrl: `${config.epay.apiUrl}?${new URLSearchParams(params).toString()}`, order };
}

async function payWithBalance(user, orderId) {
  const order = await getOrderForUser(user.id, orderId);
  if (!order) {
    const error = new Error('订单不存在');
    error.statusCode = 404;
    throw error;
  }
  if (order.status !== 'pending') return { paid: true, order };
  const [result] = await db().execute('UPDATE users SET balance = balance - ?, updated_at = NOW() WHERE id = ? AND balance >= ?', [order.amount, user.id, order.amount]);
  if (!result.affectedRows) {
    const error = new Error('余额不足');
    error.statusCode = 400;
    throw error;
  }
  return markOrderPaid(order.id);
}

async function markPaid(config, params) {
  if (params.sign !== epaySign(params, config.epay.key)) {
    const error = new Error('易支付签名校验失败');
    error.statusCode = 400;
    throw error;
  }
  if (params.trade_status && params.trade_status !== 'TRADE_SUCCESS') return { ok: true, ignored: true };
  const order = await getOrder(params.out_trade_no);
  if (!order) throw new Error('订单不存在');
  if (['paid', 'provisioning', 'provisioned'].includes(order.status)) {
    enqueueProvision(order.id);
    return { ok: true, order };
  }
  return markOrderPaid(order.id);
}

async function syncPaidReturn(config, params) {
  return markPaid(config, params);
}

async function queryRemotePaid(config, order) {
  if (!config.epay?.pid || !config.epay?.key) return false;
  const apiUrl = config.epay.queryUrl || String(config.epay.apiUrl || '').replace(/submit\.php(?:\?.*)?$/i, 'api.php');
  if (!apiUrl || apiUrl === config.epay.apiUrl) return false;
  const url = new URL(apiUrl);
  url.searchParams.set('act', 'order');
  url.searchParams.set('pid', config.epay.pid);
  url.searchParams.set('key', config.epay.key);
  url.searchParams.set('out_trade_no', order.id);
  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) return false;
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { return /TRADE_SUCCESS|已完成|已支付/i.test(text); }
  return data.status === 1 || data.code === 1 || data.trade_status === 'TRADE_SUCCESS' || data.status === 'TRADE_SUCCESS';
}

async function markOrderPaid(orderId) {
  await db().execute("UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW() WHERE id = ?", [orderId]);
  enqueueProvision(orderId);
  return { ok: true, order: await getOrder(orderId) };
}

function enqueueProvision(orderId) {
  if (!orderId || provisioning.has(orderId)) return;
  provisioning.add(orderId);
  setTimeout(async () => {
    try {
      await provisionOrder(orderId);
    } catch (error) {
      await db().execute("UPDATE orders SET status = 'provision_error', updated_at = NOW() WHERE id = ?", [orderId]).catch(() => null);
      console.error(`order provision failed ${orderId}: ${error.message}`);
    } finally {
      provisioning.delete(orderId);
    }
  }, 10).unref();
}

async function provisionOrder(orderId) {
  const order = await getOrder(orderId);
  if (!order || order.status === 'provisioned') return { ok: true, order };
  if (!['paid', 'provisioning'].includes(order.status)) return { ok: true, order };
  const existing = await instancesByOrder(order.id);
  if (existing[0]) {
    await ensureExtraPorts(existing[0], order.product);
    await db().execute("UPDATE orders SET status = 'provisioned', instance_id = ?, updated_at = NOW() WHERE id = ?", [existing[0].id, order.id]);
    return { ok: true, order: await getOrder(order.id), instance: existing[0] };
  }
  await db().execute("UPDATE orders SET status = 'provisioning', updated_at = NOW() WHERE id = ? AND status != 'provisioned'", [order.id]);
  const product = order.product;
  const productType = product.productType || 'instance';
  if (productType === 'extra_ports') {
    const instance = await instances.getInstance(product.targetInstanceId || order.instanceId);
    if (!instance || instance.userId !== order.userId) throw new Error('加购实例不存在');
    await addExtraPorts(instance, Number(product.extraPortQuota || 0));
    await db().execute("UPDATE orders SET status = 'provisioned', instance_id = ?, updated_at = NOW() WHERE id = ?", [instance.id, order.id]);
    return { ok: true, order: await getOrder(order.id), instance };
  }
  if (productType === 'extra_traffic') {
    const instance = await instances.getInstance(product.targetInstanceId || order.instanceId);
    if (!instance || instance.userId !== order.userId) throw new Error('加购实例不存在');
    await db().execute('UPDATE instances SET traffic_limit_gb = traffic_limit_gb + ?, updated_at = NOW() WHERE id = ?', [Number(product.trafficLimitGb || 0), instance.id]);
    await db().execute("UPDATE orders SET status = 'provisioned', instance_id = ?, updated_at = NOW() WHERE id = ?", [instance.id, order.id]);
    return { ok: true, order: await getOrder(order.id), instance: await instances.getInstance(instance.id) };
  }
  if (product.renewInstanceId) {
    const renewed = await instances.renewInstance(product.renewInstanceId, product);
    await db().execute("UPDATE orders SET status = 'provisioned', instance_id = ?, expires_at = ?, updated_at = NOW() WHERE id = ?", [renewed.id, toMysqlDateTime(renewed.expiresAt), order.id]);
    return { ok: true, order: await getOrder(order.id), instance: renewed };
  }
  const expiresAt = expiresAtFor(product, order.paidAt || new Date());
  const result = await instances.createInstance({
    userId: order.userId,
    orderId: order.id,
    nodeId: product.selectedNodeId,
    name: `${product.region.toLowerCase()}-${order.id.slice(-6)}`,
    image: product.image,
    cpu: product.cpu,
    memoryMb: product.memoryMb,
    diskGb: product.diskGb,
    trafficLimitGb: product.trafficLimitGb,
    bandwidthInMbit: product.bandwidthInMbit,
    bandwidthOutMbit: product.bandwidthOutMbit,
    extraPortQuota: product.extraPortQuota,
    initialPorts: product.initialPorts,
    expiresAt
  });
  await db().execute("UPDATE orders SET status = 'provisioned', instance_id = ?, expires_at = ?, updated_at = NOW() WHERE id = ?", [result.instance.id, toMysqlDateTime(expiresAt), order.id]);
  return { ok: true, order: await getOrder(order.id), instance: result.instance };
}

async function instancesByOrder(orderId) {
  const [rows] = await db().execute('SELECT * FROM instances WHERE order_id = ? ORDER BY created_at DESC', [orderId]);
  return rows.map(instances.mapInstance);
}

async function ensureExtraPorts(instance, product) {
  const expected = Number(product.extraPortQuota || 0);
  if (!expected) return;
  const [rows] = await db().execute('SELECT COUNT(*) count FROM port_reservations WHERE instance_id = ?', [instance.id]);
  const current = Number(rows[0]?.count || 0);
  if (current >= expected) return;
  const nodes = require('./nodes');
  const node = await nodes.getNode(instance.nodeId);
  const extraPorts = await nodes.allocatePorts(node, expected - current);
  const { id } = require('../common');
  for (const publicPort of extraPorts) await db().execute('INSERT INTO port_reservations (id, node_id, user_id, instance_id, public_port, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())', [id('rport'), instance.nodeId, instance.userId || '', instance.id, publicPort, 'reserved']);
}

async function addExtraPorts(instance, count) {
  count = Number(count || 0);
  if (count <= 0) return;
  const nodes = require('./nodes');
  const node = await nodes.getNode(instance.nodeId);
  const extraPorts = await nodes.allocatePorts(node, count);
  const { id } = require('../common');
  for (const publicPort of extraPorts) await db().execute('INSERT INTO port_reservations (id, node_id, user_id, instance_id, public_port, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())', [id('rport'), instance.nodeId, instance.userId || '', instance.id, publicPort, 'reserved']);
}

async function resumeProvisioning() {
  const [rows] = await db().query("SELECT id FROM orders WHERE status IN ('paid', 'provisioning') ORDER BY paid_at ASC, created_at ASC LIMIT 50");
  for (const row of rows) enqueueProvision(row.id);
}

async function deleteOrder(orderId) {
  const order = await getOrder(orderId);
  if (!order) throw new Error('订单不存在');
  if (order.instanceId) {
    const instance = await instances.getInstance(order.instanceId);
    if (instance) await instances.deleteInstance(order.instanceId);
  }
  await db().execute('DELETE FROM orders WHERE id = ?', [orderId]);
  return { ok: true };
}

async function listUserInstances(userId) {
  const [rows] = await db().execute('SELECT instances.*, nodes.public_ip node_public_ip FROM instances LEFT JOIN nodes ON nodes.id = instances.node_id WHERE instances.user_id = ? ORDER BY instances.created_at DESC', [userId]);
  const [mappingRows] = await db().execute('SELECT port_mappings.* FROM port_mappings JOIN instances ON instances.id = port_mappings.instance_id WHERE instances.user_id = ? ORDER BY port_mappings.created_at DESC', [userId]);
  const [reservationRows] = await db().execute('SELECT * FROM port_reservations WHERE user_id = ? ORDER BY public_port ASC', [userId]);
  const mappings = mappingRows.reduce((all, row) => {
    all[row.instance_id] ||= [];
    all[row.instance_id].push({ id: row.id, publicPort: row.public_port, internalPort: row.internal_port, protocol: row.protocol, comment: row.comment, type: String(row.comment || '').startsWith('user-') ? 'extra' : 'default', createdAt: row.created_at });
    return all;
  }, {});
  const reservations = reservationRows.reduce((all, row) => {
    all[row.instance_id] ||= [];
    all[row.instance_id].push({ id: row.id, publicPort: row.public_port, status: row.status, mappingId: row.mapping_id });
    return all;
  }, {});
  return rows.map((row) => ({ ...instances.mapInstance(row), nodePublicIp: row.node_public_ip, portMappings: mappings[row.id] || [], reservedPorts: reservations[row.id] || [] }));
}

module.exports = { createOrder, createPayUrl, createRenewOrder, deleteOrder, expiresAtFor, listAllOrders, listOrders, listUserInstances, markPaid, payWithBalance, resumeProvisioning, syncPaidReturn };
