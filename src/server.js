const fs = require('fs');
const http = require('http');
const path = require('path');
const { assertPort } = require('./common');
const { loadConfig } = require('./config');
const { initDb } = require('./db');
const { parseJson, sendJson, sendText } = require('./http');
const auth = require('./services/auth');
const checkins = require('./services/checkins');
const instances = require('./services/instances');
const lifecycle = require('./services/lifecycle');
const logs = require('./services/logs');
const nodes = require('./services/nodes');
const orders = require('./services/orders');
const ports = require('./services/ports');
const products = require('./services/products');
const users = require('./services/users');

let config;
let metricsRunning = false;
let lifecycleRunning = false;

function requireFields(body, fields) {
  for (const field of fields) {
    if (body[field] === undefined || body[field] === null || body[field] === '') {
      const error = new Error(`缺少必填字段：${field}`);
      error.statusCode = 400;
      throw error;
    }
  }
}

async function parsePayload(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  if (String(req.headers['content-type'] || '').includes('application/json')) return JSON.parse(raw);
  return Object.fromEntries(new URLSearchParams(raw).entries());
}

async function state() {
  await lifecycle.scan(config);
  const [nodeList, instanceList, portList, operationList] = await Promise.all([
    nodes.listNodesWithRemaining(),
    instances.listInstances(),
    ports.listMappings(),
    logs.listLogs()
  ]);
  return { nodes: nodeList, instances: instanceList, portMappings: portList, operations: operationList };
}

