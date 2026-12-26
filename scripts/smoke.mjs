// VOID smoke test: starts the real app with WebView2 remote debugging, walks every page,
// checks live rows and saves screenshots to %TEMP%. Run: node smoke.mjs [path-to-exe]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve(process.argv[2] || 'target/debug/void.exe');
const port = 9333 + Math.floor(Math.random() * 200);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const outDir = os.tmpdir();
const shots = [];

const child = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: 'ignore',
});

async function findPage() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(500);
  }
  throw new Error('WebView2 debug endpoint did not appear');
}

let ws;
let seq = 0;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(`JS error: ${r.result.exceptionDetails.text || ''} ${r.result.exceptionDetails.exception?.description || ''}`);
  return r.result?.result?.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(outDir, `void-rs-${name}.png`);
  fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  shots.push(file);
}

let code = 1;
try {
  const page = await findPage();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); p.resolve(msg); return; }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  });
  await send('Runtime.enable');
  await send('Page.enable');

  // Wait until the renderer has live data.
  let ready = false;
  for (let i = 0; i < 40; i++) {
    ready = await evalJs(`document.querySelectorAll('.nav-item').length >= 13 && !!document.querySelector('.live-pill') && document.querySelector('.live-pill').textContent.includes('Live')`);
    if (ready) break;
    await sleep(500);
  }
  if (!ready) throw new Error('Renderer did not reach the live state');

  const checks = await evalJs(`(() => { const out = {}; out.title = document.title; out.nav = document.querySelectorAll('.nav-item').length; out.theme = document.documentElement.dataset.theme; out.overviewHero = !!document.querySelector('.hero .cube'); out.overviewRings = document.querySelectorAll('.ring').length; out.overviewProcessRows = document.querySelectorAll('#page .tbl tbody tr').length; return out; })()`);
  console.log('[smoke] boot:', JSON.stringify(checks));
  await sleep(1200);
  await shot('overview');

  const pages = ['processes', 'tree', 'network', 'temps', 'storage', 'startup', 'services', 'apps', 'advisor', 'history', 'alerts', 'settings'];
  const report = [];
  for (const p of pages) {
    await evalJs(`document.querySelector('.nav-item[data-page="${p}"]').click()`);
    await sleep(p === 'network' || p === 'history' || p === 'startup' || p === 'apps' ? 2200 : 1200);
    const info = await evalJs(`(() => {
      const page = document.getElementById('page');
      const rows = page.querySelectorAll('.tbl tbody tr:not(.empty-row)').length;
      const text = page.innerText.replace(/\\s+/g, ' ');
      return { title: document.querySelector('.page-title')?.textContent, rows, cards: page.querySelectorAll('.card').length, len: text.length, sample: text.slice(0, 170) };
    })()`);
    report.push({ page: p, ...info });
    if (p === 'network' || p === 'settings' || p === 'startup' || p === 'advisor') await shot(p);
  }
  for (const r of report) console.log(`[smoke] page ${r.page}: title="${r.title}" cards=${r.cards} rows=${r.rows} text=${r.len} sample="${r.sample.slice(0, 110)}"`);

  // Extra live interaction checks (read-only, no OS changes).
  await evalJs(`document.querySelector('.nav-item[data-page="processes"]').click()`);
  await sleep(1000);
  const searchCheck = await evalJs(`(() => { const el = document.getElementById('proc-search'); el.value = 'svchost'; el.dispatchEvent(new Event('input', { bubbles: true })); const rows = [...document.querySelectorAll('#page .tbl tbody tr')].map((r) => r.innerText.toLowerCase()); return { count: rows.length, allMatch: rows.length > 0 && rows.every((t) => t.includes('svchost')) }; })()`);
  console.log('[smoke] search check:', JSON.stringify(searchCheck));
  await evalJs(`(() => { const el = document.getElementById('proc-search'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);

  // Open the inspector for the first non-protected process.
  const inspectCheck = await evalJs(`(async () => { const row = [...document.querySelectorAll('#page .tbl tbody tr')].find((r) => r.querySelector('[data-action="inspect"]')); if (!row) return { opened: false }; row.querySelector('[data-action="inspect"]').click(); await new Promise((r) => setTimeout(r, 400)); const drawer = document.getElementById('drawer'); return { opened: !drawer.hidden, title: drawer.querySelector('h3')?.textContent, actions: [...drawer.querySelectorAll('.drawer-actions .btn')].map((b) => b.textContent.trim()) }; })()`);
  console.log('[smoke] inspector check:', JSON.stringify(inspectCheck));
  await shot('inspector');
  await evalJs(`document.querySelector('[data-action="close-drawer"]')?.click()`);

  // Theme switch check.
  await evalJs(`document.querySelector('.nav-item[data-page="settings"]').click()`);
  await sleep(900);
  const themeCheck = await evalJs(`(() => { const before = document.documentElement.dataset.theme; document.querySelector('[data-action="theme"][data-theme="sumi"]').click(); const after = document.documentElement.dataset.theme; return { before, after, cards: document.querySelectorAll('.theme-card').length }; })()`);
  console.log('[smoke] theme check:', JSON.stringify(themeCheck));
  await sleep(500);
  await shot('settings-sumi');
  await evalJs(`document.querySelector('[data-action="theme"][data-theme="kinari"]')?.click()`);

  console.log('[smoke] screenshots:', shots.join(' | '));
  console.log('[smoke] console errors:', errors.length ? errors.join(' || ') : 'none');
  code = errors.length ? 2 : 0;
} catch (e) {
  console.error('[smoke] FAILED:', e.message);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  await sleep(300);
  process.exit(code);
}
