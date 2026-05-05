const net = require('net');
const tls = require('tls');

function encodeSubject(value) {
  return `=?UTF-8?B?${Buffer.from(String(value)).toString('base64')}?=`;
}

function parseAddress(value) {
  const match = String(value || '').match(/<([^>]+)>/);
  return match ? match[1] : String(value || '').trim();
}

function readLine(socket, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      if (/^\d{3}[ -]/m.test(text)) {
        cleanup();
        resolve(text);
      }
    };
    timer = setTimeout(() => {
      cleanup();
      reject(new Error('SMTP 响应超时'));
    }, timeoutMs);
    socket.on('data', onData);
    socket.on('error', onError);
  });
}

async function command(socket, line, expect = /^[23]/) {
  if (line) socket.write(`${line}\r\n`);
  const response = await readLine(socket);
  if (!expect.test(response)) throw new Error(`SMTP 命令失败：${response.trim()}`);
  return response;
}

function connect(config) {
  return new Promise((resolve, reject) => {
    const port = Number(config.port || 465);
    const socket = config.secure === false ? net.connect(port, config.host) : tls.connect(port, config.host, { servername: config.host });
    socket.once('connect', () => resolve(socket));
    socket.once('secureConnect', () => resolve(socket));
    socket.once('error', reject);
  });
}

async function sendMail(config, to, subject, text) {
  if (!config?.host || !config?.user || !config?.password) {
    console.log(`[mail skipped] ${to} ${subject}: ${text}`);
    return { skipped: true };
  }
  const socket = await connect(config);
  try {
    await command(socket, null);
    await command(socket, `EHLO ${config.host}`);
    await command(socket, 'AUTH LOGIN', /^334/);
    await command(socket, Buffer.from(config.user).toString('base64'), /^334/);
    await command(socket, Buffer.from(config.password).toString('base64'));
    await command(socket, `MAIL FROM:<${parseAddress(config.from || config.user)}>`);
    await command(socket, `RCPT TO:<${to}>`);
    await command(socket, 'DATA', /^354/);
    const message = [
      `From: ${config.from || config.user}`,
      `To: ${to}`,
      `Subject: ${encodeSubject(subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      text.replace(/\r?\n/g, '\r\n'),
      '.'
    ].join('\r\n');
    await command(socket, message);
    await command(socket, 'QUIT', /^[23]/).catch(() => null);
    return { ok: true };
  } finally {
    socket.end();
  }
}

module.exports = { sendMail };
