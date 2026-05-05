const q = (selector) => document.querySelector(selector);
const routes = new Set(['/', '/index.html', '/order.html', '/login.html', '/register.html', '/panel.html', '/servers.html', '/orders.html']);
let productsCache = [];
let sessionUser;
const i18n = {
  zh: { deploy: '立即开通', unlimited: '不限', month: '月', codeSent: '验证码已发送，请查看邮箱。', registerOk: '注册成功，初始密码已发送到邮箱。', noServers: '暂无实例，先购买一个套餐。', noOrders: '暂无订单。', checked: '今日已签到', checkin: '今日签到', reward: '今日已签到，奖励', rewardHint: '领取今日奖励', paid: '已支付', provisioning: '开通中', provisioned: '已开通', provision_error: '开通失败', payNow: '立即支付', pending: '待支付', serverConfig: '实例配置', ports: '端口映射', password: '密码', pricing: '价格', configureVps: '配置实例', login: '登录', createAccount: '创建账号', startConfig: '开始配置', viewPricing: '查看价格', heroDesc: '选择地区、查看实时套餐、完成支付后自动开通容器。SSH、流量、端口转发和资源状态都在用户面板里集中管理。', autoProvision: '自动开通', autoProvisionDesc: '订单支付成功后调用现有物理机调度和容器创建流程。', emailRegister: '邮箱注册', emailRegisterDesc: '邮箱验证码验证成功后，再发送包含初始密码的邮件。', clientPanel: '用户面板', clientPanelDesc: '查看订单、实例 SSH 信息、签到奖励和支付入口。', orderDesc: '选择套餐后会生成订单，登录后可跳转在线支付完成付款。', loginTitle: '欢迎回来', loginDesc: '输入邮箱和密码进入用户面板。', signIn: '登录', signUp: '注册', noAccount: '没有账号？', hasAccount: '已有账号？', registerDesc: '输入邮箱获取验证码。验证成功后，系统会再发送一封带初始密码的邮件。', emailCode: '邮箱验证码', sendCode: '发送验证码', codeHelp: '输入邮箱后点击发送验证码，查收 6 位验证码。', inviteCode: '邀请码', panelDesc: '购买 NAT 实例、查看支付状态、管理 SSH 连接信息并领取每日签到奖励。', deployServer: '购买', balanceHint: '签到奖励和账户余额', serversHint: '已开通实例数量', ordersHint: '全部订单记录', backHome: '返回首页', buyMore: '继续购买', signOut: '退出登录', overview: '总览', servers: '实例', orders: '订单', deployVps: '购买', recentServers: '最近实例', recentOrders: '最近订单', cloudServers: '我的实例', billingOrders: '订单记录', defaultPorts: '默认端口', mappedExtraPorts: '已映射额外端口', noExtraPorts: '额外端口已用完或未分配', used: '已使用', addTcpUdp: '添加 TCP+UDP 转发', internalPort: '内网端口' },
  en: { deploy: 'Deploy', unlimited: 'Unlimited', month: 'mo', codeSent: 'Verification code sent. Check your mailbox.', registerOk: 'Account created. Initial password has been emailed.', noServers: 'No cloud servers yet. Deploy your first VPS.', noOrders: 'No orders yet.', checked: 'Checked', checkin: 'Check in', reward: 'Checked today, reward', rewardHint: 'Collect today reward', paid: 'Paid', payNow: 'Pay now', provisioned: 'Provisioned', pending: 'Pending', serverConfig: 'Server config', ports: 'Port mappings', password: 'Password', pricing: 'Pricing', configureVps: 'Configure VPS', login: 'Login', createAccount: 'Create account', startConfig: 'Configure VPS', viewPricing: 'View pricing', heroDesc: 'Choose a region, review live plans, pay, and provision a NAT container automatically. SSH, traffic, port forwarding, and resource status are managed in the customer panel.', autoProvision: 'Instant provision', autoProvisionDesc: 'After payment succeeds, the panel uses the existing node scheduler and container provisioning flow.', emailRegister: 'Email signup', emailRegisterDesc: 'Verify the email code first, then receive a second email with the initial password.', clientPanel: 'Customer panel', clientPanelDesc: 'Review orders, SSH information, check-in rewards, and payment actions.', orderDesc: 'Choose a plan to create an order, then sign in and pay with EPay.', loginTitle: 'Welcome back', loginDesc: 'Enter your credentials to access the panel.', signIn: 'Sign In', signUp: 'Sign Up', noAccount: "Don't have an account?", hasAccount: 'Already have an account?', registerDesc: "Enter your email, receive a verification code, then we'll email your initial password after verification.", emailCode: 'Email verification code', sendCode: 'Send code', codeHelp: 'Enter your email, then click Send code to receive a 6-digit verification code.', inviteCode: 'Invite code', panelDesc: 'Deploy NAT VPS, review payment status, manage SSH connection info, and collect daily rewards.', deployServer: 'Deploy a server', balanceHint: 'Check-in reward and account balance', serversHint: 'Provisioned cloud servers', ordersHint: 'All billing records', backHome: 'Back home', buyMore: 'Buy more', signOut: 'Sign out' }
};
let lang = localStorage.getItem('lang') || (((navigator.language || '').toLowerCase().startsWith('zh')) ? 'zh' : 'en');
i18n.en.provisioning = 'Provisioning';
i18n.en.provision_error = 'Provision failed';
i18n.en.overview = 'Overview'; i18n.en.servers = 'Servers'; i18n.en.orders = 'Orders'; i18n.en.deployVps = 'Deploy VPS'; i18n.en.recentServers = 'Recent servers'; i18n.en.recentOrders = 'Recent orders'; i18n.en.cloudServers = 'Cloud servers'; i18n.en.billingOrders = 'Billing orders'; i18n.en.defaultPorts = 'Default ports'; i18n.en.mappedExtraPorts = 'Mapped extra ports'; i18n.en.noExtraPorts = 'No extra ports available'; i18n.en.used = 'used'; i18n.en.addTcpUdp = 'Add TCP+UDP'; i18n.en.internalPort = 'Internal port';
i18n.zh.autoProvisionDesc = '订单支付成功后调用现有物理机调度和容器创建流程。';

