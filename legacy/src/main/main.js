import { app, BrowserWindow, Menu, dialog, ipcMain, shell, clipboard } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentClient } from './agent-client.js';
import { endProcess, showInFolder } from './process-actions.js';
import { InventoryClient } from './inventory-client.js';
import { HistoryStore } from './history-store.js';
import { evaluateAlerts } from '../shared/alerts.js';
import { sanitizeSettings } from '../shared/settings.js';
import { checkStartupAction } from '../shared/startup-guard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const AGENT_PATH = path.join(ROOT, 'dist', 'agent', 'DebTelemetry.exe');
const RENDERER_HTML = path.join(ROOT, 'src', 'renderer', 'index.html');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const INTERVAL_MS = 1000;
const SMOKE = process.argv.includes('--smoke-test');
const MAX_CLIPBOARD_LENGTH = 32768;
const RANGE_MS = {
  '15m': 15 * 60000,
  '1h': 60 * 60000,
  '6h': 6 * 60 * 60000,
  '24h': 24 * 60 * 60000,
  '7d': 7 * 24 * 60 * 60000,
};

let mainWindow = null;
let client = null;
let inventory = null;
let history = null;
let historyError = null;
let settings = sanitizeSettings({});
let activeAlerts = [];
let lastHistoryWrite = 0;
let lastPrune = 0;
let startupBusy = false;

app.setName('VOID');

function nowIso() {
  return new Date().toISOString();
}

function getHistoryPath() {
  return SMOKE ? ':memory:' : path.join(app.getPath('userData'), 'void-history.sqlite');
}

function getAppInfo() {
  let elevated = false;
  return {
    name: 'VOID',
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    intervalMs: INTERVAL_MS,
    appPid: process.pid,
    dataPath: app.getPath('userData'),
    historyPath: getHistoryPath(),
    historyAvailable: Boolean(history),
    historyError,
  };
}

function getAuditLogPath() {
  return path.join(app.getPath('userData'), 'actions.jsonl');
}

