const { mysqlStatements, postgresStatements } = require('./schema');

let database;
let driver;

async function initDb(config) {
  driver = config.database.driver || 'mysql';
  database = driver === 'postgresql' || driver === 'postgres' ? await createPostgres(config) : await createMysql(config);
  const statements = database.driver === 'postgresql' ? postgresStatements : mysqlStatements;
  for (const sql of statements) await database.execute(sql);
  await migrateExistingSchema(database);
  await database.execute(database.sql.insertAdminIgnore, [config.admin.username, config.admin.passwordHash]);
  return database;
}

async function migrateExistingSchema(database) {
  const statements = database.driver === 'postgresql' ? [
    'ALTER TABLE instances ADD COLUMN IF NOT EXISTS user_id VARCHAR(64) NULL',
    'ALTER TABLE instances ADD COLUMN IF NOT EXISTS order_id VARCHAR(64) NULL',
    'ALTER TABLE instances ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NULL',
    'CREATE INDEX IF NOT EXISTS idx_instances_expires_at ON instances (expires_at)',
    'ALTER TABLE orders ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NULL',
    'CREATE INDEX IF NOT EXISTS idx_orders_expires_at ON orders (expires_at)',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS points INT NOT NULL DEFAULT 0',
    'ALTER TABLE products ADD COLUMN IF NOT EXISTS product_type VARCHAR(32) NOT NULL DEFAULT \'instance\'',
    'CREATE INDEX IF NOT EXISTS idx_products_type ON products (product_type)',
    'ALTER TABLE products ADD COLUMN IF NOT EXISTS extra_port_quota INT NOT NULL DEFAULT 0'
  ] : [
    'ALTER TABLE instances ADD COLUMN user_id VARCHAR(64) NULL AFTER node_id',
    'ALTER TABLE instances ADD COLUMN order_id VARCHAR(64) NULL AFTER user_id',
    'ALTER TABLE instances ADD COLUMN expires_at DATETIME NULL AFTER status',
    'ALTER TABLE instances ADD INDEX idx_instances_expires_at (expires_at)',
    'ALTER TABLE orders ADD COLUMN expires_at DATETIME NULL AFTER instance_id',
    'ALTER TABLE orders ADD INDEX idx_orders_expires_at (expires_at)',
    'ALTER TABLE instances ADD INDEX idx_instances_user_id (user_id)',
    'ALTER TABLE users ADD COLUMN points INT NOT NULL DEFAULT 0 AFTER balance',
    'ALTER TABLE products ADD COLUMN product_type VARCHAR(32) NOT NULL DEFAULT \'instance\' AFTER id',
    'ALTER TABLE products ADD INDEX idx_products_type (product_type)',
    'ALTER TABLE products ADD COLUMN extra_port_quota INT NOT NULL DEFAULT 0 AFTER bandwidth_out_mbit'
  ];
  for (const sql of statements) {
    try {
      await database.execute(sql);
    } catch (error) {
      if (!/Duplicate column|Duplicate key|already exists/i.test(error.message)) throw error;
    }
  }
}

async function createMysql(config) {
  const mysql = require('mysql2/promise');
  const pool = mysql.createPool({
    host: config.database.host,
    port: Number(config.database.port || 3306),
    user: config.database.user,
    password: config.database.password,
    database: config.database.database,
    connectionLimit: Number(config.database.connectionLimit || 10),
    waitForConnections: true,
    charset: 'utf8mb4'
  });
  return {
    driver: 'mysql',
    sql: {
      insertAdminIgnore: 'INSERT IGNORE INTO admins (username, password_hash, created_at) VALUES (?, ?, NOW())',
      touchNodeOnline: 'UPDATE nodes SET health = "online", last_seen_at = NOW(), last_error = NULL, metrics_json = ?, total_cpu = IF(total_cpu = 0, ?, total_cpu), total_memory_mb = IF(total_memory_mb = 0, ?, total_memory_mb), total_disk_gb = IF(total_disk_gb = 0, ?, total_disk_gb) WHERE id = ?'
    },
    execute: (sql, params = []) => pool.execute(sql, params),
    query: (sql, params = []) => pool.query(sql, params)
  };
}

async function createPostgres(config) {
  const { Pool } = require('pg');
  const pool = new Pool({
    host: config.database.host,
    port: Number(config.database.port || 5432),
    user: config.database.user,
    password: config.database.password,
    database: config.database.database,
    max: Number(config.database.connectionLimit || 10)
  });
  return {
    driver: 'postgresql',
    sql: {
      insertAdminIgnore: 'INSERT INTO admins (username, password_hash, created_at) VALUES ($1, $2, NOW()) ON CONFLICT (username) DO NOTHING',
      touchNodeOnline: 'UPDATE nodes SET health = \'online\', last_seen_at = NOW(), last_error = NULL, metrics_json = $1, total_cpu = CASE WHEN total_cpu = 0 THEN $2 ELSE total_cpu END, total_memory_mb = CASE WHEN total_memory_mb = 0 THEN $3 ELSE total_memory_mb END, total_disk_gb = CASE WHEN total_disk_gb = 0 THEN $4 ELSE total_disk_gb END WHERE id = $5'
    },
    execute: async (sql, params = []) => pgResult(await pool.query(convertPlaceholders(sql), params)),
    query: async (sql, params = []) => pgResult(await pool.query(convertPlaceholders(sql), params))
  };
}

function convertPlaceholders(sql) {
  let index = 0;
  return sql.replace(/LIMIT \?/i, () => `LIMIT $${++index}`).replace(/\?/g, () => `$${++index}`);
}

function pgResult(result) {
  return [result.rows, result];
}

function db() {
  if (!database) throw new Error('Database is not initialized');
  return database;
}

function toMysqlDateTime(value = new Date()) {
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ');
}

function isPostgres() {
  return database?.driver === 'postgresql';
}

module.exports = { db, initDb, isPostgres, toMysqlDateTime };
