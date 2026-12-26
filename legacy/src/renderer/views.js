import {
  formatBytes,
  formatPercent,
  formatUptime,
  formatClockTime,
  formatEngineType,
  escapeHtml,
  buildSparkline,
} from '../shared/format.js';
import { filterAndSortProcesses } from '../shared/process-view.js';
import { buildProcessTree } from '../shared/process-tree.js';
import { adviseAll } from '../shared/necessity.js';
import { SETTING_LIMITS } from '../shared/settings.js';

const esc = escapeHtml;
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export const PAGE_META = {
  overview: { title: 'Overview', kicker: 'Live system', subtitle: 'What this PC is doing right now.' },
  processes: { title: 'Processes', kicker: 'Identification', subtitle: 'Running processes, their owners, and their executable paths.' },
  tree: { title: 'Process tree', kicker: 'Lineage', subtitle: 'Parent and child relationships from the live process table.' },
  gpu: { title: 'GPU intelligence', kicker: 'Graphics', subtitle: 'Adapter load and per-process GPU engine attribution.' },
  hardware: { title: 'Hardware', kicker: 'This machine', subtitle: 'CPU, memory, graphics, storage, and network telemetry.' },
  startup: { title: 'Startup', kicker: 'Boot impact', subtitle: 'Registry startup entries you can disable and restore safely.' },
  services: { title: 'Services', kicker: 'Windows services', subtitle: 'Read-only view of installed services and their current state.' },
  apps: { title: 'Applications', kicker: 'Installed software', subtitle: 'Programs listed in the Windows uninstall registry.' },
  advisor: { title: 'Necessity advisor', kicker: 'Guidance', subtitle: 'What an item does, and whether you need it.' },
  alerts: { title: 'Alerts', kicker: 'Thresholds', subtitle: 'Live resource alerts and recorded alert events.' },
  history: { title: 'History', kicker: 'Local records', subtitle: 'Stored samples and recent actions from this PC.' },
  settings: { title: 'Settings', kicker: 'VOID', subtitle: 'Alert thresholds, history retention, and local data.' },
};

