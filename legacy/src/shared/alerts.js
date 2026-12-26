import { sanitizeSettings } from './settings.js';

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clampPercent(value) {
  return Math.min(100, Math.max(0, value));
}

/**
 * Evaluate resource threshold rules. An alert that is already active stays active
 * until its value falls 5 points below the threshold, so small oscillations do
 * not create alert spam. Returns the active list and only newly raised events.
 */
export function evaluateAlerts(snapshot, rawSettings, priorActive = []) {
  const settings = sanitizeSettings(rawSettings);
  if (!snapshot || !settings.alertsEnabled) return { active: [], events: [] };

  const prior = new Map((Array.isArray(priorActive) ? priorActive : []).filter((item) => item && item.id).map((item) => [item.id, item]));
  const cpu = number(snapshot.system?.cpu?.utilizationPercent);
  const memory = number(snapshot.system?.memory?.utilizationPercent);
  const disk = snapshot.disk?.available === true ? number(snapshot.disk.activePercent) : null;
  const gpuValues = Array.isArray(snapshot.adapters)
    ? snapshot.adapters.map((adapter) => number(adapter.utilizationPercent)).filter((value) => value !== null)
    : [];
  const gpu = gpuValues.length > 0 ? Math.max(...gpuValues) : null;

  const candidates = [
    {
      id: 'cpu-high',
      severity: 'warning',
      title: 'High CPU use',
      value: cpu,
      threshold: settings.alertCpuPercent,
      detail: (value) => `CPU use is ${value.toFixed(1)}% (alert threshold ${settings.alertCpuPercent}%).`,
    },
    {
      id: 'memory-high',
      severity: 'warning',
      title: 'High memory use',
      value: memory,
      threshold: settings.alertMemoryPercent,
      detail: (value) => `Physical memory use is ${value.toFixed(1)}% (alert threshold ${settings.alertMemoryPercent}%).`,
    },
    {
      id: 'disk-busy',
      severity: 'warning',
      title: 'Disk is very busy',
      value: disk,
      threshold: settings.alertDiskPercent,
      detail: (value) => `Disk active time is ${value.toFixed(1)}% across physical disks (alert threshold ${settings.alertDiskPercent}%).`,
    },
    {
      id: 'gpu-high',
      severity: 'info',
      title: 'GPU load is high',
      value: gpu,
      threshold: settings.alertGpuPercent,
      detail: (value) => `The busiest GPU adapter reports ${value.toFixed(1)}% utilization (alert threshold ${settings.alertGpuPercent}%).`,
    },
  ];

  const active = [];
  const events = [];

  for (const rule of candidates) {
    if (rule.value === null) continue;
    const wasActive = prior.has(rule.id);
    const triggerAt = wasActive ? Math.max(0, rule.threshold - 5) : rule.threshold;
    if (rule.value < triggerAt) continue;

    const previous = prior.get(rule.id);
    const alert = {
      id: rule.id,
      severity: rule.severity,
      title: rule.title,
      detail: rule.detail(clampPercent(rule.value)),
      value: clampPercent(rule.value),
      threshold: rule.threshold,
      since: previous?.since ?? snapshot.timestamp ?? new Date().toISOString(),
    };
    active.push(alert);
    if (!wasActive) events.push(alert);
  }

  const warnings = Array.isArray(snapshot.warnings) ? snapshot.warnings.filter((warning) => typeof warning === 'string' && warning) : [];
  if (warnings.length > 0) {
    const previous = prior.get('telemetry-partial');
    const alert = {
      id: 'telemetry-partial',
      severity: 'info',
      title: 'Some telemetry is unavailable',
      detail: warnings[0],
      value: null,
      threshold: null,
      since: previous?.since ?? snapshot.timestamp ?? new Date().toISOString(),
    };
    active.push(alert);
    if (!previous) events.push(alert);
  }

  return { active, events };
}
