import { checkEndProcess } from '../shared/process-guard.js';
import { sanitizeSettings } from '../shared/settings.js';
import { escapeHtml, formatClockTime } from '../shared/format.js';
import {
  PAGE_META,
  renderSidebarHtml,
  renderAlertBarHtml,
  renderOverviewLive,
  renderProcessRows,
  renderInspectorHtml,
  renderTreeHtml,
  renderGpuLiveHtml,
  renderHardwareHtml,
  renderStartupPageHtml,
  renderServicesRows,
  renderServicesMeta,
  renderServicesPageHtml,
  renderAppsRows,
  renderAppsMeta,
  renderAppsPageHtml,
  renderAdvisorPageHtml,
  renderAlertsPageHtml,
  renderHistoryPageHtml,
  renderSettingsPageHtml,
} from './views.js';

const api = window.void || window.deb;
const esc = escapeHtml;
const MAX_LIVE_POINTS = 120;

const state = {
  page: 'overview',
  snapshot: null,
  status: null,
  appInfo: null,
  settings: sanitizeSettings({}),
  activeAlerts: [],
  samples: 0,
  liveHistory: { cpu: [], mem: [], disk: [], gpu: [] },
  processQuery: '',
  gpuOnly: false,
  sortKey: 'cpu',
  sortDir: 'desc',
  selectedPid: null,
  inspect: { key: null, loading: false, data: null, error: '' },
  collapsed: new Set(),
  inventory: {
    startup: { data: null, loading: false, error: '', at: 0 },
    services: { data: null, loading: false, error: '', at: 0 },
    apps: { data: null, loading: false, error: '', at: 0 },
  },
  startupBusyId: null,
  servicesQuery: '',
  servicesState: 'all',
  servicesStart: 'all',
  appsQuery: '',
  appsHideSystem: true,
  advisorTab: 'startup',
  advisorQuery: '',
  alertHistory: { rows: [], loading: false, error: '', loadedAt: 0 },
  historyRange: '15m',
  historyData: null,
  historyLoading: false,
  historyError: '',
  historyLoadedAt: 0,
  actions: [],
  actionsError: '',
};

let toastTimer = null;
let liveQueued = false;
let historySeq = 0;
let alertSeq = 0;
let endTaskBusy = false;

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function showToast(message, kind = 'info') {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = String(message ?? '');
  el.className = `toast show ${kind}`;
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
    el.className = 'toast';
  }, 4800);
}

function findProcess(pid) {
  return (state.snapshot?.processes ?? []).find((proc) => proc.pid === pid) ?? null;
}

function guardFor(proc) {
  return checkEndProcess({
    targetPid: proc.pid,
    targetName: proc.name,
    appPid: state.appInfo?.appPid,
    agentPid: state.snapshot?.voidAgentPid ?? state.snapshot?.debAgentPid ?? state.status?.agentPid,
  });
}

function renderSidebar() {
  const el = document.getElementById('sidebar');
  if (el) el.innerHTML = renderSidebarHtml(state);
}

function renderHeader() {
  const meta = PAGE_META[state.page] ?? PAGE_META.overview;
  setText('page-title', meta.title);
  setText('page-kicker', meta.kicker);
  setText('page-subtitle', meta.subtitle);
  const badge = document.getElementById('live-badge');
  if (badge) {
    const statusState = state.status?.state ?? 'starting';
    badge.dataset.state = statusState;
    setText('live-label', statusState === 'live' ? 'Live' : statusState === 'reconnecting' ? 'Reconnecting' : statusState === 'error' ? 'Error' : 'Starting');
  }
  setText('topbar-time', state.snapshot ? formatClockTime(state.snapshot.timestamp) : '--:--:--');
}

function renderAlertBar() {
  const bar = document.getElementById('alert-bar');
  if (!bar) return;
  const info = renderAlertBarHtml(state);
  bar.hidden = info.hidden;
  bar.className = `alert-bar ${info.className ?? ''}`;
  bar.innerHTML = info.html;
}

function pushValue(list, value) {
  list.push(typeof value === 'number' && Number.isFinite(value) ? value : null);
  if (list.length > MAX_LIVE_POINTS) list.shift();
}

