import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InventoryClient, runHelper } from '../src/main/inventory-client.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agentPath = path.join(root, 'dist', 'agent', 'DebTelemetry.exe');

test('helper inventory commands return real apps, startup entries, and services', async (t) => {
  if (process.platform !== 'win32' || !existsSync(agentPath)) {
    t.skip('Windows helper binary is required for inventory integration tests.');
    return;
  }
  const client = new InventoryClient({ agentPath });

  const apps = await client.get('apps');
  assert.equal(apps.ok, true);
  assert.ok(apps.apps.length > 5, `expected installed apps, got ${apps.apps.length}`);
  for (const key of ['id', 'name', 'publisher', 'version', 'scope', 'registryPath', 'systemComponent']) {
    assert.ok(key in apps.apps[0], `app is missing ${key}`);
  }

  const startup = await client.get('startup');
  assert.equal(startup.ok, true);
  assert.ok(Array.isArray(startup.entries));
  assert.ok(startup.entries.length >= 1, 'expected at least one Run/RunOnce entry');
  for (const key of ['id', 'name', 'command', 'locationId', 'enabled', 'protected', 'canToggle', 'signature']) {
    assert.ok(key in startup.entries[0], `startup entry is missing ${key}`);
  }
  assert.ok(startup.entries.every((entry) => ['valid', 'unsigned', 'invalid', 'untrusted', 'unverified', 'unavailable'].includes(entry.signature)));

  const services = await client.get('services');
  assert.equal(services.ok, true);
  assert.ok(services.services.length > 50, `expected services, got ${services.services.length}`);
  for (const key of ['name', 'displayName', 'state', 'startType', 'canToggle', 'dependencies']) {
    assert.ok(key in services.services[0], `service is missing ${key}`);
  }
  assert.ok(services.services.every((service) => service.canToggle === false));

  const cached = await client.get('apps');
  assert.equal(cached, apps, 'second call should use the cache');
  client.invalidate();
  const fresh = await client.get('apps');
  assert.notEqual(fresh, apps);
  assert.equal(fresh.ok, true);
});

test('helper process inspection reads real metadata for this process', async (t) => {
  if (process.platform !== 'win32' || !existsSync(agentPath)) {
    t.skip('Windows helper binary is required for inventory integration tests.');
    return;
  }
  const result = await runHelper(agentPath, ['--inspect-process', String(process.pid)]);
  assert.equal(result.ok, true, result.error);
  const proc = result.process;
  assert.equal(proc.pid, process.pid);
  assert.match(proc.path, /node(\.exe)?$/i);
  assert.match(proc.sha256, /^[0-9a-f]{64}$/);
  assert.ok(proc.commandLine.includes('node'), 'command line should contain the executable name');
  assert.ok(proc.owner && proc.owner.includes('\\'), 'owner should be DOMAIN\\user');
  assert.ok(['valid', 'unsigned', 'invalid', 'untrusted', 'unverified'].includes(proc.signature));
  assert.ok(proc.fileSizeBytes > 0);
  assert.ok(proc.startTime && !Number.isNaN(Date.parse(proc.startTime)));
});

test('helper validation rejects bad process IDs without crashing', async (t) => {
  if (process.platform !== 'win32' || !existsSync(agentPath)) {
    t.skip('Windows helper binary is required for inventory integration tests.');
    return;
  }
  const bad = await runHelper(agentPath, ['--inspect-process', 'not-a-pid']);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'invalid-pid');
  const missing = await runHelper(agentPath, ['--inspect-process', '2147483000']);
  assert.equal(missing.ok, false);
  assert.ok(['not-found', 'access-denied', 'invalid-pid'].includes(missing.code));
  const badAction = await runHelper(agentPath, ['--startup-action', 'delete', 'hkcu-run', 'x']);
  assert.equal(badAction.ok, false);
  assert.equal(badAction.code, 'invalid-action');
});
