const { id } = require('../common');
const { db } = require('../db');

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function status(userId) {
  const date = today();
  const [rows] = await db().execute('SELECT * FROM checkins WHERE user_id = ? AND checkin_date = ?', [userId, date]);
  return { checked: Boolean(rows[0]), date, reward: rows[0] ? Number(rows[0].reward || 0) : 0 };
}

async function checkin(config, userId) {
  const current = await status(userId);
  if (current.checked) return current;
  const reward = Number(config.checkin?.dailyPoints ?? config.checkin?.dailyReward ?? 0);
  await db().execute('INSERT INTO checkins (id, user_id, checkin_date, reward, created_at) VALUES (?, ?, ?, ?, NOW())', [id('chk'), userId, current.date, reward]);
  if (reward > 0) await db().execute('UPDATE users SET points = points + ?, updated_at = NOW() WHERE id = ?', [reward, userId]);
  return { checked: true, date: current.date, reward };
}

module.exports = { checkin, status };
