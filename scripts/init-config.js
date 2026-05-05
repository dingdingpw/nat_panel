const fs = require('fs');
const path = require('path');
const { ensureDir, hashPassword } = require('../src/common');

const configPath = path.join(process.cwd(), 'data', 'config.json');
const password = process.argv[2];

if (!password || password.length < 8) {
  console.error('Usage: npm run init-config -- <admin-password-at-least-8-chars>');
  process.exit(1);
}

ensureDir(path.dirname(configPath));

if (fs.existsSync(configPath)) {
  console.error(`${configPath} already exists. Move it away before generating a new one.`);
  process.exit(1);
}

const config = {
  server: {
    host: '0.0.0.0',
    port: 8080,
    metricsIntervalMs: 30000,
    sessionTtlHours: 12
  },
  database: {
    driver: 'mysql',
    host: '127.0.0.1',
    port: 3306,
    user: 'nat_panel',
    password: 'change-this-password',
    database: 'nat_panel',
    connectionLimit: 10
  },
  security: {
    cookieName: 'nat_admin_session',
    cookieSecure: false
  },
  admin: {
    username: 'admin',
    passwordHash: hashPassword(password)
  }
};

fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
console.log(`Created ${configPath}`);
console.log('Edit database credentials before starting the panel.');
