async function agentCall(node, action, payload) {
  const timeoutMs = Number(process.env.AGENT_TIMEOUT_MS || 180000);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${node.agentUrl}${action}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${node.agentToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Agent ${action} failed with ${res.status}`);
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(`Agent ${action} timed out after ${timeoutMs}ms`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { agentCall };
