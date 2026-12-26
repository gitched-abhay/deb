import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTUP_LOCATION_IDS, checkStartupAction, isProtectedStartup } from '../src/shared/startup-guard.js';

const entry = (overrides = {}) => ({
  name: 'Docker Desktop',
  command: 'C:\\Apps\\Docker.exe',
  locationId: 'hkcu-run',
  enabled: true,
  protected: false,
  requiresAdmin: false,
  ...overrides,
});

test('allows disabling and restoring an ordinary user startup entry', () => {
  assert.deepEqual(
    checkStartupAction({ action: 'disable', locationId: 'hkcu-run', name: 'Docker Desktop', entry: entry(), elevated: false }),
    { allowed: true },
  );
  assert.deepEqual(
    checkStartupAction({
      action: 'restore',
      locationId: 'hkcu-run',
      name: 'Docker Desktop',
      entry: entry({ enabled: false }),
      elevated: false,
    }),
    { allowed: true },
  );
});

test('rejects actions, locations, and names outside the allowlist', () => {
  assert.equal(checkStartupAction({ action: 'delete', locationId: 'hkcu-run', name: 'x' }).code, 'invalid-action');
  assert.equal(checkStartupAction({ action: 'disable', locationId: 'hklm-run', name: 'x' }).code, 'invalid-location');
  assert.equal(checkStartupAction({ action: 'disable', locationId: 'hkcu-run', name: '' }).code, 'invalid-name');
  assert.equal(checkStartupAction({ action: 'disable', locationId: 'hkcu-run', name: 'bad\nname' }).code, 'invalid-name');
  assert.equal(checkStartupAction({ action: 'disable', locationId: 'hkcu-run', name: 'x'.repeat(513) }).code, 'invalid-name');
});

test('blocks security startup entries and stale entries', () => {
  assert.equal(isProtectedStartup('SecurityHealth', 'C:\\Windows\\System32\\SecurityHealthSystray.exe'), true);
  assert.equal(isProtectedStartup('Steam', 'C:\\Steam\\steam.exe'), false);
  const blocked = checkStartupAction({
    action: 'disable',
    locationId: 'hkcu-run',
    name: 'SecurityHealth',
    entry: entry({ name: 'SecurityHealth', protected: true }),
  });
  assert.equal(blocked.code, 'protected-entry');
  const byCommand = checkStartupAction({
    action: 'disable',
    locationId: 'hkcu-run',
    name: 'Innocent Name',
    entry: entry({ name: 'Innocent Name', command: 'C:\\Program Files\\Windows Defender\\MSMpEng.exe' }),
  });
  assert.equal(byCommand.code, 'protected-entry');
  const stale = checkStartupAction({
    action: 'disable',
    locationId: 'hkcu-run',
    name: 'Other',
    entry: entry(),
  });
  assert.equal(stale.code, 'stale-entry');
});

test('requires administrator rights for machine startup entries', () => {
  const machine = entry({ name: 'Steam', locationId: 'hklm-run-64', requiresAdmin: true });
  const blocked = checkStartupAction({ action: 'disable', locationId: 'hklm-run-64', name: 'Steam', entry: machine, elevated: false });
  assert.equal(blocked.code, 'access-denied');
  assert.match(blocked.message, /administrator/i);
  assert.equal(
    checkStartupAction({ action: 'disable', locationId: 'hklm-run-64', name: 'Steam', entry: machine, elevated: true }).allowed,
    true,
  );
  assert.ok(STARTUP_LOCATION_IDS.includes('hklm-run-64'));
});

test('rejects impossible state transitions', () => {
  assert.equal(
    checkStartupAction({ action: 'disable', locationId: 'hkcu-run', name: 'Docker Desktop', entry: entry({ enabled: false }) }).code,
    'not-enabled',
  );
  assert.equal(
    checkStartupAction({ action: 'restore', locationId: 'hkcu-run', name: 'Docker Desktop', entry: entry({ enabled: true }) }).code,
    'not-disabled',
  );
});
