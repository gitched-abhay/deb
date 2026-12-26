import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAlerts } from '../src/shared/alerts.js';

function snapshot(values = {}) {
  return {
    timestamp: '2026-12-25T10:00:00.000Z',
    system: {
      cpu: { utilizationPercent: values.cpu ?? 10 },
      memory: { utilizationPercent: values.mem ?? 40 },
    },
    adapters: [{ id: 'a', utilizationPercent: values.gpu ?? 5 }],
    disk: values.disk === null ? { available: false, activePercent: null } : { available: true, activePercent: values.disk ?? 10 },
    warnings: values.warnings ?? [],
  };
}

test('evaluateAlerts raises warnings only at or above the thresholds', () => {
  const settings = { alertsEnabled: true };
  assert.deepEqual(evaluateAlerts(snapshot(), settings), { active: [], events: [] });

  const high = evaluateAlerts(snapshot({ cpu: 85, mem: 90, disk: 90, gpu: 95 }), settings);
  assert.deepEqual(high.events.map((alert) => alert.id), ['cpu-high', 'memory-high', 'disk-busy', 'gpu-high']);
  assert.equal(high.events[0].severity, 'warning');
  assert.equal(high.events[3].severity, 'info');
  assert.equal(high.events[0].since, '2026-12-25T10:00:00.000Z');
});

test('evaluateAlerts uses hysteresis and keeps the original since time', () => {
  const settings = { alertsEnabled: true };
  const first = evaluateAlerts(snapshot({ cpu: 92 }), settings);
  assert.equal(first.active.length, 1);
  const second = evaluateAlerts(snapshot({ cpu: 81 }), settings, first.active);
  assert.equal(second.active.length, 1, '81% is still inside the 5-point hysteresis band');
  assert.equal(second.events.length, 0);
  assert.equal(second.active[0].since, first.active[0].since);
  const cleared = evaluateAlerts(snapshot({ cpu: 79 }), settings, second.active);
  assert.equal(cleared.active.length, 0);
  assert.equal(cleared.events.length, 0);
});

test('evaluateAlerts ignores thresholds when alerts are disabled and handles missing disk', () => {
  const disabled = evaluateAlerts(snapshot({ cpu: 99, mem: 99 }), { alertsEnabled: false });
  assert.deepEqual(disabled, { active: [], events: [] });
  const noDisk = evaluateAlerts(snapshot({ cpu: 90, disk: null }), { alertsEnabled: true });
  assert.deepEqual(noDisk.active.map((alert) => alert.id), ['cpu-high']);
});

test('evaluateAlerts reports telemetry warnings once and clears old alerts', () => {
  const settings = { alertsEnabled: true };
  const warning = snapshot({ warnings: ['GPU Engine counters are unavailable.'] });
  const first = evaluateAlerts(warning, settings);
  assert.deepEqual(first.active.map((alert) => alert.id), ['telemetry-partial']);
  assert.equal(first.events.length, 1);
  const second = evaluateAlerts(warning, settings, first.active);
  assert.equal(second.active.length, 1);
  assert.equal(second.events.length, 0);
  const prior = [{ id: 'cpu-high', severity: 'warning', since: '2026-12-25T09:00:00.000Z' }];
  const clear = evaluateAlerts(snapshot({ cpu: 10 }), settings, prior);
  assert.deepEqual(clear.active, []);
});