function t(key) { return i18n[lang]?.[key] || i18n.en[key] || key; }
function money(value) { return Number(value || 0).toFixed(2); }
function gb(bytes) { return (Number(bytes || 0) / 1024 / 1024 / 1024).toFixed(2); }
function payLabel(type) { return type === 'balance' ? '余额购买' : '在线支付'; }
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
  return ({ pending: '待支付', paid: '已支付', provisioning: '开通中', provisioned: '已开通', provision_error: '开通失败', running: '运行中', creating: '创建中', error: '异常', expired: '已暂停', traffic_limited: '流量暂停', active: '正常', disabled: '已禁用', reserved: '已预留', mapped: '已映射' })[status] || status || '-';
}

function toast(message, type = 'ok') {
  let box = q('#toastBox');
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

async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

async function currentUser(force = false) {
  if (sessionUser !== undefined && !force) return sessionUser;
  try {
    sessionUser = (await api('/api/user/me')).user;
  } catch {
    sessionUser = null;
  }
  return sessionUser;
}

function ensureShell() {
  if (!q('#spaRoot')) document.body.innerHTML = '<div id="topLoader"></div><div id="spaRoot"></div>';
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

function nav(path, replace = false) {
  if (!routes.has(path)) { location.href = path; return; }
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  renderRoute();
}

function loader(active) { q('#topLoader')?.classList.toggle('active', active); }
function langSwitch() { return `<button data-lang="zh" class="${lang === 'zh' ? 'active' : ''}">中文</button><button data-lang="en" class="${lang === 'en' ? 'active' : ''}">EN</button>`; }
function header() {
  const account = sessionUser ? `<span class="nav-user">${sessionUser.email}</span><a class="pill" href="/panel.html" data-link>${t('clientPanel')}</a>` : `<a href="/login.html" data-link>${t('login')}</a><a class="pill" href="/register.html" data-link>${t('createAccount')}</a>`;
  return `<header class="site-top"><a class="brand" href="/" data-link><span>X</span>Xiaoji Cloud</a><nav><a href="#pricing">${t('pricing')}</a><a href="/order.html" data-link>${t('configureVps')}</a>${account}${langSwitch()}</nav></header>`;
}

function planCard(plan) {
  if (plan.productType && plan.productType !== 'instance') return '';
  return `<article class="plan"><div class="plan-region">${plan.region}</div><h3>${plan.name}</h3><p>${plan.description || ''}</p><dl><dt>CPU</dt><dd>${plan.cpu} vCPU</dd><dt>RAM</dt><dd>${plan.memoryMb} MB</dd><dt>Disk</dt><dd>${plan.diskGb} GB</dd><dt>Traffic</dt><dd>${plan.trafficLimitGb || t('unlimited')} GB</dd><dt>Bandwidth</dt><dd>${plan.bandwidthOutMbit || 0} Mbit</dd><dt>Default Ports</dt><dd>${plan.initialPorts || '-'}</dd><dt>Extra Ports</dt><dd>${plan.extraPortQuota || 0} contiguous</dd></dl><div class="plan-foot"><b>¥${money(plan.price)} / ${plan.billingCycle === 'monthly' ? t('month') : plan.billingCycle}</b><button data-product="${plan.id}">${t('deploy')}</button></div></article>`;
}

function paymentModal(plan, nodeId = '', instanceId = '') {
  const balance = Number(sessionUser?.balance || 0);
  return `<div class="pay-modal" id="payModal"><div class="pay-card"><button class="pay-close" data-pay-close>关闭</button><p class="eyebrow">Payment</p><h2>${plan.name}</h2><p>账户余额：¥${money(balance)}，订单金额：¥${money(plan.price)}</p><div class="pay-options"><button data-pay-method="balance" data-product-id="${plan.id}" data-node-id="${nodeId}" data-instance-id="${instanceId}">${payLabel('balance')}<small>当前余额 ¥${money(balance)}</small></button><button data-pay-method="epay" data-product-id="${plan.id}" data-node-id="${nodeId}" data-instance-id="${instanceId}">${payLabel('epay')}<small>支付宝/微信等在线支付通道</small></button></div></div></div>`;
}

function orderPaymentModal(order) {
  const balance = Number(sessionUser?.balance || 0);
  return `<div class="pay-modal" id="payModal"><div class="pay-card"><button class="pay-close" data-pay-close>关闭</button><p class="eyebrow">Renewal</p><h2>${order.product?.name || '实例续费'}</h2><p>账户余额：¥${money(balance)}，续费金额：¥${money(order.amount)}</p><div class="pay-options"><button data-order-pay-method="balance" data-order-id="${order.id}">余额续费<small>当前余额 ¥${money(balance)}</small></button><button data-order-pay-method="epay" data-order-id="${order.id}">在线支付<small>支付宝/微信等在线支付通道</small></button></div></div></div>`;
}

function showPaymentModal(productId, nodeId = '', instanceId = '') {
  const plan = productsCache.find((item) => item.id === productId);
  if (!plan) return;
  q('#payModal')?.remove();
  document.body.insertAdjacentHTML('beforeend', paymentModal(plan, nodeId, instanceId));
}

async function getProducts() {
  if (!productsCache.length) productsCache = (await api('/api/public/products')).products;
  return productsCache;
}

async function homePage() {
  await currentUser();
  const products = await getProducts();
  const first = products[0];
  return `${header()}<main class="page-enter"><section class="hero"><div class="hero-copy"><p class="eyebrow">NAT VPS / Instant Provision</p><h1>Launch NAT VPS without waiting.</h1><p>${t('heroDesc')}</p><div class="hero-actions"><a class="primary" href="/order.html" data-link>${t('startConfig')}</a><a class="ghost" href="#pricing">${t('viewPricing')}</a></div></div><div class="server-card"><div class="server-line"><span>Starter estimate</span><b>${first ? `¥${money(first.price)} / ${t('month')}` : '--'}</b></div><div class="meter"><i style="width:42%"></i></div><dl><dt>CPU</dt><dd>${first?.cpu || '--'} vCPU</dd><dt>RAM</dt><dd>${first?.memoryMb || '--'} MB</dd><dt>Disk</dt><dd>${first?.diskGb || '--'} GB</dd><dt>Traffic</dt><dd>${first?.trafficLimitGb || '--'} GB</dd></dl></div></section><section class="features"><article><b>Instant</b><h3>${t('autoProvision')}</h3><p>${t('autoProvisionDesc')}</p></article><article><b>Account</b><h3>${t('emailRegister')}</h3><p>${t('emailRegisterDesc')}</p></article><article><b>Panel</b><h3>${t('clientPanel')}</h3><p>${t('clientPanelDesc')}</p></article></section><section id="pricing" class="pricing"><div><p class="eyebrow">Public pricing</p><h2>Show the price before customers pay.</h2></div><div class="plans">${products.map(planCard).join('')}</div></section></main><footer>© 2026 Xiaoji Cloud · <a href="/admin.html">Admin</a></footer>`;
}

async function orderPage() {
  let data;
  try { data = await api('/api/user/order-options'); } catch { nav('/login.html', true); return ''; }
  sessionUser = data.user;
  productsCache = data.products;
  const instanceProducts = data.products.filter((plan) => (plan.productType || 'instance') === 'instance');
  const pendingProductId = sessionStorage.getItem('pendingProductId');
  const nodeCards = data.nodes.map((node, index) => `<label class="choice-card ${index === 0 ? 'active' : ''}"><input type="radio" name="nodeId" value="${node.id}" ${index === 0 ? 'checked' : ''}><b>${node.name}</b><small>选择此物理机部署实例</small></label>`).join('') || '<p class="empty">暂无可用物理机，请联系管理员。</p>';
  const hasPendingProduct = instanceProducts.some((plan) => plan.id === pendingProductId);
  const planCards = instanceProducts.map((plan, index) => { const selected = hasPendingProduct ? plan.id === pendingProductId : index === 0; return `<label class="choice-card plan-choice ${selected ? 'active' : ''}"><input type="radio" name="productId" value="${plan.id}" ${selected ? 'checked' : ''}><b>${plan.name}</b><span>${plan.region} · ¥${money(plan.price)} / ${plan.billingCycle === 'monthly' ? t('month') : plan.billingCycle}</span><small>${plan.cpu}C / ${plan.memoryMb}MB / ${plan.diskGb}GB · ${plan.trafficLimitGb || t('unlimited')}GB 流量 · 额外端口 ${plan.extraPortQuota || 0}</small></label>`; }).join('');
  return `${panelSide('deploy')}<main class="client-main page-enter"><section class="client-hero order-hero"><div><p class="eyebrow">Provisioning Order</p><h1>购买 NAT 实例</h1><p>按业务位置选择物理机，再选择资源套餐，最后选择余额或在线支付。支付成功后系统自动开通实例、SSH 与端口规则。</p></div><div class="order-balance"><span>账户余额</span><b>¥${money(data.user.balance)}</b></div></section><form class="order-wizard client-card" id="orderWizard"><section><div class="wizard-title"><b>01</b><h2>选择物理机</h2></div><div class="choice-grid">${nodeCards}</div></section><section><div class="wizard-title"><b>02</b><h2>选择配置</h2></div><div class="choice-grid plans-choice">${planCards}</div></section><section><div class="wizard-title"><b>03</b><h2>确认支付</h2></div><p class="muted">点击继续后选择余额购买或在线支付。</p><button class="primary" ${data.nodes.length ? '' : 'disabled'}>继续支付</button></section></form></main>`;
}

function authArt(register = false) {
  return `<a class="brand floating" href="/" data-link><span>X</span>Xiaoji Cloud</a><div class="lang-switch">${langSwitch()}</div><aside class="auth-art"><div class="auth-status ${register ? 'register-status' : ''}"><div class="status-top"><span class="dot"></span>${register ? 'Account Provision' : 'Server Online'}</div><h3>${register ? 'Email verified deploy flow' : 'vm-hk-03a41'}</h3>${register ? '<ol class="steps"><li><b>01</b> Enter email</li><li><b>02</b> Send 6-digit code</li><li><b>03</b> Verify and receive password</li></ol><pre>Mail\nVerification code sent.\n\nAccount\nInitial password delivered.\n\nPanel\nReady to deploy VPS.</pre>' : '<div class="mini-grid"><span>CPU <b>42%</b></span><span>RAM <b>68%</b></span><span>Disk <b>21%</b></span></div><div class="regions"><b>Regions</b><em>HK</em><em>SG</em><em>TYO</em><em>LAX</em><em>FRA</em></div><pre>$ ssh root@vm-hk-03a41\nConnection established.\n$ uptime\nup 42 days, load 0.18\n$ _</pre>'}</div><div class="auth-copy"><p>${register ? 'CREATE ACCOUNT' : 'HYTRON STYLE PANEL'}</p><h1>${register ? "We'll email you an initial password to get started." : 'High-performance NAT VPS, deployed instantly.'}</h1></div></aside>`;
}

function loginPage() { return `<section class="auth-shell page-enter">${authArt(false)}<main class="auth-main"><form class="auth-card" id="loginForm"><p class="eyebrow">Account Access</p><h2>${t('loginTitle')}</h2><p class="auth-desc">${t('loginDesc')}</p><label>Email</label><input name="email" type="email" autocomplete="email" placeholder="you@example.com" required><label>Password</label><input name="password" type="password" autocomplete="current-password" placeholder="Initial password from email" required><button class="primary full">${t('signIn')}</button><p id="message" class="hint"></p><div class="auth-link">${t('noAccount')} <a href="/register.html" data-link>${t('signUp')}</a></div></form></main></section>`; }

function registerPage() { return `<section class="auth-shell page-enter">${authArt(true)}<main class="auth-main"><form class="auth-card" id="registerForm"><p class="eyebrow">Create Account</p><h2>${t('createAccount')}</h2><p class="auth-desc">${t('registerDesc')}</p><label>Email</label><input name="email" type="email" autocomplete="email" placeholder="you@example.com" required><label>${t('emailCode')}</label><div class="inline"><input name="code" placeholder="6-digit code" required><button type="button" id="sendCode">${t('sendCode')}</button></div><p class="form-help">${t('codeHelp')}</p><label>${t('inviteCode')}</label><input name="inviteCode" placeholder="Optional"><button class="primary full">${t('signUp')}</button><p id="message" class="hint"></p><div class="auth-link">${t('hasAccount')} <a href="/login.html" data-link>${t('signIn')}</a></div></form></main></section>`; }

function instanceRow(instance) {
  const sshHost = instance.nodePublicIp || instance.nodeId;
  const addons = productsCache.filter((plan) => ['extra_ports', 'extra_traffic'].includes(plan.productType));
  const addonButtons = addons.map((plan) => `<button data-addon-product="${plan.id}" data-instance-id="${instance.id}">${plan.name} ¥${money(plan.price)}</button>`).join('');
  const mappings = instance.portMappings || [];
  const defaults = portTags(mappings.filter((p) => p.type !== 'extra')) || '<span>-</span>';
  const extras = portTags(mappings.filter((p) => p.type === 'extra')) || '<span>-</span>';
  const available = (instance.reservedPorts || []).filter((p) => p.status !== 'mapped');
  const reserved = available.map((p) => `<option value="${p.publicPort}">${p.publicPort}</option>`).join('');
  const form = available.length ? `<form class="port-create" data-port-form="${instance.id}"><select name="publicPort">${reserved}</select><input name="internalPort" placeholder="${t('internalPort')}"><button>${t('addTcpUdp')}</button></form>` : `<p class="empty small">${t('noExtraPorts')}</p>`;
  return `<div class="server-row"><div class="server-main"><b>${instance.name}</b><span>${statusLabel(instance.status)}</span><p>${t('serverConfig')}: ${instance.cpu} vCPU / ${instance.memoryMb} MB 内存 / ${instance.diskGb} GB 磁盘</p><p>流量：${gb(instance.monthTrafficBytes)} / ${instance.trafficLimitGb || t('unlimited')} GB · 带宽：${instance.bandwidthInMbit || 0}/${instance.bandwidthOutMbit || 0} Mbit</p><p>到期时间：${fmtDate(instance.expiresAt)}</p><div class="port-tags">SSH: <span>${instance.sshPort} -> 22/tcp</span></div><div class="port-tags">${t('defaultPorts')}: ${defaults}</div><div class="port-tags">${t('mappedExtraPorts')}: ${extras}</div>${form}<div class="order-actions"><button data-renew="${instance.id}">续费</button>${addonButtons}</div></div><code>ssh root@${sshHost} -p ${instance.sshPort}<br>${t('password')}: ${instance.rootPassword}</code></div>`;
}

function portTags(ports) {
  const groups = ports.reduce((all, port) => {
    const key = `${port.publicPort}->${port.internalPort}`;
    all[key] ||= { publicPort: port.publicPort, internalPort: port.internalPort, protocols: [] };
    if (!all[key].protocols.includes(port.protocol)) all[key].protocols.push(port.protocol);
    return all;
  }, {});
  return Object.values(groups).map((port) => `<span>${port.publicPort} -> ${port.internalPort}(${port.protocols.sort().join('/')})</span>`).join('');
}

function statusText(status) { return statusLabel(status); }
function orderRow(order) { return `<div class="order-row"><div><b>${order.product.name}</b><span>${statusText(order.status)}</span><p>${order.id} · ¥${money(order.amount)} · ${fmtDate(order.createdAt)}</p></div>${order.status === 'pending' ? `<div class="order-actions"><button data-balance-pay="${order.id}">余额支付</button><button data-pay="${order.id}">${t('payNow')}</button></div>` : `<small>${order.instanceId || statusText(order.status)}</small>`}</div>`; }

async function panelPage() {
  let data;
  try { data = await api('/api/user/dashboard'); } catch { nav('/login.html', true); return ''; }
  productsCache = data.products || productsCache;
  return `${panelSide('overview')}<main class="client-main page-enter"><section class="client-hero" id="overview"><div><p class="eyebrow">Customer Panel</p><h1>${data.user.email}</h1><p>${t('panelDesc')}</p></div><a class="primary" href="/order.html" data-link>${t('deployServer')}</a></section><section class="metric-grid"><article class="metric-card"><span>Balance</span><b id="balanceValue">¥${money(data.user.balance)}</b><small>可在线充值，用于购买与续费</small></article><article class="metric-card"><span>Points</span><b id="pointsValue">${data.user.points || 0}</b><small>签到奖励积分</small></article><article class="metric-card"><span>${t('servers')}</span><b id="serverCount">${data.instances.length}</b><small>${t('serversHint')}</small></article><article class="metric-card action"><span>Daily Check-in</span><button id="checkinBtn">${data.checkin.checked ? t('checked') : t('checkin')}</button><small>${data.checkin.checked ? `${t('reward')} ${data.checkin.reward} 积分` : t('rewardHint')}</small></article></section><section class="client-grid"><article class="client-card"><div class="card-title"><h2>${t('recentServers')}</h2><a href="/servers.html" data-link>${t('servers')}</a></div><div id="serversPanel">${data.instances.slice(0, 2).length ? data.instances.slice(0, 2).map(instanceRow).join('') : `<p class="empty">${t('noServers')}</p>`}</div></article><article class="client-card"><div class="card-title"><h2>${t('recentOrders')}</h2><a href="/orders.html" data-link>${t('orders')}</a></div><div id="ordersPanel">${data.orders.slice(0, 4).length ? data.orders.slice(0, 4).map(orderRow).join('') : `<p class="empty">${t('noOrders')}</p>`}</div></article></section></main>`;
}

function panelSide(active) {
  return `<aside class="client-side page-enter"><a class="brand" href="/" data-link><span>X</span>Xiaoji Cloud</a><div class="side-lang">${langSwitch()}</div><nav><a class="${active === 'overview' ? 'active' : ''}" href="/panel.html" data-link>${t('overview')}</a><a class="${active === 'servers' ? 'active' : ''}" href="/servers.html" data-link>${t('servers')}</a><a class="${active === 'orders' ? 'active' : ''}" href="/orders.html" data-link>${t('orders')}</a><a class="${active === 'deploy' ? 'active' : ''}" href="/order.html" data-link>${t('deployVps')}</a></nav><button id="logoutBtn">${t('signOut')}</button></aside>`;
}

async function serversPage() {
  let data;
  try { data = await api('/api/user/dashboard'); } catch { nav('/login.html', true); return ''; }
  productsCache = data.products || productsCache;
  return `${panelSide('servers')}<main class="client-main page-enter"><section class="client-hero"><div><p class="eyebrow">${t('servers')}</p><h1>${t('cloudServers')}</h1><p>${t('serverConfig')}</p></div><a class="primary" href="/order.html" data-link>${t('deployServer')}</a></section><section class="client-card mt-18" id="serversPanel">${data.instances.length ? data.instances.map(instanceRow).join('') : `<p class="empty">${t('noServers')}</p>`}</section></main>`;
}

async function ordersPage() {
  let data;
  try { data = await api('/api/user/dashboard'); } catch { nav('/login.html', true); return ''; }
  return `${panelSide('orders')}<main class="client-main page-enter"><section class="client-hero"><div><p class="eyebrow">${t('orders')}</p><h1>${t('billingOrders')}</h1><p>${t('ordersHint')}</p></div><a class="primary" href="/order.html" data-link>${t('buyMore')}</a></section><section class="client-card mt-18"><div id="ordersPanel">${data.orders.length ? data.orders.map(orderRow).join('') : `<p class="empty">${t('noOrders')}</p>`}</div></section></main>`;
}

async function refreshPanelData() {
  if (!['/panel.html', '/servers.html', '/orders.html'].includes(location.pathname)) return;
  if (document.activeElement?.closest?.('.port-create')) return;
  const data = await api('/api/user/dashboard').catch(() => null);
  if (!data) return;
  productsCache = data.products || productsCache;
  if (q('#balanceValue')) q('#balanceValue').textContent = `¥${money(data.user.balance)}`;
  if (q('#pointsValue')) q('#pointsValue').textContent = data.user.points || 0;
  if (q('#serverCount')) q('#serverCount').textContent = data.instances.length;
  if (q('#orderCount')) q('#orderCount').textContent = data.orders.length;
  if (location.pathname === '/panel.html') {
    if (q('#serversPanel')) q('#serversPanel').innerHTML = data.instances.slice(0, 2).length ? data.instances.slice(0, 2).map(instanceRow).join('') : `<p class="empty">${t('noServers')}</p>`;
    if (q('#ordersPanel')) q('#ordersPanel').innerHTML = data.orders.slice(0, 4).length ? data.orders.slice(0, 4).map(orderRow).join('') : `<p class="empty">${t('noOrders')}</p>`;
  }
  if (location.pathname === '/servers.html' && q('#serversPanel')) q('#serversPanel').innerHTML = data.instances.length ? data.instances.map(instanceRow).join('') : `<p class="empty">${t('noServers')}</p>`;
  if (location.pathname === '/orders.html' && q('#ordersPanel')) q('#ordersPanel').innerHTML = data.orders.length ? data.orders.map(orderRow).join('') : `<p class="empty">${t('noOrders')}</p>`;
}

function schedulePanelRefresh() {
  setTimeout(() => refreshPanelData().catch(() => null), 1200);
  setTimeout(() => refreshPanelData().catch(() => null), 4000);
  setTimeout(() => refreshPanelData().catch(() => null), 9000);
}

function startPanelDataPolling() {
  setInterval(() => {
    if (document.hidden) return;
    refreshPanelData().catch(() => null);
  }, 3500);
}

async function startOrder(productId, method = 'epay', nodeId = '', instanceId = '') {
  try {
    await currentUser(true);
    if (!sessionUser) throw new Error('login required');
    const { order } = await api('/api/user/orders', { method: 'POST', body: JSON.stringify({ productId, nodeId, instanceId }) });
    if (method === 'balance') {
      await api(`/api/user/orders/${order.id}/balance-pay`, { method: 'POST', body: '{}' });
      nav('/panel.html');
      schedulePanelRefresh();
      return;
    }
    const pay = await api(`/api/user/orders/${order.id}/pay`, { method: 'POST', body: JSON.stringify({ type: 'alipay' }) });
    if (pay.paid) { nav('/panel.html'); return; }
    location.href = pay.payUrl;
  } catch (error) {
    if (error.message !== 'login required') { toast(error.message, 'error'); return; }
    sessionStorage.setItem('pendingProductId', productId);
    nav('/login.html');
  }
}

function bindEvents() {
  document.addEventListener('click', async (event) => {
    const link = event.target.closest('a[data-link]');
    if (link) { event.preventDefault(); nav(new URL(link.href).pathname); return; }
    if (event.target.dataset.lang) { lang = event.target.dataset.lang; localStorage.setItem('lang', lang); productsCache = []; renderRoute(true); return; }
    if (event.target.dataset.product) {
      await currentUser(true);
      sessionStorage.setItem('pendingProductId', event.target.dataset.product);
      nav(sessionUser ? '/order.html' : '/login.html');
    }
    if (event.target.dataset.payClose !== undefined || event.target.id === 'payModal') q('#payModal')?.remove();
    if (event.target.dataset.payMethod) { const method = event.target.dataset.payMethod === 'balance' ? 'balance' : 'epay'; q('#payModal')?.remove(); await startOrder(event.target.dataset.productId, method, event.target.dataset.nodeId || '', event.target.dataset.instanceId || ''); }
    if (event.target.dataset.addonProduct) { await currentUser(true); showPaymentModal(event.target.dataset.addonProduct, '', event.target.dataset.instanceId || ''); }
    if (event.target.dataset.orderPayMethod) {
      const method = event.target.dataset.orderPayMethod === 'balance' ? 'balance' : 'epay';
      const orderId = event.target.dataset.orderId;
      q('#payModal')?.remove();
      try {
        if (method === 'balance') { await api(`/api/user/orders/${orderId}/balance-pay`, { method: 'POST', body: '{}' }); toast('续费成功'); await refreshPanelData(); schedulePanelRefresh(); }
        else { const pay = await api(`/api/user/orders/${orderId}/pay`, { method: 'POST', body: JSON.stringify({ type: 'alipay' }) }); if (pay.paid) await renderRoute(true); else location.href = pay.payUrl; }
      } catch (error) { toast(error.message, 'error'); }
    }
    if (event.target.dataset.pay) {
      const pay = await api(`/api/user/orders/${event.target.dataset.pay}/pay`, { method: 'POST', body: JSON.stringify({ type: 'alipay' }) });
      if (pay.paid) await renderRoute(true); else location.href = pay.payUrl;
    }
    if (event.target.dataset.balancePay) {
      try { await api(`/api/user/orders/${event.target.dataset.balancePay}/balance-pay`, { method: 'POST', body: '{}' }); toast('余额支付成功'); await refreshPanelData(); schedulePanelRefresh(); } catch (error) { toast(error.message, 'error'); }
    }
    if (event.target.dataset.renew) {
      try {
        const { order } = await api('/api/user/renew', { method: 'POST', body: JSON.stringify({ instanceId: event.target.dataset.renew }) });
        q('#payModal')?.remove();
        document.body.insertAdjacentHTML('beforeend', orderPaymentModal(order));
      } catch (error) { toast(error.message, 'error'); }
    }
    if (event.target.id === 'sendCode') {
      const form = q('#registerForm'); const message = q('#message');
      try { await api('/api/user/register/code', { method: 'POST', body: JSON.stringify({ email: form.email.value }) }); message.textContent = t('codeSent'); } catch (error) { message.textContent = error.message; }
    }
    if (event.target.id === 'checkinBtn') { await api('/api/user/checkin', { method: 'POST', body: '{}' }); await renderRoute(true); }
    if (event.target.id === 'logoutBtn') { await api('/api/user/logout', { method: 'POST', body: '{}' }); sessionUser = null; nav('/login.html'); }
    const choice = event.target.closest('.choice-card');
    if (choice) { choice.closest('.choice-grid')?.querySelectorAll('.choice-card').forEach((item) => item.classList.remove('active')); choice.classList.add('active'); }
  });
  document.addEventListener('submit', async (event) => {
    if (event.target.id === 'orderWizard') {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.target).entries());
      if (!data.nodeId || !data.productId) { toast('请选择物理机和配置', 'error'); return; }
      sessionStorage.removeItem('pendingProductId');
      showPaymentModal(data.productId, data.nodeId);
    }
    if (event.target.dataset.portForm) {
      event.preventDefault();
      const form = event.target;
      const body = Object.fromEntries(new FormData(form).entries());
      body.instanceId = form.dataset.portForm;
      try { await api('/api/user/ports', { method: 'POST', body: JSON.stringify(body) }); toast('端口映射已添加'); await refreshPanelData(); } catch (error) { toast(error.message, 'error'); }
    }
    if (event.target.id === 'loginForm') {
      event.preventDefault(); const form = event.target; const message = q('#message');
      try { const result = await api('/api/user/login', { method: 'POST', body: JSON.stringify({ email: form.email.value, password: form.password.value }) }); sessionUser = result.user; const productId = sessionStorage.getItem('pendingProductId'); nav(productId ? '/order.html' : '/panel.html'); } catch (error) { message.textContent = error.message; }
    }
    if (event.target.id === 'registerForm') {
      event.preventDefault(); const form = event.target; const message = q('#message');
      try { await api('/api/user/register', { method: 'POST', body: JSON.stringify({ email: form.email.value, code: form.code.value, inviteCode: form.inviteCode.value }) }); message.textContent = t('registerOk'); setTimeout(() => nav('/login.html'), 900); } catch (error) { message.textContent = error.message; }
    }
  });
  window.addEventListener('popstate', () => renderRoute(true));
}

