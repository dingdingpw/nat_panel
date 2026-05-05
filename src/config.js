const fs = require('fs');
const path = require('path');
const { ensureDir, hashPassword } = require('./common');

const CONFIG_FILE = process.env.PANEL_CONFIG || path.join(process.cwd(), 'data', 'config.json');

function defaultConfig() {
  return {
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
      userCookieName: 'nat_user_session',
      cookieSecure: false
    },
    site: {
      name: 'Xiaoji Cloud',
      baseUrl: 'http://127.0.0.1:8080'
    },
    mail: {
      host: '',
      port: 465,
      secure: true,
      user: '',
      password: '',
      from: 'Xiaoji Cloud <no-reply@example.com>'
    },
    epay: {
      apiUrl: 'https://pay.example.com/submit.php',
      queryUrl: 'https://pay.example.com/api.php',
      pid: '',
      key: '',
      notifyUrl: '',
      returnUrl: ''
    },
    checkin: {
      dailyReward: 0.1,
      dailyPoints: 1
    },
    lifecycle: {
      expiredInstancePolicy: 'suspend',
      scanIntervalMs: 60000
    },
    admin: {
      username: 'admin',
      passwordHash: hashPassword('admin123')
    }
  };
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) {
    ensureDir(path.dirname(CONFIG_FILE));
    saveConfig(defaultConfig());
    console.log(`created default config: ${CONFIG_FILE}`);
    console.log('default admin login: admin / admin123 - change it after login');
  }
  const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  let changed = false;
  config.server ||= defaultConfig().server;
  config.database ||= defaultConfig().database;
  config.security ||= defaultConfig().security;
  config.security.userCookieName ||= 'nat_user_session';
  config.site ||= defaultConfig().site;
  config.mail ||= defaultConfig().mail;
  config.epay ||= defaultConfig().epay;
  config.checkin ||= defaultConfig().checkin;
  config.checkin.dailyPoints ||= 1;
  config.lifecycle ||= defaultConfig().lifecycle;
  config.lifecycle.expiredInstancePolicy ||= 'suspend';
  config.lifecycle.scanIntervalMs ||= 60000;
  config.admin ||= { username: 'admin' };
  config.admin.username ||= 'admin';
  if (!config.admin.passwordHash) {
    config.admin.passwordHash = hashPassword(config.admin.password || 'admin123');
    delete config.admin.password;
    changed = true;
    console.log(`initialized admin account: ${config.admin.username}`);
  }
  if (config.admin.password) {
    delete config.admin.password;
    changed = true;
  }
  if (changed) saveConfig(config);
  if (!config.database?.host) throw new Error('config.database.host is required');
  return config;
}

function saveConfig(config) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

module.exports = { CONFIG_FILE, loadConfig, saveConfig };
