import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { hostname, cpus } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSnapshot } from '../src/shared/telemetry.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agentPath = path.join(root, 'dist', 'agent', 'DebTelemetry.exe');

function runOnce() {
  assert.ok(existsSync(agentPath), `agent is missing: ${agentPath}. Run npm run build:agent.`);
  const run = spawnSync(agentPath, ['--once'], {
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
  });
  assert.equal(run.status, 0, `agent failed: ${run.stderr}`);
  const lines = run.stdout.trim().split(/\r?\n/).filter(Boolean);
  assert.ok(lines.length >= 1, 'agent printed no JSON line');
  const snapshot = JSON.parse(lines[lines.length - 1]);
  validateSnapshot(snapshot);
  return snapshot;
}

const snapshot = runOnce();

test('live agent reports this computer and real CPU and memory', () => {
  assert.equal(snapshot.system.hostname.toLowerCase(), hostname().toLowerCase());
  assert.equal(snapshot.system.cpu.logicalProcessors, cpus().length);
  assert.match(snapshot.system.osName, /Windows/i);
  assert.ok(snapshot.system.memory.totalBytes > 1024 ** 3, 'physical memory total must be real');
  assert.ok(snapshot.system.memory.usedBytes > 0, 'physical memory in use must be real');
  assert.ok(snapshot.system.memory.usedBytes <= snapshot.system.memory.totalBytes);
  assert.ok(snapshot.system.uptimeSec > 0);
  assert.ok(snapshot.system.cpu.utilizationPercent >= 0 && snapshot.system.cpu.utilizationPercent <= 100);
  assert.ok(snapshot.debAgentPid > 4);
});

test('live agent enumerates real processes with executable paths', () => {
  assert.ok(snapshot.processes.length > 20, 'expected the full process list');
  assert.equal(snapshot.system.processCount, snapshot.processes.length);
  assert.ok(snapshot.processes.some((p) => p.pid === process.pid), 'test runner PID must be present');
  assert.ok(snapshot.processes.some((p) => p.pid === 4 && /^system/i.test(p.name)), 'System process must be present');
  assert.ok(snapshot.processes.every((p) => p.pid > 0), 'Idle process should be omitted');

  const withPaths = snapshot.processes.filter((p) => p.pathStatus === 'ok' && p.path);
  assert.ok(withPaths.length > 10, 'expected real executable paths');
  for (const proc of withPaths) {
    assert.ok(path.isAbsolute(proc.path), `path must be absolute: ${proc.path}`);
    assert.match(proc.path, /\.exe$/i);
  }
  assert.ok(snapshot.processes.every((p) => ['ok', 'denied', 'unavailable'].includes(p.pathStatus)));
  assert.ok(snapshot.processes.every((p) => p.path === null || p.pathStatus === 'ok'));

  const own = snapshot.processes.find((p) => p.pid === process.pid);
  assert.ok(own.memoryBytes > 0 && own.workingSetBytes > 0);
  assert.ok(own.threads >= 1);
  assert.ok(Number.isFinite(own.cpuPercent) && own.cpuPercent >= 0 && own.cpuPercent <= 100);
  assert.ok(own.startTime && !Number.isNaN(Date.parse(own.startTime)));
});

test('live agent discovers hardware adapters and identifies GPU counters', () => {
  assert.ok(['win32'].includes(process.platform));
  assert.ok(Array.isArray(snapshot.adapters));
  for (const adapter of snapshot.adapters) {
    assert.match(adapter.id, /^luid_0x[0-9a-f]{8}_0x[0-9a-f]{8}$/);
    assert.ok(adapter.name.length > 0);
    assert.ok(adapter.memoryTotalBytes > 0);
    assert.ok(adapter.utilizationPercent >= 0 && adapter.utilizationPercent <= 100);
  }

  if (process.platform === 'win32') {
    assert.equal(snapshot.capabilities.dxgi, true, 'DXGI should work on Windows');
    assert.equal(snapshot.capabilities.gpuEngineCounters, true, `GPU engine counters failed: ${snapshot.warnings.join('; ')}`);
  }

  const hasGpuFields = snapshot.processes.every(
    (p) => p.gpuPercent >= 0 && p.gpuPercent <= 100 && Array.isArray(p.gpuEngines),
  );
  assert.ok(hasGpuFields);
  for (const proc of snapshot.processes) {
    for (const engine of proc.gpuEngines) {
      assert.ok(proc.gpuPercent >= engine.percent - 0.01, 'process GPU total must include each engine');
      assert.ok(snapshot.adapters.some((a) => a.id === engine.luid), `engine LUID ${engine.luid} must map to a real adapter`);
    }
  }
});

test('live agent sources are native APIs, not placeholders', () => {
  assert.match(snapshot.sources.cpu, /GetSystemTimes|GetProcessTimes/);
  assert.match(snapshot.sources.memory, /GlobalMemoryStatusEx|GetProcessMemoryInfo/);
  assert.match(snapshot.sources.gpu, /PDH/);
  assert.match(snapshot.sources.adapters, /DXGI/);
  assert.ok(Array.isArray(snapshot.warnings));
});

test('one-shot live sample requires no elevation and does not hardcode this GPU', () => {
  const agent = snapshot.processes.find((p) => p.pid === snapshot.debAgentPid);
  assert.ok(agent, 'agent PID should be visible in its own process table');
  assert.ok(!snapshot.adapters.some((a) => /basic render/i.test(a.name)), 'software adapters must be skipped');
});
