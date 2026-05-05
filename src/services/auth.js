const { hashPassword, randomToken, verifyPassword } = require('../common');
const { db, toMysqlDateTime } = require('../db');
const { parseCookies } = require('../http');

function cookieHeader(config, token, expiresAt) {
  const secure = config.security?.cookieSecure ? '; Secure' : '';
  const name = config.security?.cookieName || 'nat_admin_session';
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure}`;
}

async function login(config, username, password) {
  const [rows] = await db().execute('SELECT * FROM admins WHERE username = ?', [username]);
  const admin = rows[0];
  if (!admin || !verifyPassword(password, admin.password_hash)) return null;
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + Number(config.server.sessionTtlHours || 12) * 60 * 60 * 1000).toISOString();
  await db().execute('INSERT INTO sessions (token, username, expires_at, created_at) VALUES (?, ?, ?, NOW())', [token, username, toMysqlDateTime(expiresAt)]);
  return { token, username, expiresAt };
}

async function logout(config, req) {
  const token = sessionToken(config, req);
  if (token) await db().execute('DELETE FROM sessions WHERE token = ?', [token]);
}

function sessionToken(config, req) {
  return parseCookies(req)[config.security?.cookieName || 'nat_admin_session'] || null;
}

async function currentUser(config, req) {
  const token = sessionToken(config, req);
  if (!token) return null;
  await db().execute('DELETE FROM sessions WHERE expires_at <= NOW()');
  const [rows] = await db().execute('SELECT * FROM sessions WHERE token = ? AND expires_at > NOW()', [token]);
  return rows[0] ? { username: rows[0].username, token } : null;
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

async function changePassword(username, currentPassword, newPassword) {
  if (String(newPassword).length < 8) {
    const error = new Error('新密码至少需要 8 位');
    error.statusCode = 400;
    throw error;
  }
  const [rows] = await db().execute('SELECT * FROM admins WHERE username = ?', [username]);
  const admin = rows[0];
  if (!admin || !verifyPassword(currentPassword, admin.password_hash)) {
    const error = new Error('当前密码不正确');
    error.statusCode = 401;
    throw error;
  }
  await db().execute('UPDATE admins SET password_hash = ? WHERE username = ?', [hashPassword(newPassword), username]);
  await db().execute('DELETE FROM sessions WHERE username = ? AND token NOT IN (SELECT token FROM (SELECT token FROM sessions WHERE username = ? ORDER BY created_at DESC LIMIT 1) AS keep_session)', [username, username]);
}

module.exports = { changePassword, cookieHeader, currentUser, login, logout, requireUser };
