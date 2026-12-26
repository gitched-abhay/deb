// End-to-end startup toggle test through the real UI and real registry.
// Creates a temporary HKCU Run value, disables it from the Startup page, restores it,
// and removes every trace. Run: node ui-startup-test.mjs [path-to-exe]
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';

const exe = path.resolve(process.argv[2] || 'target/debug/void.exe');
const port = 9600 + Math.floor(Math.random() * 200);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const BACKUP_KEY = 'HKCU\\Software\\VOID\\StartupBackup\\hkcu-run';
const NAME = 'VOID UI Startup Test';
const COMMAND = '"C:\\Windows\\System32\\notepad.exe" --void-ui-test';
const reg = (args) => { try { return execFileSync('reg.exe', args, { encoding: 'utf8' }); } catch { return ''; } };
const valueExists = (key) => { try { execFileSync('reg.exe', ['query', key, '/v', NAME], { stdio: 'ignore' }); return true; } catch { return false; } };

reg(['add', RUN_KEY, '/v', NAME, '/t', 'REG_SZ', '/d', COMMAND, '/f']);
console.log('[ui-test] temp value added to HKCU Run');

const child = spawn(exe, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'ignore' });
let ws, seq = 0; const pending = new Map();
const errors = [];
function send(method, params = {}) { return new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); }); }
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
}
let code = 1;
try {
  let page;
  for (let i = 0; i < 80 && !page; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })).json(); page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl); } catch {}
    if (!page) await sleep(500);
  }
  if (!page) throw new Error('no debug endpoint');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push('exception'); });
  await send('Runtime.enable');
  for (let i = 0; i < 40; i++) { const ok = await evalJs(`document.querySelector('.live-pill')?.textContent.includes('Live')`); if (ok) break; await sleep(500); }
  await evalJs(`document.querySelector('.nav-item[data-page="startup"]').click()`);
  await sleep(2500);

  const listing = await evalJs(`(() => { const row = [...document.querySelectorAll('#page tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(NAME)})); return row ? { found: true, text: row.innerText.replace(/\\s+/g, ' ').slice(0, 180), action: row.querySelector('[data-action="startup-toggle"]')?.textContent.trim() } : { found: false }; })()`);
  console.log('[ui-test] listed before:', JSON.stringify(listing));

  await evalJs(`(() => { const row = [...document.querySelectorAll('#page tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(NAME)})); row.querySelector('[data-action="startup-toggle"]').click(); })()`);
  await sleep(500);
  const modal = await evalJs(`(() => { const m = document.getElementById('modal'); return { open: !m.hidden, title: m.querySelector('h3')?.textContent, buttons: [...m.querySelectorAll('.modal-actions .btn')].map((b) => b.textContent.trim()) }; })()`);
  console.log('[ui-test] confirm modal:', JSON.stringify(modal));
  // Poll the row until the expected state appears (max 15 s). Release builds may need a few seconds.
  async function waitRowState(expected, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const row = await evalJs(`(() => { const row = [...document.querySelectorAll('#page tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(NAME)})); return row ? row.innerText.replace(/\\s+/g, ' ') : ''; })()`);
      if (row.includes(expected)) return row;
      await sleep(400);
    }
    return '';
  }

  await evalJs(`document.querySelector('#modal [data-action="modal-confirm"]').click()`);
  const disabledRow = await waitRowState('Backed up');
  await sleep(600);
  const afterDisable = { row: disabledRow.slice(0, 120), toast: await evalJs(`document.querySelector('.toast')?.textContent || ''`) };
  console.log('[ui-test] after disable:', JSON.stringify(afterDisable));
  console.log('[ui-test] registry during disable: runValue=' + valueExists(RUN_KEY) + ' backupValue=' + valueExists(BACKUP_KEY));

  await evalJs(`(() => { const row = [...document.querySelectorAll('#page tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(NAME)})); const btn = row?.querySelector('[data-action="startup-toggle"]'); if (btn) btn.click(); })()`);
  await sleep(600);
  await evalJs(`document.querySelector('#modal [data-action="modal-confirm"]')?.click()`);
  const restoredRow = await waitRowState('Enabled');
  await sleep(600);
  const afterRestore = { row: restoredRow.slice(0, 120), toast: await evalJs(`document.querySelector('.toast')?.textContent || ''`) };
  console.log('[ui-test] after restore:', JSON.stringify(afterRestore));
  if (!disabledRow || !restoredRow) throw new Error('startup state did not change in time');
  console.log('[ui-test] registry after restore: runValue=' + valueExists(RUN_KEY) + ' backupValue=' + valueExists(BACKUP_KEY));
  console.log('[ui-test] console errors:', errors.length ? errors.join(' || ') : 'none');
  code = afterDisable.row?.includes('Backed up') && afterRestore.row?.includes('Enabled') && valueExists(RUN_KEY) && !valueExists(BACKUP_KEY) && !errors.length ? 0 : 2;
} catch (e) {
  console.error('[ui-test] FAILED:', e.message);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  reg(['delete', RUN_KEY, '/v', NAME, '/f']);
  reg(['delete', 'HKCU\\Software\\VOID\\StartupBackup\\hkcu-run', '/f']);
  try { reg(['delete', 'HKCU\\Software\\VOID\\StartupBackup', '/f']); } catch {}
  console.log('[ui-test] cleanup done; temp value present=' + valueExists(RUN_KEY));
  await sleep(300);
  process.exit(code);
}
