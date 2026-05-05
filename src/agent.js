const childProcess = require('child_process');
const http = require('http');
const os = require('os');
const { assertPort, assertSafeName, json, parseBody, requireFields } = require('./common');

const HOST = process.env.AGENT_HOST || '0.0.0.0';
const PORT = Number(process.env.AGENT_PORT || 9090);
const AGENT_TOKEN = process.env.AGENT_TOKEN || 'change-me-agent';
const DRY_RUN = process.env.DRY_RUN !== '0';
const NAT_CIDR = process.env.NAT_CIDR || '10.10.0.0/24';
const UPLINK = process.env.UPLINK || 'eth0';
const INCUS = process.env.INCUS_BIN || 'incus';
const INCUS_BRIDGE = process.env.INCUS_BRIDGE || 'incusbr0';
const COMMAND_TIMEOUT_MS = Number(process.env.AGENT_COMMAND_TIMEOUT_MS || 180000);

function auth(req) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  return token === AGENT_TOKEN;
}

function run(command, args) {
  const printable = [command, ...args].join(' ');
  if (DRY_RUN) return { command: printable, dryRun: true, stdout: '', stderr: '' };
  const result = childProcess.spawnSync(command, args, { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS });
  if (result.error) {
    const error = new Error(`${printable} failed: ${result.error.message}`);
    error.output = { command: printable, stdout: result.stdout, stderr: result.stderr, error: result.error.message };
    throw error;
  }
  if (result.status !== 0) {
    const error = new Error(`${printable} failed: ${result.stderr || result.stdout}`.trim());
    error.output = { command: printable, stdout: result.stdout, stderr: result.stderr, status: result.status };
    throw error;
  }
  return { command: printable, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function runText(command, args) {
  if (DRY_RUN) return '';
  return run(command, args).stdout;
}

function nft(args) {
  return run('nft', args);
}

function incus(args) {
  return run(INCUS, args);
}

function tryRun(command, args) {
  try {
    return run(command, args);
  } catch (error) {
    return { command: [command, ...args].join(' '), ignoredError: error.message };
  }
}

function cidrGateway(cidr) {
  const [base, prefix] = String(cidr).split('/');
  const parts = base.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    throw new Error('Invalid NAT_CIDR');
  }
  parts[3] += 1;
  return `${parts.join('.')}/${prefix}`;
}

function setupIncusNetwork() {
  return [
    tryRun(INCUS, ['network', 'set', INCUS_BRIDGE, 'ipv4.address', cidrGateway(NAT_CIDR)]),
    tryRun(INCUS, ['network', 'set', INCUS_BRIDGE, 'ipv4.nat', 'false'])
  ];
}

function ensureMasquerade() {
  if (DRY_RUN) {
    return { command: `nft add rule ip nat_panel postrouting ip saddr ${NAT_CIDR} oifname ${UPLINK} masquerade`, dryRun: true };
  }
  const list = tryRun('nft', ['list', 'chain', 'ip', 'nat_panel', 'postrouting']);
  if (!list.ignoredError && list.stdout.includes(`ip saddr ${NAT_CIDR}`) && list.stdout.includes(`oifname "${UPLINK}"`) && list.stdout.includes('masquerade')) {
    return { command: 'nft list chain ip nat_panel postrouting', skipped: 'masquerade rule already exists' };
  }
  return nft(['add', 'rule', 'ip', 'nat_panel', 'postrouting', 'ip', 'saddr', NAT_CIDR, 'oifname', UPLINK, 'masquerade']);
}

function setupNatBase() {
  return [
    tryRun('sysctl', ['-w', 'net.ipv4.ip_forward=1']),
    tryRun('nft', ['add', 'table', 'ip', 'nat_panel']),
    tryRun('nft', ['add', 'chain', 'ip', 'nat_panel', 'prerouting', '{', 'type', 'nat', 'hook', 'prerouting', 'priority', '-100;', '}']),
    tryRun('nft', ['add', 'chain', 'ip', 'nat_panel', 'postrouting', '{', 'type', 'nat', 'hook', 'postrouting', 'priority', '100;', '}']),
    ensureMasquerade()
  ];
}

function shellSingleQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function bootstrapSsh(containerName, rootPassword) {
  const password = shellSingleQuote(rootPassword);
  const script = [
    'set -e',
    'if command -v apt-get >/dev/null 2>&1; then export DEBIAN_FRONTEND=noninteractive; apt-get update; apt-get install -y openssh-server; systemctl enable ssh >/dev/null 2>&1 || true; fi',
    'if command -v apk >/dev/null 2>&1; then apk add --no-cache openssh; ssh-keygen -A; rc-update add sshd default >/dev/null 2>&1 || true; fi',
    'if command -v dnf >/dev/null 2>&1; then dnf install -y openssh-server; systemctl enable sshd >/dev/null 2>&1 || true; fi',
    'if command -v yum >/dev/null 2>&1; then yum install -y openssh-server; systemctl enable sshd >/dev/null 2>&1 || true; fi',
    `printf 'root:%s\\n' ${password} | chpasswd`,
    'mkdir -p /etc/ssh',
    'touch /etc/ssh/sshd_config',
    "sed -i 's/^#\\?PermitRootLogin .*/PermitRootLogin yes/' /etc/ssh/sshd_config",
    "sed -i 's/^#\\?PasswordAuthentication .*/PasswordAuthentication yes/' /etc/ssh/sshd_config",
    "grep -q '^PermitRootLogin' /etc/ssh/sshd_config || echo 'PermitRootLogin yes' >> /etc/ssh/sshd_config",
    "grep -q '^PasswordAuthentication' /etc/ssh/sshd_config || echo 'PasswordAuthentication yes' >> /etc/ssh/sshd_config",
    'systemctl restart ssh >/dev/null 2>&1 || systemctl restart sshd >/dev/null 2>&1 || service ssh restart >/dev/null 2>&1 || service sshd restart >/dev/null 2>&1 || /usr/sbin/sshd'
  ].join('; ');
  return incus(['exec', containerName, '--', 'sh', '-lc', script]);
}

function addSshForward(containerName, internalIp, sshPort) {
  return addForward({ containerName, internalIp, publicPort: sshPort, internalPort: 22, protocol: 'tcp', comment: containerName });
}

function addForward({ containerName, internalIp, publicPort, internalPort, protocol, comment }) {
  assertSafeName(containerName);
  const proto = String(protocol || 'tcp').toLowerCase();
  if (!['tcp', 'udp'].includes(proto)) throw new Error('protocol must be tcp or udp');
  return nft(['add', 'rule', 'ip', 'nat_panel', 'prerouting', proto, 'dport', String(assertPort(publicPort)), 'counter', 'dnat', 'to', `${internalIp}:${assertPort(internalPort)}`, 'comment', comment || containerName]);
}

function addDropRule(containerName, internalIp) {
  assertSafeName(containerName);
  return tryRun('nft', ['add', 'rule', 'ip', 'nat_panel', 'prerouting', 'ip', 'daddr', internalIp, 'drop', 'comment', `limit-${containerName}`]);
}

function deleteSshForward(containerName, sshPort) {
  return deleteForward({ containerName, publicPort: sshPort, protocol: 'tcp', comment: containerName });
}

function deleteForward({ containerName, publicPort, protocol, comment }) {
  assertSafeName(containerName);
  const proto = String(protocol || 'tcp').toLowerCase();
  if (!['tcp', 'udp'].includes(proto)) throw new Error('protocol must be tcp or udp');
  if (DRY_RUN) {
    return { command: `nft delete rule ip nat_panel prerouting ${proto} dport ${publicPort} comment ${comment || containerName}`, dryRun: true };
  }
  const list = run('nft', ['-a', 'list', 'chain', 'ip', 'nat_panel', 'prerouting']);
  const line = list.stdout
    .split('\n')
    .find((item) => item.includes(`${proto} dport ${publicPort}`) && item.includes(`comment "${comment || containerName}"`));
  if (!line) return { command: 'nft -a list chain ip nat_panel prerouting', ignoredError: 'matching NAT rule not found' };
  const handle = line.match(/# handle (\d+)/)?.[1];
  if (!handle) return { command: 'nft -a list chain ip nat_panel prerouting', ignoredError: 'matching NAT rule handle not found' };
  return nft(['delete', 'rule', 'ip', 'nat_panel', 'prerouting', 'handle', handle]);
}

function deleteLimitRule(containerName) {
  assertSafeName(containerName);
  if (DRY_RUN) return { command: `nft delete rule ip nat_panel prerouting comment limit-${containerName}`, dryRun: true };
  const list = tryRun('nft', ['-a', 'list', 'chain', 'ip', 'nat_panel', 'prerouting']);
  if (list.ignoredError) return list;
  const line = list.stdout.split('\n').find((item) => item.includes(`comment "limit-${containerName}"`));
  if (!line) return { command: 'nft -a list chain ip nat_panel prerouting', ignoredError: 'matching limit rule not found' };
  const handle = line.match(/# handle (\d+)/)?.[1];
  if (!handle) return { command: 'nft -a list chain ip nat_panel prerouting', ignoredError: 'matching limit rule handle not found' };
  return nft(['delete', 'rule', 'ip', 'nat_panel', 'prerouting', 'handle', handle]);
}

function stopInstance(body) {
  requireFields(body, ['containerName']);
  assertSafeName(body.containerName);
  return [tryRun(INCUS, ['stop', body.containerName, '--force'])];
}

function startInstance(body) {
  requireFields(body, ['containerName']);
  assertSafeName(body.containerName);
  return [tryRun(INCUS, ['start', body.containerName])];
}

function parseDiskBytes() {
  if (DRY_RUN) return { total: 100 * 1024 ** 3, used: 20 * 1024 ** 3, free: 80 * 1024 ** 3 };
  const output = run('df', ['-B1', '--output=size,used,avail', '/']).stdout.split('\n')[1]?.trim().split(/\s+/).map(Number);
  return { total: output?.[0] || 0, used: output?.[1] || 0, free: output?.[2] || 0 };
}

function parseTrafficCounters() {
  const counters = {};
  const output = tryRun('nft', ['list', 'chain', 'ip', 'nat_panel', 'prerouting']);
  if (output.ignoredError) return counters;
  const table = output.stdout;
  for (const line of table.split('\n')) {
    const comment = line.match(/comment "([^"]+)"/)?.[1];
    const bytes = Number(line.match(/counter packets \d+ bytes (\d+)/)?.[1] || 0);
    if (comment) counters[comment] = (counters[comment] || 0) + bytes;
  }
  return counters;
}

function readMetrics() {
  setupNatBase();
  const disk = parseDiskBytes();
  const counters = parseTrafficCounters();
  let containers = [];
  if (!DRY_RUN) {
    const raw = tryRun(INCUS, ['list', '--format', 'json']);
    if (!raw.ignoredError && raw.stdout) {
      containers = JSON.parse(raw.stdout).map((item) => ({ name: item.name, status: item.status, type: item.type }));
    }
  }
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    cpus: os.cpus().length,
    loadavg: os.loadavg(),
    memoryMb: Math.round(os.totalmem() / 1024 / 1024),
    freeMemoryMb: Math.round(os.freemem() / 1024 / 1024),
    disk,
    containers,
    trafficCounters: counters,
    dryRun: DRY_RUN,
    natCidr: NAT_CIDR,
    uplink: UPLINK,
    checkedAt: new Date().toISOString()
  };
}

function setBandwidthLimit(body) {
  requireFields(body, ['containerName']);
  assertSafeName(body.containerName);
  const outputs = [];
  outputs.push(incus(['config', 'device', 'override', body.containerName, 'eth0']));
  if (body.ingressMbit) outputs.push(incus(['config', 'device', 'set', body.containerName, 'eth0', 'limits.ingress', `${Number(body.ingressMbit)}Mbit`]));
  if (body.egressMbit) outputs.push(incus(['config', 'device', 'set', body.containerName, 'eth0', 'limits.egress', `${Number(body.egressMbit)}Mbit`]));
  return outputs;
}

function createInstance(body) {
  requireFields(body, ['containerName', 'image', 'internalIp', 'sshPort', 'cpu', 'memoryMb', 'diskGb', 'rootPassword']);
  assertSafeName(body.containerName);
  const sshPort = assertPort(body.sshPort);
  const outputs = [];
  outputs.push(...setupIncusNetwork());
  outputs.push(...setupNatBase());
  outputs.push(incus(['launch', body.image, body.containerName]));
  outputs.push(incus(['config', 'set', body.containerName, 'limits.cpu', String(body.cpu)]));
  outputs.push(incus(['config', 'set', body.containerName, 'limits.memory', `${Number(body.memoryMb)}MiB`]));
  outputs.push(incus(['config', 'device', 'override', body.containerName, 'root', `size=${Number(body.diskGb)}GiB`]));
  outputs.push(incus(['config', 'device', 'override', body.containerName, 'eth0', `ipv4.address=${body.internalIp}`]));
  outputs.push(bootstrapSsh(body.containerName, body.rootPassword));
  outputs.push(addSshForward(body.containerName, body.internalIp, sshPort));
  return outputs;
}

function deleteInstance(body) {
  requireFields(body, ['containerName', 'internalIp', 'sshPort']);
  assertSafeName(body.containerName);
  const outputs = [];
  outputs.push(deleteSshForward(body.containerName, assertPort(body.sshPort)));
  outputs.push(tryRun(INCUS, ['delete', body.containerName, '--force']));
  return outputs;
}

async function handle(req, res) {
  if (!auth(req)) return json(res, 401, { error: 'Unauthorized' });
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'POST' && url.pathname === '/api/info') {
    return json(res, 200, readMetrics());
  }

  const body = await parseBody(req);
  if (req.method === 'POST' && url.pathname === '/api/metrics') {
    return json(res, 200, readMetrics());
  }
  if (req.method === 'POST' && url.pathname === '/api/instances/create') {
    return json(res, 201, { ok: true, outputs: createInstance(body) });
  }
  if (req.method === 'POST' && url.pathname === '/api/instances/delete') {
    return json(res, 200, { ok: true, outputs: deleteInstance(body) });
  }
  if (req.method === 'POST' && url.pathname === '/api/ports/add') {
    requireFields(body, ['containerName', 'internalIp', 'publicPort', 'internalPort', 'protocol', 'comment']);
    return json(res, 201, { ok: true, outputs: [setupNatBase(), addForward(body)].flat() });
  }
  if (req.method === 'POST' && url.pathname === '/api/ports/delete') {
    requireFields(body, ['containerName', 'publicPort', 'protocol', 'comment']);
    return json(res, 200, { ok: true, outputs: [deleteForward(body)] });
  }
  if (req.method === 'POST' && url.pathname === '/api/instances/bandwidth') {
    return json(res, 200, { ok: true, outputs: setBandwidthLimit(body) });
  }
  if (req.method === 'POST' && url.pathname === '/api/instances/suspend-traffic') {
    requireFields(body, ['containerName', 'internalIp']);
    return json(res, 200, { ok: true, outputs: [addDropRule(body.containerName, body.internalIp), ...stopInstance(body)] });
  }
  if (req.method === 'POST' && url.pathname === '/api/instances/resume-traffic') {
    requireFields(body, ['containerName']);
    return json(res, 200, { ok: true, outputs: [...startInstance(body), deleteLimitRule(body.containerName)] });
  }
  return json(res, 404, { error: 'Agent route not found' });
}

http.createServer(async (req, res) => {
  try {
    await handle(req, res);
  } catch (error) {
    json(res, error.statusCode || 500, { error: error.message, output: error.output });
  }
}).listen(PORT, HOST, () => {
  console.log(`agent listening on http://${HOST}:${PORT}, dryRun=${DRY_RUN}`);
});
