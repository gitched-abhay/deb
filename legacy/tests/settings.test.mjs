import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/shared/settings.js';

test('sanitizeSettings returns safe defaults for junk input', () => {
  assert.deepEqual(sanitizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(sanitizeSettings('nope'), { ...DEFAULT_SETTINGS });
  assert.deepEqual(sanitizeSettings([]), { ...DEFAULT_SETTINGS });
});

test('sanitizeSettings clamps numeric ranges and rounds decimals', () => {
  const result = sanitizeSettings({
    alertCpuPercent: 10,
    alertMemoryPercent: 500,
    alertDiskPercent: 90.6,
    alertGpuPercent: '80',
    historyIntervalSec: 1,
    sampleRetentionDays: 1000,
    alertRetentionDays: 0,
    alertsEnabled: 'yes',
  });
  assert.equal(result.alertCpuPercent, 50);
  assert.equal(result.alertMemoryPercent, 100);
  assert.equal(result.alertDiskPercent, 91);
  assert.equal(result.alertGpuPercent, 80);
  assert.equal(result.historyIntervalSec, 2);
  assert.equal(result.sampleRetentionDays, 90);
  assert.equal(result.alertRetentionDays, 1);
  assert.equal(result.alertsEnabled, true);
});

test('sanitizeSettings ignores unknown keys and non-numeric values', () => {
  const result = sanitizeSettings({ alertCpuPercent: 'hot', unknownKey: 7, alertsEnabled: false });
  assert.equal(result.alertCpuPercent, DEFAULT_SETTINGS.alertCpuPercent);
  assert.equal(result.alertsEnabled, false);
  assert.equal('unknownKey' in result, false);
});

test('sanitizeSettings can merge over a base without mutating it', () => {
  const base = sanitizeSettings({ historyIntervalSec: 10, alertsEnabled: false });
  const result = sanitizeSettings({ alertCpuPercent: 70 }, base);
  assert.equal(result.historyIntervalSec, 10);
  assert.equal(result.alertsEnabled, false);
  assert.equal(result.alertCpuPercent, 70);
  assert.equal(base.alertCpuPercent, DEFAULT_SETTINGS.alertCpuPercent);
});
