#!/usr/bin/env node
// ============================================================================
// MIDAS MARKET v2.1 - Interactive Launcher (Node.js, cross-platform)
// ============================================================================
// Run:  node launcher.js   (or:  npm run launcher)
//
// Works on Windows, Mac, and Linux - no bash required.
// Menu:
//   1) First-time setup     - checks files, creates .env, installs deps
//   2) Start app            - npm start
//   3) Start dev mode       - npm run dev (auto-restart on file changes)
//   4) Docker setup         - docker compose up -d --build
//   5) ngrok tunnel         - exposes localhost:3030 over HTTPS
//   6) Health check         - curls all endpoints
//   7) Detect bugs / lint   - syntax-checks all JS files
//   8) Fix missing files    - recreates .env, uploads dir, etc.
//   9) Quit
// ============================================================================

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync, spawn } = require('child_process');
const readline = require('readline');

const ROOT = __dirname;
const PORT = process.env.PORT || 3030;

// ANSI colors (works on Windows 10+, Mac, Linux)
const isWindows = os.platform() === 'win32';
const C = {
  reset: '\x1b[0m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', cyan: '\x1b[36m', bold: '\x1b[1m'
};

function ok(s)    { console.log(`  ${C.green}✓${C.reset} ${s}`); }
function warn(s)  { console.log(`  ${C.yellow}⚠${C.reset} ${s}`); }
function err(s)   { console.log(`  ${C.red}✗${C.reset} ${s}`); }
function info(s)  { console.log(`  ${C.blue}ℹ${C.reset} ${s}`); }

function banner() {
  console.log(C.cyan);
  console.log('  ╔═══════════════════════════════════════════════════════════╗');
  console.log('  ║     MIDAS MARKET v2.1  -  Launcher (Node.js)              ║');
  console.log('  ║     Digital goods store  ·  Crypto checkout  ·  PWA       ║');
  console.log('  ╚═══════════════════════════════════════════════════════════╝');
  console.log(C.reset);
}

function fileExists(p) { try { return fs.existsSync(path.join(ROOT, p)); } catch { return false; } }
function checkFile(p) { if (fileExists(p)) ok(p); else err(`${p} MISSING`); }

function run(cmd, opts = {}) {
  try { return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: opts.silent ? 'pipe' : 'inherit', ...opts }); }
  catch (e) { return null; }
}

function runAsync(cmd, args = []) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: isWindows });
    child.on('close', resolve);
  });
}

// ---------- menu actions ----------
function setup() {
  console.log(`\n${C.cyan}[ First-time setup ]${C.reset}\n`);
  console.log('Checking required files...');
  ['package.json','server.js','.env.example','lib/store.js','lib/sheets.js','lib/auth.js',
   'lib/payments.js','lib/notify.js','public/index.html','public/admin.html',
   'public/css/styles.css','public/js/common.js','public/js/store.js','public/js/admin.js',
   'apps-script/Code.gs','Dockerfile','docker-compose.yml','launcher.js','render.yaml'
  ].forEach(checkFile);

  console.log('');
  if (!fileExists('.env')) {
    info('Creating .env from .env.example...');
    try { fs.copyFileSync(path.join(ROOT, '.env.example'), path.join(ROOT, '.env')); ok('.env created'); }
    catch (e) { err(`Could not create .env: ${e.message}`); }
    warn('Edit .env to set ADMIN_PASSWORD, MERCHANT_USDC_ADDRESS, etc.');
  } else { ok('.env already exists'); }

  if (!fileExists('node_modules')) {
    info('Installing dependencies (npm install)...');
    run('npm install --no-audit --no-fund', { silent: true });
    ok('Dependencies installed');
  } else { ok('node_modules already present'); }

  if (!fileExists('public/uploads')) {
    info('Creating public/uploads/ directory...');
    try { fs.mkdirSync(path.join(ROOT, 'public/uploads'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'public/uploads/.gitkeep'), ''); ok('Uploads directory ready'); }
    catch (e) { err(`Could not create uploads dir: ${e.message}`); }
  } else { ok('public/uploads/ already exists'); }

  console.log('');
  ok('Setup complete! Run option 2 to start the app.');
}