function pushLive(snapshot) {
  pushValue(state.liveHistory.cpu, snapshot.system?.cpu?.utilizationPercent);
  pushValue(state.liveHistory.mem, snapshot.system?.memory?.utilizationPercent);
  pushValue(state.liveHistory.disk, snapshot.disk?.available ? snapshot.disk.activePercent : null);
  const gpuValues = (snapshot.adapters ?? []).map((adapter) => adapter.utilizationPercent).filter((value) => typeof value === 'number' && Number.isFinite(value));
  pushValue(state.liveHistory.gpu, gpuValues.length ? Math.max(...gpuValues) : null);
}

function scheduleLive() {
  if (liveQueued) return;
  liveQueued = true;
  requestAnimationFrame(() => {
    liveQueued = false;
    updateLive();
  });
}

function updateLive() {
  if (state.page === 'overview') {
    const el = document.getElementById('overview-live');
    if (el) el.innerHTML = renderOverviewLive(state);
  } else if (state.page === 'processes') {
    renderProcessTable();
    updateInspector();
  } else if (state.page === 'tree') {
    updateTree();
  } else if (state.page === 'gpu') {
    const el = document.getElementById('gpu-live');
    if (el) el.innerHTML = renderGpuLiveHtml(state);
  } else if (state.page === 'hardware') {
    const el = document.getElementById('hardware-grid');
    if (el) el.innerHTML = renderHardwareHtml(state);
  }
}

