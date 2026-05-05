const { id } = require('../common');
const { db } = require('../db');

async function createTask(type, payload) {
  const task = { id: id('task'), type, status: 'pending', payload };
  await db().execute('INSERT INTO tasks (id, type, status, payload_json, created_at) VALUES (?, ?, ?, ?, NOW())', [task.id, type, task.status, JSON.stringify(payload || {})]);
  return task;
}

async function listTasks(limit = 100) {
  const [rows] = await db().query('SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?', [limit]);
  return rows.map((row) => ({ id: row.id, type: row.type, status: row.status, payload: row.payload_json, error: row.error, attempts: row.attempts, createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at }));
}

module.exports = { createTask, listTasks };