async function startApp() {
  console.log(`\n${C.cyan}[ Starting app (npm start) ]${C.reset}\n`);
  info(`App will run on http://localhost:${PORT}`);
  info('Press Ctrl+C to stop.');
  console.log('');
  await runAsync('npm', ['start']);
}

async function startDev() {
  console.log(`\n${C.cyan}[ Starting dev mode (npm run dev) ]${C.reset}\n`);
  info('Auto-restart on file changes. Press Ctrl+C to stop.');
  console.log('');
  await runAsync('npm', ['run', 'dev']);
}

async function dockerSetup() {
  console.log(`\n${C.cyan}[ Docker setup ]${C.reset}\n`);
  if (!run('docker --version', { silent: true })) { err('Docker not found. Install: https://docs.docker.com/get-docker/'); return; }
  if (!run('docker compose version', { silent: true })) { err('Docker Compose v2 not found.'); return; }
  info('Building and starting containers...');
  await runAsync('docker', ['compose', 'up', '-d', '--build']);
  console.log('');
  ok('Containers started');
  info(`Store:  http://localhost:${PORT}/`);
  info(`Admin:  http://localhost:${PORT}/admin.html`);
}

async function ngrokTunnel() {
  console.log(`\n${C.cyan}[ ngrok tunnel ]${C.reset}\n`);
  const ngrokCmd = isWindows ? 'ngrok.exe' : 'ngrok';
  if (!run(`${ngrokCmd} --version`, { silent: true })) {
    err('ngrok not found.');
    info('Install from https://ngrok.com/download');
    return;
  }
  // Check if server is running
  const http = require('http');
  const checkRunning = () => new Promise((resolve) => {
    const req = http.get(`http://localhost:${PORT}/api/version`, (res) => { resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.setTimeout(2000, () => { req.destroy(); resolve(false); });
  });
  const running = await checkRunning();
  if (running) {
    ok(`Server is running on port ${PORT}`);
  } else {
    warn(`Server is NOT running on port ${PORT}. Starting it in background...`);
    spawn(isWindows ? 'node' : 'node', ['server.js'], { cwd: ROOT, detached: true, stdio: 'ignore', shell: false });
    await new Promise(r => setTimeout(r, 2000));
    const nowRunning = await checkRunning();
    if (nowRunning) ok('Server started'); else { err('Could not start server. Check server.log'); return; }
  }
  info('Starting ngrok tunnel...');
  console.log('');
  info('Paste the ngrok URL into netlify/config.js:');
  console.log(`  ${C.yellow}window.MM_API_BASE = 'https://XXXX.ngrok-free.app';${C.reset}`);
  console.log('');
  await runAsync(ngrokCmd, ['http', String(PORT)]);
}

async function healthCheck() {
  console.log(`\n${C.cyan}[ Health check ]${C.reset}\n`);
  try {
    await runAsync('node', ['scripts/healthcheck.js']);
  } catch (e) {
    err('Health check failed. Is the server running?');
  }
}

async function detectBugs() {
  console.log(`\n${C.cyan}[ Detect bugs / syntax check ]${C.reset}\n`);
  console.log('Syntax-checking all JS files...');
  let failed = 0;
  const files = ['server.js','lib/store.js','lib/sheets.js','lib/auth.js','lib/payments.js','lib/notify.js',
                 'public/js/common.js','public/js/store.js','public/js/admin.js','scripts/healthcheck.js','launcher.js'];
  for (const f of files) {
    if (!fileExists(f)) { warn(`${f} (not found, skipping)`); continue; }
    const result = run(`node -c "${f}"`, { silent: true });
    if (result !== null) { ok(f); }
    else {
      err(`${f} - SYNTAX ERROR`);
      // Show the error
      try { execSync(`node -c "${f}"`, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }); }
      catch (e) { console.log('    ' + (e.stderr || e.message).split('\n').slice(0, 3).join('\n    ')); }
      failed++;
    }
  }
  // Check apps-script/Code.gs by copying to .js
  if (fileExists('apps-script/Code.gs')) {
    const tmpFile = path.join(os.tmpdir(), '_mm_code_check.js');
    try {
      fs.copyFileSync(path.join(ROOT, 'apps-script/Code.gs'), tmpFile);
      const result = run(`node -c "${tmpFile}"`, { silent: true });
      if (result !== null) ok('apps-script/Code.gs');
      else { err('apps-script/Code.gs - SYNTAX ERROR'); failed++; }
    } catch (e) { warn('Could not check Code.gs'); }
    finally { try { fs.unlinkSync(tmpFile); } catch {} }
  }

  console.log('');
  if (failed === 0) ok('All JS files passed syntax check');
  else err(`${failed} file(s) have syntax errors`);

  // Common issues
  console.log('');
  console.log('Checking for common issues...');
  if (fileExists('.env')) {
    ok('.env exists');
    const envContent = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    if (envContent.includes('change-me-to-a-long-random-string')) warn('.env still has default SESSION_SECRET');
    if (envContent.includes('midas2026')) warn('.env still has default ADMIN_PASSWORD');
    if (envContent.includes('0xMIDAS_MERCHANT_WALLET_REPLACE_ME')) warn('.env still has placeholder USDC wallet');
  } else { err('.env is MISSING - run option 1'); }
  if (!fileExists('public/uploads')) warn('public/uploads/ is missing');
}

function fixFiles() {
  console.log(`\n${C.cyan}[ Fix missing files ]${C.reset}\n`);
  if (!fileExists('.env')) {
    if (fileExists('.env.example')) {
      try { fs.copyFileSync(path.join(ROOT, '.env.example'), path.join(ROOT, '.env')); ok('.env recreated'); }
      catch (e) { err(`Could not recreate .env: ${e.message}`); }
    } else err('.env.example is also missing');
  } else ok('.env already exists');

  if (!fileExists('node_modules')) {
    info('Reinstalling dependencies...');
    run('npm install --no-audit --no-fund', { silent: true });
    ok('node_modules recreated');
  } else ok('node_modules already present');

  if (!fileExists('public/uploads')) {
    try { fs.mkdirSync(path.join(ROOT, 'public/uploads'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'public/uploads/.gitkeep'), ''); ok('public/uploads/ recreated'); }
    catch (e) { err(`Could not create uploads dir: ${e.message}`); }
  } else ok('public/uploads/ already exists');

  console.log('');
  ok('Repair complete. Run option 6 to verify.');
}

// ---------- main loop ----------
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
function prompt(q) { return new Promise(r => rl.question(q, r)); }

async function main() {
  while (true) {
    banner();
    console.log('  1) First-time setup     (check files + create .env + npm install)');
    console.log('  2) Start app            (npm start)');
    console.log('  3) Start dev mode       (npm run dev - auto-restart)');
    console.log('  4) Docker setup         (docker compose up -d --build)');
    console.log('  5) ngrok tunnel         (expose localhost:3030 over HTTPS)');
    console.log('  6) Health check         (curl all endpoints)');
    console.log('  7) Detect bugs / lint   (syntax-check all JS files)');
    console.log('  8) Fix missing files    (recreate .env, uploads dir, etc.)');
    console.log('  9) Quit');
    console.log('');
    const choice = (await prompt('  Choose [1-9]: ')).trim();
    console.log('');
    try {
      switch (choice) {
        case '1': setup(); break;
        case '2': await startApp(); break;
        case '3': await startDev(); break;
        case '4': await dockerSetup(); break;
        case '5': await ngrokTunnel(); break;
        case '6': await healthCheck(); break;
        case '7': await detectBugs(); break;
        case '8': fixFiles(); break;
        case '9': console.log(`${C.green}Bye!${C.reset}\n`); rl.close(); process.exit(0);
        default: warn('Invalid choice. Pick 1-9.');
      }
    } catch (e) { err(`Error: ${e.message}`); }
    console.log('');
    await prompt('  Press Enter to return to menu...');
  }
}

main().catch(e => { console.error(e); process.exit(1); });
