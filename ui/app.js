/* VOID 2.0 renderer — vanilla JS, no build step. Data comes from the Rust backend through Tauri. */

const invoke = window.__TAURI__.core.invoke;

const THEMES = [
  { id: 'kinari', name: 'Kinari', note: 'Paper & ink', colors: ['#fbf8f2', '#efeae0', '#b23a2b', '#25466e', '#16130f'] },
  { id: 'sumi', name: 'Sumi', note: 'Ink black', colors: ['#19191c', '#0f0f10', '#e0604a', '#8fa8c9', '#f0ece3'] },
  { id: 'ai', name: 'Ai', note: 'Indigo wash', colors: ['#f8fafd', '#e9edf3', '#1f3f75', '#b23a2b', '#0f1620'] },
  { id: 'sakura', name: 'Sakura', note: 'Soft rose', colors: ['#fdf9f6', '#f5ebe5', '#a83e56', '#3d5470', '#2a191b'] },
  { id: 'kohaku', name: 'Kohaku', note: 'Amber night', colors: ['#1e1813', '#15110d', '#e0a458', '#c2553a', '#f2e7d5'] },
  { id: 'fuji', name: 'Fuji', note: 'Violet mist', colors: ['#faf9fc', '#efedf5', '#5a4a8a', '#b34f7a', '#201a2c'] },
];

const PAGE_META = {
  overview: { group: 'Monitor', title: 'Overview', sub: 'Live health of this machine, read straight from Windows performance counters.' },
  processes: { group: 'Monitor', title: 'Processes', sub: 'Every running process with CPU, memory, disk I/O, signatures and safety verdicts.' },
  tree: { group: 'Monitor', title: 'Process tree', sub: 'Parent and child relationships. End a whole branch without leaving orphans.' },
  network: { group: 'Monitor', title: 'Network', sub: 'Adapters, live throughput, where packets go, MAC addresses and VPN profiles.' },
  temps: { group: 'Monitor', title: 'Temperatures', sub: 'Real-time thermal readings from the sensors Windows exposes.' },
  storage: { group: 'Monitor', title: 'Storage', sub: 'Volumes and the processes that write the most to your SSD.' },
  gpu: { group: 'Monitor', title: 'GPU', sub: 'Adapters, engines, VRAM and per-process GPU usage from Windows counters.' },
  startup: { group: 'Control', title: 'Startup', sub: 'Registry auto-start entries. Disable with backup, restore in one click.' },
  services: { group: 'Control', title: 'Services', sub: 'Windows services with state, start type and a guarded stop action.' },
  apps: { group: 'Control', title: 'Applications', sub: 'Installed programs, bloat hints and the app\u2019s own uninstaller.' },
  advisor: { group: 'Insight', title: 'Advisor', sub: 'Bloat candidates, usage map and heuristic security indicators.' },
  history: { group: 'Insight', title: 'History', sub: 'Recorded samples over time, including network throughput.' },
  alerts: { group: 'Insight', title: 'Alerts', sub: 'Threshold alerts with hysteresis. VOID never acts on them by itself.' },
  settings: { group: 'Insight', title: 'Settings', sub: 'Themes, alert thresholds, history retention and app details.' },
};

const NAV = [
  ['overview', 'Overview', 'grid'], ['processes', 'Processes', 'list'], ['tree', 'Process tree', 'tree'],
  ['network', 'Network', 'net'], ['temps', 'Temperatures', 'thermo'], ['storage', 'Storage', 'disk'], ['gpu', 'GPU', 'gpu'],
  ['startup', 'Startup', 'power'], ['services', 'Services', 'gear'], ['apps', 'Applications', 'box'],
  ['advisor', 'Advisor', 'shield'], ['history', 'History', 'chart'], ['alerts', 'Alerts', 'bell'], ['settings', 'Settings', 'sliders'],
];

const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  tree: '<path d="M5 4v16M5 8h6M5 16h6"/><rect x="11" y="5" width="9" height="6" rx="1.6"/><rect x="11" y="13" width="9" height="6" rx="1.6"/>',
  net: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
  thermo: '<path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 10v6"/>',
  disk: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 12h18"/><circle cx="7.5" cy="15.5" r=".8"/><circle cx="11" cy="15.5" r=".8"/>',
  power: '<path d="M12 3v9"/><path d="M6.6 6.6a8 8 0 1 0 10.8 0"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>',
  box: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>',
  shield: '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/><path d="M9.5 12l2 2 3.5-4"/>',
  gpu: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h10M7 14h6"/>',
  chart: '<path d="M4 19V5M4 19h16"/><path d="M8 15l4-5 3 3 4-6"/>',
  bell: '<path d="M6 9a6 6 0 1 1 12 0c0 4 2 5 2 5H4s2-1 2-5z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
};

const S = {
  page: 'overview', lastPage: null,
  snap: null, settings: null, usage: null, historyCount: 0,
  flags: null, flagsAt: 0,
  startup: null, startupAt: 0, startupBusy: null,
  services: null, servicesAt: 0, serviceBusy: null,
  apps: null, appsAt: 0, appBusy: null,
  vpns: [], vpnAt: 0, vpnBusy: null,
  connections: [], connAt: 0,
  history: { samples: [], at: 0, range: 3600, metric: 'cpu', loading: false, req: 0, aggregated: false, total: 0 },
  netBuf: [],
  gpuHistories: {},
  selectedGpu: 0,
  selectedAdapter: null,
  selectedPid: null,
  drawerPid: null,
  modal: null,
  toastSeq: 0,
  collapsed: new Set(),
  procPage: 0,
  procPageSize: 100,
  lastInteraction: 0,
  _restoring: false,
  f: {
    procSearch: '', procFilter: 'all', procSort: 'cpu', treeSearch: '',
    startupSearch: '', svcSearch: '', svcFilter: 'all', appSearch: '', appFilter: 'all',
    connSearch: '', connProto: 'all', connState: 'active',
    advisorTab: 'bloat',
  },
  theme: localStorage.getItem('void-theme') || 'kinari',
  historyRange: 3600, historyMetric: 'cpu',
  polling: false,
};

// ------------------------------------------------------------------ helpers

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d = 1) => (v === null || v === undefined || Number.isNaN(Number(v)) ? '\u2014' : Number(v).toFixed(d));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function fmtBytes(n, digits) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '\u2014';
  const v0 = Number(n);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Math.abs(v0), i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  const d = digits ?? (i === 0 ? 0 : v >= 100 ? 0 : 1);
  return `${v0 < 0 ? '-' : ''}${v.toFixed(d)} ${units[i]}`;
}
const fmtRate = (n) => `${fmtBytes(n)}/s`;
function fmtUptime(s) {
  if (s === null || s === undefined) return '\u2014';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}