function syncSortUI() {
  document.querySelectorAll('.process-table thead th[data-sort-col]').forEach((th) => {
    const key = th.dataset.sortCol;
    const active = state.sortKey === key;
    th.setAttribute('aria-sort', active ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    th.classList.toggle('active', active);
    const button = th.querySelector('button[data-sort]');
    if (button) button.setAttribute('aria-label', `${key} sort${active ? (state.sortDir === 'asc' ? ', ascending' : ', descending') : ''}`);
  });
}

function renderProcessTable() {
  if (state.page !== 'processes') return;
  const bodyEl = document.getElementById('process-table-body');
  if (!bodyEl) return;
  const data = renderProcessRows(state);
  bodyEl.innerHTML = data.html;
  setText('process-count', data.count);
  setText('process-foot', data.footer);
}

function updateInspector() {
  if (state.page !== 'processes') return;
  const el = document.getElementById('inspector');
  if (!el) return;
  let proc = state.selectedPid ? findProcess(state.selectedPid) : null;
  if (state.selectedPid && !proc) {
    state.selectedPid = null;
    state.inspect = { key: null, loading: false, data: null, error: '' };
  }
  el.innerHTML = renderInspectorHtml(state, proc, proc ? guardFor(proc) : null);
}

function selectProcess(pid) {
  const proc = findProcess(pid);
  if (!proc) return;
  if (state.selectedPid !== pid) {
    state.selectedPid = pid;
    state.inspect = { key: null, loading: false, data: null, error: '' };
  }
  renderProcessTable();
  updateInspector();
}

function openProcess(pid) {
  if (!findProcess(pid)) return;
  state.selectedPid = pid;
  state.inspect = { key: null, loading: false, data: null, error: '' };
  state.processQuery = '';
  state.gpuOnly = false;
  state.page = 'processes';
  renderSidebar();
  renderPage();
  const pageEl = document.getElementById('page');
  if (pageEl) pageEl.scrollTop = 0;
}

function updateTree() {
  if (state.page !== 'tree') return;
  const summaryEl = document.getElementById('tree-summary');
  const rowsEl = document.getElementById('tree-rows');
  if (!summaryEl || !rowsEl) return;
  const data = renderTreeHtml(state);
  summaryEl.innerHTML = data.summary;
  rowsEl.innerHTML = data.html;
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

function renderPageIf(page) {
  if (state.page === page) renderPage();
}

function refreshVisible(kind) {
  if (state.page === kind || (state.page === 'advisor' && state.advisorTab === kind)) renderPage();
}

function ensureInventory(kind, force = false) {
  const slot = state.inventory[kind];
  if (!slot || slot.loading) return;
  if (!force && slot.data && Date.now() - slot.at < 45000) return;
  slot.loading = true;
  slot.error = '';
  refreshVisible(kind);
  api.getInventory(kind, { force }).then((res) => {
    slot.loading = false;
    if (res && res.ok) {
      slot.data = res;
      slot.at = Date.now();
      slot.error = '';
    } else {
      slot.error = (res && (res.error || res.message)) || 'Could not read this list.';
      slot.at = 0;
    }
    refreshVisible(kind);
  }).catch((error) => {
    slot.loading = false;
    slot.error = error.message || 'Could not read this list.';
    slot.at = 0;
    refreshVisible(kind);
  });
}

function loadAlertHistory(force = false) {
  const slot = state.alertHistory;
  if (slot.loading) return;
  if (!force && slot.loadedAt && Date.now() - slot.loadedAt < 10000) return;
  const seq = ++alertSeq;
  slot.loading = true;
  slot.error = '';
  renderPageIf('alerts');
  api.listAlerts(150).then((res) => {
    if (seq !== alertSeq) return;
    slot.loading = false;
    if (res && res.ok) {
      slot.rows = res.alerts;
      slot.error = '';
      slot.loadedAt = Date.now();
    } else {
      slot.rows = [];
      slot.error = (res && res.error) || 'Could not load alert history.';
      slot.loadedAt = 0;
    }
    renderPageIf('alerts');
  }).catch((error) => {
    if (seq !== alertSeq) return;
    slot.loading = false;
    slot.rows = [];
    slot.error = error.message || 'Could not load alert history.';
    slot.loadedAt = 0;
    renderPageIf('alerts');
  });
}

function ensureAlertHistory() {
  loadAlertHistory(false);
}

function loadHistory(force = false) {
  const range = state.historyRange;
  if (state.historyLoading && !force) return;
  if (!force && state.historyData?.range === range && !state.historyError && Date.now() - state.historyLoadedAt < 15000) return;
  const seq = ++historySeq;
  state.historyLoading = true;
  state.historyError = '';
  renderPageIf('history');
  Promise.all([api.getHistory(range), api.listActions(25)]).then(([res, actionsRes]) => {
    if (seq !== historySeq) return;
    state.historyLoading = false;
    if (res && res.ok) {
      state.historyData = res;
      state.historyError = '';
      state.historyLoadedAt = Date.now();
    } else {
      state.historyData = null;
      state.historyError = (res && (res.error || res.message)) || 'Could not load history.';
      state.historyLoadedAt = 0;
    }
    if (actionsRes && actionsRes.ok) {
      state.actions = actionsRes.actions;
      state.actionsError = '';
    } else {
      state.actions = [];
      state.actionsError = (actionsRes && actionsRes.error) || 'Could not load recent actions.';
    }
    renderPageIf('history');
  }).catch((error) => {
    if (seq !== historySeq) return;
    state.historyLoading = false;
    state.historyData = null;
    state.historyError = error.message || 'Could not load history.';
    state.historyLoadedAt = 0;
    state.actions = [];
    state.actionsError = '';
    renderPageIf('history');
  });
}

function ensureHistory() {
  loadHistory(false);
}

function ensurePageData() {
  if (!api) return;
  switch (state.page) {
    case 'startup': ensureInventory('startup'); break;
    case 'services': ensureInventory('services'); break;
    case 'apps': ensureInventory('apps'); break;
    case 'advisor': ensureInventory(state.advisorTab); break;
    case 'alerts': ensureAlertHistory(); break;
    case 'history': ensureHistory(); break;
    default: break;
  }
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function processesTemplate() {
  const headers = [
    ['name', 'Process', ''],
    ['pid', 'PID', ''],
    ['cpu', 'CPU', 'num'],
    ['memory', 'Memory', 'num'],
    ['gpu', 'GPU', 'num'],
    ['io', 'I/O rate', 'num'],
    ['threads', 'Threads', 'num'],
  ];
  return `<section class="process-layout" id="processes-page">
    <div class="panel flush process-main">
      <div class="toolbar">
        <div class="search-box"><span class="search-glyph" aria-hidden="true">⌕</span><input id="proc-search" type="search" placeholder="Filter by name, PID, path, or user" aria-label="Filter processes" value="${esc(state.processQuery)}" autocomplete="off" spellcheck="false"></div>
        <label class="toggle"><input type="checkbox" id="gpu-only" ${state.gpuOnly ? 'checked' : ''}><span class="toggle-track"></span><span>GPU active only</span></label>
        <span class="toolbar-count" id="process-count"></span>
      </div>
      <div class="table-wrap">
        <table class="data-table process-table">
          <thead><tr>${headers.map(([key, label, cls]) => `<th data-sort-col="${key}" class="${cls}" aria-sort="none"><button type="button" data-action="sort" data-sort="${key}">${label}<span class="sort-mark" aria-hidden="true"></span></button></th>`).join('')}</tr></thead>
          <tbody id="process-table-body"></tbody>
        </table>
      </div>
      <div class="table-foot" id="process-foot"></div>
    </div>
    <aside class="inspector panel" id="inspector" aria-label="Process inspector"></aside>
  </section>`;
}

function renderPage() {
  document.body.dataset.page = state.page;
  renderSidebar();
  renderHeader();
  renderAlertBar();
  const pageEl = document.getElementById('page');
  if (!pageEl) return;
  let html = '';
  switch (state.page) {
    case 'overview':
      html = `<div id="overview-live" class="stack">${renderOverviewLive(state)}</div>`;
      break;
    case 'processes':
      html = processesTemplate();
      break;
    case 'tree':
      html = `<div id="tree-page" class="stack">
        <div class="panel flush"><div class="panel-head"><div><h2>Process tree</h2><p>Parent and child links come from the parent PID in the latest live sample.</p></div></div><div id="tree-summary" class="tree-summary"></div></div>
        <div class="panel flush tree-panel"><div id="tree-rows" class="tree-rows"></div></div>
      </div>`;
      break;
    case 'gpu':
      html = `<section id="gpu-page" class="stack"><div id="gpu-live" class="stack">${renderGpuLiveHtml(state)}</div></section>`;
      break;
    case 'hardware':
      html = `<section id="hardware-page"><div id="hardware-grid" class="hardware-grid">${renderHardwareHtml(state)}</div></section>`;
      break;
    case 'startup':
      html = renderStartupPageHtml(state);
      break;
    case 'services':
      html = renderServicesPageHtml(state);
      break;
    case 'apps':
      html = renderAppsPageHtml(state);
      break;
    case 'advisor':
      html = renderAdvisorPageHtml(state);
      break;
    case 'alerts':
      html = renderAlertsPageHtml(state);
      break;
    case 'history':
      html = renderHistoryPageHtml(state);
      break;
    case 'settings':
      html = renderSettingsPageHtml(state);
      break;
    default:
      html = renderOverviewLive(state);
  }
  pageEl.innerHTML = html;
  if (state.page === 'processes') {
    syncSortUI();
    renderProcessTable();
    updateInspector();
  } else if (state.page === 'tree') {
    updateTree();
  }
  ensurePageData();
}

function go(page) {
  if (!PAGE_META[page]) page = 'overview';
  state.page = page;
  if (page === 'alerts') state.alertHistory.loadedAt = 0;
  if (page === 'history') state.historyLoadedAt = 0;
  renderSidebar();
  renderPage();
  const pageEl = document.getElementById('page');
  if (pageEl) pageEl.scrollTop = 0;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function copyText(text, label) {
  if (!text) return;
  const res = await api.copyText(text).catch((error) => ({ ok: false, error: error.message }));
  if (res && res.ok) showToast(`${label} copied.`, 'success');
  else showToast((res && (res.error || res.message)) || 'Could not copy.', 'error');
}

async function runInspect() {
  const proc = state.selectedPid ? findProcess(state.selectedPid) : null;
  if (!proc || state.inspect.loading) return;
  const key = `${proc.pid}:${proc.startTime ?? ''}`;
  state.inspect = { key, loading: true, data: null, error: '' };
  updateInspector();
  const res = await api.inspectProcess(proc.pid).catch((error) => ({ ok: false, error: error.message }));
  if (state.selectedPid !== proc.pid) return;
  const current = findProcess(proc.pid);
  if (!current || `${current.pid}:${current.startTime ?? ''}` !== key) return;
  if (res && res.ok) {
    state.inspect = { key, loading: false, data: res.process, error: '' };
  } else {
    state.inspect = { key, loading: false, data: null, error: (res && (res.error || res.message)) || 'Could not inspect this process.' };
  }
  updateInspector();
}

async function runEndTask() {
  if (endTaskBusy) return;
  const proc = state.selectedPid ? findProcess(state.selectedPid) : null;
  if (!proc) return;
  endTaskBusy = true;
  const button = document.getElementById('btn-end-task');
  if (button) button.disabled = true;
  const res = await api.endProcess(proc.pid).catch((error) => ({ ok: false, message: error.message }));
  endTaskBusy = false;
  const message = (res && (res.message || res.error)) || (res && res.ok ? `Ended ${proc.name}.` : 'No process was ended.');
  if (res && res.ok) {
    showToast(message, 'success');
    if (state.selectedPid === proc.pid) {
      state.selectedPid = null;
      state.inspect = { key: null, loading: false, data: null, error: '' };
    }
    renderProcessTable();
    updateInspector();
    state.historyLoadedAt = 0;
  } else {
    showToast(message, res && res.code === 'cancelled' ? 'info' : 'error');
    updateInspector();
  }
}

async function runShowFolder() {
  const proc = state.selectedPid ? findProcess(state.selectedPid) : null;
  if (!proc) return;
  const res = await api.showInFolder(proc.pid).catch((error) => ({ ok: false, message: error.message }));
  if (res && res.ok) showToast(res.message || 'Opened the executable location.', 'success');
  else showToast((res && (res.message || res.error)) || 'Could not open the executable location.', 'error');
}

async function handleStartupToggle(id) {
  const slot = state.inventory.startup;
  const data = slot.data;
  const entry = (data?.entries ?? []).find((item) => item.id === id);
  if (!entry || state.startupBusyId) return;
  state.startupBusyId = id;
  renderPageIf('startup');
  const payload = {
    action: entry.enabled ? 'disable' : 'restore',
    locationId: entry.locationId,
    name: entry.name,
    expectedEnabled: entry.enabled,
  };
  const result = await api.setStartup(payload).catch((error) => ({ ok: false, code: 'error', message: error.message }));
  state.startupBusyId = null;
  if (result && result.ok) {
    if (result.inventory && result.inventory.ok) {
      slot.data = result.inventory;
      slot.at = Date.now();
      slot.loading = false;
      slot.error = '';
    } else {
      ensureInventory('startup', true);
    }
    state.historyLoadedAt = 0;
    state.alertHistory.loadedAt = 0;
    showToast(result.message || 'Startup entry updated.', 'success');
  } else {
    const message = (result && (result.message || result.error)) || 'No startup entry was changed.';
    if (result && result.code === 'cancelled') {
      showToast(message, 'info');
    } else {
      if (result && result.inventory && result.inventory.ok) {
        slot.data = result.inventory;
        slot.at = Date.now();
        slot.loading = false;
      }
      slot.error = message;
      showToast(message, 'error');
    }
  }
  renderPageIf('startup');
}

async function saveSettings() {
  const readNumber = (id, fallback) => {
    const el = document.getElementById(id);
    if (!el) return fallback;
    const value = Number(el.value);
    return Number.isFinite(value) && el.value !== '' ? value : fallback;
  };
  const enabledEl = document.getElementById('set-alerts-enabled');
  const patch = {
    alertsEnabled: enabledEl ? enabledEl.checked : state.settings.alertsEnabled,
    alertCpuPercent: readNumber('set-cpu', state.settings.alertCpuPercent),
    alertMemoryPercent: readNumber('set-memory', state.settings.alertMemoryPercent),
    alertDiskPercent: readNumber('set-disk', state.settings.alertDiskPercent),
    alertGpuPercent: readNumber('set-gpu', state.settings.alertGpuPercent),
    historyIntervalSec: readNumber('set-history-interval', state.settings.historyIntervalSec),
    sampleRetentionDays: readNumber('set-sample-days', state.settings.sampleRetentionDays),
    alertRetentionDays: readNumber('set-alert-days', state.settings.alertRetentionDays),
  };
  const res = await api.updateSettings(patch).catch((error) => ({ ok: false, message: error.message }));
  if (res && res.ok) {
    state.settings = sanitizeSettings(res.settings);
    showToast(res.warning || 'Settings saved.', res.warning ? 'info' : 'success');
  } else {
    showToast((res && (res.message || res.error)) || 'Could not save settings.', 'error');
  }
  if (state.page === 'settings') renderPage();
}

async function handleHistoryClear() {
  const res = await api.clearHistory().catch((error) => ({ ok: false, code: 'error', message: error.message }));
  if (res && res.ok) {
    historySeq += 1;
    alertSeq += 1;
    state.historyLoading = false;
    state.historyError = '';
    state.historyData = null;
    state.historyLoadedAt = 0;
    state.actions = [];
    state.actionsError = '';
    state.alertHistory.rows = [];
    state.alertHistory.error = '';
    state.alertHistory.loading = false;
    state.alertHistory.loadedAt = 0;
    showToast(res.message || 'History cleared.', 'success');
    renderPage();
  } else if (res && res.code === 'cancelled') {
    showToast(res.message || 'History was not cleared.', 'info');
  } else {
    showToast((res && (res.message || res.error)) || 'Could not clear history.', 'error');
  }
}

async function handleHistoryExport(format) {
  const res = await api.exportHistory(format).catch((error) => ({ ok: false, code: 'error', message: error.message }));
  if (res && res.ok) showToast(`Exported ${res.rows ?? 0} rows to ${res.path}.`, 'success');
  else if (res && res.code === 'cancelled') showToast('Export cancelled.', 'info');
  else showToast((res && (res.message || res.error)) || 'Could not export history.', 'error');
}

function updateServiceRows() {
  if (state.page !== 'services') return;
  const body = document.getElementById('services-body');
  if (body) body.innerHTML = renderServicesRows(state);
  const count = document.getElementById('services-count');
  if (count) count.textContent = renderServicesMeta(state);
}

function updateAppRows() {
  if (state.page !== 'apps') return;
  const body = document.getElementById('apps-body');
  if (body) body.innerHTML = renderAppsRows(state);
  const count = document.getElementById('apps-count');
  if (count) count.textContent = renderAppsMeta(state);
}

function handleAction(actionEl, event) {
  const action = actionEl.dataset.action;
  switch (action) {
    case 'nav':
      go(actionEl.dataset.page);
      break;
    case 'sort': {
      const key = actionEl.dataset.sort;
      if (state.sortKey === key) state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      else {
        state.sortKey = key;
        state.sortDir = key === 'name' ? 'asc' : 'desc';
      }
      syncSortUI();
      renderProcessTable();
      break;
    }
    case 'open-process':
      openProcess(Number(actionEl.dataset.pid));
      break;
    case 'copy-path': {
      const proc = state.selectedPid ? findProcess(state.selectedPid) : null;
      if (proc?.path) copyText(proc.path, 'Executable path');
      break;
    }
    case 'copy': {
      const target = document.getElementById(actionEl.dataset.copyTarget || '');
      const text = target?.textContent?.trim() ?? '';
      if (text && text !== 'Unavailable') copyText(text, actionEl.dataset.copyTarget === 'inspect-sha' ? 'SHA-256' : 'Value');
      break;
    }
    case 'show-folder':
      runShowFolder();
      break;
    case 'inspect-file':
      runInspect();
      break;
    case 'end-task':
      runEndTask();
      break;
    case 'tree-toggle': {
      const pid = Number(actionEl.dataset.pid);
      if (state.collapsed.has(pid)) state.collapsed.delete(pid);
      else state.collapsed.add(pid);
      updateTree();
      break;
    }
    case 'startup-toggle':
      handleStartupToggle(actionEl.dataset.id);
      break;
    case 'inventory-refresh':
      ensureInventory(actionEl.dataset.kind, true);
      break;
    case 'advisor-tab':
      state.advisorTab = actionEl.dataset.tab;
      state.advisorQuery = '';
      renderPage();
      break;
    case 'alerts-refresh':
      state.alertHistory.loadedAt = 0;
      loadAlertHistory(true);
      break;
    case 'history-range':
      if (actionEl.dataset.range) {
        state.historyRange = actionEl.dataset.range;
        state.historyData = null;
        state.historyError = '';
        state.historyLoadedAt = 0;
        renderPage();
      }
      break;
    case 'history-refresh':
      state.historyLoadedAt = 0;
      loadHistory(true);
      break;
    case 'history-export':
      handleHistoryExport(actionEl.dataset.format === 'csv' ? 'csv' : 'json');
      break;
    case 'history-clear':
      handleHistoryClear();
      break;
    case 'open-data-folder':
      api.openDataFolder().then((res) => {
        if (!res || !res.ok) showToast((res && (res.message || res.error)) || 'Could not open the data folder.', 'error');
      }).catch((error) => showToast(error.message || 'Could not open the data folder.', 'error'));
      break;
    default:
      break;
  }
  if (event && action !== 'settings-save') event.stopPropagation?.();
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const nav = target.closest('.nav-item[data-page]');
    if (nav) {
      go(nav.dataset.page);
      return;
    }
    const actionEl = target.closest('[data-action]');
    if (actionEl) {
      handleAction(actionEl, event);
      return;
    }
    const row = target.closest('#process-table-body tr[data-pid]');
    if (row) selectProcess(Number(row.dataset.pid));
  });

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    switch (target.id) {
      case 'proc-search':
        state.processQuery = target.value;
        renderProcessTable();
        break;
      case 'services-search':
        state.servicesQuery = target.value;
        updateServiceRows();
        break;
      case 'apps-search':
        state.appsQuery = target.value;
        updateAppRows();
        break;
      case 'advisor-search': {
        state.advisorQuery = target.value;
        const pos = target.selectionStart ?? target.value.length;
        renderPage();
        const input = document.getElementById('advisor-search');
        if (input) {
          input.focus();
          input.setSelectionRange(pos, pos);
        }
        break;
      }
      default:
        break;
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    switch (target.id) {
      case 'gpu-only':
        state.gpuOnly = target.checked;
        renderProcessTable();
        break;
      case 'services-state':
        state.servicesState = target.value;
        updateServiceRows();
        break;
      case 'services-start':
        state.servicesStart = target.value;
        updateServiceRows();
        break;
      case 'apps-hide-system':
        state.appsHideSystem = target.checked;
        updateAppRows();
        break;
      default:
        break;
    }
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === 'global-search-form') {
      event.preventDefault();
      const input = document.getElementById('global-search');
      state.processQuery = input ? input.value.trim() : '';
      if (state.processQuery) state.gpuOnly = false;
      state.page = 'processes';
      renderSidebar();
      renderPage();
      const pageEl = document.getElementById('page');
      if (pageEl) pageEl.scrollTop = 0;
    } else if (form.id === 'settings-form') {
      event.preventDefault();
      saveSettings();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (event.key === 'Escape' && event.target.id === 'global-search') {
      event.target.value = '';
      event.target.blur();
    }
    if (event.key === 'Escape' && event.target.id === 'proc-search') {
      event.target.value = '';
      state.processQuery = '';
      renderProcessTable();
    }
  });
}

// ---------------------------------------------------------------------------
// Live events and start-up
// ---------------------------------------------------------------------------

function handleSnapshot(snapshot) {
  state.snapshot = snapshot;
  state.samples += 1;
  document.body.dataset.hasSnapshot = 'true';
  document.body.dataset.samples = String(state.samples);
  pushLive(snapshot);
  if (state.selectedPid && !findProcess(state.selectedPid)) {
    state.selectedPid = null;
    state.inspect = { key: null, loading: false, data: null, error: '' };
  }
  renderHeader();
  scheduleLive();
}

function handleAlertsUpdate(payload) {
  state.activeAlerts = Array.isArray(payload?.active) ? payload.active : [];
  const events = Array.isArray(payload?.events) ? payload.events : [];
  renderAlertBar();
  renderSidebar();
  if (events.length) {
    state.alertHistory.loadedAt = 0;
    state.historyLoadedAt = 0;
    showToast(events.map((item) => `${item.title}: ${item.detail}`).join(' '), events.some((item) => item.severity === 'warning') ? 'warning' : 'info');
  }
  if (state.page === 'alerts') {
    if (events.length) loadAlertHistory(true);
    else renderPage();
  } else {
    scheduleLive();
  }
}

async function init() {
  bindEvents();
  if (!api) {
    const page = document.getElementById('page');
    if (page) page.innerHTML = '<div class="panel notice error"><strong>Preload bridge unavailable.</strong> VOID could not reach its local API. Restart the app.</div>';
    return;
  }

  try {
    const initial = await api.getState();
    if (initial) {
      state.appInfo = initial.appInfo ?? null;
      state.snapshot = initial.snapshot ?? null;
      state.status = initial.status ?? null;
      state.settings = sanitizeSettings(initial.settings ?? {});
      state.activeAlerts = Array.isArray(initial.activeAlerts) ? initial.activeAlerts : [];
      if (state.snapshot) {
        state.samples = 1;
        document.body.dataset.hasSnapshot = 'true';
        document.body.dataset.samples = '1';
        pushLive(state.snapshot);
      }
    }
  } catch (error) {
    showToast(`VOID could not read its initial state: ${error.message}`, 'error');
  }

  renderSidebar();
  renderHeader();
  renderAlertBar();
  renderPage();

  api.onSnapshot(handleSnapshot);
  api.onStatus((status) => {
    state.status = status;
    renderSidebar();
    renderHeader();
    if (state.page === 'overview' || state.page === 'hardware') scheduleLive();
  });
  api.onAlerts(handleAlertsUpdate);
}

init();
