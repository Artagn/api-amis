// One-click setup used by run.bat (no dependencies, Node built-ins only).
//   node scripts/setup.mjs         check Node, install packages when needed, prepare backend/.env
//   node scripts/setup.mjs --wait  wait until backend and frontend answer, then exit 0
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND = path.join(ROOT, 'backend');
const FRONTEND = path.join(ROOT, 'frontend');
const ENV_FILE = path.join(BACKEND, '.env');
const ENV_EXAMPLE = path.join(BACKEND, '.env.example');
const BACKEND_PORT = 5000;
const FRONTEND_PORT = 5173;

const log = (msg = '') => console.log(msg);
const fail = (msg) => {
  console.error(`\n[LOI] ${msg}\n`);
  process.exit(1);
};

/** Vite 7 needs Node ^20.19 or >=22.12. */
function checkNodeVersion() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const ok = (major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major >= 23;
  if (!ok) {
    fail(`Node.js ${process.versions.node} qua cu. Can Node 20.19+ hoac 22.12+ (khuyen nghi Node 24 LTS): https://nodejs.org`);
  }
  log(`[OK] Node.js ${process.versions.node}`);
}

const mtime = (file) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** Packages are (re)installed when node_modules is missing or older than the lockfile. */
function needsInstall(dir) {
  const installed = mtime(path.join(dir, 'node_modules', '.package-lock.json'));
  if (!installed) return true;
  return mtime(path.join(dir, 'package-lock.json')) > installed || mtime(path.join(dir, 'package.json')) > installed;
}

function npm(args, cwd) {
  // Through the shell so that npm.cmd is found on Windows; args are fixed strings.
  const result = spawnSync(`npm ${args.join(' ')}`, { cwd, stdio: 'inherit', shell: true });
  return result.status === 0;
}

function installPackages(dir, label) {
  if (!needsInstall(dir)) {
    log(`[OK] Thu vien ${label} da cai dat`);
    return;
  }
  log(`\n[..] Dang cai thu vien cho ${label} (lan dau co the mat vai phut)...`);
  // npm ci installs exactly the lockfile; older npm versions may reject the lockfile,
  // in which case fall back to npm install.
  if (npm(['ci', '--no-audit', '--no-fund'], dir)) return;
  log(`[..] npm ci khong thanh cong, thu lai bang npm install...`);
  if (!npm(['install', '--no-audit', '--no-fund'], dir)) {
    fail(`Khong cai duoc thu vien cho ${label}. Kiem tra ket noi mang roi chay lai run.bat.`);
  }
}

/** Set KEY=value in .env, replacing an empty or missing entry; never overwrites a value. */
function ensureEnvValue(content, name, generate) {
  const re = new RegExp(`^${name}=(.*)$`, 'm');
  const match = content.match(re);
  if (match && match[1].trim()) return { content, value: match[1].trim(), created: false };
  const value = generate();
  const line = `${name}=${value}`;
  return {
    content: match ? content.replace(re, line) : `${content.replace(/\s*$/, '')}\n${line}\n`,
    value,
    created: true
  };
}

function prepareEnv() {
  let created = false;
  if (!fs.existsSync(ENV_FILE)) {
    fs.copyFileSync(ENV_EXAMPLE, ENV_FILE);
    created = true;
  }
  let content = fs.readFileSync(ENV_FILE, 'utf8');
  const apiKey = ensureEnvValue(content, 'CRM_API_KEY', () => crypto.randomBytes(24).toString('hex'));
  content = apiKey.content;
  const encKey = ensureEnvValue(content, 'ENCRYPTION_KEY', () => crypto.randomBytes(32).toString('hex'));
  content = encKey.content;
  if (apiKey.created || encKey.created) fs.writeFileSync(ENV_FILE, content, 'utf8');

  const callbackSecret = (content.match(/^MISA_CALLBACK_SECRET=(.*)$/m)?.[1] || '').trim();
  log(created ? '[OK] Da tao backend\\.env tu .env.example' : '[OK] Da co backend\\.env');
  return { apiKey: apiKey.value, callbackSecret };
}

/** True when something listens on the port over IPv4 or IPv6 (Vite may bind ::1 only). */
async function portInUse(port) {
  for (const host of ['127.0.0.1', '::1']) {
    if (await canConnect(port, host)) return true;
  }
  return false;
}

function canConnect(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.setTimeout(1000, () => { socket.destroy(); resolve(false); });
  });
}

async function waitForServers() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if ((await portInUse(BACKEND_PORT)) && (await portInUse(FRONTEND_PORT))) process.exit(0);
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.error('[!] Backend/Frontend chua san sang sau 90 giay. Xem loi trong 2 cua so vua mo.');
  process.exit(1);
}

async function main() {
  if (process.argv.includes('--wait')) return waitForServers();

  log('Kiem tra moi truong...');
  checkNodeVersion();

  for (const [port, name] of [[BACKEND_PORT, 'Backend'], [FRONTEND_PORT, 'Frontend']]) {
    if (await portInUse(port)) {
      fail(`Cong ${port} (${name}) dang duoc dung, co the CRM dang chay o mot cua so khac. ` +
        'Hay dong cac cua so "MISA CRM - Backend/Frontend" cu roi chay lai run.bat.');
    }
  }

  installPackages(BACKEND, 'Backend');
  installPackages(FRONTEND, 'Frontend');
  const { apiKey, callbackSecret } = prepareEnv();

  log('\n===================================================');
  log('  API key (nhap 1 lan khi web hoi):');
  log(`  ${apiKey}`);
  log('  (luu trong backend\\.env, bien CRM_API_KEY)');
  log('===================================================');
  if (!callbackSecret) {
    log('Luu y: chua dat MISA_CALLBACK_SECRET trong backend\\.env nen se khong nhan duoc');
    log('webhook tu MISA. Don van gui duoc; dung nut "Xac nhan da co tren MISA" khi can.');
  }
}

main().catch((err) => fail(err.message));