function fmtDate(sec) {
  if (!sec) return '\u2014';
  const d = new Date(sec * 1000);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
function fmtClock(d = new Date()) { return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }
function fmtStamp(ms) { return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
function icon(name) { return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`; }

function verdictChip(v) {
  if (!v) return '';
  return `<span class="chip ${esc(v.verdict)}" title="${esc(v.reason || '')}">${esc(v.label)}</span>`;
}
function sigChip(sig) {
  const map = { valid: ['Signed', 'sig-valid'], unsigned: ['No signature', 'sig-unsigned'], windows: ['Windows', 'sig-windows'], unknown: ['Unknown', 'sig-unknown'] };
  const [label, cls2] = map[sig] || map.unknown;
  return `<span class="chip ${cls2}">${label}</span>`;
}
function sevChip(sev) {
  if (sev === 'high') return '<span class="chip malware">Possible malware</span>';
  if (sev === 'medium') return '<span class="chip optional">Suspicious sign</span>';
  return '';
}
function stateChip(s) {
  const running = s === 'Running';
  return `<span class="chip ${running ? 'running' : 'stopped'}">${esc(s)}</span>`;
}

function toast(message, kind = 'info') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, 4200);
}

async function call(cmd, args) {
  try { return await invoke(cmd, args || {}); }
  catch (e) { return { ok: false, message: String(e && e.message ? e.message : e) }; }
}

function procByName(name) {
  const list = S.snap?.processes || [];
  return list.filter((p) => p.name.toLowerCase() === String(name).toLowerCase());
}
function descendantsOf(pid) {
  const list = S.snap?.processes || [];
  const kids = new Map();
  for (const p of list) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p.pid); }
  const out = []; const stack = [...(kids.get(pid) || [])]; const seen = new Set();
  while (stack.length) { const cur = stack.pop(); if (seen.has(cur)) continue; seen.add(cur); out.push(cur); stack.push(...(kids.get(cur) || [])); }
  const protectedSet = new Set(list.filter((p) => p.protected).map((p) => p.pid));
  return out.filter((p) => !protectedSet.has(p));
}
function usageFor(name) {
  const key = String(name || '').toLowerCase();
  return (S.usage?.apps || []).find((a) => a.name.toLowerCase() === key) || null;
}
function bloatFor(kind, name) {
  const key = String(name || '').toLowerCase();
  return (S.flags?.bloat || []).find((b) => b.kind === kind && b.name.toLowerCase() === key) || null;
}

// ------------------------------------------------------------------ chrome

function applyTheme(id) {
  S.theme = THEMES.some((t) => t.id === id) ? id : 'kinari';
  document.documentElement.dataset.theme = S.theme;
  localStorage.setItem('void-theme', S.theme);
}

function renderSidebar() {
  const meta = PAGE_META;
  const groups = ['Monitor', 'Control', 'Insight'];
  const alertCount = S.snap?.alerts?.length || 0;
  const flaggedCount = (S.flags?.malware || S.snap?.flagged || []).length;
  const bloatCount = (S.flags?.bloat || []).filter((b) => b.kind === 'app').length;
  const enabledStartup = (S.startup?.entries || []).filter((e) => e.enabled).length;
  let html = '';
  for (const g of groups) {
    html += `<div><div class="nav-label">${g}</div>`;
    for (const [id, label, ic] of NAV) {
      if (meta[id].group !== g) continue;
      let badge = '';
      if (id === 'alerts' && alertCount) badge = `<span class="nav-badge">${alertCount}</span>`;
      if (id === 'advisor' && flaggedCount) badge = `<span class="nav-badge">${flaggedCount}</span>`;
      if (id === 'apps' && bloatCount) badge = `<span class="nav-badge soft">${bloatCount}</span>`;
      if (id === 'startup' && S.startup && enabledStartup) badge = `<span class="nav-badge soft">${enabledStartup}</span>`;
      html += `<button type="button" class="nav-item ${S.page === id ? 'active' : ''}" data-page="${id}">${icon(ic)}<span>${label}</span>${badge}</button>`;
    }
    html += '</div>';
  }
  setHtml(document.getElementById('nav'), html);
}

// Rebuild a DOM block only when its HTML really changed. Saves paint work on each 1 s tick.
function setHtml(el, html) {
  if (el && el.__lastHtml !== html) {
    el.innerHTML = html;
    el.__lastHtml = html;
  }
}

function renderSideFoot() {
  const app = S.snap?.app;
  const elevated = S.snap?.app?.elevated;
  const theme = THEMES.find((t) => t.id === S.theme) || THEMES[0];
  setHtml(document.getElementById('side-foot'), `
    <div class="side-card">
      <div class="row"><span>Mode</span><strong>${elevated ? 'Administrator' : 'Standard user'}</strong></div>
      <div class="row"><span>Theme</span><strong>${esc(theme.name)}</strong></div>
      <div class="row"><span>Engine</span><strong>Rust + Tauri</strong></div>
      <div class="row"><span>VOID</span><strong>v${esc(app?.version || '2.1.0')}</strong></div>
      <div class="tiny" style="margin-top:4px">Local only. No cloud, no uploads.</div>
    </div>`);
}

function renderTopbar() {
  const meta = PAGE_META[S.page];
  const snap = S.snap;
  setHtml(document.getElementById('topbar'), `
    <div class="page-head">
      <div class="kicker">${esc(meta.group)}</div>
      <h1 class="page-title">${esc(meta.title)}</h1>
      <div class="page-sub">${esc(meta.sub)}</div>
    </div>
    <div class="top-right">
      <span class="live-pill"><span class="live-dot"></span>${snap ? 'Live \u00b7 1s' : 'Connecting'}</span>
      <span class="clock">${fmtClock()}</span>
    </div>`);
  const alerts = snap?.alerts || [];
  const flagged = (S.flags?.malware || snap?.flagged || []).length;
  let bar = '';
  for (const a of alerts) bar += `<span class="alert-chip" title="${esc(a.message)}">\u25b2 ${esc(a.label)} ${esc(a.value)}${esc(a.unit)}</span>`;
  if (flagged) bar += `<span class="alert-chip" data-page="advisor" style="cursor:pointer">\u26a0 ${flagged} securit${flagged === 1 ? 'y indicator' : 'y indicators'}</span>`;
  setHtml(document.getElementById('alertbar'), bar);
}

function captureFocus() {
  const page = document.getElementById('page');
  const el = document.activeElement;
  const out = { scroll: page.scrollTop, focusId: null, focusFilter: null, start: null, end: null, values: {} };
  if (el && page.contains(el)) {
    if (el.id) out.focusId = el.id;
    if (el.dataset && el.dataset.filter) out.focusFilter = el.dataset.filter;
    try { out.start = el.selectionStart; out.end = el.selectionEnd; } catch {}
  }
  page.querySelectorAll('input, select, textarea').forEach((c) => {
    const key = c.id || (c.dataset && c.dataset.filter);
    if (!key) return;
    if (c.type === 'checkbox' || c.type === 'radio') out.values[key] = !!c.checked;
    else out.values[key] = c.value;
  });
  return out;
}
function restoreFocus(st) {
  const page = document.getElementById('page');
  S._restoring = true;
  try {
    const prevBehavior = page.style.scrollBehavior;
    page.style.scrollBehavior = 'auto';
    page.scrollTop = st.scroll;
    page.style.scrollBehavior = prevBehavior;
    for (const [key, val] of Object.entries(st.values || {})) {
      const sel = '#' + (window.CSS && CSS.escape ? CSS.escape(key) : key) + ', [data-filter="' + key + '"]';
      const el = page.querySelector(sel);
      if (!el) continue;
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!val;
      else el.value = val;
    }
    let el = null;
    if (st.focusId) el = page.querySelector('#' + (window.CSS && CSS.escape ? CSS.escape(st.focusId) : st.focusId));
    if (!el && st.focusFilter) el = page.querySelector(`[data-filter="${st.focusFilter}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      if (st.start !== null && el.setSelectionRange) { try { el.setSelectionRange(st.start, st.end ?? st.start); } catch {} }
    }
  } finally { S._restoring = false; }
}

function renderPage() {
  const page = document.getElementById('page');
  if (!S.snap) {
    page.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>Reading Windows telemetry\u2026</div></div>`;
    return;
  }
  const st = captureFocus();
  const renderers = {
    overview: renderOverview, processes: renderProcesses, tree: renderTree, network: renderNetwork,
    temps: renderTemps, storage: renderStorage, startup: renderStartup, services: renderServices,
    apps: renderApps, advisor: renderAdvisor, history: renderHistory, alerts: renderAlerts, settings: renderSettings, gpu: renderGpu,
  };
  const html = (renderers[S.page] || renderOverview)();
  const changed = S.lastPage !== S.page;
  page.innerHTML = html;
  bindTilt();
  if (changed) {
    page.classList.remove('enter'); void page.offsetWidth; page.classList.add('enter');
    clearTimeout(S.enterTimer);
    // Drop the entrance class after it plays so later live re-renders do not replay the fade.
    S.enterTimer = setTimeout(() => page.classList.remove('enter'), 1000);
    page.scrollTop = 0;
    S.lastPage = S.page;
  } else restoreFocus(st);
}

function bindTilt() {
  document.querySelectorAll('.card.tilt').forEach((card) => {
    if (card.dataset.tiltBound) return;
    card.dataset.tiltBound = '1';
    card.addEventListener('mousemove', (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      card.style.setProperty('--ry', `${(x * 5).toFixed(2)}deg`);
      card.style.setProperty('--rx', `${(-y * 5).toFixed(2)}deg`);
    });
    card.addEventListener('mouseleave', () => { card.style.setProperty('--ry', '0deg'); card.style.setProperty('--rx', '0deg'); });
  });
}

// ------------------------------------------------------------------ charts

function svgLine(values, w, h, stroke = 'var(--accent)', fill = true) {
  if (!values.length) return '';
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - ((v - min) / span) * (h - 4) - 2]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${line}" stroke="${stroke}"/>${fill ? '' : ''}</svg>`;
}

function chartSvg(samples, series, opts = {}) {
  const w = 880, h = opts.height || 200, padL = 46, padR = 10, padT = 10, padB = 22;
  const innerW = w - padL - padR, innerH = h - padT - padB;
  let maxV = 0;
  for (const s of series) for (const v of s.values) if (Number.isFinite(v)) maxV = Math.max(maxV, v);
  if (opts.unit === '%') maxV = Math.max(100, maxV);
  maxV = maxV || 1;
  const nice = niceMax(maxV);
  const n = samples.length;
  const x = (i) => padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v) => padT + innerH - (clamp(v, 0, nice) / nice) * innerH;
  let svg = `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="history chart">`;
  for (let g = 0; g <= 4; g++) {
    const val = (nice / 4) * g;
    const gy = y(val);
    svg += `<line class="grid-line" x1="${padL}" y1="${gy.toFixed(1)}" x2="${w - padR}" y2="${gy.toFixed(1)}"/>`;
    svg += `<text class="axis-text" x="${padL - 7}" y="${(gy + 3).toFixed(1)}" text-anchor="end">${opts.axis ? opts.axis(val) : Math.round(val)}</text>`;
  }
  if (n > 1) {
    const ticks = Math.min(5, n);
    for (let t = 0; t < ticks; t++) {
      const idx = Math.round((t / (ticks - 1)) * (n - 1));
      const ts = samples[idx].t * 1000;
      const span = samples[n - 1].t - samples[0].t;
      const label = new Date(ts).toLocaleTimeString(undefined, span <= 600 ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
      svg += `<text class="axis-text" x="${x(idx).toFixed(1)}" y="${h - 5}" text-anchor="${t === 0 ? 'start' : t === ticks - 1 ? 'end' : 'middle'}">${label}</text>`;
    }
  }
  for (const s of series) {
    if (!s.values.length) continue;
    let lineD = '';
    let started = false;
    s.values.forEach((v, i) => {
      if (!Number.isFinite(v)) { started = false; return; }
      const cmd = (!started) ? 'M' : 'L';
      lineD += `${lineD ? ' ' : ''}${cmd}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      started = true;
    });
    if (!lineD) continue;
    if (s.area) {
      // area only if continuous; skip area for gappy series to avoid misleading fill
      svg += `<path class="${s.areaClass || 'area-main'}" d="${lineD}" opacity="0.15"/>`;
    }
    svg += `<path class="${s.cls || 'series-main'}" d="${lineD}"/>`;
  }
  if (n > 0) {
    const aggregated = !!opts.aggregated;
    for (let i = 0; i < n; i++) {
      const ts = new Date(samples[i].t * 1000).toLocaleString();
      const vals = series.map((s) => `${s.name || s.cls || 'value'}: ${Number.isFinite(s.values[i]) ? Number(s.values[i]).toFixed(2) : '\u2014'}`).join('  \u00b7  ');
      const title = `${ts}${aggregated ? '  (aggregated bucket)' : ''}\n${vals}`;
      svg += `<rect class="chart-hover" x="${(x(i) - (innerW / Math.max(1, n - 1) / 2 || 6)).toFixed(1)}" y="${padT}" width="${Math.max(4, (innerW / Math.max(1, n - 1))).toFixed(1)}" height="${innerH}" fill="transparent" pointer-events="all"><title>${esc(title)}</title></rect>`;
    }
  }
  if (!n) svg += `<text class="axis-text" x="${w / 2}" y="${h / 2}" text-anchor="middle">No samples yet</text>`;
  svg += '</svg>';
  return svg;
}
function niceMax(v) {
  if (v <= 0) return 1;
  const exp = Math.floor(Math.log10(v));
  const base = Math.pow(10, exp);
  const frac = v / base;
  const step = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  return step * base;
}

// ------------------------------------------------------------------ pages

function renderOverview() {
  const s = S.snap;
  const cpu = s.cpu, mem = s.memory, disk = s.disk, net = s.net, base = s.baseline;
  const gpuMax = Math.max(0, ...s.gpus.map((g) => g.usage || 0));
  const highAlerts = s.alerts || [];
  const flagged = s.flagged || [];
  const bloatApps = (S.flags?.bloat || []).filter((b) => b.kind === 'app').slice(0, 4);
  const topProcs = s.processes.slice(0, 8);
  const tempMain = s.temps.components[0] || null;
  const ssdWarn = (disk.ssdWrites || [])[0] || null;

  let banners = '';
  if (flagged.length) {
    banners += `<div class="notice danger"><span class="ico">\u26a0</span><div><strong>${flagged.length} process${flagged.length === 1 ? '' : 'es'} show security indicators.</strong> VOID flags unusual names, unsigned programs in temporary folders, or sustained CPU use. These are signs to check, not proof of malware. <button class="btn tiny" data-page="advisor" style="margin-left:6px">Open Advisor</button></div></div>`;
  }
  if (ssdWarn) {
    banners += `<div class="notice warn"><span class="ico">\u25c8</span><div><strong>${esc(ssdWarn.name)} is writing ${fmtRate(ssdWarn.writeBps)}.</strong> Heavy writers wear an SSD faster. See <button class="btn tiny" data-page="storage">Storage</button>.</div></div>`;
  }

  return `${banners}
  <div class="card hero tilt">
    <div class="hero-copy">
      <div class="kicker-sm">${esc(s.host)} \u00b7 ${esc(s.os)}</div>
      <h2>Everything is quiet, or something is working too hard.</h2>
      <p>VOID samples this machine every second. Rings show CPU and memory use; the numbers below are measured, never invented.</p>
      <div class="hero-rings">
        <div class="ring-wrap">
          <div class="ring" style="--val:${clamp(cpu.usage, 0, 100)}"><span>${num(cpu.usage, 0)}%</span></div>
          <div><div class="rw-label">Processor</div><div class="rw-sub">${esc(cpu.brand || 'CPU')} \u00b7 ${cpu.cores} threads \u00b7 ${cpu.freqMhz} MHz</div></div>
        </div>
        <div class="ring-wrap">
          <div class="ring" style="--val:${clamp(mem.percent, 0, 100)}; --ring-color: var(--accent2)"><span>${num(mem.percent, 0)}%</span></div>
          <div><div class="rw-label">Memory</div><div class="rw-sub">${fmtBytes(mem.used)} of ${fmtBytes(mem.total)} \u00b7 ${fmtBytes(mem.available)} free</div></div>
        </div>
      </div>
      <div class="stat-foot" style="margin-top:14px">
        <span class="chip soft">Uptime ${fmtUptime(s.uptime)}</span>
        <span class="chip soft">${s.processes.length} processes</span>
        <span class="chip soft">${disk.active === null ? 'Disk busy n/a' : `Disk ${num(disk.active, 0)}%`}</span>
        <span class="chip soft">${s.gpus.length} GPU${s.gpus.length === 1 ? '' : 's'}</span>
      </div>
    </div>
    <div class="scene" aria-hidden="true">
      <span class="orbit"><i></i></span><span class="orbit o2"><i></i></span>
      <span class="cube-shadow"></span>
      <div class="cube"><div class="cube-face cf1">V</div><div class="cube-face cf2">O</div><div class="cube-face cf3">I</div><div class="cube-face cf4">D</div><div class="cube-face cf5">\u25b3</div><div class="cube-face cf6">\u25cb</div></div>
      <span class="scene-note">local \u00b7 private \u00b7 measured</span>
    </div>
  </div>

  <div class="grid cols-4 mt">
    <div class="card stat tilt">
      <div><div class="stat-label">CPU load</div><div class="stat-value">${num(cpu.usage, 1)}<small>%</small></div></div>
      <div class="stat-sub">${cpu.perCore.length ? `${cpu.perCore.length} logical cores \u00b7 ${cpu.physical} physical` : 'No per-core data'}</div>
    </div>
    <div class="card stat tilt">
      <div><div class="stat-label">Memory</div><div class="stat-value">${num(mem.percent, 1)}<small>%</small></div></div>
      <div class="stat-sub">${fmtBytes(mem.used)} used \u00b7 ${fmtBytes(mem.available)} free</div>
    </div>
    <div class="card stat tilt">
      <div><div class="stat-label">Disk activity</div><div class="stat-value">${disk.active === null ? '\u2014' : num(disk.active, 1)}<small>${disk.active === null ? '' : '%'}</small></div></div>
      <div class="stat-sub">Read ${fmtRate(disk.readBps)} \u00b7 Write ${fmtRate(disk.writeBps)}</div>
    </div>
    <div class="card stat tilt">
      <div><div class="stat-label">Network</div><div class="stat-value" style="font-size:26px">${fmtRate(net.rxBps)}<small>in</small></div></div>
      <div class="stat-sub">Out ${fmtRate(net.txBps)} \u00b7 ${num(net.rxPps, 0)}/${num(net.txPps, 0)} pkt/s</div>
    </div>
  </div>

  <div class="grid cols-3 mt">
    <div class="card">
      <div class="card-head"><div><div class="card-title">Windows baseline</div><div class="card-note">What Windows itself uses before you open apps: built-in processes under C:\\Windows plus kernel processes. This is an estimate from live process data.</div></div></div>
      <div class="flex wrap" style="gap:22px">
        <div><div class="stat-label">Idle CPU (Windows only)</div><div class="stat-value" style="font-size:28px">${num(base.systemCpu, 1)}<small>%</small></div></div>
        <div><div class="stat-label">Idle RAM (Windows only)</div><div class="stat-value" style="font-size:28px">${fmtBytes(base.systemMem)}</div></div>
      </div>
      <div class="stat-sub" style="margin-top:8px">Your apps: ${num(base.appCpu, 1)}% CPU \u00b7 ${fmtBytes(base.appMem)} RAM</div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">GPU</div><div class="card-note">Adapter load and memory. Peak load now: ${num(gpuMax, 1)}%.</div></div></div>
      ${s.gpus.length ? s.gpus.map((g) => `
        <div class="meter-row">
          <div class="meter-top"><span class="strong">${esc(g.name)}</span><span class="mono">${g.usage === null || g.usage === undefined ? '\u2014' : `${num(g.usage, 0)}%`}</span></div>
          <div class="bar"><div class="bar-fill" style="width:${clamp(g.usage || 0, 0, 100)}%"></div></div>
          <div class="meter-top"><span class="muted small">${g.memTotal ? `${fmtBytes(g.memUsed)} / ${fmtBytes(g.memTotal)} VRAM` : 'VRAM size not exposed'}</span></div>
        </div>`).join('') : '<div class="empty">No GPU adapters reported by Windows.</div>'}
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Temperatures</div><div class="card-note">From Windows thermal zones when the firmware exposes them.</div></div><button class="btn tiny ghost" data-page="temps">Details</button></div>
      ${tempMain ? `<div class="stat-value" style="font-size:34px">${num(tempMain.tempC, 1)}<small>\u00b0C</small></div><div class="stat-sub">${esc(tempMain.label)}${s.temps.components.length > 1 ? ` \u00b7 +${s.temps.components.length - 1} more sensor${s.temps.components.length > 2 ? 's' : ''}` : ''}</div>` : `<div class="empty" style="padding:16px 4px;text-align:left">No thermal sensor is exposed on this machine. VOID will not show a guessed value.</div>`}
    </div>
  </div>

  <div class="grid cols-2 mt" style="align-items:start">
    <div class="card flush">
      <div class="card-head" style="padding:16px 20px 10px;margin:0"><div><div class="card-title">Busiest processes</div><div class="card-note">Sorted by CPU share. Click a row to inspect it.</div></div><button class="btn tiny ghost" data-page="processes">All processes</button></div>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>Process</th><th class="num">CPU</th><th class="num">Memory</th><th>Verdict</th><th></th></tr></thead>
        <tbody>${topProcs.map((p) => `<tr class="row-click ${p.severity !== 'none' ? 'row-flagged' : ''}" data-pid="${p.pid}">
          <td><div class="cell-main">${esc(p.name)}</div><div class="cell-sub">PID ${p.pid}${p.protected ? ' \u00b7 protected' : ''}</div></td>
          <td class="num mono">${num(p.cpu, 1)}%</td><td class="num mono">${fmtBytes(p.mem)}</td>
          <td>${verdictChip(p.verdict)} ${sevChip(p.severity)}</td>
          <td class="actions"><button class="btn tiny" data-action="inspect" data-pid="${p.pid}">Inspect</button></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>
    <div class="grid" style="gap:14px">
      <div class="card">
        <div class="card-head"><div><div class="card-title">Volumes</div><div class="card-note">${disk.hasSsd ? 'An SSD is present. Storage watch is on.' : 'No SSD detected.'}</div></div><button class="btn tiny ghost" data-page="storage">Storage</button></div>
        ${(disk.volumes || []).slice(0, 4).map((v) => {
          const used = v.total - v.free, pct = v.total ? (used / v.total) * 100 : 0;
          return `<div class="vol-row"><div class="vol-badge">${esc(String(v.mount).replace(':\\', '').replace('\\', '') || 'V')}</div>
            <div class="vol-info"><div class="vol-top"><span class="vol-name">${esc(v.mount)} <span class="chip soft" style="margin-left:4px">${esc(v.kind)}</span></span><span class="mono small">${fmtBytes(used)} / ${fmtBytes(v.total)}</span></div>
            <div class="bar"><div class="bar-fill ${pct > 88 ? 'warn' : ''}" style="width:${pct.toFixed(1)}%"></div></div></div></div>`;
        }).join('') || '<div class="empty">No volumes reported.</div>'}
      </div>
      <div class="card">
        <div class="card-head"><div><div class="card-title">Bloat candidates</div><div class="card-note">Apps that start with Windows, hold memory, or sit unused in your usage history.</div></div><button class="btn tiny ghost" data-page="advisor">Why?</button></div>
        ${bloatApps.length ? bloatApps.map((b) => `<div class="flex between" style="padding:6px 0;border-bottom:1px solid var(--line2)"><div><div class="strong">${esc(b.name)}</div><div class="small muted">${esc(b.reasons[0] || '')}${b.reasons[1] ? ' \u00b7 ' + esc(b.reasons[1]) : ''}</div></div><span class="chip bloat">Bloat</span></div>`).join('') : '<div class="empty" style="padding:14px 0">No obvious bloat right now. Open Advisor to build your usage map.</div>'}
      </div>
    </div>
  </div>`;
}

// ------------------------------------------------------------------ processes

function filteredProcesses() {
  const f = S.f;
  let list = S.snap.processes.slice();
  const q = f.procSearch.trim().toLowerCase();
  if (q) list = list.filter((p) => `${p.name} ${p.pid} ${p.exe || ''} ${p.user || ''}`.toLowerCase().includes(q));
  if (f.procFilter === 'apps') list = list.filter((p) => !p.isSystem);
  if (f.procFilter === 'system') list = list.filter((p) => p.isSystem);
  if (f.procFilter === 'optional') list = list.filter((p) => p.verdict.verdict === 'optional');
  if (f.procFilter === 'flagged') list = list.filter((p) => p.severity !== 'none');
  if (f.procFilter === 'listening') list = list.filter((p) => p.listening);
  const key = f.procSort;
  const val = (p) => key === 'cpu' ? p.cpu : key === 'mem' ? p.mem : key === 'write' ? p.writeBps : key === 'read' ? p.readBps : key === 'pid' ? p.pid : key === 'name' ? p.name.toLowerCase() : p.cpu;
  list.sort((a, b) => {
    const av = val(a), bv = val(b);
    if (key === 'name') return String(av).localeCompare(String(bv));
    return bv > av ? 1 : bv < av ? -1 : 0;
  });
  if (key === 'pid') list.reverse();
  return list;
}

function renderProcesses() {
  const f = S.f;
  const list = filteredProcesses();
  const total = S.snap.processes.length;
  const flaggedCount = S.snap.processes.filter((p) => p.severity !== 'none').length;
  const pageSize = S.procPageSize || 100;
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  if (S.procPage >= totalPages) S.procPage = totalPages - 1;
  if (S.procPage < 0) S.procPage = 0;
  const start = S.procPage * pageSize;
  const visible = list.slice(start, start + pageSize);
  const rows = visible.map((p) => {
    const bloat = bloatFor('process', p.name);
    return `<tr class="row-click ${p.severity !== 'none' ? 'row-flagged' : ''}" data-pid="${p.pid}">
      <td><div class="cell-main">${esc(p.name)} ${p.isForeground ? '<span class="chip soft">In use</span>' : ''}${bloat ? `<span class="chip bloat" title="${esc((bloat.reasons || []).join('; '))}">Bloat candidate</span>` : ''}</div>
        <div class="cell-sub">PID ${p.pid}${p.ppid ? ` \u00b7 parent ${p.ppid}` : ''}${p.exeDenied ? ' \u00b7 path denied by Windows' : p.exe ? ` \u00b7 ${esc(p.exe)}` : ''}</div></td>
      <td class="num mono">${num(p.cpu, 1)}%</td>
      <td class="num mono">${fmtBytes(p.mem)}</td>
      <td class="num mono tiny">${fmtRate(p.readBps)}<br>${fmtRate(p.writeBps)}</td>
      <td>${verdictChip(p.verdict)}${p.severity !== 'none' ? ` ${sevChip(p.severity)}` : ''}${p.listening ? ' <span class="chip soft">Listening</span>' : ''}</td>
      <td class="actions"><button class="btn tiny" data-action="inspect" data-pid="${p.pid}">Inspect</button>
        ${p.protected ? '<span class="chip protected">Protected</span>' : `<button class="btn tiny danger" data-action="end-process" data-pid="${p.pid}" data-tree="0">End</button>${descendantsOf(p.pid).length ? `<button class="btn tiny danger" data-action="end-process" data-pid="${p.pid}" data-tree="1">End tree</button>` : ''}`}</td>
    </tr>`;
  }).join('');

  return `
  <div class="grid cols-4" style="margin-bottom:14px">
    <div class="card stat" style="min-height:96px"><div><div class="stat-label">Processes</div><div class="stat-value" style="font-size:28px">${total}</div></div><div class="stat-sub">${S.snap.processes.filter((p) => !p.isSystem).length} user apps \u00b7 ${S.snap.processes.filter((p) => p.isSystem).length} Windows</div></div>
    <div class="card stat" style="min-height:96px"><div><div class="stat-label">CPU used by apps</div><div class="stat-value" style="font-size:28px">${num(S.snap.baseline.appCpu, 1)}<small>%</small></div></div><div class="stat-sub">Windows baseline ${num(S.snap.baseline.systemCpu, 1)}%</div></div>
    <div class="card stat" style="min-height:96px"><div><div class="stat-label">Memory in apps</div><div class="stat-value" style="font-size:28px">${fmtBytes(S.snap.baseline.appMem)}</div></div><div class="stat-sub">Windows baseline ${fmtBytes(S.snap.baseline.systemMem)}</div></div>
    <div class="card stat" style="min-height:96px"><div><div class="stat-label">Flagged processes</div><div class="stat-value" style="font-size:28px">${flaggedCount}</div></div><div class="stat-sub">Security indicators \u00b7 <button class="btn tiny ghost" data-page="advisor">View</button></div></div>
  </div>
  <div class="card flush">
    <div class="toolbar" style="padding:14px 16px 0;margin-bottom:10px">
      <input class="input search" id="proc-search" data-filter="procSearch" placeholder="Search name, PID, path or user\u2026" value="${esc(f.procSearch)}" autocomplete="off">
      <select class="select" data-filter="procFilter">${[['all', 'All processes'], ['apps', 'User apps only'], ['system', 'Windows only'], ['optional', 'Optional verdict'], ['flagged', 'Security flagged'], ['listening', 'Listening on network']].map(([v, l]) => `<option value="${v}" ${f.procFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" data-filter="procSort">${[['cpu', 'Sort: CPU'], ['mem', 'Sort: Memory'], ['write', 'Sort: Disk write'], ['read', 'Sort: Disk read'], ['name', 'Sort: Name'], ['pid', 'Sort: PID']].map(([v, l]) => `<option value="${v}" ${f.procSort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <span class="muted small" style="margin-left:auto">Total ${total} \u00b7 Filtered ${list.length} \u00b7 Visible ${visible.length}</span>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Process</th><th class="num">CPU</th><th class="num">Memory</th><th class="num">Disk R / W</th><th>Verdict \u00b7 signs</th><th></th></tr></thead>
      <tbody>${rows || '<tr class="empty-row"><td colspan="6">No process matches this search.</td></tr>'}</tbody>
    </table></div>
    <div class="toolbar" style="padding:10px 16px 14px;margin-bottom:0">
      <button class="btn small" data-action="proc-prev" ${S.procPage <= 0 ? 'disabled' : ''}>Previous</button>
      <span class="muted small">Page ${S.procPage + 1} of ${totalPages}</span>
      <button class="btn small" data-action="proc-next" ${S.procPage >= totalPages - 1 ? 'disabled' : ''}>Next</button>
      <span class="muted small" style="margin-left:auto">${visible.length} of ${list.length} filtered shown</span>
    </div>
  </div>`;
}

// ------------------------------------------------------------------ tree

function buildTree() {
  const procs = S.snap.processes;
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const children = new Map();
  for (const p of procs) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p);
  }
  for (const arr of children.values()) arr.sort((a, b) => b.cpu - a.cpu);
  return { byPid, children };
}

function renderTree() {
  const f = S.f;
  const { byPid, children } = buildTree();
  const procs = S.snap.processes;
  const q = f.treeSearch.trim().toLowerCase();
  const match = (p) => !q || `${p.name} ${p.pid} ${p.exe || ''}`.toLowerCase().includes(q);
  // Show roots: processes whose parent is not in the list, plus pid 4/System as root.
  const roots = procs.filter((p) => !byPid.has(p.ppid) || p.pid === p.ppid).sort((a, b) => b.cpu - a.cpu);
  // When searching, also show matching descendants of any node.
  const matchingSubtree = (p) => {
    if (match(p)) return true;
    return (children.get(p.pid) || []).some(matchingSubtree);
  };
  const expandedSearch = q ? new Set(procs.filter((p) => match(p)).flatMap((p) => { const out = []; let cur = byPid.get(p.ppid); let guard = 0; while (cur && guard++ < 40) { out.push(cur.pid); cur = byPid.get(cur.ppid); } return out; })) : new Set();

  const renderNode = (p, depth, trail) => {
    const kids = (children.get(p.pid) || []).filter((k) => !trail.has(k.pid));
    if (q && !matchingSubtree(p)) return '';
    const collapsed = !q && S.collapsed.has(p.pid);
    const nextTrail = new Set(trail); nextTrail.add(p.pid);
    const desc = descendantsOf(p.pid);
    const bloat = bloatFor('process', p.name);
    const row = `<div class="tree-row ${p.severity !== 'none' ? 'flagged' : ''}" data-pid="${p.pid}">
      <button class="tree-toggle" data-action="tree-toggle" data-pid="${p.pid}" aria-label="Toggle children" ${kids.length ? '' : 'style="visibility:hidden"'}>${collapsed ? '\u25b8' : '\u25be'}</button>
      <div style="min-width:0;display:flex;flex-direction:column">
        <span class="tree-name">${esc(p.name)} ${p.isForeground ? '<span class="chip soft">In use</span>' : ''}${bloat ? '<span class="chip bloat">Bloat candidate</span>' : ''}${p.severity !== 'none' ? ` ${sevChip(p.severity)}` : ''}</span>
        <span class="tree-meta">PID ${p.pid} \u00b7 ${num(p.cpu, 1)}% CPU \u00b7 ${fmtBytes(p.mem)} \u00b7 ${esc(p.verdict.label)}${kids.length ? ` \u00b7 ${kids.length} child${kids.length > 1 ? 'ren' : ''}` : ''}${collapsed && kids.length ? ' (collapsed)' : ''}</span>
      </div>
      <div class="tree-actions">
        <button class="btn tiny" data-action="inspect" data-pid="${p.pid}">Inspect</button>
        ${p.protected ? '<span class="chip protected">Protected</span>' : `${desc.length ? `<button class="btn tiny danger" data-action="end-process" data-pid="${p.pid}" data-tree="1">End tree (${desc.length + 1})</button>` : `<button class="btn tiny danger" data-action="end-process" data-pid="${p.pid}" data-tree="0">End</button>`}`}
      </div>
    </div>`;
    if (collapsed) return row;
    return row + (kids.length ? `<div class="tree-branch">${kids.map((k) => renderNode(k, depth + 1, nextTrail)).join('')}</div>` : '');
  };

  let html = roots.map((r) => renderNode(r, 0, new Set())).join('');
  html = html || '<div class="empty">No process matches this search.</div>';

  return `
  <div class="notice info"><strong>No orphans.</strong> \"End tree\" asks Windows to end a process and every child below it. Protected Windows processes are skipped and shown as protected. Hold nothing extra: the tree updates every second.</div>
  <div class="card flush">
    <div class="toolbar" style="padding:14px 16px 8px;margin-bottom:0">
      <input class="input search" id="tree-search" data-filter="treeSearch" placeholder="Filter by name, PID or path\u2026" value="${esc(f.treeSearch)}" autocomplete="off">
      <button class="btn small ghost" data-action="tree-expand">Expand all</button>
      <button class="btn small ghost" data-action="tree-collapse">Collapse branches</button>
      <span class="muted small" style="margin-left:auto">${S.snap.processes.length} processes \u00b7 ${roots.length} roots</span>
    </div>
    <div class="tree-scroll">${html}</div>
  </div>`;
}

// ------------------------------------------------------------------ network

function selectedAdapter() {
  const adapters = S.snap?.net?.adapters || [];
  if (!adapters.length) return null;
  return adapters.find((a) => a.name === S.selectedAdapter) || adapters.find((a) => !a.virtual && !a.vpn) || adapters[0];
}

function renderNetwork() {
  const net = S.snap.net;
  const adapters = net.adapters || [];
  const sel = selectedAdapter();
  const buf = S.netBuf.slice(-90);
  const rxVals = buf.map((b) => b.rx), txVals = buf.map((b) => b.tx);
  const conns = S.connections || [];
  const cf = S.f;
  let filtered = conns;
  const cq = cf.connSearch.trim().toLowerCase();
  if (cq) filtered = filtered.filter((c) => `${c.processName} ${c.pid} ${c.remoteAddress} ${c.remotePort} ${c.localPort} ${c.remoteMac} ${c.protocol}`.toLowerCase().includes(cq));
  if (cf.connProto === 'tcp') filtered = filtered.filter((c) => c.protocol.startsWith('TCP'));
  if (cf.connProto === 'udp') filtered = filtered.filter((c) => c.protocol.startsWith('UDP'));
  if (cf.connProto === 'listen') filtered = filtered.filter((c) => c.state === 'LISTEN');
  if (cf.connState === 'active') filtered = filtered.filter((c) => c.state !== 'LISTEN' && c.state !== 'TIME_WAIT' || c.protocol.startsWith('UDP') && c.remoteAddress !== '*');
  if (cf.connState === 'listen') filtered = filtered.filter((c) => c.state === 'LISTEN');
  if (cf.connState === 'all') { /* keep */ }

  // Aggregate destinations.
  const dest = new Map();
  for (const c of conns) {
    if (!c.remoteAddress || c.remoteAddress === '*' || c.remoteAddress === '0.0.0.0' || c.remoteAddress === '::') continue;
    const key = c.remoteAddress;
    const e = dest.get(key) || { ip: key, mac: c.remoteMac || '', procs: new Set(), ports: new Set(), count: 0 };
    e.count++; e.procs.add(c.processName); if (c.remoteMac) e.mac = c.remoteMac; if (c.remotePort) e.ports.add(c.remotePort);
    dest.set(key, e);
  }
  const topDest = [...dest.values()].sort((a, b) => b.count - a.count).slice(0, 8);

  const rows = filtered.slice(0, 160).map((c) => `<tr class="${c.state === 'LISTEN' ? '' : 'row-click'}" ${c.state === 'LISTEN' ? '' : `data-action="inspect" data-pid="${c.pid}" style="cursor:pointer"`}>
    <td><div class="cell-main">${esc(c.processName)}</div><div class="cell-sub">PID ${c.pid}</div></td>
    <td><span class="chip soft">${esc(c.protocol)}</span></td>
    <td class="mono small">${esc(c.localAddress)}:${c.localPort}</td>
    <td class="mono small">${c.remoteAddress === '*' ? '<span class="muted">\u2014</span>' : `${esc(c.remoteAddress)}${c.remotePort ? ':' + c.remotePort : ''}`}</td>
    <td class="mono small">${c.remoteMac ? esc(c.remoteMac) : '<span class="muted">\u2014</span>'}</td>
    <td><span class="chip ${c.state === 'ESTABLISHED' ? 'running' : c.state === 'LISTEN' ? 'protected' : 'soft'}">${esc(c.state)}</span></td>
  </tr>`).join('');

  return `
  <div class="adapter-strip">
    ${adapters.map((a) => `<button type="button" class="adapter-chip ${sel && a.name === sel.name ? 'active' : ''}" data-action="select-adapter" data-name="${esc(a.name)}">
      <span class="a-name">${esc(a.name)} ${a.vpn ? '<span class="chip vpn">VPN</span>' : ''}${a.virtual && !a.vpn ? '<span class="chip soft">Virtual</span>' : ''}</span>
      <span class="a-ip">${a.ips.length ? esc(a.ips[0]) : 'No address'}${a.mac ? ` \u00b7 ${esc(a.mac)}` : ''}</span>
      <span class="a-ip">\u2193 ${fmtRate(a.rxBps)} \u00b7 \u2191 ${fmtRate(a.txBps)}</span>
    </button>`).join('') || '<div class="empty">No network adapters reported.</div>'}
  </div>

  <div class="net-hero">
    <div class="card">
      <div class="card-head"><div><div class="card-title">${sel ? esc(sel.name) : 'Network'}</div><div class="card-note">${sel ? `${sel.ips.length ? esc(sel.ips.join(', ')) : 'No IP address'} \u00b7 ${sel.up ? 'Link up' : 'No link'}` : 'No adapter selected'}</div></div>${sel ? `<span class="chip ${sel.vpn ? 'vpn' : sel.virtual ? 'soft' : 'running'}">${sel.vpn ? 'VPN tunnel' : sel.virtual ? 'Virtual adapter' : 'Physical'}</span>` : ''}</div>
      ${sel ? `
      <div class="flow">
        <div class="flow-side down"><div class="f-label">\u2193 Received</div><div class="f-value">${fmtRate(sel.rxBps)}</div><div class="f-sub">${num(sel.rxPps, 1)} packets/s \u00b7 ${fmtBytes(sel.rxTotal)} total</div></div>
        <div class="flow-mid">NET</div>
        <div class="flow-side up"><div class="f-label">\u2191 Sent</div><div class="f-value">${fmtRate(sel.txBps)}</div><div class="f-sub">${num(sel.txPps, 1)} packets/s \u00b7 ${fmtBytes(sel.txTotal)} total</div></div>
      </div>
      <dl class="kv" style="margin-top:14px">
        <dt>MAC address</dt><dd class="mono">${sel.mac ? esc(sel.mac) : 'Not exposed (virtual or tunnel adapter)'}</dd>
        <dt>IP addresses</dt><dd class="mono">${sel.ips.length ? esc(sel.ips.join(', ')) : 'No address assigned'}</dd>
        <dt>Link speed</dt><dd class="mono">${sel.linkRx ? `${num(sel.linkRx / 1e6, 0)} Mb/s down \u00b7 ${num(sel.linkTx / 1e6, 0)} Mb/s up` : 'Not reported'}</dd>
        <dt>MTU</dt><dd class="mono">${sel.mtu || '\u2014'}</dd>
        <dt>Traffic totals</dt><dd class="mono">${fmtBytes(sel.rxTotal)} down \u00b7 ${fmtBytes(sel.txTotal)} up \u00b7 ${(sel.rxPackets + sel.txPackets).toLocaleString()} packets</dd>
      </dl>` : ''}
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Live throughput</div><div class="card-note">All physical adapters, last ${buf.length} seconds.</div></div>
        <div class="flex"><span class="chip soft">\u2193 ${fmtRate(net.rxBps)}</span><span class="chip soft">\u2191 ${fmtRate(net.txBps)}</span></div></div>
      ${buf.length > 1 ? chartSvg(buf.map((b, i) => ({ t: Math.floor(Date.now() / 1000) - (buf.length - 1 - i) })), [
        { values: rxVals, cls: 'series-main', area: true, areaClass: 'area-main' },
        { values: txVals, cls: 'series-second', area: true, areaClass: 'area-second' },
      ], { height: 180, axis: (v) => fmtBytes(v, 0) }) : '<div class="empty">Collecting samples\u2026</div>'}
      <div class="legend"><span><i class="swatch-dot"></i>Received</span><span><i class="swatch-dot b"></i>Sent</span><span class="muted">Scale: ${fmtRate(Math.max(1, ...rxVals, ...txVals))}</span></div>
    </div>
  </div>

  <div class="grid cols-2 mt" style="align-items:start">
    <div class="card">
      <div class="card-head"><div><div class="card-title">VPN profiles &amp; tunnels</div><div class="card-note">Windows dial-up/RAS VPN profiles connect with <code>rasdial</code>. Third-party VPN adapters are shown so you can see them, but their own app controls the connection.</div></div><button class="btn tiny ghost" data-action="refresh-vpns">Refresh</button></div>
      ${(S.vpns || []).map((name) => `<div class="vpn-row"><span class="vpn-name"><span class="chip vpn">VPN</span>${esc(name)}</span>
        <span class="flex"><button class="btn small primary" data-action="vpn-connect" data-name="${esc(name)}" ${S.vpnBusy ? 'disabled' : ''}>Connect</button><button class="btn small" data-action="vpn-disconnect" data-name="${esc(name)}" ${S.vpnBusy ? 'disabled' : ''}>Disconnect</button></span></div>`).join('') || '<div class="empty" style="padding:14px 0;text-align:left">No Windows VPN profiles are set up. Add one in Windows Settings &gt; Network &amp; internet &gt; VPN, then refresh.</div>'}
      ${adapters.filter((a) => a.vpn || /wintun|wireguard|openvpn|tailscale|zerotier/i.test(a.name)).map((a) => `<div class="vpn-row"><span class="vpn-name"><span class="chip soft">Tunnel</span>${esc(a.name)}</span>
        <span class="small muted">${a.up ? `Up \u00b7 ${fmtRate(a.rxBps)} in / ${fmtRate(a.txBps)} out` : 'Down'}</span></div>`).join('')}
      ${S.vpnBusy ? `<div class="small muted" style="margin-top:8px"><span class="spinner"></span>Working on ${esc(S.vpnBusy)}\u2026</div>` : ''}
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Where data goes</div><div class="card-note">Remote IP addresses with active connections, the next-hop MAC address from the ARP cache, and the apps talking to them.</div></div></div>
      ${topDest.length ? topDest.map((d) => `<div style="padding:8px 0;border-bottom:1px solid var(--line2)">
        <div class="flex between"><span class="mono strong">${esc(d.ip)}</span><span class="small muted">${d.count} endpoint${d.count === 1 ? '' : 's'}${d.mac ? ` \u00b7 ${esc(d.mac)}` : ''}</span></div>
        <div class="small muted" style="margin-top:3px">${esc([...d.procs].slice(0, 4).join(', '))}${d.ports.size ? ` \u00b7 port ${[...d.ports].slice(0, 4).join(', ')}` : ''}</div>
      </div>`).join('') : '<div class="empty" style="padding:14px 0">No remote endpoints right now, or connections have not loaded yet.</div>'}
    </div>
  </div>

  <div class="card flush mt">
    <div class="card-head" style="padding:16px 20px 6px;margin:0"><div><div class="card-title">Connections</div><div class="card-note">Live TCP/UDP endpoints with owning process and next-hop MAC. Windows does not report packet counts per process, so VOID shows endpoints and totals instead of invented numbers. Refreshes every 3 seconds.</div></div><button class="btn tiny ghost" data-action="refresh-conn">Refresh</button></div>
    <div class="toolbar" style="padding:10px 16px 0;margin-bottom:10px">
      <input class="input search" id="conn-search" data-filter="connSearch" placeholder="Search process, IP, port or MAC\u2026" value="${esc(cf.connSearch)}" autocomplete="off">
      <select class="select" data-filter="connProto">${[['all', 'TCP + UDP'], ['tcp', 'TCP'], ['udp', 'UDP'], ['listen', 'Listening only']].map(([v, l]) => `<option value="${v}" ${cf.connProto === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" data-filter="connState">${[['active', 'Active traffic'], ['listen', 'Listening'], ['all', 'Everything']].map(([v, l]) => `<option value="${v}" ${cf.connState === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <span class="muted small" style="margin-left:auto">${filtered.length} of ${conns.length} endpoints</span>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Process</th><th>Protocol</th><th>Local</th><th>Remote</th><th>Next-hop MAC</th><th>State</th></tr></thead>
      <tbody>${rows || `<tr class="empty-row"><td colspan="6">${S.connAt ? 'No endpoint matches these filters.' : 'Loading connections\u2026'}</td></tr>`}</tbody>
    </table></div>
  </div>`;
}

// ------------------------------------------------------------------ temps

function renderTemps() {
  const t = S.snap.temps;
  const hist = S.history.samples || [];
  const tempSeries = hist.length ? hist : [];
  const hasTemp = tempSeries.some((s) => s.temp !== null && s.temp !== undefined);
  const thermalHistory = hasTemp && S.historyRange >= 0 ? chartSvg(tempSeries, [{ values: tempSeries.map((s) => s.temp || 20), cls: 'series-main', area: true }], { height: 190, unit: '°', axis: (v) => `${Math.round(v)}°C` }) : '';
  const cards = t.components.map((c) => {
    const heat = clamp((c.tempC - 30) / 60, 0, 1);
    const max = c.critical || c.max || 100;
    return `<div class="temp-card" style="--heat:${heat.toFixed(2)}">
      <div class="temp-name">${esc(c.label)}</div>
      <div class="temp-value">${num(c.tempC, 1)}<small>\u00b0C</small></div>
      <div class="temp-bar"><div class="thermo"><span style="width:${clamp((c.tempC / 100) * 100, 0, 100)}%"></span></div>
      <div class="flex between" style="margin-top:6px"><span class="tiny muted">0\u00b0C</span><span class="tiny muted">${c.critical ? `Critical ${num(c.critical, 0)}\u00b0C` : c.max ? `Max ${num(c.max, 0)}\u00b0C` : `Reference ${num(max, 0)}\u00b0C`}</span></div></div>
    </div>`;
  }).join('');

  return `
  <div class="notice ${t.available ? '' : 'warn'}"><span class="ico">\u25c8</span><div><strong>${t.available ? 'Thermal zones are reporting live.' : 'No thermal sensor is available through Windows.'}</strong> ${esc(t.note)}</div></div>
  ${t.available ? `<div class="temp-grid">${cards}</div>` : `
  <div class="temp-grid">
    ${[['CPU package', 'Requires firmware ACPI thermal zone or a vendor driver.'], ['GPU core', 'NVIDIA, AMD and Intel do not publish GPU temperature through a standard Windows API.'], ['SSD / NVMe', 'Needs a storage driver or SMART pass; Windows keeps this behind administrator access.']].map(([n, why]) => `<div class="temp-card" style="--heat:0"><div class="temp-name">${n}</div><div class="temp-value" style="font-size:26px;color:var(--muted)">Unavailable</div><div class="small muted">${why}</div></div>`).join('')}
  </div>`}
  <div class="card mt">
    <div class="card-head"><div><div class="card-title">Temperature history</div><div class="card-note">Recorded with the history samples. ${hasTemp ? 'Peak in range: ' + num(Math.max(...tempSeries.map((s) => s.temp || 0)), 1) + '\u00b0C.' : 'Temperature is recorded only when a sensor reports a real value.'}</div></div></div>
    ${thermalHistory || '<div class="empty">No temperature samples recorded in this range.</div>'}
  </div>
  <div class="two-col mt">
    <div class="card"><div class="card-head"><div><div class="card-title">GPU sensors</div><div class="card-note">Windows exposes GPU load and VRAM here. GPU temperature stays unavailable unless the vendor driver reports it, and VOID does not guess.</div></div></div>
      ${S.snap.gpus.map((g) => `<div class="meter-row"><div class="meter-top"><span class="strong">${esc(g.name)}</span><span class="mono">${g.usage === null || g.usage === undefined ? '\u2014' : `${num(g.usage, 0)}% load`}</span></div><div class="bar"><div class="bar-fill" style="width:${clamp(g.usage || 0, 0, 100)}%"></div></div><div class="meter-top"><span class="muted small">Temperature: unavailable</span></div></div>`).join('') || '<div class="empty">No GPU reported.</div>'}
    </div>
    <div class="card"><div class="card-head"><div><div class="card-title">What VOID can measure</div><div class="card-note">Sensor access depends on firmware and drivers. Here is the honest list.</div></div></div>
      <dl class="kv">
        <dt>CPU / board</dt><dd>Windows thermal zones (ACPI). Shown when present.</dd>
        <dt>GPU</dt><dd>Load and VRAM via Windows performance counters. Temperature is not exposed by a standard Windows API.</dd>
        <dt>SSD</dt><dd>Wear-relevant write traffic per process is measured on the Storage page. Drive temperature is not available here.</dd>
        <dt>Sampling</dt><dd>Every second, in the same loop as CPU, memory, disk and network.</dd>
      </dl>
    </div>
  </div>`;
}

// ------------------------------------------------------------------ storage

function renderStorage() {
  const disk = S.snap.disk;
  const volumes = disk.volumes || [];
  const watch = disk.ssdWrites || [];
  const writers = S.snap.processes.slice().sort((a, b) => b.writeBps - a.writeBps).slice(0, 10);
  return `
  ${disk.hasSsd && watch.length ? `<div class="notice warn"><span class="ico">\u26a0</span><div><strong>Heavy SSD writer detected.</strong> ${watch.length} process${watch.length === 1 ? '' : 'es'} cross the write-watch line. This is a wear risk, not a fault. Choose whether to keep them.</div></div>` : ''}
  <div class="grid cols-2" style="align-items:start">
    <div class="card">
      <div class="card-head"><div><div class="card-title">Volumes</div><div class="card-note">Capacity is read live. Drive type comes from Windows; \"Unknown\" means Windows did not tell VOID the media type.</div></div></div>
      ${volumes.map((v) => {
        const used = v.total - v.free, pct = v.total ? (used / v.total) * 100 : 0;
        return `<div style="padding:12px 0;border-bottom:1px solid var(--line2)">
          <div class="flex between" style="margin-bottom:6px"><span class="strong">${esc(v.mount)} ${v.kind === 'SSD' ? '<span class="chip running">SSD</span>' : v.kind === 'HDD' ? '<span class="chip soft">HDD</span>' : '<span class="chip unknown">Unknown media</span>'} ${v.removable ? '<span class="chip soft">Removable</span>' : ''}</span><span class="mono small">${fmtBytes(used)} / ${fmtBytes(v.total)}</span></div>
          <div class="bar"><div class="bar-fill ${pct > 88 ? 'warn' : ''}" style="width:${pct.toFixed(1)}%"></div></div>
          <div class="flex between" style="margin-top:5px"><span class="small muted">${esc(v.fs || 'File system unknown')}</span><span class="small muted">${num(pct, 1)}% used \u00b7 ${fmtBytes(v.free)} free</span></div>
        </div>`;
      }).join('') || '<div class="empty">No volumes reported.</div>'}
      <div class="notice" style="margin:14px 0 0"><span class="ico">\u25c8</span><div><strong>Disk activity now:</strong> ${disk.active === null ? 'busy time not exposed' : num(disk.active, 1) + '% busy'} \u00b7 reading ${fmtRate(disk.readBps)} \u00b7 writing ${fmtRate(disk.writeBps)}</div></div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">SSD write watch</div><div class="card-note">VOID warns about non-system processes that write more than 1 MB/s, or more than 512 MB during this session. Session bytes reset when VOID closes.</div></div></div>
      ${watch.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Process</th><th>Warning</th><th class="num">Write rate</th><th class="num">This session</th><th></th></tr></thead><tbody>
        ${watch.map((w) => `<tr><td><div class="cell-main">${esc(w.name)}</div></td>
          <td><span class="chip ${w.level === 'high' ? 'malware' : 'backup'}">${w.level === 'high' ? '\u26a0 High write' : '\u26a0 Watch'}</span></td>
          <td class="num mono">${fmtRate(w.writeBps)}</td><td class="num mono">${fmtBytes(w.sessionBytes)}</td>
          <td class="actions">${procByName(w.name).slice(0, 1).map((p) => `<button class="btn tiny" data-action="inspect" data-pid="${p.pid}">Inspect</button>`).join('')}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty" style="padding:20px 0">${disk.hasSsd ? 'No process is writing heavily right now.' : 'No SSD was detected, so write-watch warnings are off.'}</div>`}
      <div class="notice" style="margin:14px 0 0"><span class="ico">\u2139</span><div>Flags are shown, never acted on. VOID will not end or remove a writer for you without a confirmation click.</div></div>
    </div>
  </div>
  <div class="card flush mt">
    <div class="card-head" style="padding:16px 20px 10px;margin:0"><div><div class="card-title">Top disk writers now</div><div class="card-note">Every process with current write or read activity, sorted by write rate. System processes are included for context but never flagged as bloat.</div></div></div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Process</th><th>Type</th><th class="num">Read</th><th class="num">Write</th><th class="num">Written this session</th><th>Verdict</th></tr></thead>
      <tbody>${writers.filter((p) => p.writeBps > 0 || p.readBps > 0).map((p) => `<tr class="row-click" data-pid="${p.pid}">
        <td><div class="cell-main">${esc(p.name)}</div><div class="cell-sub">PID ${p.pid}</div></td>
        <td>${p.isSystem ? '<span class="chip soft">Windows</span>' : '<span class="chip optional">App</span>'}</td>
        <td class="num mono">${fmtRate(p.readBps)}</td><td class="num mono">${fmtRate(p.writeBps)}</td>
        <td class="num mono">${fmtBytes(p.sessionWrites)}</td><td>${verdictChip(p.verdict)}</td></tr>`).join('') || '<tr class="empty-row"><td colspan="6">No process is reading or writing to disk right now.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

// ------------------------------------------------------------------ startup

function renderStartup() {
  const data = S.startup;
  const f = S.f;
  if (!data?.entries) return `<div class="card"><div class="empty"><span class="spinner"></span>Reading startup entries\u2026</div></div>`;
  const q = f.startupSearch.trim().toLowerCase();
  const all = data.entries;
  const list = q ? all.filter((e) => `${e.name} ${e.command} ${e.locationLabel}`.toLowerCase().includes(q)) : all;
  const enabled = all.filter((e) => e.enabled).length, backup = all.filter((e) => !e.enabled).length, prot = all.filter((e) => e.protected).length;
  const rows = list.map((e) => {
    const busy = S.startupBusy === e.id;
    const admin = e.requiresAdmin && !data.elevated;
    let act;
    if (busy) act = '<button class="btn small" disabled><span class="spinner small"></span>Working\u2026</button>';
    else if (e.protected) act = '<span class="chip protected">Protected</span>';
    else if (e.enabled) act = `<button class="btn small danger" data-action="startup-toggle" data-id="${esc(e.id)}">Disable</button>${admin ? '<div class="tiny muted" style="margin-top:3px">asks for admin</div>' : ''}`;
    else act = `<button class="btn small primary" data-action="startup-toggle" data-id="${esc(e.id)}">Restore</button>${admin ? '<div class="tiny muted" style="margin-top:3px">asks for admin</div>' : ''}`;
    const bloat = bloatFor('app', e.name);
    return `<tr class="${e.enabled ? '' : 'row-muted'}">
      <td><span class="chip ${e.enabled ? 'running' : 'backup'}">${e.enabled ? 'Enabled' : 'Backed up'}</span></td>
      <td><div class="cell-main">${esc(e.name)} ${bloat ? '<span class="chip bloat">Bloat candidate</span>' : ''}</div><div class="cell-sub">${esc(e.locationLabel)} \u00b7 ${esc(e.registryPath)}</div></td>
      <td>${verdictChip(e.verdict)}<div class="cell-sub">${esc(e.verdict.advice)}</div></td>
      <td>${sigChip(e.signature)}</td>
      <td><code class="cmd-inline">${esc(e.command)}</code></td>
      <td class="actions">${act}</td>
    </tr>`;
  }).join('');
  return `
  <div class="notice info"><span class="ico">\u21c4</span><div><strong>Reversible by design.</strong> Disabling copies the value into <code>HKCU\\Software\\VOID\\StartupBackup</code> and then removes it from its Run/RunOnce location. Restore puts the exact value back and verifies both sides. Machine entries (HKLM) ask Windows for administrator approval. Security entries are never touched. Startup folders and scheduled tasks are not listed.</div></div>
  <div class="grid cols-4" style="margin-bottom:14px">
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Enabled at boot</div><div class="stat-value" style="font-size:28px">${enabled}</div></div><div class="stat-sub">of ${all.length} registry entries</div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Backed up by VOID</div><div class="stat-value" style="font-size:28px">${backup}</div></div><div class="stat-sub">restore any time</div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Protected</div><div class="stat-value" style="font-size:28px">${prot}</div></div><div class="stat-sub">Windows security entries</div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Bloat candidates</div><div class="stat-value" style="font-size:28px">${(S.flags?.bloat || []).filter((b) => b.startup).length}</div></div><div class="stat-sub">start with Windows, rarely used</div></div>
  </div>
  <div class="card flush">
    <div class="toolbar" style="padding:14px 16px 10px;margin-bottom:0">
      <input class="input search" id="startup-search" data-filter="startupSearch" placeholder="Search startup entries\u2026" value="${esc(f.startupSearch)}" autocomplete="off">
      <span class="muted small" style="margin-left:auto">${list.length} shown</span>
      <button class="btn small ghost" data-action="refresh-startup">Refresh</button>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>State</th><th>Entry</th><th>Verdict</th><th>Signature</th><th>Command</th><th></th></tr></thead>
      <tbody>${rows || '<tr class="empty-row"><td colspan="6">No startup entry matches this search.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

// ------------------------------------------------------------------ services

function renderServices() {
  const data = S.services;
  const f = S.f;
  if (!data?.services) return `<div class="card"><div class="empty"><span class="spinner"></span>Reading Windows services\u2026</div></div>`;
  const all = data.services;
  const q = f.svcSearch.trim().toLowerCase();
  let list = all;
  if (q) list = list.filter((s) => `${s.name} ${s.displayName} ${s.binaryPath} ${s.account}`.toLowerCase().includes(q));
  if (f.svcFilter === 'running') list = list.filter((s) => s.state === 'Running');
  if (f.svcFilter === 'stopped') list = list.filter((s) => s.state === 'Stopped');
  if (f.svcFilter === 'optional') list = list.filter((s) => s.verdict.verdict === 'optional');
  if (f.svcFilter === 'flagged') list = list.filter((s) => s.verdict.verdict === 'optional' || s.verdict.verdict === 'unknown');
  const rows = list.slice(0, 400).map((s) => {
    const busy = S.serviceBusy === s.name;
    let act;
    if (s.protected) act = '<span class="chip protected">Protected</span>';
    else if (s.state !== 'Running') act = '<span class="muted small">\u2014</span>';
    else if (busy) act = '<button class="btn small" disabled><span class="spinner small"></span>Working\u2026</button>';
    else act = `<button class="btn small danger" data-action="service-stop" data-name="${esc(s.name)}">Stop</button>`;
    return `<tr>
      <td><div class="cell-main">${esc(s.displayName)}</div><div class="cell-sub mono">${esc(s.name)}${s.pid ? ` \u00b7 PID ${s.pid}` : ''}</div></td>
      <td>${stateChip(s.state)}<div class="cell-sub">${esc(s.startType)} start</div></td>
      <td>${verdictChip(s.verdict)}<div class="cell-sub">${esc(s.verdict.reason)}</div></td>
      <td><code class="cmd-inline">${esc(s.binaryPath || 'Path not readable')}</code><div class="cell-sub">${esc(s.account || '')}</div></td>
      <td class="actions">${act}</td>
    </tr>`;
  }).join('');
  return `
  <div class="notice warn"><span class="ico">\u26a0</span><div><strong>Stopping a service changes how Windows and apps behave.</strong> Only trusted, non-core services can be stopped here. Core Windows, audio, network, update and security services are protected and cannot be stopped. Some services restart by themselves. Stopping a service can ask for administrator approval.</div></div>
  <div class="grid cols-4" style="margin-bottom:14px">
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Services</div><div class="stat-value" style="font-size:28px">${all.length}</div></div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Running</div><div class="stat-value" style="font-size:28px">${all.filter((s) => s.state === 'Running').length}</div></div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Protected</div><div class="stat-value" style="font-size:28px">${all.filter((s) => s.protected).length}</div></div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Optional / unknown</div><div class="stat-value" style="font-size:28px">${all.filter((s) => s.verdict.verdict === 'optional' || s.verdict.verdict === 'unknown').length}</div></div></div>
  </div>
  <div class="card flush">
    <div class="toolbar" style="padding:14px 16px 10px;margin-bottom:0">
      <input class="input search" id="svc-search" data-filter="svcSearch" placeholder="Search services, binary path or account\u2026" value="${esc(f.svcSearch)}" autocomplete="off">
      <div class="tabs">${[['all', 'All'], ['running', 'Running'], ['stopped', 'Stopped'], ['optional', 'Optional'], ['flagged', 'Not Windows']].map(([v, l]) => `<button class="tab ${f.svcFilter === v ? 'active' : ''}" data-action="set-filter" data-key="svcFilter" data-value="${v}">${l}</button>`).join('')}</div>
      <span class="muted small" style="margin-left:auto">${list.length} shown</span>
      <button class="btn small ghost" data-action="refresh-services">Refresh</button>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Service</th><th>State</th><th>Verdict</th><th>Binary</th><th></th></tr></thead>
      <tbody>${rows || '<tr class="empty-row"><td colspan="5">No service matches these filters.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

// ------------------------------------------------------------------ apps

function renderApps() {
  const data = S.apps;
  const f = S.f;
  if (!data?.apps) return `<div class="card"><div class="empty"><span class="spinner"></span>Reading installed applications\u2026</div></div>`;
  const all = data.apps;
  const q = f.appSearch.trim().toLowerCase();
  const bloatNames = new Set((S.flags?.bloat || []).filter((b) => b.kind === 'app').map((b) => b.name.toLowerCase()));
  let list = all;
  if (q) list = list.filter((a) => `${a.name} ${a.publisher} ${a.version} ${a.registryKey}`.toLowerCase().includes(q));
  if (f.appFilter === 'optional') list = list.filter((a) => a.verdict.verdict === 'optional');
  if (f.appFilter === 'unknown') list = list.filter((a) => a.verdict.verdict === 'unknown');
  if (f.appFilter === 'system') list = list.filter((a) => a.verdict.verdict === 'essential' || a.verdict.verdict === 'system' || a.systemComponent);
  if (f.appFilter === 'bloat') list = list.filter((a) => bloatNames.has(a.name.toLowerCase()));
  if (f.appFilter === 'user') list = list.filter((a) => !a.systemComponent);
  const rows = list.slice(0, 400).map((a) => {
    const bloat = bloatFor('app', a.name);
    const busy = S.appBusy === a.id;
    let act;
    if (!a.uninstall && !a.quietUninstall) act = '<span class="chip unknown">No uninstall command</span>';
    else if (busy) act = '<button class="btn small" disabled><span class="spinner small"></span>Working\u2026</button>';
    else act = `<button class="btn small danger" data-action="app-uninstall" data-id="${esc(a.id)}">Uninstall</button>`;
    return `<tr>
      <td><div class="cell-main">${esc(a.name)} ${bloat ? `<span class="chip bloat" title="${esc((bloat.reasons || []).join('; '))}">Bloat candidate</span>` : ''}</div><div class="cell-sub">${esc(a.publisher || 'Publisher not listed')}${a.installDate ? ` \u00b7 installed ${esc(a.installDate)}` : ''}</div></td>
      <td class="mono small">${esc(a.version || '\u2014')}</td>
      <td class="num mono">${a.sizeBytes ? fmtBytes(a.sizeBytes) : '\u2014'}</td>
      <td>${verdictChip(a.verdict)}<div class="cell-sub">${esc(a.verdict.reason)}</div></td>
      <td class="actions">${act}</td>
    </tr>`;
  }).join('');
  return `
  <div class="notice info"><span class="ico">\u25a3</span><div><strong>Uninstall runs the program\u2019s own uninstaller.</strong> You will see its prompts. System runtimes and drivers are marked System; read the reason before removing one. Bloat candidates are flagged from your usage history and startup state, never removed automatically. Some uninstallers ask for administrator approval.</div></div>
  <div class="cards" style="display:none"></div>
  <div class="grid cols-4" style="margin-bottom:14px">
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Installed apps</div><div class="stat-value" style="font-size:28px">${all.length}</div></div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Optional</div><div class="stat-value" style="font-size:28px">${all.filter((a) => a.verdict.verdict === 'optional').length}</div></div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">Bloat candidates</div><div class="stat-value" style="font-size:28px">${bloatNames.size}</div></div><div class="stat-sub"><button class="btn tiny ghost" data-action="set-filter" data-key="appFilter" data-value="bloat">Show only these</button></div></div>
    <div class="card stat" style="min-height:92px"><div><div class="stat-label">With uninstaller</div><div class="stat-value" style="font-size:28px">${all.filter((a) => a.uninstall || a.quietUninstall).length}</div></div></div>
  </div>
  <div class="card flush">
    <div class="toolbar" style="padding:14px 16px 10px;margin-bottom:0">
      <input class="input search" id="app-search" data-filter="appSearch" placeholder="Search apps or publishers\u2026" value="${esc(f.appSearch)}" autocomplete="off">
      <div class="tabs">${[['all', 'All'], ['user', 'Not system'], ['optional', 'Optional'], ['bloat', 'Bloat candidates'], ['system', 'System / runtimes'], ['unknown', 'Unknown']].map(([v, l]) => `<button class="tab ${f.appFilter === v ? 'active' : ''}" data-action="set-filter" data-key="appFilter" data-value="${v}">${l}</button>`).join('')}</div>
      <span class="muted small" style="margin-left:auto">${list.length} shown</span>
      <button class="btn small ghost" data-action="refresh-apps">Refresh</button>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Application</th><th>Version</th><th class="num">Size</th><th>Verdict</th><th></th></tr></thead>
      <tbody>${rows || '<tr class="empty-row"><td colspan="5">No app matches these filters.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

// ------------------------------------------------------------------ advisor

function renderAdvisor() {
  const f = S.f;
  const flags = S.flags;
  const snap = S.snap;
  const bloat = flags?.bloat || [];
  const malware = flags?.malware || [];
  const usage = S.usage?.apps || [];
  const tab = f.advisorTab;

  let body = '';
  if (!flags) {
    body = `<div class="card"><div class="empty"><span class="spinner"></span>Building the usage map and checking your apps\u2026</div></div>`;
  } else if (tab === 'bloat') {
    const appCands = bloat.filter((b) => b.kind === 'app');
    const procCands = bloat.filter((b) => b.kind === 'process');
    body = `<div class="two-col">
      <div class="card">
        <div class="card-head"><div><div class="card-title">App bloat candidates</div><div class="card-note">Uninstall from the Applications page if you agree.</div></div><span class="chip bloat">${appCands.length}</span></div>
        ${appCands.length ? appCands.map((b) => `<div class="cand">
          <div class="cand-top"><span class="cand-name">${esc(b.name)}</span><span class="score-pill">score ${b.score}</span>${verdictChip({ verdict: b.verdict, label: b.label, reason: b.reason })}${b.startup ? '<span class="chip backup">Starts with Windows</span>' : ''}</div>
          <ul class="cand-reasons">${(b.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
          <div class="flex" style="margin-top:8px"><span class="small muted">${esc(b.reason || '')}</span><span style="flex:1"></span><button class="btn tiny ghost" data-action="set-filter" data-key="appFilter" data-value="bloat" data-page="apps">Open Applications</button></div>
        </div>`).join('') : '<div class="empty" style="padding:18px 0">No app crosses the bloat threshold yet. VOID needs a little usage history: foreground time, launch counts and memory use.</div>'}
      </div>
      <div class="card">
        <div class="card-head"><div><div class="card-title">Running bloat candidates</div><div class="card-note">Processes that hold memory or start with Windows while staying unused.</div></div><span class="chip bloat">${procCands.length}</span></div>
        ${procCands.length ? procCands.map((b) => `<div class="cand">
          <div class="cand-top"><span class="cand-name">${esc(b.name)}</span><span class="score-pill">score ${b.score}</span>${verdictChip({ verdict: b.verdict, label: b.label, reason: b.reason })}</div>
          <ul class="cand-reasons">${(b.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
          <div class="flex" style="margin-top:8px"><span style="flex:1"></span>${procByName(b.name).slice(0, 1).map((p) => `<button class="btn tiny" data-action="inspect" data-pid="${p.pid}">Inspect</button>`).join('')}</div>
        </div>`).join('') : '<div class="empty" style="padding:18px 0">No running process crosses the threshold right now.</div>'}
      </div>
    </div>
    <div class="card mt"><div class="card-head"><div><div class="card-title">How VOID scores bloat</div><div class="card-note">A transparent rule, not a mystery. Points: starts with Windows (+2), not used today (+2), used under 5 minutes today (+1), rarely launched (+1), holds 40+ MB (+1) or 100+ MB (+2)."</div></div></div>
      <div class="flex wrap"><span class="small muted">Optional apps flag at 3 points. Unknown third-party items flag at 4 points only when they auto-start. Nothing in this list is removed automatically. Usage is tracked only while VOID is on and keeps the time of the app in the foreground.</span></div></div>`;
  } else if (tab === 'security') {
    body = `<div class="notice danger"><span class="ico">\u26a0</span><div><strong>Heuristic indicators, not an antivirus scan.</strong> VOID looks for signs: a process that copies a Windows system name from another folder, unsigned programs running from temporary or user-writable folders, unsigned listeners on the network, and programs that keep burning 25%+ CPU for five seconds or more. A flag is a reason to look closer, not proof of malware. VOID does not quarantine or delete files.</div></div>
    ${malware.length ? malware.map((m) => `<div class="card" style="margin-bottom:10px">
      <div class="cand-top" style="margin-bottom:8px"><span class="cand-name" style="font-size:15px">${esc(m.name)}</span>${sevChip(m.severity)}${m.protected ? '<span class="chip protected">Protected</span>' : ''}${sigChip(m.sig)}<span class="small muted">PID ${m.pid}</span></div>
      <ul class="cand-reasons">${(m.indicators || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
      <div class="cell-sub" style="margin-top:8px">${esc(m.exe || 'Executable path denied by Windows')} \u00b7 user ${esc(m.user || 'unknown')} \u00b7 CPU ${num(m.cpu, 1)}% \u00b7 ${fmtBytes(m.mem)}</div>
      <div class="drawer-actions">
        <button class="btn small" data-action="inspect" data-pid="${m.pid}">Inspect</button>
        ${m.protected ? '' : `<button class="btn small danger" data-action="end-process" data-pid="${m.pid}" data-tree="0">End process\u2026</button><button class="btn small danger" data-action="end-process" data-pid="${m.pid}" data-tree="1">End tree\u2026</button>`}
      </div></div>`).join('') : '<div class="card"><div class="empty">No process shows a security indicator right now. That is good news, not a guarantee: VOID does not scan files, memory or disk.</div></div>'}`;
  } else {
    const tracked = usage.length;
    const topToday = usage.slice().sort((a, b) => b.todaySec - a.todaySec)[0];
    const topTotal = usage.slice().sort((a, b) => b.totalSec - a.totalSec)[0];
    body = `<div class="grid cols-3" style="margin-bottom:14px">
      <div class="card stat" style="min-height:96px"><div><div class="stat-label">Tracked apps</div><div class="stat-value" style="font-size:28px">${tracked}</div></div><div class="stat-sub">foreground time since first use</div></div>
      <div class="card stat" style="min-height:96px"><div><div class="stat-label">Most used today</div><div class="stat-value" style="font-size:22px">${esc(topToday ? topToday.name : '\u2014')}</div></div><div class="stat-sub">${topToday ? fmtUptime(topToday.todaySec) + ' in the foreground' : 'No app recorded yet'}</div></div>
      <div class="card stat" style="min-height:96px"><div><div class="stat-label">Most used overall</div><div class="stat-value" style="font-size:22px">${esc(topTotal ? topTotal.name : '\u2014')}</div></div><div class="stat-sub">${topTotal ? fmtUptime(topTotal.totalSec) + ' \u00b7 ' + topTotal.totalLaunches + ' launches' : 'No launches recorded yet'}</div></div>
    </div>
    <div class="card flush">
      <div class="card-head" style="padding:16px 20px 8px;margin:0"><div><div class="card-title">Usage map</div><div class="card-note">How much time you spend in each app and how often you open it. VOID sees the foreground window name and new process IDs; it does not read window titles, keystrokes or files. Stored locally in usage.json.</div></div><span class="small muted">${esc(S.usage?.day || '')}</span></div>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>App</th><th class="num">Today</th><th class="num">Total</th><th class="num">Launches today</th><th class="num">Launches total</th><th class="num">Written this session</th><th></th></tr></thead>
        <tbody>${usage.slice(0, 80).map((a) => `<tr><td><div class="cell-main">${esc(a.name)}</div></td>
          <td class="num mono">${a.todaySec ? fmtUptime(a.todaySec) : '\u2014'}</td><td class="num mono">${a.totalSec ? fmtUptime(a.totalSec) : '\u2014'}</td>
          <td class="num mono">${a.launchesToday}</td><td class="num mono">${a.totalLaunches}</td>
          <td class="num mono">${a.sessionWritesBytes ? fmtBytes(a.sessionWritesBytes) : '\u2014'}</td>
          <td class="actions">${procByName(a.name).slice(0, 1).map((p) => `<button class="btn tiny" data-action="inspect" data-pid="${p.pid}">Inspect</button>`).join('')}</td></tr>`).join('') || '<tr class="empty-row"><td colspan="7">No usage is recorded yet. Use your computer normally and VOID will build the map.</td></tr>'}</tbody>
      </table></div>
    </div>`;
  }

  return `
  <div class="toolbar">
    <div class="tabs">
      <button class="tab ${tab === 'bloat' ? 'active' : ''}" data-action="advisor-tab" data-tab="bloat">Bloat candidates <span class="chip bloat" style="margin-left:4px">${bloat.length}</span></button>
      <button class="tab ${tab === 'security' ? 'active' : ''}" data-action="advisor-tab" data-tab="security">Security indicators ${malware.length ? `<span class="chip malware" style="margin-left:4px">${malware.length}</span>` : ''}</button>
      <button class="tab ${tab === 'usage' ? 'active' : ''}" data-action="advisor-tab" data-tab="usage">Usage map</button>
    </div>
    <span class="small muted" style="margin-left:auto">Updated ${flags ? fmtStamp(S.flagsAt) : '\u2026'} \u00b7 ${esc(flags?.note || '')}</span>
  </div>
  ${body}`;
}

// ------------------------------------------------------------------ gpu

function renderGpu() {
  const s = S.snap;
  const gpus = s.gpus || [];
  if (!gpus.length) return `<div class="card"><div class="empty">No GPU adapter exposed by Windows on this machine.</div></div>`;
  if (S.selectedGpu >= gpus.length) S.selectedGpu = 0;
  const g = gpus[S.selectedGpu] || gpus[0];
  const usage = (g.usage === null || g.usage === undefined) ? null : Number(g.usage);
  const memTotal = g.memTotal || 0;
  const memUsed = (g.memUsed === null || g.memUsed === undefined) ? null : Number(g.memUsed);
  const memPct = (memTotal > 0 && memUsed !== null) ? (memUsed / memTotal * 100) : null;
  const sharedTotal = g.sharedTotal || 0;
  const sharedUsed = (g.sharedUsed === null || g.sharedUsed === undefined) ? null : Number(g.sharedUsed);
  const sharedPct = (sharedTotal > 0 && sharedUsed !== null) ? (sharedUsed / sharedTotal * 100) : null;
  const engines = g.engines || {};
  const engineNames = ['3d', 'compute', 'copy', 'video encode', 'video decode'];
  const engRows = engineNames.map((en) => {
    const v = engines[en];
    const val = (v === null || v === undefined) ? null : Number(v);
    return `<div class="stat-row"><div class="stat-row-label">${esc(en)}</div><div class="bar" style="flex:1"><div class="bar-fill" style="width:${val === null ? 0 : clamp(val, 0, 100)}%"></div></div><div class="stat-row-value mono">${val === null ? '\u2014' : num(val, 1) + '%'}</div></div>`;
  }).join('');
  const procs = (g.processes || []).slice().sort((a, b) => (b.usage || 0) - (a.usage || 0));
  const procRows = procs.map((p) => {
    const name = (S.snap.processes || []).find((x) => x.pid === p.pid)?.name || `PID ${p.pid}`;
    return `<tr><td><div class="cell-main">${esc(name)}</div><div class="cell-sub">PID ${p.pid} \u00b7 ${esc(p.engine || 'gpu')}</div></td><td class="num mono">${p.usage === null ? '\u2014' : num(p.usage, 1) + '%'}</td></tr>`;
  }).join('') || '<tr class="empty-row"><td colspan="2">No per-process GPU usage reported.</td></tr>';
  const temp = g.temperature;
  const tempLabel = (temp === null || temp === undefined) ? 'Unavailable' : (num(temp, 1) + '\u00b0C');

  // live rolling history (per adapter)
  const gh = S.gpuHistories[g.id] || [];
  const usageSeries = [{ values: gh.map((x) => x.usage), cls: 'series-main', area: true, name: 'GPU load %' }];
  const vramSeries = [{ values: gh.map((x) => x.vramPct), cls: 'series-main', area: true, name: 'VRAM %' }];
  const usageChart = gh.length > 1 ? chartSvg(gh.map((x) => ({ t: x.t })), usageSeries, { height: 160, unit: '%', axis: (v) => `${Math.round(v)}%` }) : `<div class="empty">Collecting samples\u2026</div>`;
  const vramChart = gh.length > 1 ? chartSvg(gh.map((x) => ({ t: x.t })), vramSeries, { height: 160, unit: '%', axis: (v) => `${Math.round(v)}%` }) : `<div class="empty">Collecting samples\u2026</div>`;
  // per-engine rolling charts where counters are available
  const engineChartNames = ['3d', 'compute', 'copy', 'video encode', 'video decode'];
  const engineCharts = engineChartNames.map((en) => {
    const vals = gh.map((x) => (x.engines && x.engines[en] !== undefined && x.engines[en] !== null) ? Number(x.engines[en]) : null);
    const hasAny = vals.some((v) => Number.isFinite(v));
    const series = [{ values: vals, cls: 'series-main', area: true, name: en }];
    const chart = (gh.length > 1 && hasAny) ? chartSvg(gh.map((x) => ({ t: x.t })), series, { height: 120, unit: '%', axis: (v) => `${Math.round(v)}%` }) : `<div class="empty">${hasAny ? 'Collecting samples\u2026' : 'Counter unavailable'}</div>`;
    return { en, chart, hasAny };
  });

  const selector = gpus.length > 1 ? `<div class="tabs" style="margin-bottom:10px">${gpus.map((gp, i) => `<button class="tab ${i === S.selectedGpu ? 'active' : ''}" data-action="gpu-select" data-index="${i}">${esc(gp.name || ('GPU ' + (i + 1)))}</button>`).join('')}</div>` : '';

  return `
  ${selector}
  <div class="grid cols-3" style="margin-bottom:14px">
    <div class="card stat" style="min-height:110px">
      <div><div class="stat-label">GPU load</div><div class="stat-value">${usage === null ? '\u2014' : num(usage, 1)}<small>${usage === null ? '' : '%'}</small></div></div>
      <div class="stat-sub">${esc(g.name || 'GPU')} \u00b7 ${esc(g.vendor || 'Unknown vendor')}</div>
    </div>
    <div class="card stat" style="min-height:110px">
      <div><div class="stat-label">Dedicated VRAM</div><div class="stat-value" style="font-size:22px">${memUsed === null ? '\u2014' : fmtBytes(memUsed)}</div></div>
      <div class="stat-sub">of ${memTotal ? fmtBytes(memTotal) : '\u2014'}${memPct === null ? '' : ' \u00b7 ' + num(memPct, 1) + '%'}</div>
    </div>
    <div class="card stat" style="min-height:110px">
      <div><div class="stat-label">Temperature</div><div class="stat-value" style="font-size:22px">${esc(tempLabel)}</div></div>
      <div class="stat-sub">${temp === null ? 'Windows does not expose GPU temperature without vendor drivers.' : 'Sensor reading'}</div>
    </div>
  </div>

  <div class="grid cols-2" style="margin-bottom:14px">
    <div class="card">
      <div class="card-head"><div><div class="card-title">Utilization gauge</div><div class="card-note">Overall GPU usage. Busiest engine type, same rule as Task Manager.</div></div></div>
      <div style="display:flex;justify-content:center;padding:14px">
        <div class="ring" style="--val:${usage === null ? 0 : clamp(usage, 0, 100)};width:150px;height:150px"><span>${usage === null ? '\u2014' : num(usage, 0) + '%'}</span></div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">VRAM usage</div><div class="card-note">Dedicated and shared memory.</div></div></div>
      <div style="padding:14px">
        <div class="stat-row"><div class="stat-row-label">Dedicated</div><div class="bar" style="flex:1"><div class="bar-fill" style="width:${memPct === null ? 0 : clamp(memPct, 0, 100)}%"></div></div><div class="stat-row-value mono">${memUsed === null ? '\u2014' : fmtBytes(memUsed)} / ${memTotal ? fmtBytes(memTotal) : '\u2014'}</div></div>
        <div class="stat-row"><div class="stat-row-label">Shared</div><div class="bar" style="flex:1"><div class="bar-fill" style="width:${sharedPct === null ? 0 : clamp(sharedPct, 0, 100)}%"></div></div><div class="stat-row-value mono">${sharedUsed === null ? '\u2014' : fmtBytes(sharedUsed)} / ${sharedTotal ? fmtBytes(sharedTotal) : '\u2014'}</div></div>
      </div>
    </div>
  </div>

  <div class="card" style="margin-bottom:14px">
    <div class="card-head"><div><div class="card-title">Engine monitoring</div><div class="card-note">Per-engine utilization.</div></div></div>
    <div style="padding:14px">${engRows}</div>
  </div>

  <div class="card" style="margin-bottom:14px">
    <div class="card-head"><div><div class="card-title">Per-process GPU usage</div><div class="card-note">Applications using GPU resources.</div></div></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>Process</th><th class="num">GPU</th></tr></thead><tbody>${procRows}</tbody></table></div>
  </div>

  <div class="card" style="margin-bottom:14px">
    <div class="card-head"><div><div class="card-title">Adapter information</div></div></div>
    <div style="padding:14px" class="stat-sub">
      <div>Name: ${esc(g.name || '\u2014')}</div>
      <div>Manufacturer: ${esc(g.vendor || '\u2014')}</div>
      <div>Dedicated VRAM capacity: ${memTotal ? fmtBytes(memTotal) : '\u2014'}</div>
      <div>Adapter identifier: ${esc(g.id || '\u2014')}</div>
    </div>
  </div>

  <div class="grid cols-2" style="margin-bottom:14px">
    <div class="card"><div class="card-head"><div><div class="card-title">GPU utilization history</div></div></div><div style="padding:6px 14px 14px"><div class="chart-wrap">${usageChart}</div></div></div>
    <div class="card"><div class="card-head"><div><div class="card-title">VRAM usage history</div></div></div><div style="padding:6px 14px 14px"><div class="chart-wrap">${vramChart}</div></div></div>
  </div>
  <div class="card" style="margin-bottom:14px">
    <div class="card-head"><div><div class="card-title">Engine history</div><div class="card-note">Rolling per-engine utilization where counters are available. Missing counters are shown as unavailable.</div></div></div>
    <div class="grid cols-2" style="padding:6px 14px 14px;gap:10px">
      ${engineCharts.map((e) => `<div><div class="small muted" style="margin-bottom:4px">${esc(e.en)}</div><div class="chart-wrap">${e.chart}</div></div>`).join('')}
    </div>
  </div>
  `;
}

// ------------------------------------------------------------------ history

function renderHistory() {
  const h = S.history;
  const ranges = [[900, '15m'], [3600, '1h'], [21600, '6h'], [86400, '24h'], [604800, '7d']];
  const metrics = [['cpu', 'CPU & memory'], ['network', 'Network'], ['disk', 'Disk'], ['gpu', 'GPU'], ['temp', 'Temperature']];
  const samples = h.samples || [];
  const m = S.historyMetric;
  let series = [], axis = {}, legend = '', stats = [];
  if (m === 'cpu') {
    series = [{ values: samples.map((s) => s.cpu), cls: 'series-main', area: true, name: 'CPU %' }, { values: samples.map((s) => s.mem), cls: 'series-second', name: 'Memory %' }];
    axis = { unit: '%', axis: (v) => `${Math.round(v)}%` };
    legend = '<span><i class="swatch-dot"></i>CPU %</span><span><i class="swatch-dot b"></i>Memory %</span>';
    stats = [['CPU average', num(avg(samples.map((s) => s.cpu)), 1) + '%'], ['CPU peak', num(Math.max(0, ...samples.map((s) => s.cpuPeak ?? s.cpu)), 1) + '%'], ['Memory average', num(avg(samples.map((s) => s.mem)), 1) + '%'], ['Memory peak', num(Math.max(0, ...samples.map((s) => s.memPeak ?? s.mem)), 1) + '%']];
  } else if (m === 'network') {
    series = [{ values: samples.map((s) => s.rx), cls: 'series-main', area: true, name: 'Received' }, { values: samples.map((s) => s.tx), cls: 'series-second', name: 'Sent' }];
    axis = { axis: (v) => fmtBytes(v, 0) };
    legend = '<span><i class="swatch-dot"></i>Received</span><span><i class="swatch-dot b"></i>Sent</span>';
    stats = [['Download average', fmtRate(avg(samples.map((s) => s.rx)))], ['Download peak', fmtRate(Math.max(0, ...samples.map((s) => s.rxPeak ?? s.rx)))], ['Upload average', fmtRate(avg(samples.map((s) => s.tx)))], ['Upload peak', fmtRate(Math.max(0, ...samples.map((s) => s.txPeak ?? s.tx)))], ['Packets in / out', `${num(avg(samples.map((s) => s.rx_pps || 0)), 0)} / ${num(avg(samples.map((s) => s.tx_pps || 0)), 0)} pkt/s`]];
  } else if (m === 'disk') {
    series = [{ values: samples.map((s) => s.disk), cls: 'series-main', area: true, name: 'Disk busy %' }];
    axis = { unit: '%', axis: (v) => `${Math.round(v)}%` };
    legend = '<span><i class="swatch-dot"></i>Disk busy %</span>';
    stats = [['Busy average', num(avg(samples.map((s) => s.disk)), 1) + '%'], ['Busy peak', num(Math.max(0, ...samples.map((s) => s.diskPeak ?? s.disk)), 1) + '%']];
  } else if (m === 'gpu') {
    series = [{ values: samples.map((s) => s.gpu), cls: 'series-main', area: true, name: 'GPU load %' }];
    axis = { unit: '%', axis: (v) => `${Math.round(v)}%` };
    legend = '<span><i class="swatch-dot"></i>GPU load %</span>';
    stats = [['GPU average', num(avg(samples.map((s) => s.gpu)), 1) + '%'], ['GPU peak', num(Math.max(0, ...samples.map((s) => s.gpuPeak ?? s.gpu)), 1) + '%']];
  } else {
    const temps = samples.filter((s) => s.temp !== null && s.temp !== undefined);
    series = [{ values: samples.map((s) => s.temp ?? null), cls: 'series-main', area: true, name: 'Temperature \u00b0C' }];
    axis = { axis: (v) => `${Math.round(v)}\u00b0` };
    legend = '<span><i class="swatch-dot"></i>Thermal zone \u00b0C</span>';
    stats = temps.length ? [['Temperature average', num(avg(temps.map((s) => s.temp)), 1) + '\u00b0C'], ['Peak', num(Math.max(...temps.map((s) => s.tempPeak ?? s.temp)), 1) + '\u00b0C']] : [['Temperature samples', '0']];
  }
  const chart = samples.length > 1 ? chartSvg(samples, series, { height: 240, ...axis, aggregated: S.history.aggregated }) : `<div class="empty">No samples in this range yet. VOID records one sample every ${S.settings?.historyIntervalSec ?? 10} seconds. Keep it open for a little while.</div>`;
  return `
  <div class="card flush">
    <div class="toolbar" style="padding:14px 16px 0;margin-bottom:6px">
      <div class="tabs">${ranges.map(([v, l]) => `<button class="tab ${S.historyRange === v ? 'active' : ''}" data-action="history-range" data-range="${v}">${l}</button>`).join('')}</div>
      <span class="small muted" style="margin-left:auto">${samples.length} points \u00b7 ${S.historyCount} stored \u00b7 kept ${S.settings?.sampleRetentionDays ?? 7} days</span>
      <button class="btn small" data-action="history-export">Export CSV</button>
      <button class="btn small danger" data-action="history-clear">Clear history</button>
    </div>
    <div class="toolbar" style="padding:0 16px 6px;margin-bottom:4px">
      <div class="tabs">${metrics.map(([v, l]) => `<button class="tab ${m === v ? 'active' : ''}" data-action="history-metric" data-metric="${v}">${l}</button>`).join('')}</div>
    </div>
    <div style="padding:6px 18px 16px">
      <div class="chart-wrap">${chart}</div>
      <div class="legend">${legend}<span class="muted">${S.history.aggregated ? 'Aggregated (bucketed) samples \u00b7 hover for timestamps and values' : 'Individual samples \u00b7 hover for timestamps and values'}</span>${m === 'network' && samples.length > 1 ? `<span class="muted">Network graph for the last ${ranges.find((r) => r[0] === S.historyRange)?.[1] || 'hour'}.</span>` : ''}</div>
    </div>
  </div>
  <div class="grid cols-5 mt">
    ${stats.map(([l, v]) => `<div class="card stat" style="min-height:86px"><div><div class="stat-label">${esc(l)}</div><div class="stat-value" style="font-size:23px">${esc(v)}</div></div></div>`).join('')}
  </div>
  <div class="card mt"><div class="card-head"><div><div class="card-title">What is stored</div><div class="card-note">Samples hold CPU, memory, disk busy, network receive/send bytes and packets per second, GPU load, process count and, when a sensor exists, temperature. History lives in %APPDATA%\\VOID\\history.jsonl and never leaves this machine.</div></div></div></div>`;
}
function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

// ------------------------------------------------------------------ alerts

function renderAlerts() {
  const alerts = S.snap.alerts || [];
  const st = S.settings || {};
  const rows = [['CPU load', st.alertCpu, '%'], ['Memory use', st.alertMem, '%'], ['Disk activity', st.alertDisk, '%'], ['GPU load', st.alertGpu, '%']];
  return `
  <div class="notice info"><span class="ico">\u25c9</span><div><strong>Alerts are in-app only.</strong> They appear in the bar above the page and here. VOID never ends a process or changes a setting when an alert fires. An alert switches on after 5 samples in a row above the threshold, then clears after the value drops.</div></div>
  ${alerts.length ? `<div class="grid cols-2" style="margin-bottom:14px">${alerts.map((a) => `<div class="card" style="border-color:var(--danger)"><div class="flex between"><div class="card-title">${esc(a.label)}</div><span class="chip malware">Active</span></div><div class="stat-value" style="font-size:30px;margin-top:8px">${esc(a.value)}<small>${esc(a.unit)}</small></div><div class="stat-sub">Threshold ${esc(a.threshold)}${esc(a.unit)} \u00b7 ${esc(a.message)}</div></div>`).join('')}</div>` : `<div class="card" style="margin-bottom:14px"><div class="empty">No active alert. Current values: CPU ${num(S.snap.cpu.usage, 1)}% \u00b7 Memory ${num(S.snap.memory.percent, 1)}% \u00b7 Disk ${S.snap.disk.active === null ? 'n/a' : num(S.snap.disk.active, 1) + '%'} \u00b7 GPU ${num(Math.max(0, ...S.snap.gpus.map((g) => g.usage || 0)), 1)}%.</div></div>`}
  <div class="card">
    <div class="card-head"><div><div class="card-title">Thresholds</div><div class="card-note">Change these on the Settings page. They are clamped between 50% and 99%.</div></div><button class="btn small ghost" data-page="settings">Open Settings</button></div>
    <div class="grid cols-4">
      ${rows.map(([l, v, u]) => `<div><div class="stat-label">${esc(l)}</div><div class="stat-value" style="font-size:24px">${v === undefined ? '\u2014' : num(v, 0)}<small>${u}</small></div><div class="bar" style="margin-top:6px"><div class="bar-fill" style="width:${clamp(Number(v) || 0, 0, 100)}%"></div></div></div>`).join('')}
    </div>
  </div>`;
}

// ------------------------------------------------------------------ settings

function renderSettings() {
  const st = S.settings || {};
  const app = S.snap.app;
  const theme = S.theme;
  return `
  <div class="card">
    <div class="card-head"><div><div class="card-title">Theme</div><div class="card-note">Built from traditional Japanese colours: kinari paper, sumi ink, shu vermilion, ai indigo. No green anywhere. Pick one and it applies at once and stays after restart.</div></div></div>
    <div class="theme-grid">
      ${THEMES.map((t) => `<button type="button" class="theme-card ${theme === t.id ? 'active' : ''}" data-action="theme" data-theme="${t.id}">
        <span class="themed-check">\u2713</span>
        <span class="theme-preview">${t.colors.map((c) => `<i style="background:${c}"></i>`).join('')}</span>
        <span class="theme-meta"><strong>${t.name}</strong><span>${t.note}</span></span>
      </button>`).join('')}
    </div>
  </div>
  <div class="two-col mt">
    <div class="card">
      <div class="card-head"><div><div class="card-title">Alerts</div><div class="card-note">In-app threshold alerts with a 5-sample hysteresis.</div></div>
        <label class="flex small"><input type="checkbox" id="set-alerts-enabled" ${st.alertsEnabled ? 'checked' : ''}> Enabled</label></div>
      <div class="grid cols-2">
        <label class="field">CPU threshold (%)
          <input class="input" id="set-alert-cpu" type="number" min="50" max="99" step="1" value="${st.alertCpu ?? 85}"></label>
        <label class="field">Memory threshold (%)
          <input class="input" id="set-alert-mem" type="number" min="50" max="99" step="1" value="${st.alertMem ?? 90}"></label>
        <label class="field">Disk busy threshold (%)
          <input class="input" id="set-alert-disk" type="number" min="50" max="99" step="1" value="${st.alertDisk ?? 95}"></label>
        <label class="field">GPU load threshold (%)
          <input class="input" id="set-alert-gpu" type="number" min="50" max="99" step="1" value="${st.alertGpu ?? 95}"></label>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">History</div><div class="card-note">How often VOID records a sample and how long it keeps them.</div></div></div>
      <div class="grid cols-2">
        <label class="field">Sample interval (seconds, 2\u2013300)
          <input class="input" id="set-hist-interval" type="number" min="2" max="300" step="1" value="${st.historyIntervalSec ?? 10}"></label>
        <label class="field">Keep samples for (days, 1\u201390)
          <input class="input" id="set-hist-retention" type="number" min="1" max="90" step="1" value="${st.sampleRetentionDays ?? 7}"></label>
      </div>
      <div class="flex wrap" style="margin-top:14px">
        <button class="btn primary" data-action="settings-save">Save settings</button>
        <button class="btn" data-action="history-export">Export history CSV</button>
        <button class="btn danger" data-action="history-clear">Clear history</button>
      </div>
    </div>
  </div>
  <div class="card mt">
    <div class="card-head"><div><div class="card-title">About VOID</div><div class="card-note">This version is a native Rust rewrite. No Electron, no Node runtime, no browser engine of its own: it uses the WebView2 runtime that ships with Windows.</div></div></div>
    <dl class="kv">
      <dt>Version</dt><dd class="mono">${esc(app.version)}</dd>
      <dt>Engine</dt><dd>Rust + Tauri 2 with the Windows WebView2 shell (no Electron, no Node runtime)</dd>
      <dt>Process ID</dt><dd class="mono">${app.pid}</dd>
      <dt>Privilege</dt><dd>${app.elevated ? 'Administrator (machine startup entries and system services can be changed with confirmation)' : 'Standard user (machine-level changes ask for admin approval when needed)'}</dd>
      <dt>Data folder</dt><dd class="mono">${esc(app.dataDir)}</dd>
      <dt>Local files</dt><dd class="mono">settings.json \u00b7 history.jsonl \u00b7 usage.json</dd>
      <dt>Privacy</dt><dd>All data stays on this PC. VOID has no network client of its own for telemetry. The Network page reads Windows TCP/UDP tables and the ARP cache.</dd>
    </dl>
  </div>`;
}

// ------------------------------------------------------------------ drawer / modal

function renderDrawer() {
  const drawer = document.getElementById('drawer');
  if (!S.drawerPid) { drawer.hidden = true; return; }
  const p = (S.snap?.processes || []).find((x) => x.pid === S.drawerPid);
  if (!p) { drawer.hidden = true; return; }
  const desc = descendantsOf(p.pid);
  const usage = usageFor(p.name);
  const bloat = bloatFor('process', p.name);
  const panel = document.getElementById('drawer-panel');
  const prevScroll = panel.scrollTop;
  panel.innerHTML = `
    <div class="drawer-head">
      <div><div class="kicker-sm">Process inspector</div><h3>${esc(p.name)}</h3><div class="cell-sub">PID ${p.pid} \u00b7 ${p.isForeground ? 'foreground app' : 'background'}${p.startTime ? ` \u00b7 started ${fmtDate(p.startTime)}` : ''}</div></div>
      <button class="btn small ghost" data-action="close-drawer" aria-label="Close">\u2715</button>
    </div>
    <div class="flex wrap" style="margin-bottom:14px">${verdictChip(p.verdict)} ${sigChip(p.sig)} ${sevChip(p.severity)} ${p.protected ? '<span class="chip protected">Protected</span>' : ''} ${bloat ? `<span class="chip bloat">Bloat candidate \u00b7 ${bloat.score}</span>` : ''} ${p.listening ? '<span class="chip soft">Listening</span>' : ''}</div>
    ${p.flags && p.flags.length ? `<div class="notice danger"><span class="ico">\u26a0</span><div><strong>Security indicators</strong><ul class="cand-reasons" style="margin-top:4px">${p.flags.map((fl) => `<li>${esc(fl)}</li>`).join('')}</ul></div></div>` : ''}
    <div class="drawer-section"><h4>Right now</h4>
      <div class="grid cols-3">
        <div class="cand" style="margin:0"><div class="stat-label">CPU</div><div class="stat-value" style="font-size:22px;margin-top:4px">${num(p.cpu, 1)}%</div></div>
        <div class="cand" style="margin:0"><div class="stat-label">Memory</div><div class="stat-value" style="font-size:22px;margin-top:4px">${fmtBytes(p.mem)}</div></div>
        <div class="cand" style="margin:0"><div class="stat-label">Disk I/O</div><div class="small mono" style="margin-top:6px">R ${fmtRate(p.readBps)}<br>W ${fmtRate(p.writeBps)}</div></div>
      </div>
    </div>
    <div class="drawer-section"><h4>Identity</h4>
      <dl class="kv">
        <dt>Executable</dt><dd class="mono">${p.exe ? esc(p.exe) : '<span class="muted">Access denied by Windows</span>'}</dd>
        <dt>Publisher</dt><dd>${p.sig === 'valid' ? 'Signature verified by Windows' : p.sig === 'unsigned' ? 'No valid embedded signature' : p.sig === 'windows' ? 'Windows system file' : 'Not checked'}</dd>
        <dt>User</dt><dd>${esc(p.user || 'Unknown')}</dd>
        <dt>Parent PID</dt><dd class="mono">${p.ppid || '\u2014'}</dd>
        <dt>Children</dt><dd>${desc.length ? `${desc.length} process${desc.length > 1 ? 'es' : ''} below it` : 'None'}</dd>
        <dt>Status</dt><dd>${esc(p.status)}</dd>
        <dt>Written this session</dt><dd class="mono">${fmtBytes(p.sessionWrites)}</dd>
      </dl>
    </div>
    <div class="drawer-section"><h4>Your usage</h4>
      ${usage ? `<dl class="kv"><dt>Today</dt><dd>${usage.todaySec ? fmtUptime(usage.todaySec) : 'Not used today'}</dd><dt>Total foreground</dt><dd>${usage.totalSec ? fmtUptime(usage.totalSec) : '\u2014'}</dd><dt>Launches</dt><dd>${usage.totalLaunches} total \u00b7 ${usage.launchesToday} today</dd></dl>` : '<div class="small muted">No usage recorded for this app yet.</div>'}
    </div>
    <div class="drawer-section"><h4>Command line</h4>
      <pre class="cmd">${esc(p.cmd || 'Not available')}</pre>
    </div>
    <div class="drawer-section"><h4>Verdict</h4>
      <div class="small">${esc(p.verdict.reason)}</div><div class="small muted" style="margin-top:4px">${esc(p.verdict.advice)}</div>
    </div>
    <div class="drawer-actions">
      ${p.protected ? '<span class="chip protected">Protected \u2014 cannot be ended</span>' : `
        <button class="btn danger" data-action="end-process" data-pid="${p.pid}" data-tree="0">End process\u2026</button>
        ${desc.length ? `<button class="btn danger" data-action="end-process" data-pid="${p.pid}" data-tree="1">End process tree (${desc.length + 1})\u2026</button>` : ''}`}
      ${p.exe ? `<button class="btn" data-action="copy-path" data-path="${esc(p.exe)}">Copy path</button>` : ''}
      <button class="btn ghost" data-action="close-drawer">Close</button>
    </div>`;
  drawer.hidden = false;
  panel.scrollTop = prevScroll;
}

function openInspector(pid) { S.drawerPid = pid; renderDrawer(); }

function renderModal() {
  const modal = document.getElementById('modal');
  const card = document.getElementById('modal-card');
  if (!S.modal) { modal.hidden = true; return; }
  const m = S.modal;
  card.innerHTML = `
    <div class="kicker-sm" style="margin-bottom:6px">${esc(m.kicker || 'Confirm')}</div>
    <h3>${esc(m.title)}</h3>
    ${m.body || ''}
    <div class="modal-actions">
      <button class="btn ghost" data-action="modal-cancel" ${m.busy ? 'disabled' : ''}>${esc(m.cancelLabel || 'Cancel')}</button>
      ${m.buttons ? m.buttons.map((b, i) => `<button class="btn ${b.cls || 'primary'}" data-action="modal-confirm" data-index="${i}" ${m.busy ? 'disabled' : ''}>${esc(b.label)}</button>`).join('') : `<button class="btn ${m.confirmCls || 'primary'}" data-action="modal-confirm" data-index="0" ${m.busy ? 'disabled' : ''}>${esc(m.confirmLabel || 'Confirm')}</button>`}
    </div>`;
  modal.hidden = false;
  const first = card.querySelector('.btn.ghost'); if (first) first.focus();
}
function closeModal() { S.modal = null; renderModal(); }

function confirmModal(opts) {
  S.modal = opts;
  renderModal();
}

// ------------------------------------------------------------------ actions

async function setPage(page) {
  if (!PAGE_META[page]) return;
  if (S.page !== page) { S.page = page; }
  renderSidebar(); renderTopbar(); renderPage();
  await ensurePageData(true);
  renderPage();
}

async function loadStartup(force) {
  const res = await call('list_startup', { force: !!force });
  if (res && res.entries) { S.startup = res; S.startupAt = Date.now(); }
  else if (res && !res.ok) toast(res.message || 'Could not read startup entries.', 'error');
}
async function loadServices(force) {
  const res = await call('list_services', { force: !!force });
  if (res && res.services) { S.services = res; S.servicesAt = Date.now(); }
  else if (res && !res.ok) toast(res.message || 'Could not read services.', 'error');
}
async function loadApps(force) {
  const res = await call('list_apps', { force: !!force });
  if (res && res.apps) { S.apps = res; S.appsAt = Date.now(); }
  else if (res && !res.ok) toast(res.message || 'Could not read apps.', 'error');
}
async function loadFlags() {
  const res = await call('get_flags');
  if (res && res.ok) { S.flags = res; S.flagsAt = Date.now(); }
}
async function loadConnections() {
  const res = await call('get_connections');
  if (res && res.connections) { S.connections = res.connections; S.connAt = Date.now(); }
}
async function loadVpns() {
  const res = await call('list_vpns');
  if (res && res.entries) { S.vpns = res.entries; S.vpnAt = Date.now(); }
}
async function loadHistory(force) {
  const reqRange = S.historyRange;
  const reqId = ++S.history.req;
  S.history.loading = true;
  const res = await call('get_history', { range: reqRange });
  S.history.loading = false;
  if (reqId !== S.history.req) return; // stale response; a newer request superseded it
  if (res && res.ok) { S.history.samples = res.samples || []; S.history.at = Date.now(); S.historyRange = res.range; S.history.aggregated = !!res.aggregated; S.history.total = Number(res.total || res.samples?.length || 0); }
}

async function ensurePageData(fromNav) {
  const p = S.page;
  if (p === 'startup' && (!S.startup || fromNav)) await loadStartup(false);
  if (p === 'services' && (!S.services || fromNav)) await loadServices(false);
  if (p === 'apps' && (!S.apps || fromNav)) await loadApps(false);
  if (p === 'network') {
    if (!S.connAt || Date.now() - S.connAt > 2500) await loadConnections();
    if (!S.vpnAt || Date.now() - S.vpnAt > 30000) await loadVpns();
  }
  if (['overview', 'processes', 'tree', 'advisor', 'apps', 'startup'].includes(p)) {
    if (!S.flags || Date.now() - S.flagsAt > 6000) await loadFlags();
  }
  if (p === 'history' || p === 'temps') await loadHistory(false);
}

function findStartupEntry(id) { return (S.startup?.entries || []).find((e) => e.id === id); }

async function doStartupToggle(id) {
  const entry = findStartupEntry(id);
  if (!entry) return;
  const action = entry.enabled ? 'disable' : 'restore';
  const admin = entry.requiresAdmin && !S.startup.elevated;
  confirmModal({
    kicker: action === 'disable' ? 'Disable startup entry' : 'Restore startup entry',
    title: action === 'disable' ? `Move \u201c${entry.name}\u201d out of startup?` : `Put \u201c${entry.name}\u201d back in startup?`,
    confirmLabel: action === 'disable' ? 'Disable startup' : 'Restore startup',
    confirmCls: action === 'disable' ? 'danger' : 'primary',
    body: `<p><strong>${esc(entry.locationLabel)}</strong></p><pre class="cmd" style="margin-bottom:10px">${esc(entry.command)}</pre>
      <p>${action === 'disable' ? 'VOID copies this registry value into its own backup under <code>HKCU\\Software\\VOID\\StartupBackup</code>, then removes it from startup. You can restore it here any time.' : 'VOID copies the backed-up value back to its original location, verifies it, then removes the backup.'}</p>
      ${admin ? '<div class="notice warn" style="margin-bottom:0"><span class="ico">\u25b2</span><div>This is an all-users entry. Windows will ask for administrator approval.</div></div>' : ''}`,
    onConfirm: async () => {
      S.startupBusy = id; renderPage();
      const res = await call('startup_action', { action, locationId: entry.locationId, name: entry.name });
      S.startupBusy = null;
      if (res && res.inventory) { S.startup = res.inventory; S.startupAt = Date.now(); }
      else await loadStartup(true);
      if (res && res.ok) { toast(res.message || 'Startup entry updated.', 'success'); S.flagsAt = 0; }
      else toast((res && res.message) || 'No startup entry was changed.', res && res.code === 'cancelled' ? 'info' : 'error');
      renderSidebar(); renderPage(); renderSidebar();
    },
  });
}

function doServiceStop(name) {
  const svc = (S.services?.services || []).find((s) => s.name === name);
  if (!svc) return;
  confirmModal({
    kicker: 'Stop service', title: `Stop \u201c${svc.displayName}\u201d?`, confirmLabel: 'Stop service', confirmCls: 'danger',
    body: `<p><code class="mono">${esc(svc.name)}</code> \u00b7 PID ${svc.pid || '\u2014'}</p>
      <p>${esc(svc.verdict.reason)}</p>
      <p>Stopping a service can break the apps that depend on it until Windows or the app starts it again. VOID will ask Windows for administrator approval if the service needs it.</p>`,
    onConfirm: async () => {
      S.serviceBusy = name; renderPage();
      const res = await call('stop_service', { name });
      S.serviceBusy = null;
      if (res && res.ok) { toast(res.message || 'Service stop requested.', 'success'); }
      else toast((res && res.message) || 'Windows refused the stop request.', 'error');
      await loadServices(true); renderPage();
    },
  });
}

function doAppUninstall(id) {
  const app = (S.apps?.apps || []).find((a) => a.id === id);
  if (!app) return;
  const cmd = app.uninstall || app.quietUninstall;
  confirmModal({
    kicker: 'Uninstall application', title: `Uninstall \u201c${app.name}\u201d?`, confirmLabel: 'Start uninstaller', confirmCls: 'danger',
    body: `<p>${esc(app.publisher || 'Publisher not listed')}${app.version ? ` \u00b7 ${esc(app.version)}` : ''}${app.sizeBytes ? ` \u00b7 ${fmtBytes(app.sizeBytes)}` : ''}</p>
      <pre class="cmd" style="margin-bottom:10px">${esc(cmd)}</pre>
      <p>VOID starts the app\u2019s own uninstaller. It may show its own windows and ask for choices. Some uninstallers ask Windows for administrator approval.</p>
      ${app.verdict.verdict === 'system' ? '<div class="notice warn" style="margin-bottom:0"><span class="ico">\u25b2</span><div>VOID classifies this as a system component. Removing it can break other programs.</div></div>' : ''}`,
    onConfirm: async () => {
      S.appBusy = id; renderPage();
      const res = await call('uninstall_app', { id });
      S.appBusy = null;
      if (res && res.ok) toast(res.message || 'Uninstaller started.', 'success');
      else toast((res && res.message) || 'Could not start the uninstaller.', 'error');
      S.appsAt = 0; await loadApps(true); renderPage();
    },
  });
}

function doEndProcess(pid, tree) {
  const p = (S.snap.processes || []).find((x) => x.pid === pid);
  if (!p) { toast('That process is no longer running.', 'info'); return; }
  if (p.protected) { toast(`"${p.name}" is protected. VOID will not end it.`, 'error'); return; }
  const desc = descendantsOf(p.pid);
  const names = desc.map((d) => (S.snap.processes.find((x) => x.pid === d) || {}).name).filter(Boolean);
  confirmModal({
    kicker: 'End task', title: tree && desc.length ? `End \u201c${p.name}\u201d and its tree?` : `End \u201c${p.name}\u201d?`,
    confirmLabel: tree && desc.length ? `End ${desc.length + 1} processes` : 'End process', confirmCls: 'danger',
    body: `<p><strong>PID ${p.pid}</strong> \u00b7 ${fmtBytes(p.mem)} \u00b7 ${num(p.cpu, 1)}% CPU</p>
      <p class="small muted mono" style="overflow-wrap:anywhere">${esc(p.exe || 'Path denied by Windows')}</p>
      ${tree && desc.length ? `<div class="notice warn" style="margin-bottom:10px"><span class="ico">\u25b2</span><div><strong>Tree:</strong> ${desc.length} child process${desc.length > 1 ? 'es' : ''} will also end${names.length ? ` (${esc(names.slice(0, 8).join(', '))}${names.length > 8 ? '\u2026' : ''})` : ''}. Protected children are skipped.</div></div>` : ''}
      <p>Unsaved work in this app can be lost. Windows can refuse if the process belongs to another user or an administrator. VOID does not retry with higher rights.</p>`,
    onConfirm: async () => {
      const res = await call('end_process', { pid: p.pid, name: p.name, startTime: p.startTime, tree: !!tree });
      if (res && res.ok) {
        toast(res.message || `Ended ${p.name}.`, 'success');
        if (S.drawerPid === p.pid) S.drawerPid = null;
      } else toast((res && res.message) || 'Windows did not end the process.', 'error');
      S.flagsAt = 0;
      renderDrawer(); renderPage();
    },
  });
}

async function doHistoryExport() {
  const res = await call('export_history', { range: S.historyRange });
  if (res && res.ok) toast(res.message || 'History exported.', 'success');
  else toast((res && res.message) || 'Could not export history.', 'error');
}

function doHistoryClear() {
  confirmModal({
    kicker: 'Clear history', title: 'Delete all recorded history?', confirmLabel: 'Clear history', confirmCls: 'danger',
    body: '<p>This deletes every stored sample from %APPDATA%\\VOID\\history.jsonl. Your settings, alerts and usage map stay. This cannot be undone.</p>',
    onConfirm: async () => {
      const res = await call('clear_history');
      if (res && res.ok) { toast(res.message || 'History cleared.', 'success'); S.history.samples = []; S.history.at = 0; await loadHistory(true); }
      else toast((res && res.message) || 'Could not clear history.', 'error');
      renderPage();
    },
  });
}

async function doSettingsSave() {
  const get = (id) => document.getElementById(id);
  const payload = {
    alertsEnabled: !!get('set-alerts-enabled')?.checked,
    alertCpu: Number(get('set-alert-cpu')?.value || 85),
    alertMem: Number(get('set-alert-mem')?.value || 90),
    alertDisk: Number(get('set-alert-disk')?.value || 95),
    alertGpu: Number(get('set-alert-gpu')?.value || 95),
    historyIntervalSec: Number(get('set-hist-interval')?.value || 10),
    sampleRetentionDays: Number(get('set-hist-retention')?.value || 7),
  };
  const res = await call('save_settings', { settings: payload });
  if (res && res.ok) { S.settings = res.settings; toast('Settings saved.', 'success'); renderPage(); }
  else toast((res && res.message) || 'Could not save settings.', 'error');
}

async function doVpn(action, name) {
  S.vpnBusy = name; renderPage();
  const res = await call('vpn_action', { action, name });
  S.vpnBusy = null;
  if (res && res.ok) toast(res.message || 'VPN updated.', 'success');
  else toast((res && res.message) || 'Windows could not change the VPN connection.', 'error');
  await loadConnections();
  renderPage();
}

async function onAction(action, data, el) {
  switch (action) {
    case 'inspect': openInspector(Number(data.pid)); break;
    case 'end-process': doEndProcess(Number(data.pid), data.tree === '1'); break;
    case 'startup-toggle': doStartupToggle(data.id); break;
    case 'refresh-startup': await loadStartup(true); renderPage(); break;
    case 'service-stop': doServiceStop(data.name); break;
    case 'refresh-services': await loadServices(true); renderPage(); break;
    case 'app-uninstall': doAppUninstall(data.id); break;
    case 'refresh-apps': S.appsAt = 0; await loadApps(true); renderPage(); break;
    case 'advisor-tab': S.f.advisorTab = data.tab || 'bloat'; renderPage(); break;
    case 'set-filter': S.f[data.key] = data.value; if (data.page) await setPage(data.page); else renderPage(); break;
    case 'select-adapter': S.selectedAdapter = data.name; renderPage(); break;
    case 'gpu-select': S.selectedGpu = Number(data.index) || 0; renderPage(); break;
    case 'proc-prev': if (S.procPage > 0) { S.procPage -= 1; renderPage(); } break;
    case 'proc-next': S.procPage += 1; renderPage(); break;
    case 'refresh-conn': await loadConnections(); renderPage(); break;
    case 'refresh-vpns': await loadVpns(); renderPage(); break;
    case 'vpn-connect': await doVpn('connect', data.name); break;
    case 'vpn-disconnect': await doVpn('disconnect', data.name); break;
    case 'history-range': S.historyRange = Number(data.range); S.history.at = 0; await loadHistory(true); renderPage(); break;
    case 'history-metric': S.historyMetric = data.metric; renderPage(); break;
    case 'history-export': await doHistoryExport(); break;
    case 'history-clear': doHistoryClear(); break;
    case 'theme': applyTheme(data.theme); renderSideFoot(); renderPage(); break;
    case 'settings-save': await doSettingsSave(); break;
    case 'copy-path':
      try { await navigator.clipboard.writeText(data.path || ''); toast('Executable path copied.', 'success'); }
      catch { toast('Could not copy the path.', 'error'); }
      break;
    case 'close-drawer': S.drawerPid = null; renderDrawer(); break;
    case 'modal-cancel': if (!S.modal?.busy) closeModal(); break;
    case 'modal-confirm': {
      const m = S.modal; if (!m) break;
      const btn = m.buttons ? m.buttons[Number(data.index)] : null;
      const fn = btn ? btn.onConfirm : m.onConfirm;
      closeModal();
      if (fn) await fn();
      break;
    }
    case 'tree-toggle': {
      const pid = Number(data.pid);
      if (S.collapsed.has(pid)) S.collapsed.delete(pid); else S.collapsed.add(pid);
      renderPage();
      break;
    }
    case 'tree-collapse': {
      const { children } = buildTree();
      S.collapsed = new Set(S.snap.processes.filter((p) => (children.get(p.pid) || []).length).slice(5, 60).map((p) => p.pid));
      renderPage();
      break;
    }
    case 'tree-expand': S.collapsed = new Set(); renderPage(); break;
    default: break;
  }
  void el;
}

// ------------------------------------------------------------------ events

document.addEventListener('click', (e) => {
  const pageBtn = e.target.closest('[data-page]');
  const actEl = e.target.closest('[data-action]');
  if (actEl) { e.preventDefault(); onAction(actEl.dataset.action, actEl.dataset, actEl); return; }
  if (pageBtn) { e.preventDefault(); setPage(pageBtn.dataset.page); return; }
  const row = e.target.closest('tr[data-pid]');
  if (row && document.getElementById('page').contains(row)) openInspector(Number(row.dataset.pid));
});

document.addEventListener('input', (e) => {
  const key = e.target.dataset?.filter;
  if (!key || e.target.tagName === 'SELECT') return;
  S.f[key] = e.target.value;
  if (String(key).startsWith('proc')) S.procPage = 0;
  renderPage();
});
document.addEventListener('change', (e) => {
  const key = e.target.dataset?.filter;
  if (key && e.target.tagName === 'SELECT') { S.f[key] = e.target.value; if (String(key).startsWith('proc')) S.procPage = 0; renderPage(); }
});

// Track user interaction so the poll loop can avoid wiping in-progress work.
function markInteraction() { if (!S._restoring) S.lastInteraction = Date.now(); }
['click', 'input', 'change', 'focusin', 'keydown', 'mousedown', 'scroll', 'wheel'].forEach((ev) => {
  document.addEventListener(ev, markInteraction, true);
});

// ------------------------------------------------------------------ poll loop

function pushNetBuf() {
  const net = S.snap?.net;
  if (!net) return;
  S.netBuf.push({ rx: net.rxBps, tx: net.txBps, t: Date.now() });
  if (S.netBuf.length > 120) S.netBuf.shift();
}
function pushGpuBuf() {
  const gpus = S.snap?.gpus || [];
  if (!gpus.length) return;
  const now = Date.now();
  for (const g of gpus) {
    const id = g.id || 'gpu';
    if (!S.gpuHistories[id]) S.gpuHistories[id] = [];
    const usage = (g.usage === null || g.usage === undefined) ? null : Number(g.usage);
    const memTotal = g.memTotal || 0;
    const memUsed = (g.memUsed === null || g.memUsed === undefined) ? null : Number(g.memUsed);
    const vramPct = (memTotal > 0 && memUsed !== null) ? (memUsed / memTotal * 100) : null;
    S.gpuHistories[id].push({ usage, vramPct, engines: (g.engines || null), t: now });
    if (S.gpuHistories[id].length > 120) S.gpuHistories[id].shift();
  }
}

async function poll() {
  if (S.polling) return;
  // A hidden or minimised window does not need to re-render; the sampler keeps recording.
  if (document.hidden) return;
  S.polling = true;
  try {
    const res = await call('get_snapshot');
    if (res && res.ok && res.snapshot) {
      S.snap = res.snapshot;
      S.settings = res.settings;
      S.usage = res.usage;
      S.historyCount = res.historyCount;
      pushNetBuf();
      pushGpuBuf();
      if (S.page === 'network' && Date.now() - S.connAt > 3000) await loadConnections();
      if (['overview', 'processes', 'tree', 'advisor', 'apps', 'startup'].includes(S.page) && Date.now() - S.flagsAt > 6000) await loadFlags();
      if ((S.page === 'history' || S.page === 'temps') && Date.now() - S.history.at > 4000) await loadHistory(false);
      if (S.page === 'startup' && S.startup && Date.now() - S.startupAt > 25000) await loadStartup(false);
    }
  } catch (e) { /* backend still waking up */ }
  S.polling = false;
  renderSidebar(); renderSideFoot(); renderTopbar();
  // Do not rebuild the page while the user is interacting: a full innerHTML swap
  // wipes in-progress input, selection and scroll. Skip for a short cooldown too.
  const pageEl = document.getElementById('page');
  const activeEl = document.activeElement;
  const inPageInput = !!activeEl && !!pageEl && pageEl.contains(activeEl) && /^(INPUT|SELECT|TEXTAREA)$/.test(activeEl.tagName);
  const interacting = !!S.modal || inPageInput || (Date.now() - (S.lastInteraction || 0) < 2000);
  const shouldRender = !interacting && (S.lastPage !== S.page || Date.now() - (S.lastRenderAt || 0) >= 1800);
  if (shouldRender) {
    S.lastRenderAt = Date.now();
    renderPage();
  }
  renderDrawer();
}

// ------------------------------------------------------------------ boot

function boot() {
  applyTheme(S.theme);
  renderSidebar();
  renderSideFoot();
  renderTopbar();
  renderPage();
  poll();
  setInterval(poll, 1000);
  setInterval(() => {
    if (S.page !== 'history' || Date.now() - S.history.at <= 2500) return;
    const interacting = !!S.modal || (document.activeElement && document.getElementById('page')?.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) || (Date.now() - (S.lastInteraction || 0) < 2000);
    loadHistory(false).then(() => { if (!interacting) renderPage(); });
  }, 5000);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (S.modal) { if (!S.modal.busy) closeModal(); }
      else if (S.drawerPid) { S.drawerPid = null; renderDrawer(); }
    }
  });
}

boot();
