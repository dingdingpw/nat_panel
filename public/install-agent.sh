#!/usr/bin/env bash
set -euo pipefail

AGENT_TOKEN=""
PANEL_URL=""
NAT_CIDR="10.10.0.0/24"
UPLINK=""
AGENT_PORT="9090"
DRY_RUN="0"
INSTALL_DIR="/opt/nat-lxc-agent"
SERVICE_NAME="nat-lxc-agent"
INCUS_BRIDGE="incusbr0"

usage() {
  cat <<'EOF'
Usage:
  bash install-agent.sh --token TOKEN [--panel-url http://panel:8080] [--nat-cidr 10.10.0.0/24] [--uplink eth0] [--port 9090] [--dry-run 0]

Options:
  --token      Agent API token. Required.
  --panel-url  Panel URL used to download latest agent runtime files.
  --nat-cidr   Private NAT CIDR used by containers. Default: 10.10.0.0/24
  --uplink     Public network interface. Auto-detected if omitted.
  --port       Agent listen port. Default: 9090
  --dry-run    1 only prints commands inside agent, 0 executes real commands. Default: 0
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --token) AGENT_TOKEN="${2:-}"; shift 2 ;;
    --panel-url) PANEL_URL="${2:-}"; shift 2 ;;
    --nat-cidr) NAT_CIDR="${2:-}"; shift 2 ;;
    --uplink) UPLINK="${2:-}"; shift 2 ;;
    --port) AGENT_PORT="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 1 ;;
  esac
done

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root." >&2
  exit 1
fi

if [ -z "$AGENT_TOKEN" ]; then
  echo "--token is required." >&2
  usage
  exit 1
fi

if [ -z "$UPLINK" ]; then
  UPLINK="$(ip route show default 2>/dev/null | awk '/default/ {print $5; exit}')"
fi

if [ -z "$UPLINK" ]; then
  echo "Cannot auto-detect uplink interface. Pass --uplink eth0 manually." >&2
  exit 1
fi

if ! command -v apt-get >/dev/null 2>&1; then
  echo "This installer currently supports Debian/Ubuntu with apt-get." >&2
  exit 1
fi

echo "Installing dependencies..."
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl gnupg lsb-release nftables iproute2 nodejs npm

if ! command -v incus >/dev/null 2>&1; then
  echo "Installing Incus from apt repositories..."
  if apt-cache show incus >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y incus
  fi
fi

if ! command -v incus >/dev/null 2>&1; then
  echo "Installing Incus from Zabbly repository..."
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://pkgs.zabbly.com/key.asc | gpg --dearmor -o /etc/apt/keyrings/zabbly.asc
  chmod 0644 /etc/apt/keyrings/zabbly.asc
  . /etc/os-release
  if [ "${ID:-}" = "ubuntu" ]; then
    ZABBLY_DIST="ubuntu-${VERSION_CODENAME}"
  elif [ "${ID:-}" = "debian" ]; then
    ZABBLY_DIST="debian-${VERSION_CODENAME}"
  else
    echo "Unsupported distro for automatic Incus install: ${ID:-unknown}" >&2
    exit 1
  fi
  cat > /etc/apt/sources.list.d/zabbly-incus-stable.sources <<EOF
Enabled: yes
Types: deb
URIs: https://pkgs.zabbly.com/incus/stable
Suites: ${ZABBLY_DIST}
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/zabbly.asc
EOF
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y incus
fi

if ! command -v incus >/dev/null 2>&1; then
  echo "Incus was not installed automatically. Install Incus manually, then rerun this script." >&2
  exit 1
fi

if ! incus network show incusbr0 >/dev/null 2>&1; then
  echo "Initializing Incus with default bridge..."
  incus admin init --minimal || true
fi

mkdir -p "$INSTALL_DIR/src"

cat > "$INSTALL_DIR/package.json" <<'EOF'
{
  "name": "nat-lxc-agent-runtime",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "agent": "node src/agent.js"
  },
  "engines": {
    "node": ">=18"
  }
}
EOF

