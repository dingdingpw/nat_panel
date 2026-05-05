const crypto = require('crypto');
const { hashPassword, id, randomPassword, randomToken, verifyPassword } = require('../common');
const { db, toMysqlDateTime } = require('../db');
const { parseCookies } = require('../http');
const { sendMail } = require('./mailer');

function normalizeEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
    const error = new Error('邮箱格式不正确');
    error.statusCode = 400;
    throw error;
  }
  return value;
}

function normalizeCode(code) {
  return String(code || '').replace(/\D/g, '').slice(0, 6);
}

function isExpired(value) {
  return new Date(value).getTime() <= Date.now();
}

function publicUser(row) {
  return { id: row.id, email: row.email, balance: Number(row.balance || 0), points: Number(row.points || 0), status: row.status, createdAt: row.created_at };
}

function userCookieHeader(config, token, expiresAt) {
  const secure = config.security?.cookieSecure ? '; Secure' : '';
  const name = config.security?.userCookieName || 'nat_user_session';
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure}`;
}

function clearUserCookie(config) {
  return `${config.security?.userCookieName || 'nat_user_session'}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

async function sendRegisterCode(config, email) {
  email = normalizeEmail(email);
  const [users] = await db().execute('SELECT id FROM users WHERE email = ?', [email]);
  if (users[0]) {
    const error = new Error('该邮箱已注册，请直接登录');
    error.statusCode = 409;
    throw error;
  }
  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await db().execute("UPDATE email_codes SET used_at = NOW() WHERE email = ? AND purpose = 'register' AND used_at IS NULL", [email]);
  await db().execute('INSERT INTO email_codes (id, email, code, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?, NOW())', [id('mail'), email, code, 'register', toMysqlDateTime(expiresAt)]);
  await sendMail(config.mail, email, `${config.site?.name || 'Xiaoji Cloud'} 注册验证码`, `你的注册验证码是：${code}\n\n验证码 10 分钟内有效。如果不是你本人操作，请忽略本邮件。`);
  return { ok: true, expiresAt: expiresAt.toISOString() };
}

async function register(config, email, code, inviteCode) {
  email = normalizeEmail(email);
  code = normalizeCode(code);
  const [exists] = await db().execute('SELECT id FROM users WHERE email = ?', [email]);
  if (exists[0]) {
    const error = new Error('该邮箱已注册');
    error.statusCode = 409;
    throw error;
  }
  const [codes] = await db().execute("SELECT * FROM email_codes WHERE email = ? AND purpose = 'register' AND used_at IS NULL ORDER BY created_at DESC LIMIT 1", [email]);
  const latestCode = codes[0];
  if (!latestCode || String(latestCode.code) !== code || isExpired(latestCode.expires_at)) {
    const error = new Error('验证码错误或已过期');
    error.statusCode = 400;
    throw error;
  }
  const password = randomPassword();
  const userId = id('user');
  await db().execute('INSERT INTO users (id, email, password_hash, invite_code, created_at, updated_at) VALUES (?, ?, ?, ?, NOW(), NOW())', [userId, email, hashPassword(password), inviteCode || null]);
  await db().execute('UPDATE email_codes SET used_at = NOW() WHERE id = ?', [latestCode.id]);
  await sendMail(config.mail, email, `${config.site?.name || 'Xiaoji Cloud'} 初始密码`, `你的账号已创建成功。\n\n登录邮箱：${email}\n初始密码：${password}\n\n请登录后尽快修改密码。`);
  return { ok: true };
}

async function login(config, email, password) {
  email = normalizeEmail(email);
  const [rows] = await db().execute('SELECT * FROM users WHERE email = ?', [email]);
  const user = rows[0];
  if (!user || !verifyPassword(password, user.password_hash) || user.status !== 'active') return null;
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + Number(config.server.sessionTtlHours || 12) * 60 * 60 * 1000);
  await db().execute('INSERT INTO user_sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, NOW())', [token, user.id, toMysqlDateTime(expiresAt)]);
  return { token, expiresAt: expiresAt.toISOString(), user: publicUser(user) };
}

function sessionToken(config, req) {
  return parseCookies(req)[config.security?.userCookieName || 'nat_user_session'] || null;
}

async function currentUser(config, req) {
  const token = sessionToken(config, req);
  if (!token) return null;
  await db().execute('DELETE FROM user_sessions WHERE expires_at <= NOW()');
  const [rows] = await db().execute('SELECT users.* FROM user_sessions JOIN users ON users.id = user_sessions.user_id WHERE user_sessions.token = ? AND user_sessions.expires_at > NOW()', [token]);
  return rows[0] ? publicUser(rows[0]) : null;
}

async function requireUser(config, req) {
  const user = await currentUser(config, req);
  if (!user) {
    const error = new Error('Unauthorized');
    error.statusCode = 401;
    throw error;
  }
  return user;
}

async function logout(config, req) {
  const token = sessionToken(config, req);
  if (token) await db().execute('DELETE FROM user_sessions WHERE token = ?', [token]);
}

async function listUsers() {
  const [rows] = await db().query('SELECT * FROM users ORDER BY created_at DESC');
  return rows.map(publicUser);
}

async function updateUser(userId, body) {
  await db().execute('UPDATE users SET balance = ?, points = ?, status = ?, updated_at = NOW() WHERE id = ?', [Number(body.balance || 0), Number(body.points || 0), String(body.status || 'active'), userId]);
  const [rows] = await db().execute('SELECT * FROM users WHERE id = ?', [userId]);
  return rows[0] ? publicUser(rows[0]) : null;
}

module.exports = { clearUserCookie, currentUser, listUsers, login, logout, register, requireUser, sendRegisterCode, updateUser, userCookieHeader };