async function renderRoute(replace = false) {
  ensureShell(); loader(true);
  const root = q('#spaRoot'); const path = location.pathname === '/index.html' ? '/' : location.pathname;
  await currentUser();
  if (path === '/order.html' && !sessionUser) {
    nav('/login.html', true);
    return;
  }
  if ((path === '/login.html' || path === '/register.html') && sessionUser) {
    nav('/panel.html', true);
    return;
  }
  document.body.className = ['/panel.html', '/servers.html', '/orders.html', '/order.html'].includes(path) ? 'panel-page' : (path === '/login.html' || path === '/register.html' ? 'auth-page' : '');
  let html = '';
  try {
    if (path === '/' || path === '/index.html') html = await homePage();
    else if (path === '/order.html') html = await orderPage();
    else if (path === '/login.html') html = loginPage();
    else if (path === '/register.html') html = registerPage();
    else if (path === '/panel.html') html = await panelPage();
    else if (path === '/servers.html') html = await serversPage();
    else if (path === '/orders.html') html = await ordersPage();
    else { location.href = path; return; }
    root.classList.add('route-leave');
    setTimeout(() => { root.innerHTML = html; root.classList.remove('route-leave'); root.classList.add('route-enter'); setTimeout(() => root.classList.remove('route-enter'), 260); }, 90);
    if (replace) history.replaceState({}, '', path);
  } finally { setTimeout(() => loader(false), 220); }
}

ensureShell(); bindEvents(); renderRoute(true);
startPanelDataPolling();
