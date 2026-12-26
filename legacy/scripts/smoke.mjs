import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function buildAgent() {
  const build = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-agent.mjs')], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (build.status !== 0) {
    console.error(build.stdout || '');
    console.error(build.stderr || '');
    console.error('[smoke] native helper build failed.');
    process.exit(1);
  }
}

buildAgent();

let electronPath;
try {
  electronPath = require('electron');
} catch (error) {
  console.error(`[smoke] Electron is not available: ${error.message}`);
  console.error('[smoke] Run "npm install" first.');
  process.exit(1);
}

const shotDir = mkdtempSync(path.join(os.tmpdir(), 'void-smoke-'));
const screenshot = path.join(shotDir, 'void-smoke.png');
const finalScreenshot = path.join(os.tmpdir(), 'void-smoke.png');
const env = { ...process.env, VOID_SMOKE_SCREENSHOT: screenshot };

const child = spawn(electronPath, ['.', '--smoke-test'], {
  cwd: root,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let stdout = '';
let stderr = '';
let finished = false;

const timer = setTimeout(() => {
  if (finished) return;
  finished = true;
  child.kill();
  console.error('[smoke] timed out waiting for the hidden Electron window.');
  cleanup();
  process.exit(1);
}, 70000);

function cleanup() {
  try {
    rmSync(shotDir, { recursive: true, force: true });
  } catch {
    // Temp cleanup is best effort.
  }
}

child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  stdout += chunk;
});
child.stderr.on('data', (chunk) => {
  stderr += chunk;
});

child.on('error', (error) => {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  console.error(`[smoke] could not start Electron: ${error.message}`);
  cleanup();
  process.exit(1);
});

child.on('close', (code) => {
  if (finished) return;
  finished = true;
  clearTimeout(timer);

  const line = stdout
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.startsWith('SMOKE_RESULT '));

  if (!line) {
    console.error(`[smoke] Electron exited with code ${code} without a smoke result.`);
    if (stdout.trim()) console.error(stdout.trim());
    if (stderr.trim()) console.error(stderr.trim());
    cleanup();
    process.exit(1);
  }

  let result;
  try {
    result = JSON.parse(line.slice('SMOKE_RESULT '.length));
  } catch (error) {
    console.error(`[smoke] could not parse smoke result: ${error.message}`);
    cleanup();
    process.exit(1);
  }

  if (result.ok && result.screenshot && existsSync(result.screenshot)) {
    const image = readFileSync(result.screenshot);
    copyFileSync(result.screenshot, finalScreenshot);
    console.log(`[smoke] live window verified: ${result.rows} process rows, ${result.adapters} GPU adapters, ${result.samples} samples`);
    console.log(`[smoke] selected process: ${result.inspectorName || 'none'}`);
    console.log(`[smoke] copy path action: ${result.copy?.copied ? 'ok' : 'FAILED'}`);
    console.log(`[smoke] toast: ${result.toast || '(none)'}`);
    console.log(
      `[smoke] DOM checks: search=${result.ui?.searchOk ? 'ok' : 'FAILED'}, gpu-filter=${result.ui?.gpuOk === null ? 'n/a' : result.ui?.gpuOk ? 'ok' : 'FAILED'}, sort=${result.ui?.sortOk ? 'ok' : 'FAILED'}, protected-guard=${result.ui?.guardOk === null ? 'n/a' : result.ui?.guardOk ? 'ok' : 'FAILED'}`,
    );
    const pageCounts = Object.entries(result.ui?.pages ?? {}).map(([name, count]) => `${name}=${count}`).join(', ');
    console.log(`[smoke] page render checks: ${result.pagesOk ? 'ok' : 'FAILED'} (${pageCounts})`);
    console.log(`[smoke] screenshot (${image.length} bytes): ${finalScreenshot}`);
    if (stderr.trim()) console.log(`[smoke] Electron stderr:\n${stderr.trim()}`);
    cleanup();
    process.exit(0);
  }

  console.error('[smoke] live window check failed.');
  console.error(JSON.stringify(result, null, 2));
  if (stderr.trim()) console.error(stderr.trim());
  cleanup();
  process.exit(1);
});