export const NAV_GROUPS = [
  {
    label: 'Monitor',
    items: [
      { id: 'overview', label: 'Overview', icon: 'overview' },
      { id: 'processes', label: 'Processes', icon: 'processes' },
      { id: 'tree', label: 'Process tree', icon: 'tree' },
      { id: 'gpu', label: 'GPU intelligence', icon: 'gpu' },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'hardware', label: 'Hardware', icon: 'hardware' },
      { id: 'startup', label: 'Startup', icon: 'startup' },
      { id: 'services', label: 'Services', icon: 'services' },
      { id: 'apps', label: 'Applications', icon: 'apps' },
      { id: 'advisor', label: 'Necessity advisor', icon: 'advisor' },
    ],
  },
  {
    label: 'Records',
    items: [
      { id: 'alerts', label: 'Alerts', icon: 'alerts' },
      { id: 'history', label: 'History', icon: 'history' },
      { id: 'settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

const ICONS = {
  overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  processes: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1.2"/><circle cx="4" cy="12" r="1.2"/><circle cx="4" cy="18" r="1.2"/>',
  tree: '<rect x="9" y="2.5" width="6" height="5" rx="1"/><rect x="2.5" y="16.5" width="6" height="5" rx="1"/><rect x="15.5" y="16.5" width="6" height="5" rx="1"/><path d="M12 7.5v4M5.5 16.5v-2.5h13v2.5"/>',
  gpu: '<path d="M2.5 12h4l2.2-6.5 4.6 13 2.2-6.5h6"/>',
  hardware: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4"/><path d="M9.5 2.5v3.5M14.5 2.5v3.5M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5"/>',
  startup: '<path d="M6.8 6.6a7.5 7.5 0 1 1 10.4 0"/><path d="M12 3.5V11"/>',
  services: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  apps: '<path d="M12 3 3.5 7.8v8.4L12 21l8.5-4.8V7.8L12 3Z"/><path d="M3.5 7.8 12 12.5l8.5-4.7M12 12.5V21"/>',
  advisor: '<path d="M9 18h6M10 21h4"/><path d="M8.2 14.5a6 6 0 1 1 7.6 0c-.9.7-1.3 1.5-1.3 2.5h-5c0-1-.4-1.8-1.3-2.5Z"/>',
  alerts: '<path d="M6 9a6 6 0 0 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6Z"/><path d="M10 18.5a2.2 2.2 0 0 0 4 0"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v4h4"/><path d="M12 8v4.5l3 1.8"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>',
};

function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ICONS.overview}</svg>`;
}

function clampPercent(value) {
  if (num(value) === null) return 0;
  return Math.min(100, Math.max(0, value));
}

function meter(value, tone = '') {
  const known = num(value) !== null;
  return `<div class="meter ${tone} ${known ? '' : 'unavailable'}"><span style="width:${known ? clampPercent(value) : 0}%"></span></div>`;
}

function spark(values, tone = 'mint') {
  const clean = Array.isArray(values) ? values.filter((value) => num(value) !== null) : [];
  if (clean.length < 2) return '<div class="spark-empty">Collecting live samples…</div>';
  const chart = buildSparkline(values, 600, 120, 120);
  if (!chart.line) return '<div class="spark-empty">Collecting live samples…</div>';
  return `<div class="spark tone-${tone}" aria-hidden="true"><svg viewBox="0 0 600 120" preserveAspectRatio="none"><path class="spark-area" d="${chart.area}"></path><path class="spark-line" d="${chart.line}"></path></svg></div>`;
}

function rate(value) {
  return num(value) !== null && value >= 0 ? `${formatBytes(value)}/s` : '—';
}

function ioRateText(proc) {
  const read = num(proc.ioReadBytesPerSec);
  const write = num(proc.ioWriteBytesPerSec);
  if (read === null && write === null) return '—';
  return rate((read ?? 0) + (write ?? 0));
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(date);
}

function formatInstallDate(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length !== 8) return '—';
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

function signatureInfo(status) {
  switch (status) {
    case 'valid': return { label: 'Valid signature', cls: 'sig-good' };
    case 'unsigned': return { label: 'No digital signature', cls: 'sig-warn' };
    case 'invalid': return { label: 'Signature invalid', cls: 'sig-bad' };
    case 'untrusted': return { label: 'Signature not trusted', cls: 'sig-bad' };
    case 'unverified': return { label: 'Could not verify signature', cls: 'sig-warn' };
    default: return { label: 'Signature unavailable', cls: 'sig-muted' };
  }
}

function sigChip(status) {
  const info = signatureInfo(status);
  return `<span class="sig-chip ${info.cls}">${info.label}</span>`;
}

function stateLabel(state) {
  const map = {
    running: 'Running', stopped: 'Stopped', 'start-pending': 'Starting', 'stop-pending': 'Stopping',
    'continue-pending': 'Continuing', 'pause-pending': 'Pausing', paused: 'Paused',
  };
  return map[state] ?? 'Unknown';
}

function startTypeLabel(startType, delayed) {
  const map = { automatic: 'Automatic', manual: 'Manual', disabled: 'Disabled', boot: 'Boot', system: 'System' };
  const label = map[startType] ?? 'Unknown';
  return delayed ? `${label} (delayed)` : label;
}

function liveLabel(status) {
  switch (status?.state) {
    case 'live': return 'Live telemetry';
    case 'reconnecting': return 'Reconnecting to helper';
    case 'error': return 'Telemetry error';
    case 'starting': return 'Starting helper';
    default: return 'Connecting';
  }
}

function topProcesses(snapshot, count = 8) {
  return filterAndSortProcesses(snapshot?.processes ?? [], { sortKey: 'cpu', sortDir: 'desc' }).slice(0, count);
}

function adapterName(snapshot, luid) {
  return (snapshot?.adapters ?? []).find((adapter) => adapter.id === luid)?.name ?? 'GPU adapter';
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

export function renderSidebarHtml(state) {
  const alertCount = state.activeAlerts?.length ?? 0;
  const groups = NAV_GROUPS.map((group) => {
    const items = group.items.map((item) => {
      const active = state.page === item.id;
      const badge = item.id === 'alerts' && alertCount > 0 ? `<span class="nav-badge">${alertCount}</span>` : '';
      return `<button type="button" class="nav-item ${active ? 'active' : ''}" data-page="${item.id}" ${active ? 'aria-current="page"' : ''}>${icon(item.icon)}<span class="nav-text">${item.label}</span>${badge}</button>`;
    }).join('');
    return `<div class="nav-group"><p class="nav-label">${group.label}</p>${items}</div>`;
  }).join('');

  const statusState = state.status?.state ?? 'starting';
  return `
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-dasharray="70 24" stroke-linecap="round"/><circle cx="20" cy="20" r="5" fill="currentColor"/></svg>
      </div>
      <div><div class="brand-word">VOID<span class="brand-dot">.</span></div><div class="brand-sub">System intelligence</div></div>
    </div>
    <nav class="nav" aria-label="Sections">${groups}</nav>
    <div class="sidebar-foot">
      <div class="foot-row"><span class="foot-dot ${esc(statusState)}"></span><span id="sidebar-live-text" class="foot-text">${liveLabel(state.status)}</span></div>
      <p class="foot-note">Local telemetry · Windows APIs<br>v${esc(state.appInfo?.version ?? '1.1.0')}</p>
    </div>`;
}

export function renderAlertBarHtml(state) {
  const alerts = state.activeAlerts ?? [];
  if (alerts.length === 0) return { hidden: true, html: '', className: '' };
  const worst = alerts.some((alert) => alert.severity === 'warning') ? 'warning' : 'info';
  const titles = alerts.map((alert) => alert.title).join(' · ');
  return {
    hidden: false,
    className: worst,
    html: `<span class="alert-bar-icon" aria-hidden="true">!</span><span class="alert-bar-text">${esc(titles)}</span><button type="button" class="alert-bar-link" data-action="nav" data-page="alerts">View alerts</button>`,
  };
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export function renderOverviewLive(state) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    return `<div class="panel empty-hero"><span class="spinner"></span><h2>Waiting for the first live sample</h2><p>VOID is reading CPU, memory, GPU, disk, network, and process data from Windows APIs.</p></div>`;
  }
  const sys = snapshot.system;
  const cpu = sys.cpu;
  const mem = sys.memory;
  const adapters = snapshot.adapters ?? [];
  const cores = Array.isArray(cpu.perCore) ? cpu.perCore : [];
  const top = topProcesses(snapshot, 8);
  const hist = state.liveHistory ?? { cpu: [], mem: [], disk: [], gpu: [] };
  const busiest = adapters.reduce((best, adapter) => ((adapter.utilizationPercent ?? 0) > (best?.utilizationPercent ?? -1) ? adapter : best), null);
  const caps = snapshot.capabilities ?? {};
  const disk = snapshot.disk ?? { available: false };
  const network = snapshot.network ?? { available: false };
  const cpuValue = num(cpu.utilizationPercent) !== null ? cpu.utilizationPercent.toFixed(1) : '—';
  const memValue = num(mem.utilizationPercent) !== null ? mem.utilizationPercent.toFixed(1) : '—';
  const gpuValue = busiest && num(busiest.utilizationPercent) !== null ? busiest.utilizationPercent.toFixed(1) : '—';

  const gpuMinis = adapters.length
    ? adapters.map((adapter) => {
        const used = num(adapter.memoryUsedBytes);
        const total = num(adapter.memoryTotalBytes);
        const memPct = used !== null && total !== null && total > 0 ? (used / total) * 100 : null;
        const tone = adapter.vendor === 'NVIDIA' ? 'mint' : adapter.vendor === 'AMD' ? 'red' : 'blue';
        return `<div class="gpu-mini">
          <div class="gpu-mini-head"><span class="gpu-mini-name">${esc(adapter.name)}</span><span class="mono">${formatPercent(adapter.utilizationPercent)}</span></div>
          ${meter(adapter.utilizationPercent, `${tone} thin`)}
          <div class="gpu-mini-sub muted">${memPct !== null ? `${formatBytes(used)} / ${formatBytes(total)} dedicated` : 'Adapter memory counter unavailable'}</div>
        </div>`;
      }).join('')
    : '<p class="muted small">DXGI reported no hardware adapters.</p>';

  const coreGrid = cores.length
    ? `<div class="core-grid">${cores.map((value, index) => `<div class="core">
        <span class="core-label mono">${String(index).padStart(2, '0')}</span>${meter(value, 'thin mint')}<span class="core-value mono">${Math.round(value)}%</span>
      </div>`).join('')}</div>`
    : '<p class="muted small">Per-core usage is unavailable in this sample.</p>';

  const commitKnown = num(mem.committedBytes) !== null && num(mem.commitLimitBytes) !== null;
  const capItems = [
    ['GPU engine counters', caps.gpuEngineCounters], ['Adapter memory counters', caps.adapterMemoryCounters],
    ['Disk counters', caps.diskCounters], ['Network counters', caps.networkCounters],
    ['Per-core CPU', caps.cpuPerCore], ['DXGI adapters', caps.dxgi],
  ];

  return `
    <div class="metric-grid">
      <article class="card metric-card">
        <div class="card-top"><span class="card-label">Processor</span><span class="chip subtle">${cores.length || cpu.logicalProcessors} logical</span></div>
        <div class="metric-value" id="overview-cpu-value">${cpuValue}<span>%</span></div>
        <p class="metric-caption">${esc(cpu.name)}</p>
        ${spark(hist.cpu, 'mint')}
        ${coreGrid}
      </article>
      <article class="card metric-card">
        <div class="card-top"><span class="card-label">Physical memory</span><span class="chip subtle">${formatBytes(mem.totalBytes)}</span></div>
        <div class="metric-value">${memValue}<span>%</span></div>
        <p class="metric-caption">${formatBytes(mem.usedBytes)} used · ${formatBytes(mem.availableBytes)} available</p>
        ${meter(mem.utilizationPercent, 'blue')}
        ${spark(hist.mem, 'blue')}
        <div class="kv-row"><span>Commit charge</span><span>${commitKnown ? `${formatBytes(mem.committedBytes)} of ${formatBytes(mem.commitLimitBytes)}` : 'Unavailable'}</span></div>
        ${commitKnown ? meter(mem.commitUtilizationPercent, 'violet thin') : ''}
        <p class="metric-caption">${formatUptime(sys.uptimeSec)} uptime · ${sys.processCount} processes · ${sys.threadCount} threads</p>
      </article>
      <article class="card metric-card">
        <div class="card-top"><span class="card-label">Graphics</span><span class="chip subtle">${adapters.length} adapter${adapters.length === 1 ? '' : 's'}</span></div>
        <div class="metric-value">${gpuValue}<span>%</span></div>
        <p class="metric-caption">${busiest ? `${esc(busiest.vendor)} · busiest adapter` : 'No hardware GPU adapters detected'}</p>
        ${spark(hist.gpu, 'amber')}
        <div id="overview-gpu-list" class="gpu-mini-list">${gpuMinis}</div>
      </article>
      <article class="card metric-card">
        <div class="card-top"><span class="card-label">Storage &amp; network</span><span class="chip subtle">live rates</span></div>
        <div class="duo-stats">
          <div class="duo">
            <span class="duo-label">Disk active</span>
            <span class="duo-value mono">${disk.available ? formatPercent(disk.activePercent) : 'Unavailable'}</span>
            ${disk.available ? meter(disk.activePercent, 'amber thin') : ''}
            <span class="muted small">${disk.available ? `Read ${rate(disk.readBytesPerSec)} · Write ${rate(disk.writeBytesPerSec)}` : 'Windows disk counters did not respond.'}</span>
          </div>
          <div class="duo">
            <span class="duo-label">Network</span>
            <span class="duo-value mono">${network.available ? `↓ ${rate(network.receivedBytesPerSec)}` : 'Unavailable'}</span>
            <span class="muted small">${network.available ? `↑ ${rate(network.sentBytesPerSec)}` : 'Windows network counters did not respond.'}</span>
            ${network.available && (network.adapters ?? []).length ? `<div class="net-adapters">${network.adapters.slice(0, 3).map((name) => `<span class="chip tiny">${esc(name)}</span>`).join('')}</div>` : ''}
          </div>
        </div>
        <p class="metric-caption">Rates are totals for the latest one-second sample.</p>
      </article>
    </div>

    <div class="split-2">
      <section class="panel flush">
        <div class="panel-head">
          <div><h2>Top processes</h2><p>Highest CPU use in the latest sample.</p></div>
          <button type="button" class="btn ghost small" data-action="nav" data-page="processes">All processes →</button>
        </div>
        <div class="table-wrap">
          <table class="data-table" id="overview-top-processes">
            <thead><tr><th>Process</th><th class="num">CPU</th><th class="num">Memory</th><th class="num">GPU</th></tr></thead>
            <tbody>${top.length ? top.map((proc) => `<tr class="clickable" data-action="open-process" data-pid="${proc.pid}">
              <td><div class="proc-inline"><span class="proc-glyph small">${esc(String(proc.name ?? '?').charAt(0).toUpperCase())}</span><span class="proc-name">${esc(proc.name)}</span><span class="muted mono">${proc.pid}</span></div></td>
              <td class="num mono">${formatPercent(proc.cpuPercent)}</td>
              <td class="num mono">${formatBytes(proc.memoryBytes)}</td>
              <td class="num mono">${formatPercent(proc.gpuPercent)}</td></tr>`).join('') : '<tr class="empty-row"><td colspan="4">No processes in the latest sample.</td></tr>'}</tbody>
          </table>
        </div>
      </section>

      <div class="stack">
        <section class="panel">
          <div class="panel-head"><div><h2>This machine</h2><p>Identity and session facts.</p></div></div>
          <dl class="facts">
            <div><dt>Host</dt><dd>${esc(sys.hostname)}</dd></div>
            <div><dt>System</dt><dd>${esc(sys.osName)} ${esc(sys.osVersion)} · build ${esc(sys.osBuild)}</dd></div>
            <div><dt>Processor</dt><dd>${cpu.physicalCores ?? '—'} cores · ${cpu.logicalProcessors} logical${num(cpu.clockMhz) !== null ? ` · ${cpu.clockMhz} MHz nominal` : ''}</dd></div>
            <div><dt>Uptime</dt><dd>${formatUptime(sys.uptimeSec)}</dd></div>
            <div><dt>Helper PID</dt><dd class="mono">${snapshot.voidAgentPid ?? snapshot.debAgentPid ?? '—'}</dd></div>
            <div><dt>Sample time</dt><dd class="mono">${formatClockTime(snapshot.timestamp)}</dd></div>
          </dl>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>Sensor status</h2><p>Unavailable sensors stay marked, never zero.</p></div></div>
          <div class="cap-list">${capItems.map(([label, ok]) => `<span class="cap ${ok ? 'ok' : 'off'}"><span class="cap-dot"></span>${label}</span>`).join('')}</div>
          ${(snapshot.warnings ?? []).length ? `<div class="warning-list">${snapshot.warnings.map((warning) => `<p>${esc(warning)}</p>`).join('')}</div>` : ''}
        </section>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

export function renderProcessRows(state) {
  const snapshot = state.snapshot;
  const all = snapshot?.processes ?? [];
  const list = filterAndSortProcesses(all, {
    query: state.processQuery, gpuOnly: state.gpuOnly, sortKey: state.sortKey, sortDir: state.sortDir,
  });
  const html = list.length
    ? list.map((proc) => {
        const hasPath = proc.pathStatus === 'ok' && Boolean(proc.path);
        const pathText = proc.path
          ? proc.path
          : proc.pathStatus === 'denied'
            ? 'Executable path denied by Windows'
            : 'Executable path unavailable';
        const selected = state.selectedPid === proc.pid ? 'selected' : '';
        return `<tr class="clickable ${selected}" data-pid="${proc.pid}" data-key="${proc.pid}" data-has-path="${hasPath ? 'true' : 'false'}">
          <td><div class="proc-inline"><span class="proc-glyph">${esc(String(proc.name ?? '?').charAt(0).toUpperCase())}</span><div class="proc-text"><span class="proc-name">${esc(proc.name)}</span><span class="proc-sub">${esc(pathText)}</span></div></div></td>
          <td class="mono">${proc.pid}</td>
          <td class="num mono">${formatPercent(proc.cpuPercent)}</td>
          <td class="num mono">${formatBytes(proc.memoryBytes)}</td>
          <td class="num mono cell-gpu">${formatPercent(proc.gpuPercent)}</td>
          <td class="num mono">${ioRateText(proc)}</td>
          <td class="num mono">${proc.threads}</td></tr>`;
      }).join('')
    : '<tr class="empty-row"><td colspan="7">No processes match this filter. Clear the search or turn off the GPU filter.</td></tr>';
  const activeFilters = [state.processQuery ? `search “${state.processQuery}”` : '', state.gpuOnly ? 'GPU active only' : ''].filter(Boolean);
  return {
    html,
    count: `${list.length} of ${all.length} processes`,
    footer: activeFilters.length ? `Filtered by ${activeFilters.join(' and ')}. Click a row to inspect it.` : 'Click a row to inspect it. Values refresh every second.',
  };
}

export function renderInspectorHtml(state, proc, guard) {
  if (!proc) {
    return `<div class="inspector-empty">
      <div class="empty-orbit" aria-hidden="true"></div>
      <h2>Select a process</h2>
      <p>Choose a row to see its executable path, owner, GPU use, and guarded actions.</p>
      <p class="muted small">VOID never ends a process without a confirmation dialog.</p>
    </div>`;
  }
  const key = `${proc.pid}:${proc.startTime ?? ''}`;
  const hasPath = proc.pathStatus === 'ok' && Boolean(proc.path);
  const adapters = state.snapshot?.adapters ?? [];
  const memory = state.snapshot?.system?.memory;
  const memPercent = memory && memory.totalBytes > 0 && num(proc.memoryBytes) !== null ? (proc.memoryBytes / memory.totalBytes) * 100 : null;
  const engines = Array.isArray(proc.gpuEngines) ? proc.gpuEngines.slice(0, 4) : [];
  const engineHtml = engines.length
    ? `<div class="chip-row">${engines.map((engine) => `<span class="chip tiny">${formatEngineType(engine.engineType)} ${formatPercent(engine.percent)}${adapters.length > 1 ? ` · ${esc(adapterName(state.snapshot, engine.luid))}` : ''}</span>`).join('')}</div>`
    : '<span class="muted small">No GPU engine activity in the latest sample.</span>';

  const inspection = state.inspect && state.inspect.key === key ? state.inspect : null;
  let inspectHtml = '';
  if (inspection?.loading) {
    inspectHtml = '<div class="inspect-loading"><span class="spinner"></span>Reading owner, command line, signature, and SHA-256…</div>';
  } else if (inspection?.error) {
    inspectHtml = `<div class="notice error">${esc(inspection.error)}</div>`;
  } else if (inspection?.data) {
    const d = inspection.data;
    const sig = signatureInfo(d.signature);
    const hash = d.sha256 || '';
    const command = d.commandLine || '';
    inspectHtml = `
      <dl class="facts compact">
        <div><dt>Owner</dt><dd>${esc(d.owner || 'Unavailable')}</dd></div>
        <div><dt>Description</dt><dd>${esc(d.description || 'Unavailable')}</dd></div>
        <div><dt>Publisher</dt><dd>${esc(d.companyName || 'Unavailable')}</dd></div>
        <div><dt>Version</dt><dd>${esc(d.fileVersion || d.productVersion || 'Unavailable')}</dd></div>
        <div><dt>Signature</dt><dd><span class="sig-chip ${sig.cls}">${sig.label}</span> <span class="muted mono small">${esc(d.signatureHresult)}</span></dd></div>
        <div><dt>File size</dt><dd>${formatBytes(d.fileSizeBytes)}</dd></div>
      </dl>
      <div class="code-block">
        <div class="code-head"><span>Command line</span><button type="button" class="btn tiny ghost" data-action="copy" data-copy-target="inspect-command" ${command ? '' : 'disabled'}>Copy</button></div>
        <code id="inspect-command" class="code-value">${esc(command || 'Unavailable')}</code>
      </div>
      <div class="code-block">
        <div class="code-head"><span>SHA-256</span><button type="button" class="btn tiny ghost" data-action="copy" data-copy-target="inspect-sha" ${hash ? '' : 'disabled'}>Copy</button></div>
        <code id="inspect-sha" class="code-value hash">${esc(hash || 'Unavailable')}</code>
      </div>
      <p class="fine-print">${esc(d.note || 'A valid signature and a hash describe the file on disk. They do not prove that software is safe.')}</p>`;
  } else {
    inspectHtml = '<p class="muted small">Not inspected yet. VOID reads the owner, command line, file signature, and SHA-256 on demand.</p>';
  }

  return `
    <div class="inspector-head"><span class="card-label">Process inspector</span><span class="chip subtle mono">PID ${proc.pid}</span></div>
    <h2 id="inspector-name" class="inspector-name">${esc(proc.name)}</h2>

    <div class="inspector-section">
      <p class="section-label">Executable</p>
      ${hasPath
        ? `<code class="path" id="inspector-path">${esc(proc.path)}</code>
           <div class="btn-row"><button type="button" class="btn small" id="btn-copy-path" data-action="copy-path">Copy path</button><button type="button" class="btn small ghost" id="btn-show-folder" data-action="show-folder">Show in folder</button></div>`
        : `<p class="notice ${proc.pathStatus === 'denied' ? 'warn' : ''}">${proc.pathStatus === 'denied' ? 'Windows denied access to this process path. Run VOID as administrator to read more paths.' : 'Windows did not return an executable path for this process.'}</p>`}
    </div>

    <div class="inspector-section">
      <p class="section-label">Live activity</p>
      <div class="stat-grid">
        <div class="stat"><span class="stat-label">CPU</span><span class="stat-value mono">${formatPercent(proc.cpuPercent)}</span>${meter(proc.cpuPercent, 'mint thin')}${num(proc.cpuUserPercent) !== null ? `<span class="stat-sub">${formatPercent(proc.cpuUserPercent)} user · ${formatPercent(proc.cpuSystemPercent)} kernel</span>` : ''}</div>
        <div class="stat"><span class="stat-label">Memory</span><span class="stat-value mono">${formatBytes(proc.memoryBytes)}</span>${memPercent !== null ? meter(memPercent, 'blue thin') : ''}<span class="stat-sub">Working set ${formatBytes(proc.workingSetBytes)}</span></div>
        <div class="stat"><span class="stat-label">GPU</span><span class="stat-value mono">${formatPercent(proc.gpuPercent)}</span>${meter(proc.gpuPercent, 'amber thin')}<span class="stat-sub">${engines.length ? 'Engine attribution below' : 'No engine activity'}</span></div>
        <div class="stat"><span class="stat-label">Threads</span><span class="stat-value mono">${proc.threads}</span><span class="stat-sub">I/O read ${rate(proc.ioReadBytesPerSec)}</span><span class="stat-sub">I/O write ${rate(proc.ioWriteBytesPerSec)}</span></div>
      </div>
      <dl class="facts compact">
        <div><dt>User</dt><dd>${esc(proc.user || 'Unavailable')}</dd></div>
        <div><dt>Started</dt><dd class="mono">${formatDateTime(proc.startTime)}</dd></div>
        <div><dt>Parent PID</dt><dd class="mono">${proc.ppid}</dd></div>
      </dl>
      <div class="inspector-sub"><p class="section-label">GPU engines</p>${engineHtml}</div>
    </div>

    <div class="inspector-section guard-section">
      <button type="button" class="btn danger" id="btn-end-task" data-action="end-task" ${guard?.allowed ? '' : 'disabled'}>End task</button>
      <p id="end-help" class="end-help ${guard?.allowed ? '' : 'blocked'}">${guard?.allowed ? 'VOID asks for confirmation before ending a process. Unsaved work will be lost.' : esc(guard?.message || 'VOID will not end this process.')}</p>
    </div>

    <div class="inspector-section">
      <div class="section-head"><p class="section-label">File &amp; owner inspection</p><button type="button" class="btn small ghost" id="btn-inspect-file" data-action="inspect-file">${inspection?.data ? 'Inspect again' : 'Inspect'}</button></div>
      ${inspectHtml}
    </div>`;
}

// ---------------------------------------------------------------------------
// Process tree
// ---------------------------------------------------------------------------

export function renderTreeHtml(state) {
  const tree = buildProcessTree(state.snapshot?.processes ?? []);
  const collapsed = state.collapsed ?? new Set();
  const rows = [];
  let skipDepth = null;
  for (const row of tree.rows) {
    if (skipDepth !== null) {
      if (row.depth > skipDepth) continue;
      skipDepth = null;
    }
    rows.push(row);
    if (row.hasChildren && collapsed.has(row.proc.pid)) skipDepth = row.depth;
  }
  const summary = `<span><strong>${tree.total}</strong> processes</span><span><strong>${rows.length}</strong> visible</span><span><strong>${tree.orphanCount}</strong> orphan root${tree.orphanCount === 1 ? '' : 's'}</span><span class="muted">Orphans have a parent PID that is no longer running. Click a row to open it in Processes.</span>`;
  const html = rows.length
    ? rows.map((row) => {
        const proc = row.proc;
        const isCollapsed = collapsed.has(proc.pid);
        const toggle = row.hasChildren
          ? `<button type="button" class="tree-toggle" data-action="tree-toggle" data-pid="${proc.pid}" aria-label="${isCollapsed ? 'Expand' : 'Collapse'} children of ${esc(proc.name)}" aria-expanded="${isCollapsed ? 'false' : 'true'}">${isCollapsed ? '▸' : '▾'}</button>`
          : '<span class="tree-toggle leaf" aria-hidden="true"></span>';
        return `<div class="tree-row ${state.selectedPid === proc.pid ? 'selected' : ''} ${row.depth === 0 ? 'root' : ''}" data-pid="${proc.pid}" data-depth="${row.depth}" data-action="open-process" style="--depth:${row.depth}">
          ${toggle}
          <span class="proc-glyph small">${esc(String(proc.name ?? '?').charAt(0).toUpperCase())}</span>
          <span class="tree-name">${esc(proc.name)}</span>
          <span class="tree-pid mono">${proc.pid}</span>
          ${row.orphan ? '<span class="chip tiny warn">orphan</span>' : ''}
          ${row.hasChildren ? `<span class="chip tiny subtle">${isCollapsed ? 'collapsed' : 'parent'}</span>` : ''}
          <span class="tree-spacer"></span>
          <span class="tree-metric mono">${formatPercent(proc.cpuPercent)} CPU</span>
          <span class="tree-metric mono">${formatBytes(proc.memoryBytes)}</span>
        </div>`;
      }).join('')
    : '<div class="empty-block">No processes are available yet. Waiting for a live sample.</div>';
  return { summary, html };
}

// ---------------------------------------------------------------------------
// GPU
// ---------------------------------------------------------------------------

export function renderGpuLiveHtml(state) {
  const snapshot = state.snapshot;
  if (!snapshot) return '<div class="panel empty-hero"><span class="spinner"></span><h2>Waiting for GPU telemetry</h2><p>The first live sample has not arrived yet.</p></div>';
  const adapters = snapshot.adapters ?? [];
  if (!adapters.length) return '<div class="panel empty-block">DXGI reported no hardware GPU adapters on this PC.</div>';

  const cards = adapters.map((adapter, index) => {
    const used = num(adapter.memoryUsedBytes);
    const total = num(adapter.memoryTotalBytes);
    const sharedUsed = num(adapter.sharedMemoryUsedBytes);
    const sharedTotal = num(adapter.sharedMemoryTotalBytes);
    const memPct = used !== null && total !== null && total > 0 ? (used / total) * 100 : null;
    const sharedPct = sharedUsed !== null && sharedTotal !== null && sharedTotal > 0 ? (sharedUsed / sharedTotal) * 100 : null;

    const users = new Map();
    for (const proc of snapshot.processes ?? []) {
      for (const engine of proc.gpuEngines ?? []) {
        if (engine.luid !== adapter.id || !(engine.percent > 0)) continue;
        if (!users.has(proc.pid)) users.set(proc.pid, { pid: proc.pid, name: proc.name, total: 0, engines: new Map() });
        const entry = users.get(proc.pid);
        entry.total += engine.percent;
        const type = formatEngineType(engine.engineType);
        entry.engines.set(type, (entry.engines.get(type) ?? 0) + engine.percent);
      }
    }
    const userList = [...users.values()].sort((a, b) => b.total - a.total).slice(0, 10);
    const engines = adapter.engines ?? [];
    return `<article class="gpu-card">
      <div class="gpu-card-head">
        <div><p class="card-label">GPU ${adapter.adapterIndex ?? index} · ${esc(adapter.vendor)}</p><h2>${esc(adapter.name)}</h2></div>
        <div class="gpu-big mono">${formatPercent(adapter.utilizationPercent)}</div>
      </div>
      ${meter(adapter.utilizationPercent, 'mint')}
      <div class="gpu-vitals">
        <div class="vital"><span class="vital-label">Dedicated memory</span><span class="vital-value mono">${memPct !== null ? `${formatBytes(used)} / ${formatBytes(total)}` : 'Unavailable'}</span>${memPct !== null ? meter(memPct, 'blue thin') : ''}</div>
        <div class="vital"><span class="vital-label">Shared memory</span><span class="vital-value mono">${sharedUsed !== null ? `${formatBytes(sharedUsed)}${sharedTotal !== null ? ` / ${formatBytes(sharedTotal)}` : ''}` : 'Unavailable'}</span>${sharedPct !== null ? meter(sharedPct, 'violet thin') : ''}</div>
      </div>
      <div class="gpu-section">
        <p class="section-label">Engine load</p>
        ${engines.length ? `<div class="engine-list">${engines.map((engine) => `<div class="engine-row"><span>${formatEngineType(engine.engineType)}</span><span class="mono">${formatPercent(engine.utilizationPercent)}</span>${meter(engine.utilizationPercent, 'amber thin')}</div>`).join('')}</div>` : '<p class="muted small">No engine reported load above 0.0% for this adapter in the latest sample.</p>'}
      </div>
      <div class="gpu-section">
        <p class="section-label">Processes using this adapter</p>
        ${userList.length ? `<div class="table-wrap"><table class="data-table compact-table"><thead><tr><th>Process</th><th>Engines</th><th class="num">Load</th></tr></thead><tbody>${userList.map((entry) => `<tr class="clickable" data-action="open-process" data-pid="${entry.pid}"><td><span class="proc-name">${esc(entry.name)}</span> <span class="muted mono">${entry.pid}</span></td><td>${[...entry.engines.entries()].sort((a, b) => b[1] - a[1]).map(([type, pct]) => `<span class="chip tiny">${esc(type)} ${formatPercent(pct)}</span>`).join(' ')}</td><td class="num mono">${formatPercent(entry.total)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">No process reported GPU engine activity for this adapter in the latest sample.</p>'}
      </div>
    </article>`;
  }).join('');

  return `<div class="notice info gpu-note">Windows does not expose per-process VRAM. VOID shows per-process GPU <strong>engine utilization</strong> and adapter-level memory only. Process totals can exceed 100% when a process uses several engines at once.</div><div class="gpu-grid">${cards}</div>`;
}

// ---------------------------------------------------------------------------
// Hardware
// ---------------------------------------------------------------------------

export function renderHardwareHtml(state) {
  const snapshot = state.snapshot;
  if (!snapshot) return '<div class="panel empty-hero"><span class="spinner"></span><h2>Waiting for hardware telemetry</h2><p>The first live sample has not arrived yet.</p></div>';
  const sys = snapshot.system;
  const cpu = sys.cpu;
  const mem = sys.memory;
  const cores = Array.isArray(cpu.perCore) ? cpu.perCore : [];
  const disk = snapshot.disk ?? { available: false };
  const network = snapshot.network ?? { available: false };
  return `
    <section class="panel">
      <div class="panel-head"><div><h2>Processor</h2><p>${esc(cpu.name)}</p></div><span class="chip subtle">${formatPercent(cpu.utilizationPercent)} now</span></div>
      <dl class="facts">
        <div><dt>Physical cores</dt><dd>${cpu.physicalCores ?? 'Unavailable'}</dd></div>
        <div><dt>Logical processors</dt><dd>${cpu.logicalProcessors}</dd></div>
        <div><dt>Nominal clock</dt><dd>${num(cpu.clockMhz) !== null ? `${cpu.clockMhz} MHz` : 'Unavailable'}</dd></div>
      </dl>
      ${cores.length ? `<div class="core-grid wide">${cores.map((value, index) => `<div class="core"><span class="core-label mono">Core ${String(index).padStart(2, '0')}</span>${meter(value, 'mint thin')}<span class="core-value mono">${Math.round(value)}%</span></div>`).join('')}</div>` : '<p class="muted small">Per-core CPU counters are unavailable.</p>'}
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2>Memory</h2><p>Physical RAM and commit charge.</p></div><span class="chip subtle">${formatPercent(mem.utilizationPercent)} used</span></div>
      <div class="stat-grid">
        <div class="stat"><span class="stat-label">Installed</span><span class="stat-value mono">${formatBytes(mem.totalBytes)}</span></div>
        <div class="stat"><span class="stat-label">In use</span><span class="stat-value mono">${formatBytes(mem.usedBytes)}</span>${meter(mem.utilizationPercent, 'blue thin')}</div>
        <div class="stat"><span class="stat-label">Available</span><span class="stat-value mono">${formatBytes(mem.availableBytes)}</span></div>
        <div class="stat"><span class="stat-label">Commit charge</span><span class="stat-value mono">${num(mem.committedBytes) !== null && num(mem.commitLimitBytes) !== null ? formatBytes(mem.committedBytes) : 'Unavailable'}</span>${num(mem.commitUtilizationPercent) !== null ? meter(mem.commitUtilizationPercent, 'violet thin') : ''}<span class="stat-sub">${num(mem.commitLimitBytes) !== null ? `Limit ${formatBytes(mem.commitLimitBytes)} · ${formatBytes(mem.commitAvailableBytes)} available` : ''}</span></div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2>Graphics adapters</h2><p>DXGI adapter memory and PDH usage.</p></div><span class="chip subtle">${(snapshot.adapters ?? []).length} found</span></div>
      ${(snapshot.adapters ?? []).length ? `<div class="table-wrap"><table class="data-table compact-table"><thead><tr><th>Adapter</th><th>Vendor</th><th class="num">Dedicated total</th><th class="num">Dedicated used</th><th class="num">Shared total</th></tr></thead><tbody>${snapshot.adapters.map((adapter) => `<tr><td><span class="strong">${esc(adapter.name)}</span></td><td>${esc(adapter.vendor)}</td><td class="num mono">${formatBytes(adapter.memoryTotalBytes)}</td><td class="num mono">${num(adapter.memoryUsedBytes) !== null ? formatBytes(adapter.memoryUsedBytes) : 'Unavailable'}</td><td class="num mono">${num(adapter.sharedMemoryTotalBytes) !== null ? formatBytes(adapter.sharedMemoryTotalBytes) : 'Unavailable'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">No hardware adapters detected.</p>'}
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2>Storage &amp; network</h2><p>Aggregate rates from Windows performance counters.</p></div></div>
      <div class="stat-grid">
        <div class="stat"><span class="stat-label">Disk active</span><span class="stat-value mono">${disk.available ? formatPercent(disk.activePercent) : 'Unavailable'}</span>${disk.available ? meter(disk.activePercent, 'amber thin') : ''}<span class="stat-sub">${disk.available ? `Read ${rate(disk.readBytesPerSec)} · Write ${rate(disk.writeBytesPerSec)}` : 'No disk counter data'}</span></div>
        <div class="stat"><span class="stat-label">Network received</span><span class="stat-value mono">${network.available ? rate(network.receivedBytesPerSec) : 'Unavailable'}</span></div>
        <div class="stat"><span class="stat-label">Network sent</span><span class="stat-value mono">${network.available ? rate(network.sentBytesPerSec) : 'Unavailable'}</span></div>
        <div class="stat"><span class="stat-label">Interfaces counted</span><span class="stat-value small-value">${network.available && (network.adapters ?? []).length ? network.adapters.map((name) => `<span class="chip tiny">${esc(name)}</span>`).join(' ') : 'None'}</span></div>
      </div>
      <p class="fine-print">Per-volume capacity is not collected yet. Network totals skip loopback, virtual, VPN, and duplicate “_2”-style interface instances.</p>
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2>Data sources</h2><p>Every live value comes from a native Windows API.</p></div></div>
      <dl class="facts compact">
        <div><dt>CPU</dt><dd>${esc(snapshot.sources?.cpu ?? '—')}</dd></div>
        <div><dt>Per-core</dt><dd>${esc(snapshot.sources?.cpuPerCore ?? 'Unavailable')}</dd></div>
        <div><dt>Memory</dt><dd>${esc(snapshot.sources?.memory ?? '—')}</dd></div>
        <div><dt>GPU</dt><dd>${esc(snapshot.sources?.gpu ?? '—')}</dd></div>
        <div><dt>Adapters</dt><dd>${esc(snapshot.sources?.adapters ?? '—')}</dd></div>
        <div><dt>Disk</dt><dd>${esc(snapshot.sources?.disk ?? 'Unavailable')}</dd></div>
        <div><dt>Network</dt><dd>${esc(snapshot.sources?.network ?? 'Unavailable')}</dd></div>
      </dl>
    </section>`;
}

// ---------------------------------------------------------------------------
// Startup, services, applications, advisor
// ---------------------------------------------------------------------------

function loadingRow(colspan, label) {
  return `<tr class="empty-row"><td colspan="${colspan}"><span class="spinner small"></span>${esc(label)}</td></tr>`;
}

export function renderStartupPageHtml(state) {
  const slot = state.inventory.startup;
  const data = slot.data;
  const rows = data?.entries ?? [];
  const enabled = rows.filter((entry) => entry.enabled).length;
  const disabled = rows.filter((entry) => !entry.enabled).length;
  const protectedCount = rows.filter((entry) => entry.protected).length;
  let body = '';
  if (!data && slot.loading) body = loadingRow(6, 'Reading registry startup entries…');
  else if (!data && slot.error) body = `<tr class="empty-row error-row"><td colspan="6">${esc(slot.error)}</td></tr>`;
  else if (data) {
    body = rows.length
      ? rows.map((entry) => {
          const isBusy = state.startupBusyId === entry.id;
          const adminBlocked = entry.requiresAdmin && !data.elevated;
          let actionHtml;
          if (isBusy) actionHtml = '<button type="button" class="btn small" disabled><span class="spinner small"></span>Working…</button>';
          else if (entry.enabled) {
            if (entry.protected) actionHtml = '<span class="chip tiny lock">Protected</span>';
            else if (adminBlocked) actionHtml = '<button type="button" class="btn small" disabled title="Run VOID as administrator to change machine startup entries.">Admin required</button>';
            else actionHtml = `<button type="button" class="btn small danger-ghost" data-action="startup-toggle" data-id="${esc(entry.id)}">Disable</button>`;
          } else if (adminBlocked) actionHtml = '<button type="button" class="btn small" disabled title="Run VOID as administrator to restore machine startup entries.">Admin required</button>';
          else actionHtml = `<button type="button" class="btn small" data-action="startup-toggle" data-id="${esc(entry.id)}">Restore</button>`;
          return `<tr data-startup-id="${esc(entry.id)}" class="${entry.enabled ? '' : 'row-muted'}">
            <td><span class="state-chip ${entry.enabled ? 'state-running' : 'state-disabled'}">${entry.enabled ? 'Enabled' : 'Backup'}</span></td>
            <td><div class="strong">${esc(entry.name)}</div><div class="proc-sub">${esc(entry.locationLabel)}${entry.protected ? ' · Protected by VOID' : ''}</div></td>
            <td>${sigChip(entry.signature)}<div class="proc-sub">${esc(entry.publisher || 'Publisher unavailable')}</div></td>
            <td><code class="cmd-inline">${esc(entry.command)}</code></td>
            <td class="mono small">${esc(entry.registryPath)}</td>
            <td class="action-cell">${actionHtml}</td></tr>`;
        }).join('')
      : '<tr class="empty-row"><td colspan="6">No Run or RunOnce startup entries were found.</td></tr>';
  } else body = loadingRow(6, 'Startup entries have not loaded yet.');

  return `
    <div class="notice info"><strong>Reversible by design.</strong> Only registry Run and RunOnce entries are listed. Disabling moves the value into VOID’s backup under <code>HKCU\\Software\\VOID\\StartupBackup</code>; Restore puts it back. Machine entries need administrator rights, and VOID never disables Windows security entries.</div>
    <div class="panel flush" id="startup-panel">
      <div class="panel-head">
        <div><h2>Registry startup entries</h2><p>${data ? `${enabled} enabled · ${disabled} in VOID backup · ${protectedCount} protected${data.elevated ? '' : ' · not elevated'}` : 'Run and RunOnce keys for this user and this PC.'}</p></div>
        <div class="btn-row"><button type="button" class="btn small ghost" data-action="inventory-refresh" data-kind="startup" ${slot.loading ? 'disabled' : ''}>${slot.loading ? 'Refreshing…' : 'Refresh'}</button></div>
      </div>
      ${slot.error && data ? `<div class="notice error inline-notice">${esc(slot.error)}</div>` : ''}
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Status</th><th>Entry</th><th>Signature &amp; publisher</th><th>Command</th><th>Registry key</th><th></th></tr></thead>
          <tbody id="startup-body">${body}</tbody>
        </table>
      </div>
    </div>
    <p class="fine-print">Not listed yet: Startup folders, scheduled tasks, and packaged-app startup tasks. Startup signature checks use Windows WinVerifyTrust without online revocation lookups.</p>`;
}

function filteredServices(state) {
  const rows = state.inventory.services.data?.services ?? [];
  const query = state.servicesQuery.trim().toLowerCase();
  return rows.filter((service) => {
    if (state.servicesState !== 'all' && service.state !== state.servicesState) return false;
    if (state.servicesStart !== 'all' && service.startType !== state.servicesStart) return false;
    if (!query) return true;
    return `${service.displayName}\n${service.name}\n${service.description}\n${service.binaryPath}\n${service.account}`.toLowerCase().includes(query);
  });
}

export function renderServicesRows(state) {
  const slot = state.inventory.services;
  const data = slot.data;
  if (!data && slot.loading) return loadingRow(6, 'Reading Windows services…');
  if (!data && slot.error) return `<tr class="empty-row error-row"><td colspan="6">${esc(slot.error)}</td></tr>`;
  if (!data) return loadingRow(6, 'Services have not loaded yet.');
  const rows = filteredServices(state);
  return rows.length
    ? rows.map((service) => {
        const description = service.description ? service.description.replace(/\s+/g, ' ').trim() : '';
        return `<tr data-service-id="${esc(service.name)}">
          <td><div class="strong">${esc(service.displayName)}</div><div class="proc-sub">${esc(service.name)}${description ? ` · ${esc(description.length > 130 ? `${description.slice(0, 127)}…` : description)}` : ''}</div></td>
          <td><span class="state-chip state-${esc(service.state)}">${stateLabel(service.state)}</span></td>
          <td>${startTypeLabel(service.startType, service.delayedAutoStart)}</td>
          <td class="mono">${service.pid ?? '—'}</td>
          <td>${esc(service.account || '—')}</td>
          <td><code class="cmd-inline">${esc(service.binaryPath || 'Unavailable')}</code></td></tr>`;
      }).join('')
    : '<tr class="empty-row"><td colspan="6">No services match these filters.</td></tr>';
}

function renderServicesMeta(state) {
  const data = state.inventory.services.data;
  if (!data) return '';
  const all = data.services ?? [];
  const rows = filteredServices(state);
  const running = all.filter((service) => service.state === 'running').length;
  return `${rows.length} of ${all.length} services · ${running} running · read-only`;
}

export { renderServicesMeta };

export function renderAppsRows(state) {
  const slot = state.inventory.apps;
  const data = slot.data;
  if (!data && slot.loading) return loadingRow(6, 'Reading installed applications…');
  if (!data && slot.error) return `<tr class="empty-row error-row"><td colspan="6">${esc(slot.error)}</td></tr>`;
  if (!data) return loadingRow(6, 'Applications have not loaded yet.');
  const query = state.appsQuery.trim().toLowerCase();
  const rows = (data.apps ?? []).filter((app) => {
    if (state.appsHideSystem && app.systemComponent) return false;
    if (!query) return true;
    return `${app.name}\n${app.publisher}\n${app.version}\n${app.registryPath}\n${app.installLocation}`.toLowerCase().includes(query);
  });
  if (!rows.length) return '<tr class="empty-row"><td colspan="6">No applications match these filters.</td></tr>';
  return rows.map((app) => `<tr data-app-id="${esc(app.id)}">
    <td><div class="strong">${esc(app.name)}</div><div class="proc-sub">${esc(app.registryPath)}</div></td>
    <td>${esc(app.publisher || '—')}</td>
    <td class="mono">${esc(app.version || '—')}</td>
    <td class="num mono">${num(app.estimatedSizeBytes) !== null ? formatBytes(app.estimatedSizeBytes) : '—'}</td>
    <td><span class="chip tiny">${esc(app.scope)}</span> <span class="muted small">${esc(app.registryView)}</span></td>
    <td class="mono">${formatInstallDate(app.installDate)}</td></tr>`).join('');
}

export function renderAppsMeta(state) {
  const data = state.inventory.apps.data;
  if (!data) return '';
  const all = data.apps ?? [];
  const query = state.appsQuery.trim().toLowerCase();
  const visible = all.filter((app) => (!state.appsHideSystem || !app.systemComponent) && (!query || `${app.name}\n${app.publisher}\n${app.version}\n${app.registryPath}\n${app.installLocation}`.toLowerCase().includes(query))).length;
  return `${visible} of ${all.length} entries · ${data.systemComponents ?? 0} system components${state.appsHideSystem ? ' hidden' : ''}`;
}

export function renderServicesPageHtml(state) {
  const slot = state.inventory.services;
  const data = slot.data;
  const option = (value, label, current) => `<option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`;
  return `
    <div class="notice info"><strong>Read-only in v1.1.</strong> VOID lists Windows services and their real state, but does not start, stop, or change service start types. Service changes need a separate guarded workflow with rollback.</div>
    <div class="panel flush">
      <div class="panel-head">
        <div><h2>Windows services</h2><p>${data ? `${(data.services ?? []).length} installed${data.elevated ? '' : ' · not elevated'}` : 'Enumerated from the Windows Service Control Manager.'}</p></div>
        <div class="btn-row"><button type="button" class="btn small ghost" data-action="inventory-refresh" data-kind="services" ${slot.loading ? 'disabled' : ''}>${slot.loading ? 'Refreshing…' : 'Refresh'}</button></div>
      </div>
      <div class="toolbar">
        <div class="search-box"><span class="search-glyph" aria-hidden="true">⌕</span><input id="services-search" type="search" placeholder="Filter services by name, description, account, or path" value="${esc(state.servicesQuery)}" autocomplete="off"></div>
        <select id="services-state" class="select" aria-label="Filter by state">${option('all', 'Any state', state.servicesState)}${option('running', 'Running', state.servicesState)}${option('stopped', 'Stopped', state.servicesState)}${option('paused', 'Paused', state.servicesState)}</select>
        <select id="services-start" class="select" aria-label="Filter by start type">${option('all', 'Any start type', state.servicesStart)}${option('automatic', 'Automatic', state.servicesStart)}${option('manual', 'Manual', state.servicesStart)}${option('disabled', 'Disabled', state.servicesStart)}${option('boot', 'Boot', state.servicesStart)}${option('system', 'System', state.servicesStart)}</select>
        <span class="toolbar-count" id="services-count">${renderServicesMeta(state)}</span>
      </div>
      ${slot.error && data ? `<div class="notice error inline-notice">${esc(slot.error)}</div>` : ''}
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Service</th><th>State</th><th>Start type</th><th>PID</th><th>Account</th><th>Binary path</th></tr></thead><tbody id="services-body">${renderServicesRows(state)}</tbody></table></div>
    </div>`;
}

export function renderAppsPageHtml(state) {
  const slot = state.inventory.apps;
  const data = slot.data;
  return `
    <div class="notice info"><strong>Inventory only.</strong> Entries come from the Windows uninstall registry. VOID does not run uninstallers. Microsoft Store packages are not listed yet.</div>
    <div class="panel flush">
      <div class="panel-head">
        <div><h2>Installed applications</h2><p>${data ? `${(data.apps ?? []).length} uninstall entries` : 'Read from HKLM and HKCU uninstall keys.'}</p></div>
        <div class="btn-row"><button type="button" class="btn small ghost" data-action="inventory-refresh" data-kind="apps" ${slot.loading ? 'disabled' : ''}>${slot.loading ? 'Refreshing…' : 'Refresh'}</button></div>
      </div>
      <div class="toolbar">
        <div class="search-box"><span class="search-glyph" aria-hidden="true">⌕</span><input id="apps-search" type="search" placeholder="Filter by name, publisher, version, or registry key" value="${esc(state.appsQuery)}" autocomplete="off"></div>
        <label class="toggle"><input type="checkbox" id="apps-hide-system" ${state.appsHideSystem ? 'checked' : ''}><span class="toggle-track"></span><span>Hide system components</span></label>
        <span class="toolbar-count" id="apps-count">${renderAppsMeta(state)}</span>
      </div>
      ${slot.error && data ? `<div class="notice error inline-notice">${esc(slot.error)}</div>` : ''}
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Application</th><th>Publisher</th><th>Version</th><th class="num">Size</th><th>Scope</th><th>Installed</th></tr></thead><tbody id="apps-body">${renderAppsRows(state)}</tbody></table></div>
    </div>
    <p class="fine-print">Uninstall strings are kept out of the interface on purpose: v1.1 has no guarded uninstall flow and will not show buttons that cannot work safely.</p>`;
}

function advisorItems(state, tab) {
  if (tab === 'startup') return (state.inventory.startup.data?.entries ?? []).map((entry) => ({ ...entry, kind: 'startup' }));
  if (tab === 'services') return (state.inventory.services.data?.services ?? []).map((service) => ({ ...service, kind: 'service' }));
  return (state.inventory.apps.data?.apps ?? []).filter((app) => !app.systemComponent).map((app) => ({ ...app, kind: 'app' }));
}

export function renderAdvisorPageHtml(state) {
  const tab = state.advisorTab;
  const slot = state.inventory[tab];
  const data = slot?.data;
  const items = advisorItems(state, tab);
  const { results, counts } = adviseAll(items);
  const query = state.advisorQuery.trim().toLowerCase();
  const visible = results.filter((result) => {
    if (!query) return true;
    const item = result.item;
    return `${result.title}\n${item.name ?? ''}\n${item.displayName ?? ''}\n${item.publisher ?? ''}\n${item.command ?? ''}\n${item.binaryPath ?? ''}\n${result.verdict}`.toLowerCase().includes(query);
  });
  const tabs = [['startup', 'Startup entries'], ['services', 'Services'], ['apps', 'Applications']]
    .map(([id, label]) => `<button type="button" role="tab" aria-selected="${tab === id}" class="tab ${tab === id ? 'active' : ''}" data-action="advisor-tab" data-tab="${id}">${label}</button>`).join('');

  let listHtml;
  if (!data && slot?.loading) listHtml = `<div class="empty-block"><span class="spinner small"></span>Reading ${tab} data…</div>`;
  else if (!data && slot?.error) listHtml = `<div class="notice error">${esc(slot.error)}</div>`;
  else if (!data) listHtml = '<div class="empty-block">Data has not loaded yet.</div>';
  else if (!visible.length) listHtml = '<div class="empty-block">Nothing matches this filter.</div>';
  else {
    listHtml = visible.map((result) => {
      const item = result.item;
      let detail = '';
      if (tab === 'startup') detail = item.enabled ? 'Startup entry · enabled' : 'Startup entry · in VOID backup';
      else if (tab === 'services') detail = `Service · ${stateLabel(item.state)} · ${startTypeLabel(item.startType, item.delayedAutoStart)}`;
      else detail = `Application${item.publisher ? ` · ${item.publisher}` : ''}${num(item.estimatedSizeBytes) !== null ? ` · ${formatBytes(item.estimatedSizeBytes)}` : ''}`;
      return `<div class="advisor-row verdict-${result.verdict}" data-verdict="${result.verdict}">
        <span class="verdict-chip v-${result.verdict}">${result.label}</span>
        <div class="advisor-body"><div class="advisor-title">${esc(result.title)}</div><div class="advisor-detail">${esc(detail)} · ${result.confidence} confidence</div><p>${esc(result.reason)}</p><p class="advisor-advice">${esc(result.advice)}</p></div>
      </div>`;
    }).join('');
  }

  return `
    <div class="notice info"><strong>Advice only.</strong> VOID never disables, stops, or removes items from this page. Guidance comes from a local rule catalog plus file metadata. Unrecognized items stay <strong>Unknown</strong>; VOID never calls them optional.</div>
    <div class="panel">
      <div class="panel-head">
        <div><h2>Necessity advisor</h2><p>Choose a category, then read the reason and advice for each item.</p></div>
        <div class="btn-row">${tabs}</div>
      </div>
      <div class="toolbar">
        <div class="search-box"><span class="search-glyph" aria-hidden="true">⌕</span><input id="advisor-search" type="search" placeholder="Filter advice by name, publisher, or verdict" value="${esc(state.advisorQuery)}" autocomplete="off"></div>
        <div id="advisor-counts" class="verdict-counts"><span class="verdict-chip v-essential">Essential ${counts.essential}</span><span class="verdict-chip v-system">System ${counts.system}</span><span class="verdict-chip v-optional">Optional ${counts.optional}</span><span class="verdict-chip v-unknown">Unknown ${counts.unknown}</span></div>
      </div>
      ${slot?.error && data ? `<div class="notice error inline-notice">${esc(slot.error)}</div>` : ''}
      <div id="advisor-list" class="advisor-list">${listHtml}</div>
      <p class="fine-print">Startup advice is specific to startup entries. Services are read-only in v1.1, so service advice never means “disable it here”. Applications are judged as installed software.</p>
    </div>`;
}

// ---------------------------------------------------------------------------
// Alerts, history, settings
// ---------------------------------------------------------------------------

export function renderAlertsPageHtml(state) {
  const active = [...(state.activeAlerts ?? [])].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warning' ? -1 : 1));
  const slot = state.alertHistory;
  const activeHtml = active.length
    ? active.map((alert) => `<article class="alert-card sev-${esc(alert.severity)}">
        <div class="alert-card-head"><span class="sev-chip sev-${esc(alert.severity)}">${alert.severity === 'warning' ? 'Warning' : 'Info'}</span><h3>${esc(alert.title)}</h3><span class="muted mono small">since ${formatClockTime(alert.since)}</span></div>
        <p>${esc(alert.detail)}</p></article>`).join('')
    : `<div class="empty-block"><strong>No active threshold alerts.</strong><br>VOID checks CPU, memory, disk, and GPU thresholds with each live sample. ${state.settings.alertsEnabled ? '' : 'Alerts are currently turned off in Settings.'}</div>`;
  let rowsHtml;
  if (!slot.rows.length && slot.loading) rowsHtml = loadingRow(5, 'Reading alert history…');
  else if (!slot.rows.length && slot.error) rowsHtml = `<tr class="empty-row error-row"><td colspan="5">${esc(slot.error)}</td></tr>`;
  else if (!slot.rows.length) rowsHtml = '<tr class="empty-row"><td colspan="5">No alert events have been recorded yet.</td></tr>';
  else rowsHtml = slot.rows.map((alert) => `<tr>
      <td class="mono">${formatDateTime(alert.time)}</td>
      <td><span class="sev-chip sev-${esc(alert.severity)}">${alert.severity === 'warning' ? 'Warning' : 'Info'}</span></td>
      <td><span class="strong">${esc(alert.title)}</span><div class="proc-sub">${esc(alert.detail)}</div></td>
      <td class="mono num">${num(alert.value) !== null ? formatPercent(alert.value) : '—'}</td>
      <td class="mono num">${num(alert.threshold) !== null ? `${alert.threshold}%` : '—'}</td></tr>`).join('');
  return `
    <section id="alerts-page" class="stack">
      <div class="notice info"><strong>Threshold alerts.</strong> Alerts are checked on every one-second sample. A recorded event is created only when an alert first becomes active; it clears after the value drops 5 points below the threshold. ${state.settings.alertsEnabled ? '' : 'Alerts are currently disabled in Settings.'}</div>
      <section class="panel">
        <div class="panel-head"><div><h2>Active now</h2><p>${active.length ? `${active.length} active alert${active.length === 1 ? '' : 's'}` : 'Nothing is above your thresholds.'}</p></div></div>
        <div id="active-alerts" class="alert-card-list">${activeHtml}</div>
      </section>
      <section class="panel flush">
        <div class="panel-head"><div><h2>Recorded alert events</h2><p>Stored locally in the history database.</p></div><div class="btn-row"><button type="button" class="btn small ghost" data-action="alerts-refresh">Refresh</button></div></div>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Level</th><th>Alert</th><th class="num">Value</th><th class="num">Threshold</th></tr></thead><tbody id="alert-history-body">${rowsHtml}</tbody></table></div>
      </section>
      <p class="fine-print">Current thresholds: CPU ${state.settings.alertCpuPercent}% · Memory ${state.settings.alertMemoryPercent}% · Disk ${state.settings.alertDiskPercent}% · GPU ${state.settings.alertGpuPercent}%.</p>
    </section>`;
}

function chartPath(samples, key, left, right, top, bottom, width, height) {
  const points = [];
  samples.forEach((sample, index) => {
    const value = num(sample[key]);
    if (value === null) return;
    const x = samples.length <= 1 ? left + (width - left - right) / 2 : left + (index / (samples.length - 1)) * (width - left - right);
    const y = top + (1 - clampPercent(value) / 100) * (height - top - bottom);
    points.push([x, y]);
  });
  if (!points.length) return { path: '', points };
  return { path: points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point[0].toFixed(1)} ${point[1].toFixed(1)}`).join(' '), points };
}

function historyChart(samples) {
  const width = 820;
  const height = 250;
  const left = 42;
  const right = 14;
  const top = 14;
  const bottom = 28;
  const grid = [0, 25, 50, 75, 100].map((value) => {
    const y = top + (1 - value / 100) * (height - top - bottom);
    return `<line x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}" class="chart-grid"/><text x="${left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-label">${value}%</text>`;
  }).join('');
  const series = [
    { key: 'cpu', label: 'CPU', color: '#7cf5c4' },
    { key: 'mem', label: 'Memory', color: '#7cc4ff' },
    { key: 'disk', label: 'Disk active', color: '#ffb86b' },
  ];
  const lines = series.map((item) => {
    const data = chartPath(samples, item.key, left, right, top, bottom, width, height);
    if (!data.path) return '';
    const dots = data.points.length === 1 ? `<circle cx="${data.points[0][0].toFixed(1)}" cy="${data.points[0][1].toFixed(1)}" r="4" fill="${item.color}"/>` : '';
    return `<path d="${data.path}" fill="none" stroke="${item.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>${dots}`;
  }).join('');
  const firstTime = samples.length ? formatClockTime(samples[0].ts) : '—';
  const midTime = samples.length ? formatClockTime(samples[Math.floor(samples.length / 2)].ts) : '—';
  const lastTime = samples.length ? formatClockTime(samples[samples.length - 1].ts) : '—';
  const xMid = left + (width - left - right) / 2;
  return `<svg class="history-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="CPU, memory, and disk active history chart">
    ${grid}${lines}
    <text x="${left}" y="${height - 8}" class="chart-label">${firstTime}</text>
    <text x="${xMid}" y="${height - 8}" text-anchor="middle" class="chart-label">${midTime}</text>
    <text x="${width - right}" y="${height - 8}" text-anchor="end" class="chart-label">${lastTime}</text>
  </svg>
  <div class="chart-legend">${series.map((item) => `<span><i style="background:${item.color}"></i>${item.label}</span>`).join('')}</div>`;
}

function historyRangeNote(bucketMs, count) {
  if (!bucketMs) return '';
  return `${count} point${count === 1 ? '' : 's'} · each point averages up to ${bucketMs / 1000}s`;
}

export function renderHistoryPageHtml(state) {
  const ranges = [['15m', '15 min'], ['1h', '1 hour'], ['6h', '6 hours'], ['24h', '24 hours'], ['7d', '7 days']];
  const rangeTabs = ranges.map(([id, label]) => `<button type="button" class="seg ${state.historyRange === id ? 'active' : ''}" data-action="history-range" data-range="${id}">${label}</button>`).join('');
  const data = state.historyData && state.historyData.range === state.historyRange ? state.historyData : null;
  const staleOrLoading = state.historyLoading && !data;
  let chartHtml;
  let samplesTable = '';
  if (data) {
    chartHtml = data.samples.length
      ? historyChart(data.samples)
      : '<div class="empty-block">No samples are stored in this range yet. VOID records a sample every few seconds while it is open.</div>';
    samplesTable = data.recent.length
      ? data.recent.map((row) => `<tr data-ts="${esc(row.ts)}">
          <td class="mono">${formatDateTime(row.ts)}</td>
          <td class="num mono">${formatPercent(row.cpu)}</td>
          <td class="num mono">${formatPercent(row.mem)}</td>
          <td class="num mono">${formatPercent(row.commitUsed)}</td>
          <td class="num mono">${formatPercent(row.disk)}</td>
          <td class="num mono">${rate(row.netRx)}</td>
          <td class="num mono">${rate(row.netTx)}</td>
          <td class="num mono">${formatPercent(row.gpu)}</td>
          <td class="num mono">${num(row.processCount) !== null ? Math.round(row.processCount) : '—'}</td></tr>`).join('')
      : '<tr class="empty-row"><td colspan="9">No recent samples in this range.</td></tr>';
  } else if (state.historyError) {
    chartHtml = `<div class="notice error">${esc(state.historyError)}</div>`;
    samplesTable = '<tr class="empty-row error-row"><td colspan="9">History could not be loaded.</td></tr>';
  } else {
    chartHtml = `<div class="empty-block"><span class="spinner small"></span>${staleOrLoading ? 'Loading stored samples…' : 'Stored samples have not loaded yet.'}</div>`;
  }

  const actionsRows = state.actions?.length
    ? state.actions.map((action) => `<tr>
        <td class="mono">${formatDateTime(action.time)}</td>
        <td><span class="chip tiny">${esc(action.action)}</span></td>
        <td><span class="state-chip ${action.ok ? 'state-running' : 'state-stopped'}">${action.ok ? 'Done' : 'Not done'}</span></td>
        <td>${esc(action.target || '—')}</td>
        <td>${esc(action.message || '')}</td></tr>`).join('')
    : `<tr class="empty-row"><td colspan="5">${state.actionsError ? esc(state.actionsError) : 'No recorded actions yet. End-task and startup changes will appear here.'}</td></tr>`;

  return `
    <div id="history-page" class="stack">
      <div class="panel flush">
        <div class="panel-head wrap-head">
          <div><h2>Stored samples</h2><p>${data ? `${esc(data.range)} range · ${historyRangeNote(data.bucketMs, data.samples.length)}` : 'History is sampled while VOID is open.'}${state.historyError && data ? ` · ${esc(state.historyError)}` : ''}</p></div>
          <div class="btn-row">
            <div class="segmented" role="group" aria-label="History range">${rangeTabs}</div>
            <button type="button" class="btn small ghost" data-action="history-refresh" ${state.historyLoading ? 'disabled' : ''}>${state.historyLoading ? 'Refreshing…' : 'Refresh'}</button>
            <button type="button" class="btn small ghost" data-action="history-export" data-format="csv">Export CSV</button>
            <button type="button" class="btn small ghost" data-action="history-export" data-format="json">Export JSON</button>
          </div>
        </div>
        <div id="history-chart" class="chart-box">${chartHtml}</div>
      </div>

      <section class="panel flush">
        <div class="panel-head"><div><h2>Recent samples</h2><p>The 25 newest raw samples in this range.</p></div></div>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th class="num">CPU</th><th class="num">Memory</th><th class="num">Commit</th><th class="num">Disk</th><th class="num">Net RX</th><th class="num">Net TX</th><th class="num">GPU max</th><th class="num">Processes</th></tr></thead><tbody id="history-body">${samplesTable}</tbody></table></div>
      </section>

      <section class="panel flush">
        <div class="panel-head"><div><h2>Recent actions</h2><p>End-task attempts and startup changes are recorded locally.</p></div><div class="btn-row"><button type="button" class="btn small danger-ghost" data-action="history-clear">Clear history</button></div></div>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Action</th><th>Result</th><th>Target</th><th>Message</th></tr></thead><tbody id="history-actions-body">${actionsRows}</tbody></table></div>
      </section>
      <p class="fine-print">Charts and CSV exports use time buckets when a range holds many samples. Unavailable values are stored as null and shown as “—”, never as zero. Retention is set in Settings.</p>
    </div>`;
}

export function renderSettingsPageHtml(state) {
  const settings = state.settings;
  const info = state.appInfo ?? {};
  const status = state.status ?? {};
  const limitAttrs = (key) => {
    const [min, max] = SETTING_LIMITS[key];
    return `min="${min}" max="${max}"`;
  };
  return `
    <form id="settings-form" class="stack" autocomplete="off">
      <section class="panel">
        <div class="panel-head"><div><h2>Alerts</h2><p>Thresholds apply to the next live sample.</p></div><span class="chip subtle">${settings.alertsEnabled ? 'Enabled' : 'Disabled'}</span></div>
        <label class="check-row big">
          <input type="checkbox" id="set-alerts-enabled" ${settings.alertsEnabled ? 'checked' : ''}>
          <span><strong>Enable threshold alerts</strong><small>Record an alert event when CPU, memory, disk, or GPU load first crosses a threshold.</small></span>
        </label>
        <div class="form-grid">
          <label class="field"><span>CPU alert (%)</span><input type="number" id="set-cpu" ${limitAttrs('alertCpuPercent')} step="1" value="${settings.alertCpuPercent}"><small>Range ${SETTING_LIMITS.alertCpuPercent[0]}–${SETTING_LIMITS.alertCpuPercent[1]}%</small></label>
          <label class="field"><span>Memory alert (%)</span><input type="number" id="set-memory" ${limitAttrs('alertMemoryPercent')} step="1" value="${settings.alertMemoryPercent}"><small>Range ${SETTING_LIMITS.alertMemoryPercent[0]}–${SETTING_LIMITS.alertMemoryPercent[1]}%</small></label>
          <label class="field"><span>Disk active alert (%)</span><input type="number" id="set-disk" ${limitAttrs('alertDiskPercent')} step="1" value="${settings.alertDiskPercent}"><small>Range ${SETTING_LIMITS.alertDiskPercent[0]}–${SETTING_LIMITS.alertDiskPercent[1]}%</small></label>
          <label class="field"><span>GPU alert (%)</span><input type="number" id="set-gpu" ${limitAttrs('alertGpuPercent')} step="1" value="${settings.alertGpuPercent}"><small>Range ${SETTING_LIMITS.alertGpuPercent[0]}–${SETTING_LIMITS.alertGpuPercent[1]}%</small></label>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><div><h2>History</h2><p>Stored locally in SQLite. Old records are pruned automatically.</p></div></div>
        <div class="form-grid">
          <label class="field"><span>Sample every (seconds)</span><input type="number" id="set-history-interval" ${limitAttrs('historyIntervalSec')} step="1" value="${settings.historyIntervalSec}"><small>Live view still refreshes every second. Range ${SETTING_LIMITS.historyIntervalSec[0]}–${SETTING_LIMITS.historyIntervalSec[1]}s.</small></label>
          <label class="field"><span>Keep samples for (days)</span><input type="number" id="set-sample-days" ${limitAttrs('sampleRetentionDays')} step="1" value="${settings.sampleRetentionDays}"><small>Range ${SETTING_LIMITS.sampleRetentionDays[0]}–${SETTING_LIMITS.sampleRetentionDays[1]} days</small></label>
          <label class="field"><span>Keep alert events for (days)</span><input type="number" id="set-alert-days" ${limitAttrs('alertRetentionDays')} step="1" value="${settings.alertRetentionDays}"><small>Range ${SETTING_LIMITS.alertRetentionDays[0]}–${SETTING_LIMITS.alertRetentionDays[1]} days</small></label>
        </div>
        <div class="btn-row form-actions"><button type="submit" class="btn primary" id="btn-save-settings" data-action="settings-save">Save settings</button><button type="button" class="btn ghost" data-action="history-clear">Clear history…</button></div>
      </section>
    </form>

    <section class="panel">
      <div class="panel-head"><div><h2>Local data</h2><p>VOID sends nothing off this PC.</p></div><button type="button" class="btn small ghost" data-action="open-data-folder">Open data folder</button></div>
      <dl class="facts compact">
        <div><dt>Data folder</dt><dd class="mono wrap">${esc(info.dataPath ?? 'Unavailable')}</dd></div>
        <div><dt>History database</dt><dd class="mono wrap">${esc(info.historyPath ?? 'Unavailable')} ${info.historyAvailable ? '' : '(unavailable)'}</dd></div>
        ${info.historyError ? `<div><dt>Storage error</dt><dd class="wrap">${esc(info.historyError)}</dd></div>` : ''}
        <div><dt>Audit log</dt><dd class="mono wrap">${esc(info.dataPath ? `${info.dataPath}\\actions.jsonl` : 'Unavailable')}</dd></div>
      </dl>
      <p class="fine-print">Alerts and actions stay in the local database and the JSONL audit log. Nothing is uploaded. Export copies from History; clearing history keeps these settings.</p>
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2>About VOID</h2><p>Version and build details.</p></div></div>
      <dl class="facts compact">
        <div><dt>Version</dt><dd>VOID ${esc(info.version ?? '1.1.0')}</dd></div>
        <div><dt>Runtime</dt><dd>Electron ${esc(info.electron ?? '—')} · Chromium ${esc(info.chrome ?? '—')} · Node ${esc(info.node ?? '—')}</dd></div>
        <div><dt>Telemetry helper</dt><dd class="mono">${status.agentPid ? `PID ${status.agentPid}` : 'Not running'} · ${esc(status.message ?? 'Starting')}</dd></div>
        <div><dt>Platform</dt><dd>${esc(info.platform ?? 'win32')} · local-only desktop app</dd></div>
      </dl>
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2>Guardrails in this version</h2><p>What VOID will and will not do.</p></div></div>
      <ul class="guard-list">
        <li>VOID never ends a process without a confirmation dialog, and never ends Windows-critical processes or itself.</li>
        <li>Startup changes are limited to registry Run/RunOnce entries, backed up first, and confirmed in a native dialog.</li>
        <li>Services are read-only. VOID does not run uninstallers, scripts, or arbitrary commands.</li>
        <li>Unavailable sensors show “Unavailable”, never zero. Unrecognized items stay “Unknown” in the advisor.</li>
        <li>Core Windows processes such as System, Registry, lsass.exe, csrss.exe, and svchost.exe are protected.</li>
      </ul>
    </section>`;
}