async function handleApi(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const method = req.method;

  if (method === 'GET' && url.pathname === '/api/public/products') return sendJson(res, 200, { products: await products.listProducts() });

  if (method === 'POST' && url.pathname === '/api/user/register/code') {
    const body = await parseJson(req);
    requireFields(body, ['email']);
    return sendJson(res, 200, await users.sendRegisterCode(config, body.email));
  }

  if (method === 'POST' && url.pathname === '/api/user/register') {
    const body = await parseJson(req);
    requireFields(body, ['email', 'code']);
    return sendJson(res, 201, await users.register(config, body.email, body.code, body.inviteCode));
  }

  if (method === 'POST' && url.pathname === '/api/user/login') {
    const body = await parseJson(req);
    requireFields(body, ['email', 'password']);
    const session = await users.login(config, body.email, body.password);
    if (!session) return sendJson(res, 401, { error: '邮箱或密码错误' });
    res.setHeader('set-cookie', users.userCookieHeader(config, session.token, session.expiresAt));
    return sendJson(res, 200, { ok: true, user: session.user, expiresAt: session.expiresAt });
  }

  if (method === 'POST' && url.pathname === '/api/user/logout') {
    await users.logout(config, req);
    res.setHeader('set-cookie', users.clearUserCookie(config));
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && url.pathname === '/api/user/me') {
    const user = await users.currentUser(config, req);
    return sendJson(res, user ? 200 : 401, user ? { user, config: { appName: config.site?.name || 'Xiaoji Cloud' } } : { error: 'Unauthorized' });
  }

  if (url.pathname.startsWith('/api/user/')) {
    const user = await users.requireUser(config, req);
    if (method === 'GET' && url.pathname === '/api/user/dashboard') {
      await lifecycle.scan(config);
      const [orderList, instanceList, checkinStatus, productList] = await Promise.all([orders.listOrders(user.id), orders.listUserInstances(user.id), checkins.status(user.id), products.listProducts()]);
      return sendJson(res, 200, { user, orders: orderList, instances: instanceList, checkin: checkinStatus, products: productList });
    }
    if (method === 'GET' && url.pathname === '/api/user/order-options') {
      const [productList, nodeList] = await Promise.all([products.listProducts(), nodes.listNodesWithRemaining()]);
      return sendJson(res, 200, { user, products: productList, nodes: nodeList.filter((node) => node.status !== 'disabled' && node.health !== 'offline') });
    }
    if (method === 'POST' && url.pathname === '/api/user/checkin') return sendJson(res, 200, await checkins.checkin(config, user.id));
    if (method === 'POST' && url.pathname === '/api/user/orders') {
      const body = await parseJson(req);
      requireFields(body, ['productId']);
      return sendJson(res, 201, { order: await orders.createOrder(user, body.productId, body.nodeId, body.instanceId) });
    }
    if (method === 'POST' && url.pathname === '/api/user/renew') {
      const body = await parseJson(req);
      requireFields(body, ['instanceId']);
      return sendJson(res, 201, { order: await orders.createRenewOrder(user, body.instanceId) });
    }
    const payMatch = url.pathname.match(/^\/api\/user\/orders\/([^/]+)\/pay$/);
    if (method === 'POST' && payMatch) {
      const body = await parseJson(req);
      return sendJson(res, 200, await orders.createPayUrl(config, user, payMatch[1], body.type || 'alipay'));
    }
    const balancePayMatch = url.pathname.match(/^\/api\/user\/orders\/([^/]+)\/balance-pay$/);
    if (method === 'POST' && balancePayMatch) return sendJson(res, 200, await orders.payWithBalance(user, balancePayMatch[1]));
    if (method === 'POST' && url.pathname === '/api/user/ports') {
      const body = await parseJson(req);
      requireFields(body, ['instanceId', 'publicPort', 'internalPort']);
      return sendJson(res, 201, { mapping: await ports.createUserDualMapping(user.id, body) });
    }
  }

  if ((method === 'GET' || method === 'POST') && url.pathname === '/api/pay/notify') {
    const body = method === 'POST' ? await parsePayload(req) : {};
    const params = Object.fromEntries(url.searchParams.entries());
    const result = await orders.markPaid(config, { ...params, ...body });
    return result.ok ? sendText(res, 200, 'success') : sendText(res, 400, 'fail');
  }

  if (method === 'GET' && url.pathname === '/api/pay/return') {
    const params = Object.fromEntries(url.searchParams.entries());
    try {
      await orders.syncPaidReturn(config, params);
    } catch (error) {
      console.error(`pay return sync failed: ${error.message}`);
    }
    res.writeHead(302, { location: '/panel.html?paid=1' });
    return res.end();
  }

  if (method === 'POST' && url.pathname === '/api/auth/login') {
    const body = await parseJson(req);
    requireFields(body, ['username', 'password']);
    const session = await auth.login(config, body.username, body.password);
    if (!session) return sendJson(res, 401, { error: '账号或密码错误' });
    res.setHeader('set-cookie', auth.cookieHeader(config, session.token, session.expiresAt));
    return sendJson(res, 200, { ok: true, username: session.username, expiresAt: session.expiresAt });
  }

  if (method === 'POST' && url.pathname === '/api/auth/logout') {
    await auth.logout(config, req);
    res.setHeader('set-cookie', `${config.security.cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return sendJson(res, 200, { ok: true });
  }

  const user = await auth.requireUser(config, req);

  if (method === 'GET' && url.pathname === '/api/auth/me') {
    return sendJson(res, 200, { username: user.username, config: { appName: 'NAT 管理后台', uiRefreshIntervalMs: 10000 } });
  }

  if (method === 'POST' && url.pathname === '/api/auth/password') {
    const body = await parseJson(req);
    requireFields(body, ['currentPassword', 'newPassword']);
    await auth.changePassword(user.username, body.currentPassword, body.newPassword);
    await logs.logOperation({ action: 'admin.password', status: 'ok', message: `管理员 ${user.username} 修改密码` });
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && url.pathname === '/api/state') return sendJson(res, 200, await state());

  if (method === 'GET' && url.pathname === '/api/admin/store') {
    await lifecycle.scan(config);
    const [userList, productList, orderList] = await Promise.all([users.listUsers(), products.listProducts(true), orders.listAllOrders()]);
    return sendJson(res, 200, { users: userList, products: productList, orders: orderList });
  }

  if (method === 'POST' && url.pathname === '/api/admin/products') {
    const body = await parseJson(req);
    requireFields(body, ['name', 'region', 'cpu', 'memoryMb', 'diskGb', 'price']);
    return sendJson(res, 201, { product: await products.createProduct(body) });
  }

  const adminProductMatch = url.pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
  if (method === 'PUT' && adminProductMatch) {
    const body = await parseJson(req);
    return sendJson(res, 200, { product: await products.updateProduct(adminProductMatch[1], body) });
  }
  if (method === 'DELETE' && adminProductMatch) return sendJson(res, 200, await products.deleteProduct(adminProductMatch[1]));

  const adminUserMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (method === 'PUT' && adminUserMatch) {
    const body = await parseJson(req);
    return sendJson(res, 200, { user: await users.updateUser(adminUserMatch[1], body) });
  }

  if (method === 'POST' && url.pathname === '/api/metrics/refresh') {
    await nodes.refreshNodeMetrics();
    return sendJson(res, 200, { ok: true, nodes: await nodes.listNodesWithRemaining() });
  }

  if (method === 'POST' && url.pathname === '/api/lifecycle/scan') {
    return sendJson(res, 200, await lifecycle.scan(config));
  }

  if (method === 'POST' && url.pathname === '/api/nodes') {
    const body = await parseJson(req);
    requireFields(body, ['name', 'publicIp', 'agentUrl', 'agentToken', 'natCidr', 'portStart', 'portEnd']);
    return sendJson(res, 201, await nodes.createNode(body));
  }

  const nodeEdit = url.pathname.match(/^\/api\/nodes\/([^/]+)$/);
  if (method === 'PUT' && nodeEdit) {
    const body = await parseJson(req);
    return sendJson(res, 200, { node: await nodes.updateNode(nodeEdit[1], body) });
  }
  if (method === 'DELETE' && nodeEdit) return sendJson(res, 200, await nodes.deleteNode(nodeEdit[1]));

  const nodeClear = url.pathname.match(/^\/api\/nodes\/([^/]+)\/clear-instances$/);
  if (method === 'POST' && nodeClear) return sendJson(res, 200, await instances.clearNodeInstances(nodeClear[1]));

  if (method === 'POST' && url.pathname === '/api/instances') {
    const body = await parseJson(req);
    requireFields(body, ['name', 'image', 'cpu', 'memoryMb', 'diskGb']);
    return sendJson(res, 201, await instances.createInstance(body));
  }

  const instanceDelete = url.pathname.match(/^\/api\/instances\/([^/]+)$/);
  if (method === 'DELETE' && instanceDelete) return sendJson(res, 200, await instances.deleteInstance(instanceDelete[1]));

  if (method === 'POST' && url.pathname === '/api/ports') {
    const body = await parseJson(req);
    requireFields(body, ['instanceId', 'internalPort', 'protocol']);
    if (body.publicPort) body.publicPort = assertPort(body.publicPort);
    return sendJson(res, 201, { mapping: await ports.createMapping(body) });
  }

  const portDelete = url.pathname.match(/^\/api\/ports\/([^/]+)$/);
  if (method === 'DELETE' && portDelete) return sendJson(res, 200, await ports.deleteMapping(portDelete[1]));

  const adminOrderDelete = url.pathname.match(/^\/api\/admin\/orders\/([^/]+)$/);
  if (method === 'DELETE' && adminOrderDelete) return sendJson(res, 200, await orders.deleteOrder(adminOrderDelete[1]));

  return sendJson(res, 404, { error: '接口不存在' });
}

function serveStatic(req, res) {
  const cleanPath = new URL(req.url, `http://${req.headers.host}`).pathname;
  if (cleanPath === '/runtime/agent.js') return sendText(res, 200, fs.readFileSync(path.join(process.cwd(), 'src', 'agent.js')), 'application/javascript; charset=utf-8');
  if (cleanPath === '/runtime/common.js') return sendText(res, 200, fs.readFileSync(path.join(process.cwd(), 'src', 'common.js')), 'application/javascript; charset=utf-8');
  const publicDir = path.join(process.cwd(), 'public');
  const filePath = path.join(publicDir, cleanPath === '/' ? 'index.html' : cleanPath);
  if (!filePath.startsWith(publicDir)) return sendText(res, 403, 'Forbidden');
  if (!fs.existsSync(filePath)) return sendText(res, 404, 'Not found');
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8' };
  return sendText(res, 200, fs.readFileSync(filePath), types[path.extname(filePath)] || 'application/octet-stream');
}

async function metricsJob() {
  if (metricsRunning) return;
  metricsRunning = true;
  try {
    await nodes.refreshNodeMetrics();
  } catch (error) {
    console.error(`metrics refresh failed: ${error.message}`);
  } finally {
    metricsRunning = false;
  }
}

async function lifecycleJob() {
  if (lifecycleRunning) return;
  lifecycleRunning = true;
  try {
    await lifecycle.scan(config);
  } catch (error) {
    console.error(`lifecycle scan failed: ${error.message}`);
  } finally {
    lifecycleRunning = false;
  }
}

async function start() {
  config = loadConfig();
  await initDb(config);
  await orders.resumeProvisioning();
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url.startsWith('/api/')) return await handleApi(req, res);
      return serveStatic(req, res);
    } catch (error) {
      return sendJson(res, error.statusCode || 500, { error: error.message });
    }
  });
  server.listen(config.server.port, config.server.host, () => {
    console.log(`NAT panel listening on http://${config.server.host}:${config.server.port}`);
    console.log('storage driver: mysql');
  });
  if (config.server.metricsIntervalMs > 0) {
    setInterval(metricsJob, config.server.metricsIntervalMs).unref();
    setTimeout(metricsJob, 2500).unref();
  }
  if (config.lifecycle?.scanIntervalMs > 0) {
    setInterval(lifecycleJob, config.lifecycle.scanIntervalMs).unref();
    setTimeout(lifecycleJob, 1000).unref();
  }
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