function readPid(payload) {
  return payload && typeof payload === 'object' ? payload.pid : null;
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function showConfirm(options) {
  return mainWindow && !mainWindow.isDestroyed()
    ? dialog.showMessageBox(mainWindow, options)
    : dialog.showMessageBox(options);
}

function recordAction(entry) {
  const record = { time: entry.time ?? nowIso(), ...entry };
  try {
    fs.mkdirSync(path.dirname(getAuditLogPath()), { recursive: true });
    fs.appendFileSync(getAuditLogPath(), `${JSON.stringify(record)}\n`, 'utf8');
  } catch (error) {
    console.error('[audit] could not write action log:', error.message);
  }
  try {
    history?.insertAction(record);
  } catch (error) {
    console.error('[history] could not store action:', error.message);
  }
  return record;
}

function initStorage() {
  try {
    history = new HistoryStore(getHistoryPath());
    settings = history.getSettings();
    if (SMOKE) {
      settings = sanitizeSettings({ ...settings, historyIntervalSec: 2 }, settings);
      history.saveSettings(settings);
    }
    lastPrune = Date.now();
    try {
      history.prune(
        { sampleRetentionDays: settings.sampleRetentionDays, alertRetentionDays: settings.alertRetentionDays },
        lastPrune,
      );
    } catch (error) {
      console.error('[history] retention cleanup failed:', error.message);
    }
  } catch (error) {
    history = null;
    historyError = error.message;
    settings = sanitizeSettings({});
    console.error('[history] storage unavailable:', error.message);
  }
}

function handleSnapshot(snapshot) {
  sendToRenderer('telemetry:snapshot', snapshot);

  if (history) {
    const now = Date.now();
    if (now - lastHistoryWrite >= settings.historyIntervalSec * 1000) {
      try {
        history.insertSample(snapshot);
        lastHistoryWrite = now;
      } catch (error) {
        console.error('[history] could not store sample:', error.message);
      }
    }
    if (now - lastPrune >= 3600000) {
      try {
        history.prune(
          { sampleRetentionDays: settings.sampleRetentionDays, alertRetentionDays: settings.alertRetentionDays },
          now,
        );
      } catch (error) {
        console.error('[history] retention cleanup failed:', error.message);
      }
      lastPrune = now;
    }
  }

  const evaluation = evaluateAlerts(snapshot, settings, activeAlerts);
  const previousIds = activeAlerts.map((alert) => alert.id);
  const nextIds = evaluation.active.map((alert) => alert.id);
  if (previousIds.join(',') !== nextIds.join(',') || evaluation.events.length > 0) {
    activeAlerts = evaluation.active;
    const stamp = nowIso();
    for (const event of evaluation.events) {
      try {
        history?.insertAlert(event, stamp);
      } catch (error) {
        console.error('[history] could not store alert:', error.message);
      }
    }
    sendToRenderer('alerts:update', { active: activeAlerts, events: evaluation.events });
  } else {
    activeAlerts = evaluation.active;
  }
}

async function confirmEndProcess(target) {
  const result = await showConfirm({
    type: 'warning',
    title: 'End process?',
    message: `End ${target.name}?`,
    detail: `PID ${target.pid}${target.path ? `\n${target.path}` : ''}\n\nUnsaved work in this process will be lost. VOID cannot undo this.`,
    buttons: ['End task', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return result.response === 0;
}

async function applyStartupChange(payload) {
  if (startupBusy) {
    return { ok: false, code: 'busy', message: 'Another startup change is still in progress.' };
  }
  startupBusy = true;
  const action = payload && typeof payload === 'object' && typeof payload.action === 'string' ? payload.action : '';
  const locationId = payload && typeof payload === 'object' && typeof payload.locationId === 'string' ? payload.locationId : '';
  const name = payload && typeof payload === 'object' && typeof payload.name === 'string' ? payload.name : '';
  const expectedEnabled = payload?.expectedEnabled === true;
  const auditAction = `startup-${action || 'unknown'}`;
  const fail = (code, message, extra = {}) => {
    recordAction({ action: auditAction, ok: false, code, message, name, ...extra });
    return { ok: false, code, message, ...extra };
  };

  try {
    const fresh = await inventory.get('startup', { force: true });
    if (!fresh.ok) {
      const message = fresh.error || 'VOID could not read the startup entries.';
      return fail(fresh.code || 'helper-error', message);
    }
    const elevated = fresh.elevated === true;
    const entry = fresh.entries.find(
      (item) => item.locationId === locationId && item.name === name && item.enabled === expectedEnabled,
    ) ?? null;
    if (!entry) {
      return fail('stale-entry', 'That startup entry changed or no longer exists. Refresh the list and try again.', {
        inventory: fresh,
      });
    }

    const guard = checkStartupAction({ action, locationId, name, entry, elevated });
    if (!guard.allowed) {
      return fail(guard.code, guard.message, { inventory: fresh });
    }

    const disabling = action === 'disable';
    const answer = await showConfirm({
      type: disabling ? 'warning' : 'question',
      title: disabling ? 'Disable startup entry?' : 'Restore startup entry?',
      message: disabling ? `Move "${name}" out of startup?` : `Restore "${name}" to startup?`,
      detail: disabling
        ? `${entry.locationLabel}\n${entry.command}\n\nVOID moves this registry value into its own backup in your user hive. You can restore it from Startup Manager.`
        : `${entry.locationLabel}\n${entry.command}\n\nThis entry will start with Windows again.`,
      buttons: [disabling ? 'Disable startup' : 'Restore startup', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (answer.response !== 0) {
      return fail('cancelled', disabling ? 'No startup entry was disabled.' : 'No startup entry was restored.');
    }

    const result = await inventory.setStartup(action, locationId, name);
    inventory.invalidate('startup');
    if (!result.ok) {
      return fail(result.code || 'helper-error', result.error || result.message || 'Windows did not change the startup entry.');
    }

    const after = await inventory.get('startup', { force: true });
    const wantedState = action === 'restore';
    const confirmed = after.ok && after.entries.some(
      (item) => item.locationId === locationId && item.name === name && item.enabled === wantedState,
    );
    if (!confirmed) {
      return fail(
        'unverified',
        'The helper reported success, but VOID could not confirm the new startup state. Refresh and check the list.',
        { inventory: after.ok ? after : null },
      );
    }

    const message = result.message || (disabling ? 'Startup entry disabled.' : 'Startup entry restored.');
    recordAction({ action: auditAction, ok: true, code: 'changed', message, name });
    return { ok: true, action, message, inventory: after };
  } catch (error) {
    return fail('error', `VOID could not complete the startup change: ${error.message}`);
  } finally {
    startupBusy = false;
  }
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildHistoryCsv(samples) {
  const header = [
    'timestamp',
    'cpu_percent',
    'memory_percent',
    'commit_percent',
    'disk_active_percent',
    'network_received_bytes_per_sec',
    'network_sent_bytes_per_sec',
    'gpu_max_percent',
    'process_count',
  ];
  const lines = [header.join(',')];
  for (const row of samples) {
    lines.push(
      [
        row.ts,
        row.cpu,
        row.mem,
        row.commitUsed,
        row.disk,
        row.netRx,
        row.netTx,
        row.gpu,
        row.processCount,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

function registerIpc() {
  ipcMain.handle('telemetry:get-state', () => ({
    appInfo: getAppInfo(),
    snapshot: client?.latest ?? null,
    status: client?.status ?? null,
    settings,
    activeAlerts,
  }));

  ipcMain.handle('action:end-process', (_event, payload) => {
    return endProcess({
      pid: readPid(payload),
      getSnapshot: () => client?.latest ?? null,
      getAgentPid: () => client?.agentPid ?? null,
      appPid: process.pid,
      confirm: (target) => confirmEndProcess(target),
      kill: (targetPid) => process.kill(targetPid),
      logPath: getAuditLogPath(),
      platform: process.platform,
      onAudit: (entry) => {
        try {
          history?.insertAction(entry);
        } catch (error) {
          console.error('[history] could not store action:', error.message);
        }
      },
    });
  });

  ipcMain.handle('action:show-in-folder', (_event, payload) => {
    return showInFolder({
      pid: readPid(payload),
      getSnapshot: () => client?.latest ?? null,
      existsSync: (filePath) => {
        try {
          return fs.statSync(filePath).isFile();
        } catch {
          return false;
        }
      },
      reveal: (filePath) => shell.showItemInFolder(filePath),
    });
  });

  ipcMain.handle('inventory:get', (_event, payload) => {
    const kind = payload && typeof payload === 'object' ? payload.kind : '';
    const force = Boolean(payload && payload.force);
    return inventory.get(kind, { force });
  });

  ipcMain.handle('process:inspect', (_event, payload) => {
    const pid = readPid(payload);
    if (!Number.isInteger(pid) || pid <= 0) {
      return { ok: false, code: 'invalid-pid', error: 'The process ID is not valid.' };
    }
    return inventory.inspectProcess(pid);
  });

  ipcMain.handle('startup:set', (_event, payload) => applyStartupChange(payload));

  ipcMain.handle('history:get', (_event, payload) => {
    if (!history) {
      return { ok: false, code: 'history-unavailable', error: historyError || 'History storage is unavailable.' };
    }
    const range = payload && typeof payload.range === 'string' && RANGE_MS[payload.range] ? payload.range : '1h';
    const untilMs = Date.now();
    const sinceMs = untilMs - RANGE_MS[range];
    try {
      const data = history.queryHistory({ sinceMs, untilMs, maxPoints: 600 });
      return {
        ok: true,
        range,
        since: new Date(sinceMs).toISOString(),
        until: new Date(untilMs).toISOString(),
        bucketMs: data.bucketMs,
        samples: data.samples,
        recent: data.recent,
      };
    } catch (error) {
      return { ok: false, code: 'query-failed', error: error.message };
    }
  });

  ipcMain.handle('history:alerts', (_event, payload) => {
    if (!history) {
      return { ok: false, code: 'history-unavailable', error: historyError || 'History storage is unavailable.', alerts: [] };
    }
    try {
      const limit = Number(payload && payload.limit);
      return { ok: true, alerts: history.listAlerts(Number.isFinite(limit) ? limit : 100) };
    } catch (error) {
      return { ok: false, code: 'query-failed', error: error.message, alerts: [] };
    }
  });

  ipcMain.handle('history:actions', (_event, payload) => {
    if (!history) {
      return { ok: false, code: 'history-unavailable', error: historyError || 'History storage is unavailable.', actions: [] };
    }
    try {
      const limit = Number(payload && payload.limit);
      return { ok: true, actions: history.listActions(Number.isFinite(limit) ? limit : 100) };
    } catch (error) {
      return { ok: false, code: 'query-failed', error: error.message, actions: [] };
    }
  });

  ipcMain.handle('history:clear', async () => {
    if (!history) {
      return { ok: false, code: 'history-unavailable', message: historyError || 'History storage is unavailable.' };
    }
    const answer = await showConfirm({
      type: 'warning',
      title: 'Clear history?',
      message: 'Delete all recorded samples, alerts, and actions?',
      detail: 'Settings are kept. This cannot be undone.',
      buttons: ['Clear history', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (answer.response !== 0) return { ok: false, code: 'cancelled', message: 'History was not cleared.' };
    try {
      const cleared = history.clearHistory();
      return { ok: true, message: 'History cleared.', cleared };
    } catch (error) {
      return { ok: false, code: 'clear-failed', message: error.message };
    }
  });

  ipcMain.handle('history:export', async (_event, payload) => {
    if (!history) {
      return { ok: false, code: 'history-unavailable', message: historyError || 'History storage is unavailable.' };
    }
    const format = payload && payload.format === 'csv' ? 'csv' : 'json';
    const extension = format === 'csv' ? 'csv' : 'json';
    const stamp = nowIso().replace(/[:.]/g, '-');
    const options = {
      title: 'Export VOID history',
      defaultPath: path.join(app.getPath('documents'), `void-history-${stamp}.${extension}`),
      filters:
        format === 'csv'
          ? [{ name: 'CSV file', extensions: ['csv'] }]
          : [{ name: 'JSON file', extensions: ['json'] }],
    };
    const answer = mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options);
    if (answer.canceled || !answer.filePath) return { ok: false, code: 'cancelled', message: 'Export cancelled.' };

    try {
      const untilMs = Date.now();
      const sinceMs = untilMs - Math.max(1, settings.sampleRetentionDays) * 86400000;
      const data = history.queryHistory({ sinceMs, untilMs, maxPoints: 5000 });
      let content;
      if (format === 'csv') {
        content = buildHistoryCsv(data.samples);
      } else {
        content = JSON.stringify(
          {
            app: 'VOID',
            version: app.getVersion(),
            exportedAt: new Date(untilMs).toISOString(),
            note: 'Samples may be time-bucketed for export. bucketMs shows the bucket size. Unavailable values are null.',
            bucketMs: data.bucketMs,
            samples: data.samples,
            recent: data.recent,
            alerts: history.listAlerts(500),
            actions: history.listActions(500),
            settings,
          },
          null,
          2,
        );
      }
      fs.writeFileSync(answer.filePath, content, 'utf8');
      return { ok: true, path: answer.filePath, format, rows: data.samples.length };
    } catch (error) {
      return { ok: false, code: 'export-failed', message: error.message };
    }
  });

  ipcMain.handle('settings:update', (_event, payload) => {
    const next = sanitizeSettings(payload, settings);
    if (history) {
      try {
        settings = history.saveSettings(next);
      } catch (error) {
        return { ok: false, code: 'save-failed', message: `VOID could not save settings: ${error.message}` };
      }
    } else {
      settings = next;
    }
    return {
      ok: true,
      settings,
      warning: history ? '' : 'History storage is unavailable. Settings last until VOID exits.',
    };
  });

  ipcMain.handle('app:open-data-folder', async () => {
    try {
      const error = await shell.openPath(app.getPath('userData'));
      return error ? { ok: false, code: 'open-failed', message: error } : { ok: true };
    } catch (error) {
      return { ok: false, code: 'open-failed', message: error.message };
    }
  });

  ipcMain.handle('clipboard:write', async (_event, payload) => {
    const text = payload && typeof payload === 'object' ? payload.text : null;
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_CLIPBOARD_LENGTH) {
      return { ok: false, error: 'Nothing to copy, or the text is too long.' };
    }
    // Electron 45 exposes the clipboard as promise-based main-process APIs.
    await clipboard.writeText(text);
    return { ok: true };
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 960,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    backgroundColor: '#080b10',
    title: 'VOID',
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      // Offscreen rendering keeps hidden-window smoke frames current.
      offscreen: SMOKE,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!SMOKE) mainWindow.show();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadFile(RENDERER_HTML);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readSmokeSummary() {
  return mainWindow.webContents.executeJavaScript(`(() => {
    const body = document.body;
    return {
      hasSnapshot: body.dataset.hasSnapshot === 'true',
      samples: Number(body.dataset.samples || 0),
      page: body.dataset.page || '',
      rows: document.querySelectorAll('#overview-top-processes tr[data-pid]').length,
      adapters: document.querySelectorAll('#overview-gpu-list .gpu-mini').length,
      cpu: document.getElementById('overview-cpu-value')?.textContent ?? '',
      liveState: document.getElementById('live-badge')?.dataset.state ?? '',
      alert: document.getElementById('alert-bar')?.hidden ? '' : (document.getElementById('alert-bar')?.textContent ?? ''),
    };
  })()`);
}

async function runUiChecks() {
  const gpuCapable = Boolean(client?.latest?.capabilities?.gpuEngineCounters);
  return mainWindow.webContents.executeJavaScript(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const clickNav = (page) => {
      const button = document.querySelector('.nav-item[data-page="' + page + '"]');
      if (button) button.click();
    };
    const rows = () => [...document.querySelectorAll('#process-table-body tr[data-pid]')];

    clickNav('processes');
    await sleep(120);
    const withPath = rows().find((row) => row.dataset.hasPath === 'true');
    if (!withPath) return { error: 'No process row with a readable path was found.' };
    withPath.click();
    await sleep(60);
    const inspectorName = document.getElementById('inspector-name')?.textContent ?? '';
    const firstRowName = withPath.querySelector('.proc-name')?.textContent ?? '';
    const rawName = (inspectorName || firstRowName).toLowerCase();
    const query = rawName.split(' ')[0].split('.')[0].slice(0, 5);
    const search = document.getElementById('proc-search');
    search.value = query;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const searchRows = rows();
    const searchOk = query.length > 0 && searchRows.length >= 1 &&
      searchRows.every((row) => row.textContent.toLowerCase().includes(query));
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const allRows = rows().length;

    const gpuOnly = document.getElementById('gpu-only');
    gpuOnly.checked = true;
    gpuOnly.dispatchEvent(new Event('change', { bubbles: true }));
    const gpuRows = rows();
    const gpuValues = gpuRows.map((row) => parseFloat(row.querySelector('.cell-gpu')?.textContent ?? 'NaN'));
    const gpuOk = ${gpuCapable}
      ? (gpuRows.length > 0 ? gpuValues.every((value) => Number.isFinite(value) && value > 0) : null)
      : null;
    gpuOnly.checked = false;
    gpuOnly.dispatchEvent(new Event('change', { bubbles: true }));

    const memoryButton = document.querySelector('.process-table thead button[data-sort="memory"]');
    memoryButton.click();
    const sortAfter = memoryButton.closest('th').getAttribute('aria-sort');
    const sortOk = sortAfter === 'descending' && rows().length === allRows;
    document.querySelector('.process-table thead button[data-sort="cpu"]').click();

    const systemRow = rows().find((row) => row.dataset.pid === '4' || row.querySelector('.proc-name')?.textContent === 'System');
    let guardOk = null;
    let guardHelp = '';
    if (systemRow) {
      systemRow.click();
      guardOk = document.getElementById('btn-end-task').disabled &&
        document.getElementById('end-help').classList.contains('blocked');
      guardHelp = document.getElementById('end-help').textContent;
    }

    const pages = {};
    const ensure = async (page, selector) => {
      clickNav(page);
      let count = 0;
      for (let i = 0; i < 50; i += 1) {
        await sleep(100);
        count = document.querySelectorAll(selector).length;
        if (count > 0) break;
      }
      pages[page] = count;
    };
    await ensure('tree', '#tree-rows .tree-row');
    await ensure('gpu', '.gpu-card');
    await ensure('hardware', '#hardware-grid');
    await ensure('startup', '#startup-body tr[data-startup-id]');
    await ensure('services', '#services-body tr[data-service-id]');
    await ensure('apps', '#apps-body tr[data-app-id]');
    await ensure('advisor', '#advisor-list .advisor-row');
    await ensure('alerts', '#alerts-page');
    await ensure('history', '#history-body tr[data-ts]');
    await ensure('settings', '#settings-form');
    clickNav('overview');
    await sleep(300);

    return {
      query,
      selectedName: inspectorName,
      searchRows: searchRows.length,
      searchOk,
      gpuRows: gpuRows.length,
      gpuOk,
      sortAfter,
      sortOk,
      guardOk,
      guardHelp,
      pages,
    };
  })()`);
}

async function runSmokeTest() {
  const started = Date.now();
  let summary = null;

  while (Date.now() - started < 25000) {
    if (!mainWindow || mainWindow.isDestroyed()) break;
    try {
      summary = await readSmokeSummary();
    } catch (error) {
      summary = { error: error.message };
    }
    if (
      summary &&
      summary.hasSnapshot &&
      summary.rows > 0 &&
      summary.adapters > 0 &&
      summary.samples >= 5
    ) {
      break;
    }
    await delay(300);
  }

  const okBase = Boolean(summary && summary.hasSnapshot && summary.rows > 0 && summary.adapters > 0);
  if (!okBase) {
    console.error(
      `SMOKE_RESULT ${JSON.stringify({ ok: false, summary, status: client?.status, error: 'Live telemetry did not reach the UI.' })}`,
    );
    client?.stop();
    app.exit(2);
    return;
  }

  const previousClipboard = await clipboard.readText();
  let copy = { clicked: false, expectedPath: '', copied: false };
  try {
    copy = await mainWindow.webContents.executeJavaScript(`(async () => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const nav = document.querySelector('.nav-item[data-page="processes"]');
      if (nav) nav.click();
      await sleep(150);
      const row = [...document.querySelectorAll('#process-table-body tr[data-has-path="true"]')][0];
      if (!row) return { clicked: false, expectedPath: '', copied: false };
      row.click();
      await sleep(80);
      const button = document.getElementById('btn-copy-path');
      const pathText = document.getElementById('inspector-path')?.textContent ?? '';
      if (!button || button.disabled) return { clicked: false, expectedPath: pathText, copied: false };
      button.click();
      return { clicked: true, expectedPath: pathText, copied: false };
    })()`);
    await delay(450);
    copy.copied = Boolean(copy.clicked && copy.expectedPath && (await clipboard.readText()) === copy.expectedPath);
    summary = await readSmokeSummary();
    summary.toast = await mainWindow.webContents.executeJavaScript(
      `document.getElementById('toast')?.hidden ? '' : (document.getElementById('toast')?.textContent ?? '')`,
    );
  } catch (error) {
    copy.error = error.message;
  }

  let ui = null;
  try {
    ui = await runUiChecks();
  } catch (error) {
    ui = { error: error.message };
  }

  try {
    const latestSummary = await readSmokeSummary();
    summary = { ...summary, ...latestSummary, toast: summary.toast };
  } catch {
    // Keep the earlier summary if the live page cannot be read here.
  }

  let screenshot = '';
  try {
    await mainWindow.webContents
      .executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
      .catch(() => {});
    await delay(180);
    const image = await mainWindow.webContents.capturePage();
    screenshot = process.env.VOID_SMOKE_SCREENSHOT || process.env.DEB_SMOKE_SCREENSHOT || path.join(os.tmpdir(), 'void-smoke.png');
    fs.writeFileSync(screenshot, image.toPNG());
  } catch (error) {
    copy.screenshotError = error.message;
  } finally {
    await clipboard.writeText(previousClipboard);
  }

  const pagesOk = Boolean(ui && ui.pages && Object.values(ui.pages).every((count) => count > 0));
  const ok = Boolean(
    okBase &&
      copy.copied &&
      ui &&
      ui.searchOk === true &&
      ui.sortOk === true &&
      ui.gpuOk !== false &&
      ui.guardOk !== false &&
      pagesOk,
  );
  console.log(
    `SMOKE_RESULT ${JSON.stringify({
      ok,
      ...summary,
      inspectorName: ui?.selectedName ?? '',
      copy,
      ui,
      pagesOk,
      screenshot,
      capabilities: client?.latest?.capabilities ?? null,
      warnings: client?.latest?.warnings ?? [],
      status: client?.status?.state ?? 'unknown',
      sampleTimestamp: client?.latest?.timestamp ?? null,
    })}`,
  );
  if (!ok) console.error(`UI checks failed: ${JSON.stringify(ui)}`);
  client?.stop();
  history?.close();
  app.exit(ok ? 0 : 3);
}

function startTelemetry() {
  client = new AgentClient({ agentPath: AGENT_PATH, intervalMs: INTERVAL_MS });
  client.on('snapshot', (snapshot) => handleSnapshot(snapshot));
  client.on('status', (status) => sendToRenderer('telemetry:status', status));
  client.on('log', (line) => {
    if (line) console.error(`[agent] ${line}`);
  });
  client.on('parse-error', (error) => console.error(`[agent-client] ${error.message}`));
  client.start();
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.void.systemmonitor');
  Menu.setApplicationMenu(null);
  initStorage();
  inventory = new InventoryClient({ agentPath: AGENT_PATH, ttlMs: 30000 });
  registerIpc();
  startTelemetry();
  createWindow();

  if (SMOKE) {
    runSmokeTest().catch((error) => {
      console.error(`SMOKE_RESULT ${JSON.stringify({ ok: false, error: error.message })}`);
      client?.stop();
      history?.close();
      app.exit(4);
    });
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('before-quit', () => {
  client?.stop();
  history?.close();
});

app.on('window-all-closed', () => {
  client?.stop();
  history?.close();
  if (process.platform !== 'darwin') app.quit();
});