cat > "$INSTALL_DIR/src/common.js" <<'EOF'
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; } }
function writeJson(file, value) { ensureDir(path.dirname(file)); const tempFile = `${file}.${process.pid}.tmp`; fs.writeFileSync(tempFile, JSON.stringify(value, null, 2)); fs.renameSync(tempFile, file); }
function id(prefix) { return `${prefix}_${crypto.randomBytes(6).toString('hex')}`; }
function randomPassword() { return crypto.randomBytes(12).toString('base64url'); }
function json(res, status, body) { const payload = JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) }); res.end(payload); }
function text(res, status, body, contentType = 'text/plain; charset=utf-8') { res.writeHead(status, { 'content-type': contentType }); res.end(body); }
async function parseBody(req) { const chunks = []; for await (const chunk of req) chunks.push(chunk); const raw = Buffer.concat(chunks).toString('utf8'); if (!raw) return {}; try { return JSON.parse(raw); } catch { const error = new Error('Body must be valid JSON'); error.statusCode = 400; throw error; } }
function requireFields(body, fields) { for (const field of fields) { if (body[field] === undefined || body[field] === null || body[field] === '') { const error = new Error(`Missing required field: ${field}`); error.statusCode = 400; throw error; } } }
function cidrHost(cidr, index) { const [base, bitsRaw] = String(cidr).split('/'); const bits = Number(bitsRaw); if (!base || bits < 24 || bits > 30) throw new Error('Only /24 to /30 IPv4 CIDR ranges are supported in MVP'); const parts = base.split('.').map(Number); if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) throw new Error('Invalid IPv4 CIDR'); const hostLimit = 2 ** (32 - bits) - 2; if (index < 1 || index > hostLimit) throw new Error('NAT CIDR is full'); parts[3] = parts[3] + index; return parts.join('.'); }
function assertSafeName(name) { if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(name)) throw new Error('Name may only contain letters, numbers, dot, underscore and dash'); }
function assertPort(port) { const value = Number(port); if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid port'); return value; }
module.exports = { assertPort, assertSafeName, cidrHost, ensureDir, id, json, parseBody, randomPassword, readJson, requireFields, text, writeJson };
EOF

cat > "$INSTALL_DIR/src/agent.js" <<'EOF'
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

function auth(req) { const token = req.headers.authorization?.replace(/^Bearer\s+/i, ''); return token === AGENT_TOKEN; }
function run(command, args) { const printable = [command, ...args].join(' '); if (DRY_RUN) return { command: printable, dryRun: true, stdout: '', stderr: '' }; const result = childProcess.spawnSync(command, args, { encoding: 'utf8' }); if (result.status !== 0) { const error = new Error(`${printable} failed: ${result.stderr || result.stdout}`.trim()); error.output = { command: printable, stdout: result.stdout, stderr: result.stderr, status: result.status }; throw error; } return { command: printable, stdout: result.stdout.trim(), stderr: result.stderr.trim() }; }
function nft(args) { return run('nft', args); }
function incus(args) { return run(INCUS, args); }
function tryRun(command, args) { try { return run(command, args); } catch (error) { return { command: [command, ...args].join(' '), ignoredError: error.message }; } }
function cidrGateway(cidr) { const [base, prefix] = String(cidr).split('/'); const parts = base.split('.').map(Number); if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) throw new Error('Invalid NAT_CIDR'); parts[3] += 1; return `${parts.join('.')}/${prefix}`; }
function setupIncusNetwork() { return [tryRun(INCUS, ['network', 'set', INCUS_BRIDGE, 'ipv4.address', cidrGateway(NAT_CIDR)]), tryRun(INCUS, ['network', 'set', INCUS_BRIDGE, 'ipv4.nat', 'false'])]; }
function ensureMasquerade() { if (DRY_RUN) return { command: `nft add rule ip nat_panel postrouting ip saddr ${NAT_CIDR} oifname ${UPLINK} masquerade`, dryRun: true }; const list = tryRun('nft', ['list', 'chain', 'ip', 'nat_panel', 'postrouting']); if (!list.ignoredError && list.stdout.includes(`ip saddr ${NAT_CIDR}`) && list.stdout.includes(`oifname "${UPLINK}"`) && list.stdout.includes('masquerade')) return { command: 'nft list chain ip nat_panel postrouting', skipped: 'masquerade rule already exists' }; return nft(['add', 'rule', 'ip', 'nat_panel', 'postrouting', 'ip', 'saddr', NAT_CIDR, 'oifname', UPLINK, 'masquerade']); }
function setupNatBase() { return [tryRun('sysctl', ['-w', 'net.ipv4.ip_forward=1']), tryRun('nft', ['add', 'table', 'ip', 'nat_panel']), tryRun('nft', ['add', 'chain', 'ip', 'nat_panel', 'prerouting', '{', 'type', 'nat', 'hook', 'prerouting', 'priority', '-100;', '}']), tryRun('nft', ['add', 'chain', 'ip', 'nat_panel', 'postrouting', '{', 'type', 'nat', 'hook', 'postrouting', 'priority', '100;', '}']), ensureMasquerade()]; }
function shellSingleQuote(value) { return `'${String(value).replace(/'/g, "'\\''")}'`; }
function bootstrapSsh(containerName, rootPassword) { const password = shellSingleQuote(rootPassword); const script = ['set -e', 'if command -v apt-get >/dev/null 2>&1; then export DEBIAN_FRONTEND=noninteractive; apt-get update; apt-get install -y openssh-server; systemctl enable ssh >/dev/null 2>&1 || true; fi', 'if command -v apk >/dev/null 2>&1; then apk add --no-cache openssh; ssh-keygen -A; rc-update add sshd default >/dev/null 2>&1 || true; fi', 'if command -v dnf >/dev/null 2>&1; then dnf install -y openssh-server; systemctl enable sshd >/dev/null 2>&1 || true; fi', 'if command -v yum >/dev/null 2>&1; then yum install -y openssh-server; systemctl enable sshd >/dev/null 2>&1 || true; fi', `printf 'root:%s\\n' ${password} | chpasswd`, 'mkdir -p /etc/ssh', 'touch /etc/ssh/sshd_config', "sed -i 's/^#\\?PermitRootLogin .*/PermitRootLogin yes/' /etc/ssh/sshd_config", "sed -i 's/^#\\?PasswordAuthentication .*/PasswordAuthentication yes/' /etc/ssh/sshd_config", "grep -q '^PermitRootLogin' /etc/ssh/sshd_config || echo 'PermitRootLogin yes' >> /etc/ssh/sshd_config", "grep -q '^PasswordAuthentication' /etc/ssh/sshd_config || echo 'PasswordAuthentication yes' >> /etc/ssh/sshd_config", 'systemctl restart ssh >/dev/null 2>&1 || systemctl restart sshd >/dev/null 2>&1 || service ssh restart >/dev/null 2>&1 || service sshd restart >/dev/null 2>&1 || /usr/sbin/sshd'].join('; '); return incus(['exec', containerName, '--', 'sh', '-lc', script]); }
function addSshForward(containerName, internalIp, sshPort) { return nft(['add', 'rule', 'ip', 'nat_panel', 'prerouting', 'tcp', 'dport', String(sshPort), 'dnat', 'to', `${internalIp}:22`, 'comment', containerName]); }
function deleteSshForward(containerName, sshPort) { if (DRY_RUN) return { command: `nft delete rule ip nat_panel prerouting tcp dport ${sshPort} comment ${containerName}`, dryRun: true }; const list = run('nft', ['-a', 'list', 'chain', 'ip', 'nat_panel', 'prerouting']); const line = list.stdout.split('\n').find((item) => item.includes(`dport ${sshPort}`) && item.includes(`comment "${containerName}"`)); if (!line) return { command: 'nft -a list chain ip nat_panel prerouting', ignoredError: 'matching NAT rule not found' }; const handle = line.match(/# handle (\d+)/)?.[1]; if (!handle) return { command: 'nft -a list chain ip nat_panel prerouting', ignoredError: 'matching NAT rule handle not found' }; return nft(['delete', 'rule', 'ip', 'nat_panel', 'prerouting', 'handle', handle]); }
function createInstance(body) { requireFields(body, ['containerName', 'image', 'internalIp', 'sshPort', 'cpu', 'memoryMb', 'diskGb', 'rootPassword']); assertSafeName(body.containerName); const sshPort = assertPort(body.sshPort); const outputs = []; outputs.push(...setupIncusNetwork()); outputs.push(...setupNatBase()); outputs.push(incus(['launch', body.image, body.containerName])); outputs.push(incus(['config', 'set', body.containerName, 'limits.cpu', String(body.cpu)])); outputs.push(incus(['config', 'set', body.containerName, 'limits.memory', `${Number(body.memoryMb)}MiB`])); outputs.push(incus(['config', 'device', 'override', body.containerName, 'root', `size=${Number(body.diskGb)}GiB`])); outputs.push(incus(['config', 'device', 'override', body.containerName, 'eth0', `ipv4.address=${body.internalIp}`])); outputs.push(bootstrapSsh(body.containerName, body.rootPassword)); outputs.push(addSshForward(body.containerName, body.internalIp, sshPort)); return outputs; }
function deleteInstance(body) { requireFields(body, ['containerName', 'internalIp', 'sshPort']); assertSafeName(body.containerName); const outputs = []; outputs.push(deleteSshForward(body.containerName, assertPort(body.sshPort))); outputs.push(tryRun(INCUS, ['delete', body.containerName, '--force'])); return outputs; }
async function handle(req, res) { if (!auth(req)) return json(res, 401, { error: 'Unauthorized' }); const url = new URL(req.url, `http://${req.headers.host}`); if (req.method === 'POST' && url.pathname === '/api/info') return json(res, 200, { hostname: os.hostname(), platform: os.platform(), cpus: os.cpus().length, memoryMb: Math.round(os.totalmem() / 1024 / 1024), dryRun: DRY_RUN, natCidr: NAT_CIDR, uplink: UPLINK }); const body = await parseBody(req); if (req.method === 'POST' && url.pathname === '/api/instances/create') return json(res, 201, { ok: true, outputs: createInstance(body) }); if (req.method === 'POST' && url.pathname === '/api/instances/delete') return json(res, 200, { ok: true, outputs: deleteInstance(body) }); return json(res, 404, { error: 'Agent route not found' }); }
http.createServer(async (req, res) => { try { await handle(req, res); } catch (error) { json(res, error.statusCode || 500, { error: error.message, output: error.output }); } }).listen(PORT, HOST, () => { console.log(`agent listening on http://${HOST}:${PORT}, dryRun=${DRY_RUN}`); });
EOF

if [ -n "$PANEL_URL" ]; then
  PANEL_URL="${PANEL_URL%/}"
  echo "Downloading latest agent runtime from ${PANEL_URL}..."
  curl -fsSL "${PANEL_URL}/runtime/common.js" -o "$INSTALL_DIR/src/common.js"
  curl -fsSL "${PANEL_URL}/runtime/agent.js" -o "$INSTALL_DIR/src/agent.js"
else
  echo "--panel-url not provided, using embedded agent runtime."
fi

cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=NAT LXC Node Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment=AGENT_HOST=0.0.0.0
Environment=AGENT_PORT=${AGENT_PORT}
Environment=AGENT_TOKEN=${AGENT_TOKEN}
Environment=NAT_CIDR=${NAT_CIDR}
Environment=UPLINK=${UPLINK}
Environment=INCUS_BRIDGE=${INCUS_BRIDGE}
Environment=DRY_RUN=${DRY_RUN}
ExecStart=/usr/bin/node ${INSTALL_DIR}/src/agent.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME"

PUBLIC_IP="$(curl -fsS --max-time 5 https://api.ipify.org || true)"

cat <<EOF

Agent installed successfully.

Service:
  systemctl status ${SERVICE_NAME}

Panel values:
  Public IP: ${PUBLIC_IP:-YOUR_SERVER_IP}
  Agent URL: http://${PUBLIC_IP:-YOUR_SERVER_IP}:${AGENT_PORT}
  Agent Token: ${AGENT_TOKEN}
  NAT CIDR: ${NAT_CIDR}
  Uplink: ${UPLINK}

Security reminder:
  Restrict TCP ${AGENT_PORT} to your panel server IP with firewall rules.
EOF
