const $ = (id) => document.getElementById(id);
let state = { nodes: [], instances: [], portMappings: [], operations: [] };
let store = { users: [], products: [], orders: [] };
let uiRefreshMs = 10000;

async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'request failed');
  return data;
}

function gb(bytes) { return (Number(bytes || 0) / 1024 / 1024 / 1024).toFixed(3); }
function money(value) { return Number(value || 0).toFixed(2); }
function fmtDate(value) {
  if (!value) return '-';
  const text = String(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return text;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}
function statusLabel(status) {
  return ({ pending: '待支付', paid: '已支付', provisioning: '开通中', provisioned: '已开通', provision_error: '开通失败', running: '运行中', creating: '创建中', error: '异常', expired: '已暂停', traffic_limited: '流量暂停', active: '正常', disabled: '已禁用', offline: '离线', online: '在线', unknown: '未知', ok: '成功', partial: '部分成功' })[status] || status || '-';
}
function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
function randomToken() { const b = new Uint8Array(24); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/[+/=]/g, '').slice(0, 32); }
function shellQuote(v) { return String(v).replace(/'/g, `'\''`); }

function toast(message, type = 'ok') {
  let box = $('toastBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toastBox';
    box.className = 'toast-box';
    document.body.appendChild(box);
  }
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.textContent = message;
  box.appendChild(item);
  setTimeout(() => item.classList.add('show'), 20);
  setTimeout(() => { item.classList.remove('show'); setTimeout(() => item.remove(), 220); }, 2600);
}

function confirmDialog(message, title = '确认操作') {
  return new Promise((resolve) => {
    const modal = document.createElement('div');
    modal.className = 'confirm-modal';
    modal.innerHTML = `<div class="confirm-card"><h3>${title}</h3><p>${message}</p><div class="confirm-actions"><button type="button" data-cancel>取消</button><button class="danger" type="button" data-ok>确认</button></div></div>`;
    modal.addEventListener('click', (event) => {
      if (event.target === modal || event.target.dataset.cancel !== undefined) { modal.remove(); resolve(false); }
      if (event.target.dataset.ok !== undefined) { modal.remove(); resolve(true); }
    });
    document.body.appendChild(modal);
  });
}

async function runAction(action, successMessage) {
  try {
    const result = await action();
    if (successMessage) toast(successMessage);
    return result;
  } catch (error) {
    toast(error.message, 'error');
    throw error;
  }
}

async function login(username, password) {
  await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
  await boot();
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST', body: '{}' });
  location.reload();
}

async function boot() {
  const me = await api('/api/auth/me');
  $('me').textContent = me.username || '';
  uiRefreshMs = me.config?.uiRefreshIntervalMs || 10000;
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  await Promise.all([refresh(), refreshStore()]);
  fillPanelUrl();
  setInterval(() => refresh().catch(() => {}), uiRefreshMs);
  setInterval(() => refreshStore().catch(() => {}), 5000);
}

async function refresh() {
  state = await api('/api/state');
  render();
}

async function refreshStore() {
  store = await api('/api/admin/store');
  renderStore();
}

function fillPanelUrl() {
  if ($('panelUrl') && !$('panelUrl').value) $('panelUrl').value = location.origin;
}

function showPage(page) {
  document.querySelectorAll('.page').forEach((el) => el.classList.remove('active'));
  document.querySelectorAll('.nav button').forEach((el) => el.classList.toggle('active', el.dataset.page === page));
  $(`page-${page}`)?.classList.add('active');
  const titles = { dashboard: ['总览', '查看物理机状态、资源容量和本月流量。'], nodes: ['物理机管理', '添加和检测物理机 Agent。'], instances: ['实例管理', '管理员手动创建和删除实例。'], ports: ['端口转发', '管理实例 NAT 端口。'], products: ['商品管理', '前台读取这里的套餐，后台可新增和上下架。'], orders: ['订单管理', '查看用户下单、支付和开通状态。'], users: ['用户管理', '查看注册用户和余额。'], installer: ['安装命令', '生成物理机 Agent 一键安装命令。'], logs: ['操作日志', '查看后台操作记录。'], settings: ['系统设置', '修改管理员密码。'] };
  const title = titles[page] || [page, ''];
  $('pageTitle').textContent = title[0];
  $('pageSubtitle').textContent = title[1];
  const url = new URL(location.href);
  url.searchParams.set('page', page);
  history.pushState({ page }, '', url);
}

function activatePage(page) {
  document.querySelectorAll('.page').forEach((el) => el.classList.remove('active'));
  document.querySelectorAll('.nav button').forEach((el) => el.classList.toggle('active', el.dataset.page === page));
  $(`page-${page}`)?.classList.add('active');
  const titles = { dashboard: ['总览', '查看物理机状态、资源容量和本月流量。'], nodes: ['物理机管理', '添加和检测物理机 Agent。'], instances: ['实例管理', '管理员手动创建和删除实例。'], ports: ['端口转发', '管理实例 NAT 端口。'], products: ['商品管理', '前台读取这里的套餐，后台可新增和上下架。'], orders: ['订单管理', '查看用户下单、支付和开通状态。'], users: ['用户管理', '查看注册用户和余额。'], installer: ['安装命令', '生成物理机 Agent 一键安装命令。'], logs: ['操作日志', '查看后台操作记录。'], settings: ['系统设置', '修改管理员密码。'] };
  const title = titles[page] || [page, ''];
  $('pageTitle').textContent = title[0];
  $('pageSubtitle').textContent = title[1];
}

function render() {
  $('kpiOnline').textContent = state.nodes.filter((n) => n.health === 'online').length;
  $('kpiInstances').textContent = state.instances.length;
  $('kpiPorts').textContent = state.nodes.reduce((sum, n) => sum + Number(n.remaining?.freePorts || 0), 0);
  $('kpiTraffic').textContent = `${gb(state.instances.reduce((sum, i) => sum + Number(i.monthTrafficBytes || 0), 0))} GB`;
  renderNodes('dashboardNodes', state.nodes.slice(0, 4));
  renderNodes('nodesList', state.nodes);
  renderInstances();
  renderPorts();
  renderLogs();
  fillSelects();
}

function renderNodes(id, nodes) {
  $(id).innerHTML = nodes.map(nodeCard).join('') || '<p class="muted">暂无物理机</p>';
}

function nodeCard(n) {
  const cpuUsed = Math.max(0, Number(n.totalCpu || 0) - Number(n.remaining?.freeCpu || 0));
  const memUsed = Math.max(0, Number(n.totalMemoryMb || 0) - Number(n.remaining?.freeMemoryMb || 0));
  const diskUsed = Math.max(0, Number(n.totalDiskGb || 0) - Number(n.remaining?.freeDiskGb || 0));
  const cpuPct = percent(cpuUsed, n.totalCpu);
  const memPct = percent(memUsed, n.totalMemoryMb);
  const diskPct = percent(diskUsed, n.totalDiskGb);
  return `<article class="node-card">
    <div class="node-card-top"><div><b>${n.name}</b><small>${n.publicIp}</small></div><span class="badge ${n.health}">${statusLabel(n.health)}</span></div>
    <div class="node-meta"><span>Agent</span><code>${n.agentUrl || '-'}</code></div>
    <div class="node-bars">
      ${nodeBar('CPU', `${cpuUsed}/${n.totalCpu || 0}`, cpuPct)}
      ${nodeBar('内存', `${memUsed}/${n.totalMemoryMb || 0} MB`, memPct)}
      ${nodeBar('磁盘', `${diskUsed}/${n.totalDiskGb || 0} GB`, diskPct)}
    </div>
    <div class="node-foot"><span>剩余 IP ${n.remaining?.freeIps || 0}</span><span>剩余端口 ${n.remaining?.freePorts || 0}</span><span>${fmtDate(n.lastSeenAt)}</span><button onclick="openNodeModal('${n.id}')">编辑</button><button onclick="clearNodeInstances('${n.id}')">清空实例数据/规则/端口</button><button onclick="deleteNode('${n.id}')">删除物理机</button></div>
  </article>`;
}

function nodeBar(label, value, pct) {
  return `<div class="node-bar"><div><span>${label}</span><b>${value}</b></div><i><em style="width:${pct}%"></em></i></div>`;
}

function percent(used, total) {
  total = Number(total || 0);
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round(Number(used || 0) / total * 100)));
}

function renderInstances() {
  $('instances').innerHTML = state.instances.map((i) => `<tr><td>${i.name}<br><small>${i.containerName}</small></td><td>SSH ${i.sshPort}<br><small>${i.internalIp}</small></td><td>${i.cpu}C / ${i.memoryMb}MB / ${i.diskGb}GB</td><td>${gb(i.monthTrafficBytes)} GB<br><small>到期 ${fmtDate(i.expiresAt)}</small></td><td><span class="badge">${statusLabel(i.status)}</span></td><td><button onclick="deleteInstance('${i.id}')">删除</button></td></tr>`).join('') || '<tr><td colspan="6">暂无实例</td></tr>';
}

function renderPorts() {
  $('portsList').innerHTML = state.portMappings.map((p) => `<tr><td>${p.instanceName || p.instanceId}</td><td>${p.publicPort}</td><td>${p.internalPort}</td><td>${p.protocol}</td><td><button onclick="deletePort('${p.id}')">删除</button></td></tr>`).join('') || '<tr><td colspan="5">暂无端口映射</td></tr>';
}

function renderLogs() {
  $('dashboardOps').innerHTML = state.operations.slice(0, 6).map((o) => `<tr><td>${o.action}<br><small>${o.message || ''}</small></td></tr>`).join('') || '<tr><td>暂无日志</td></tr>';
  $('ops').innerHTML = state.operations.map((o) => `<tr><td>${fmtDate(o.createdAt)}</td><td>${o.action}</td><td>${statusLabel(o.status)}</td><td>${o.message || ''}</td></tr>`).join('') || '<tr><td colspan="4">暂无日志</td></tr>';
}

function renderStore() {
  if ($('productsList')) $('productsList').innerHTML = store.products.map(productRow).join('') || '<tr><td colspan="6">暂无商品</td></tr>';
  if ($('ordersList')) $('ordersList').innerHTML = store.orders.map((o) => `<tr><td>${o.id}<br><small>${fmtDate(o.createdAt)}</small></td><td>${o.userEmail || o.userId}</td><td>${o.product?.name || o.productId}</td><td>¥${money(o.amount)}</td><td><span class="badge ${o.status}">${statusLabel(o.status)}</span></td><td>${o.instanceId || '-'}</td><td><button onclick="deleteOrder('${o.id}')">删除</button></td></tr>`).join('') || '<tr><td colspan="7">暂无订单</td></tr>';
  if ($('usersList')) $('usersList').innerHTML = store.users.map((u) => `<tr><td>${u.email}</td><td>¥${money(u.balance)}</td><td>${u.points || 0}</td><td><span class="badge ${u.status}">${statusLabel(u.status)}</span></td><td>${fmtDate(u.createdAt)}</td><td><button onclick="openUserModal('${u.id}')">编辑</button></td></tr>`).join('') || '<tr><td colspan="6">暂无用户</td></tr>';
}

function productRow(p) {
  const type = ({ instance: '实例套餐', extra_ports: '端口包', extra_traffic: '流量包' })[p.productType] || p.productType || '实例套餐';
  return `<tr><td>${p.name}<br><small>${type} · ${p.region} · ${p.description || ''}</small></td><td>${p.cpu}C / ${p.memoryMb}MB / ${p.diskGb}GB<br><small>${p.trafficLimitGb}GB 流量</small></td><td>入 ${p.bandwidthInMbit || 0} / 出 ${p.bandwidthOutMbit || 0} Mbit<br><small>${p.image || '-'} · ${p.initialPorts || '无默认端口'} · 额外连续端口 ${p.extraPortQuota || 0}</small></td><td>¥${money(p.price)} / ${p.billingCycle}</td><td><span class="badge ${p.status}">${statusLabel(p.status)}</span></td><td><button onclick="openProductModal('${p.id}')">编辑</button><button onclick="deleteProduct('${p.id}')">删除</button></td></tr>`;
}

function escapeAttr(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function fillSelects() {
  $('nodeSelect').innerHTML = '<option value="">自动调度</option>' + state.nodes.map((n) => `<option value="${n.id}">${n.name}</option>`).join('');
  $('portInstanceSelect').innerHTML = state.instances.map((i) => `<option value="${i.id}">${i.name}</option>`).join('');
  document.querySelectorAll('.product-form').forEach(updateProductFormFields);
}

function updateProductFormFields(form) {
  const type = form.querySelector('[data-product-type]')?.value || 'instance';
  form.querySelectorAll('[data-product-field]').forEach((group) => {
    group.hidden = !String(group.dataset.productField || '').split(/\s+/).includes(type);
  });
}

function generateInstallCommand() {
  fillPanelUrl();
  const panelUrl = ($('panelUrl').value || location.origin).replace(/\/$/, '');
  const token = $('agentTokenGen').value || randomToken();
  $('agentTokenGen').value = token;
  $('installCommand').value = `curl -fsSL '${shellQuote(panelUrl)}/install-agent.sh' | bash -s -- --token '${shellQuote(token)}' --panel-url '${shellQuote(panelUrl)}' --nat-cidr '${shellQuote($('installNatCidr').value)}' --uplink '${shellQuote($('installUplink').value)}' --port '${shellQuote($('installPort').value)}' --dry-run 0`;
  document.querySelector('input[name="agentToken"]').value = token;
}

function randomAgentToken() {
  $('agentTokenGen').value = randomToken();
}

async function refreshMetrics() { await runAction(async () => { await api('/api/metrics/refresh', { method: 'POST', body: '{}' }); await refresh(); }, '资源刷新成功'); }
async function deleteInstance(id) { if (await confirmDialog('删除实例会同时释放 SSH、端口映射和端口预留。', '删除实例？')) await runAction(async () => { await api(`/api/instances/${id}`, { method: 'DELETE' }); await refresh(); }, '实例已删除'); }
async function clearNodeInstances(id) { if (await confirmDialog('会清空该物理机所有开通实例、NAT 规则和端口占用。', '清空物理机数据？')) await runAction(async () => { await api(`/api/nodes/${id}/clear-instances`, { method: 'POST', body: '{}' }); await Promise.all([refresh(), refreshStore()]); }, '物理机开通数据已清空'); }
async function deleteNode(id) { if (await confirmDialog('仅允许删除没有实例、端口映射和端口预留的空物理机。', '删除物理机？')) await runAction(async () => { await api(`/api/nodes/${id}`, { method: 'DELETE' }); await refresh(); }, '物理机已删除'); }
async function deleteOrder(id) { if (await confirmDialog('订单关联的实例如仍存在会一并删除并释放端口；实例已不存在时只删除订单。', '删除订单？')) await runAction(async () => { await api(`/api/admin/orders/${id}`, { method: 'DELETE' }); await Promise.all([refresh(), refreshStore()]); }, '订单已删除'); }
async function deleteProduct(id) { if (await confirmDialog('删除商品不会影响已有订单，但用户将不能再购买该商品。', '删除商品？')) await runAction(async () => { await api(`/api/admin/products/${id}`, { method: 'DELETE' }); await refreshStore(); }, '商品已删除'); }
async function deletePort(id) { await runAction(async () => { await api(`/api/ports/${id}`, { method: 'DELETE' }); await refresh(); }, '端口映射已删除'); }
async function toggleProduct(id, status) { await runAction(async () => { await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify({ status }) }); await refreshStore(); }, '商品状态已更新'); }
async function saveProduct(id) {
  const row = document.querySelector(`[data-product-row="${id}"]`);
  const body = {};
  row.querySelectorAll('[data-field]').forEach((input) => { body[input.dataset.field] = input.value; });
  await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  await refreshStore();
  toast('商品已保存');
}

function openProductModal(id) {
  const product = store.products.find((item) => item.id === id);
  if (!product) return;
  const form = $('productEditForm');
  for (const [key, value] of Object.entries(product)) if (form.elements[key]) form.elements[key].value = value ?? '';
  updateProductFormFields(form);
  $('productModal').classList.remove('hidden');
}

function closeProductModal() {
  $('productModal').classList.add('hidden');
}

function openUserModal(id) {
  const user = store.users.find((item) => item.id === id);
  if (!user) return;
  const form = $('userEditForm');
  for (const [key, value] of Object.entries(user)) if (form.elements[key]) form.elements[key].value = value ?? '';
  $('userModal').classList.remove('hidden');
}

function closeUserModal() {
  $('userModal').classList.add('hidden');
}

function openNodeModal(id) {
  const node = state.nodes.find((item) => item.id === id);
  if (!node) return;
  const form = $('nodeEditForm');
  for (const [key, value] of Object.entries(node)) if (form.elements[key]) form.elements[key].value = value ?? '';
  form.elements.agentToken.value = '';
  $('nodeModal').classList.remove('hidden');
}

function closeNodeModal() {
  $('nodeModal').classList.add('hidden');
}

document.addEventListener('click', (event) => { if (event.target.matches('.nav button')) showPage(event.target.dataset.page); });
document.addEventListener('change', (event) => { if (event.target.matches('[data-product-type]')) updateProductFormFields(event.target.closest('.product-form')); });
window.addEventListener('popstate', () => activatePage(new URL(location.href).searchParams.get('page') || 'dashboard'));

$('loginForm')?.addEventListener('submit', async (event) => { event.preventDefault(); const data = formData(event.target); try { await login(data.username, data.password); toast('登录成功'); } catch (error) { toast(error.message, 'error'); } });
$('nodeForm')?.addEventListener('submit', async (event) => { event.preventDefault(); try { await api('/api/nodes', { method: 'POST', body: JSON.stringify(formData(event.target)) }); event.target.reset(); await refresh(); toast('物理机添加成功'); } catch (error) { toast(error.message, 'error'); } });
$('instanceForm')?.addEventListener('submit', async (event) => { event.preventDefault(); try { await api('/api/instances', { method: 'POST', body: JSON.stringify(formData(event.target)) }); await refresh(); toast('实例创建成功'); } catch (error) { toast(error.message, 'error'); } });
$('portForm')?.addEventListener('submit', async (event) => { event.preventDefault(); try { await api('/api/ports', { method: 'POST', body: JSON.stringify(formData(event.target)) }); await refresh(); toast('端口映射已添加'); } catch (error) { toast(error.message, 'error'); } });
$('passwordForm')?.addEventListener('submit', async (event) => { event.preventDefault(); try { await api('/api/auth/password', { method: 'POST', body: JSON.stringify(formData(event.target)) }); event.target.reset(); toast('密码已更新'); } catch (error) { toast(error.message, 'error'); } });
$('productForm')?.addEventListener('submit', async (event) => { event.preventDefault(); try { await api('/api/admin/products', { method: 'POST', body: JSON.stringify(formData(event.target)) }); await refreshStore(); toast('商品已新增'); } catch (error) { toast(error.message, 'error'); } });
$('productEditForm')?.addEventListener('submit', async (event) => { event.preventDefault(); const body = formData(event.target); const id = body.id; delete body.id; try { await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(body) }); closeProductModal(); await refreshStore(); toast('商品已保存'); } catch (error) { toast(error.message, 'error'); } });
$('userEditForm')?.addEventListener('submit', async (event) => { event.preventDefault(); const body = formData(event.target); const id = body.id; delete body.id; try { await api(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(body) }); closeUserModal(); await refreshStore(); toast('用户已保存'); } catch (error) { toast(error.message, 'error'); } });
$('nodeEditForm')?.addEventListener('submit', async (event) => { event.preventDefault(); const body = formData(event.target); const id = body.id; delete body.id; if (!body.agentToken) delete body.agentToken; try { await api(`/api/nodes/${id}`, { method: 'PUT', body: JSON.stringify(body) }); closeNodeModal(); await refresh(); toast('物理机已保存'); } catch (error) { toast(error.message, 'error'); } });

boot().then(() => activatePage(new URL(location.href).searchParams.get('page') || 'dashboard')).catch(() => {});
