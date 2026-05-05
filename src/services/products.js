const { id } = require('../common');
const { db } = require('../db');

function mapProduct(row) {
  return {
    id: row.id,
    productType: row.product_type || 'instance',
    name: row.name,
    region: row.region,
    description: row.description,
    cpu: row.cpu,
    memoryMb: row.memory_mb,
    diskGb: row.disk_gb,
    trafficLimitGb: row.traffic_limit_gb,
    bandwidthInMbit: row.bandwidth_in_mbit,
    bandwidthOutMbit: row.bandwidth_out_mbit,
    extraPortQuota: row.extra_port_quota,
    price: Number(row.price || 0),
    billingCycle: row.billing_cycle,
    image: row.image,
    initialPorts: row.initial_ports,
    status: row.status,
    sortOrder: row.sort_order,
    createdAt: row.created_at
  };
}

async function ensureDefaultProducts() {
  const [rows] = await db().query('SELECT COUNT(*) count FROM products');
  if (Number(rows[0].count) > 0) return;
  const defaults = [
    { productType: 'instance', name: 'NAT Starter', region: 'HK', description: '适合轻量站点、机器人和开发环境。', cpu: 1, memoryMb: 512, diskGb: 5, trafficLimitGb: 300, bandwidthInMbit: 0, bandwidthOutMbit: 0, extraPortQuota: 5, price: 9.9, billingCycle: 'monthly', image: 'images:debian/12', initialPorts: '80/tcp,443/tcp', sortOrder: 1 },
    { productType: 'instance', name: 'NAT Pro', region: 'SG', description: '更高内存和磁盘，适合长期运行服务。', cpu: 2, memoryMb: 1024, diskGb: 10, trafficLimitGb: 800, bandwidthInMbit: 0, bandwidthOutMbit: 0, extraPortQuota: 8, price: 19.9, billingCycle: 'monthly', image: 'images:debian/12', initialPorts: '80/tcp,443/tcp', sortOrder: 2 },
    { productType: 'instance', name: 'NAT Lab', region: 'TYO', description: '测试、学习和临时部署的高性价比套餐。', cpu: 1, memoryMb: 768, diskGb: 8, trafficLimitGb: 500, bandwidthInMbit: 0, bandwidthOutMbit: 0, extraPortQuota: 5, price: 14.9, billingCycle: 'monthly', image: 'images:debian/12', initialPorts: '22/tcp,80/tcp', sortOrder: 3 },
    { productType: 'extra_ports', name: '额外端口包', region: 'ADDON', description: '给已有实例增加 5 个额外公网端口。', cpu: 0, memoryMb: 0, diskGb: 0, trafficLimitGb: 0, bandwidthInMbit: 0, bandwidthOutMbit: 0, extraPortQuota: 5, price: 2.9, billingCycle: 'once', image: '', initialPorts: '', sortOrder: 10 },
    { productType: 'extra_traffic', name: '流量加油包', region: 'ADDON', description: '给已有实例增加 100GB 月流量额度。', cpu: 0, memoryMb: 0, diskGb: 0, trafficLimitGb: 100, bandwidthInMbit: 0, bandwidthOutMbit: 0, extraPortQuota: 0, price: 4.9, billingCycle: 'once', image: '', initialPorts: '', sortOrder: 11 }
  ];
  for (const product of defaults) {
    await db().execute(
      `INSERT INTO products (id, product_type, name, region, description, cpu, memory_mb, disk_gb, traffic_limit_gb, bandwidth_in_mbit, bandwidth_out_mbit, extra_port_quota, price, billing_cycle, image, initial_ports, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [id('prod'), product.productType, product.name, product.region, product.description, product.cpu, product.memoryMb, product.diskGb, product.trafficLimitGb, product.bandwidthInMbit, product.bandwidthOutMbit, product.extraPortQuota, product.price, product.billingCycle, product.image, product.initialPorts, product.sortOrder]
    );
  }
}

async function listProducts(includeDisabled = false) {
  await ensureDefaultProducts();
  const sql = includeDisabled ? 'SELECT * FROM products ORDER BY sort_order ASC, created_at DESC' : "SELECT * FROM products WHERE status = 'active' ORDER BY sort_order ASC, created_at DESC";
  const [rows] = await db().query(sql);
  return rows.map(mapProduct);
}

async function getProduct(productId) {
  await ensureDefaultProducts();
  const [rows] = await db().execute('SELECT * FROM products WHERE id = ?', [productId]);
  return rows[0] ? mapProduct(rows[0]) : null;
}

async function createProduct(body) {
  const product = normalizeProduct(body);
  const productId = id('prod');
  await db().execute(
    `INSERT INTO products (id, product_type, name, region, description, cpu, memory_mb, disk_gb, traffic_limit_gb, bandwidth_in_mbit, bandwidth_out_mbit, extra_port_quota, price, billing_cycle, image, initial_ports, status, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [productId, product.productType, product.name, product.region, product.description, product.cpu, product.memoryMb, product.diskGb, product.trafficLimitGb, product.bandwidthInMbit, product.bandwidthOutMbit, product.extraPortQuota, product.price, product.billingCycle, product.image, product.initialPorts, product.status, product.sortOrder]
  );
  return getProduct(productId);
}

async function updateProduct(productId, body) {
  const current = await getProduct(productId);
  if (!current) {
    const error = new Error('商品不存在');
    error.statusCode = 404;
    throw error;
  }
  const product = normalizeProduct({ ...current, ...body });
  await db().execute(
    `UPDATE products SET product_type = ?, name = ?, region = ?, description = ?, cpu = ?, memory_mb = ?, disk_gb = ?, traffic_limit_gb = ?, bandwidth_in_mbit = ?, bandwidth_out_mbit = ?, extra_port_quota = ?, price = ?, billing_cycle = ?, image = ?, initial_ports = ?, status = ?, sort_order = ?, updated_at = NOW() WHERE id = ?`,
    [product.productType, product.name, product.region, product.description, product.cpu, product.memoryMb, product.diskGb, product.trafficLimitGb, product.bandwidthInMbit, product.bandwidthOutMbit, product.extraPortQuota, product.price, product.billingCycle, product.image, product.initialPorts, product.status, product.sortOrder, productId]
  );
  return getProduct(productId);
}

async function deleteProduct(productId) {
  const current = await getProduct(productId);
  if (!current) {
    const error = new Error('商品不存在');
    error.statusCode = 404;
    throw error;
  }
  await db().execute('DELETE FROM products WHERE id = ?', [productId]);
  return { ok: true };
}

function normalizeProduct(body) {
  return {
    name: String(body.name || '').trim(),
    productType: String(body.productType || body.product_type || 'instance'),
    region: String(body.region || 'HK').trim(),
    description: String(body.description || ''),
    cpu: Number(body.cpu || 1),
    memoryMb: Number(body.memoryMb || body.memory_mb || 512),
    diskGb: Number(body.diskGb || body.disk_gb || 5),
    trafficLimitGb: Number(body.trafficLimitGb || body.traffic_limit_gb || 0),
    bandwidthInMbit: Number(body.bandwidthInMbit || body.bandwidth_in_mbit || 0),
    bandwidthOutMbit: Number(body.bandwidthOutMbit || body.bandwidth_out_mbit || 0),
    extraPortQuota: Number(body.extraPortQuota || body.extra_port_quota || 0),
    price: Number(body.price || 0),
    billingCycle: String(body.billingCycle || body.billing_cycle || 'monthly'),
    image: String(body.image || 'images:debian/12'),
    initialPorts: body.initialPorts || body.initial_ports || '',
    status: String(body.status || 'active'),
    sortOrder: Number(body.sortOrder || body.sort_order || 0)
  };
}

module.exports = { createProduct, deleteProduct, getProduct, listProducts, updateProduct };
