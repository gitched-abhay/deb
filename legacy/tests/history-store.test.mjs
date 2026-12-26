import test from 'node:test';
import assert from 'node:assert/strict';
import { HistoryStore } from '../src/main/history-store.js';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/shared/settings.js';

const BASE = Date.parse('2026-12-25T10:00:00.000Z');

function makeSnapshot(offsetSec, cpu) {
  return {
    timestamp: new Date(BASE + offsetSec * 1000).toISOString(),
    system: {
      cpu: { utilizationPercent: cpu },
      memory: { utilizationPercent: 50, commitUtilizationPercent: 60 },
      processCount: 100,
    },
    adapters: [{ utilizationPercent: 10 }, { utilizationPercent: 25 }],
    disk: { available: true, activePercent: 5 },
    network: { available: false, receivedBytesPerSec: null, sentBytesPerSec: null },
  };
}

test('history store round-trips settings and clamps bad values', () => {
  const store = new HistoryStore(':memory:');
  try {
    assert.deepEqual(store.getSettings(), { ...DEFAULT_SETTINGS });
    const saved = store.saveSettings({ ...DEFAULT_SETTINGS, alertCpuPercent: 5, alertsEnabled: false });
    assert.equal(saved.alertCpuPercent, 50);
    assert.equal(store.getSettings().alertsEnabled, false);
    assert.equal(store.getSettings().alertCpuPercent, 50);
  } finally {
    store.close();
  }
});

test('history store inserts samples, buckets history, and returns recent rows newest first', () => {
  const store = new HistoryStore(':memory:');
  try {
    for (let i = 0; i < 10; i += 1) store.insertSample(makeSnapshot(i, i * 10));
    // A 101-second window with maxPoints 20 gives 6-second buckets. Samples
    // 0-5 land in the first bucket (average 25% CPU); samples 6-9 in the second (75%).
    const data = store.queryHistory({ sinceMs: BASE - 1000, untilMs: BASE + 100000, maxPoints: 20 });
    assert.equal(data.samples.length, 2, `expected two buckets, got ${data.samples.length}`);
    assert.ok(data.samples.every((row) => row.cpu !== null && row.mem === 50));
    assert.equal(data.bucketMs, 6000);
    const first = data.samples[0];
    assert.equal(first.ts, new Date(BASE).toISOString());
    assert.equal(first.cpu, 25, 'first bucket averages samples 0-5');
    assert.equal(data.samples[1].cpu, 75, 'second bucket averages samples 6-9');
    assert.equal(first.gpu, 25, 'GPU column stores the busiest adapter');
    assert.equal(data.recent.length, 10);
    assert.equal(data.recent[0].cpu, 90);
    assert.equal(data.recent[0].ts, new Date(BASE + 9000).toISOString());
    assert.equal(data.recent[0].netRx, null, 'unavailable network must be stored as null, not zero');
    assert.equal(store.queryHistory({ sinceMs: BASE + 20000, untilMs: BASE + 30000 }).samples.length, 0);
  } finally {
    store.close();
  }
});

test('history store records alerts and actions, clears history, and keeps settings', () => {
  const store = new HistoryStore(':memory:');
  try {
    store.saveSettings({ alertCpuPercent: 77 });
    store.insertAlert({ id: 'cpu-high', severity: 'warning', title: 'High CPU use', detail: 'CPU is high.', value: 91.5, threshold: 85 }, '2026-12-25T10:00:05.000Z');
    store.insertAction({ time: '2026-12-25T10:00:06.000Z', action: 'end-process', ok: true, code: 'ended', message: 'Ended x.exe (PID 42).' }, 'ignored');
    store.insertAction({ action: 'startup-disable', ok: false, code: 'access-denied', message: 'Denied.' }, '2026-12-25T10:00:07.000Z');

    const alerts = store.listAlerts(10);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].type, 'cpu-high');
    assert.equal(alerts[0].time, '2026-12-25T10:00:05.000Z');
    assert.equal(alerts[0].value, 91.5);

    const actions = store.listActions(10);
    assert.equal(actions.length, 2);
    assert.equal(actions[0].action, 'startup-disable');
    assert.equal(actions[0].ok, false);
    assert.equal(actions[1].ok, true);

    store.insertSample(makeSnapshot(0, 10));
    const cleared = store.clearHistory();
    assert.deepEqual(cleared, { samplesDeleted: 1, alertsDeleted: 1, actionsDeleted: 2 });
    assert.equal(store.listAlerts(10).length, 0);
    assert.equal(store.listActions(10).length, 0);
    assert.equal(store.getSettings().alertCpuPercent, 77, 'clear history must keep settings');
  } finally {
    store.close();
  }
});

test('history store prunes old samples and alerts by retention', () => {
  const store = new HistoryStore(':memory:');
  try {
    const now = BASE + 30 * 86400000;
    store.insertSample(makeSnapshot(0, 10));
    store.insertSample({ ...makeSnapshot(0, 20), timestamp: new Date(now - 60000).toISOString() });
    store.insertAlert({ id: 'cpu-high', severity: 'warning', title: 'Old', detail: '', value: null, threshold: null }, '2020-01-01T00:00:00.000Z');
    const result = store.prune({ sampleRetentionDays: 14, alertRetentionDays: 30 }, now);
    assert.equal(result.samplesDeleted, 1);
    assert.equal(result.alertsDeleted, 1);
    assert.equal(store.queryHistory({ sinceMs: 0, untilMs: now }).recent.length, 1);
  } finally {
    store.close();
  }
});
