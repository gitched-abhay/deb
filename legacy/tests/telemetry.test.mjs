import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSnapshot, TELEMETRY_SCHEMA_VERSION } from '../src/shared/telemetry.js';

function validSnapshot() {
  return {
    schemaVersion: 2,
    timestamp: '2026-12-25T10:00:00.000Z',
    intervalMs: 1000,
    system: {
      hostname: 'TEST-PC',
      osName: 'Windows 11 Home',
      osVersion: '25H2',
      osBuild: '26300.1',
      uptimeSec: 123,
      processCount: 1,
      threadCount: 4,
      cpu: { name: 'Test CPU', logicalProcessors: 8, utilizationPercent: 12.5 },
      memory: {
        totalBytes: 1000,
        usedBytes: 500,
        availableBytes: 500,
        utilizationPercent: 50,
      },
    },
    adapters: [
      {
        id: 'luid_0x00000000_0x000117cc',
        name: 'Test GPU',
        vendor: 'NVIDIA',
        vendorId: 4318,
        utilizationPercent: 9,
        memoryTotalBytes: 6000,
        memoryUsedBytes: 573,
        sharedMemoryUsedBytes: 0,
        engines: [],
      },
    ],
    processes: [
      {
        pid: 123,
        ppid: 1,
        name: 'app.exe',
        path: 'C:\\Apps\\app.exe',
        pathStatus: 'ok',
        cpuPercent: 1.5,
        gpuPercent: 9,
        memoryBytes: 100,
        workingSetBytes: 80,
        threads: 2,
        startTime: '2026-12-25T09:30:00.000Z',
        gpuEngines: [],
      },
    ],
    sources: { cpu: 'test', memory: 'test', gpu: 'test', adapters: 'test' },
    capabilities: { dxgi: true, gpuEngineCounters: true, adapterMemoryCounters: true },
    warnings: [],
    debAgentPid: 5,
  };
}

test('validateSnapshot accepts a complete schema version 2 snapshot', () => {
  const snapshot = validSnapshot();
  assert.equal(TELEMETRY_SCHEMA_VERSION, 2);
  assert.equal(validateSnapshot(snapshot), snapshot);
});

test('validateSnapshot rejects other schema versions and non-objects', () => {
  assert.throws(() => validateSnapshot({ ...validSnapshot(), schemaVersion: 1 }), /schema/i);
  assert.throws(() => validateSnapshot({ ...validSnapshot(), schemaVersion: 3 }), /schema/i);
  assert.throws(() => validateSnapshot(null), /object/i);
  assert.throws(() => validateSnapshot([]), /object/i);
});

test('validateSnapshot rejects missing or wrong system metrics', () => {
  const noSystem = validSnapshot();
  delete noSystem.system;
  assert.throws(() => validateSnapshot(noSystem), /system/i);

  const badCpu = validSnapshot();
  badCpu.system.cpu.utilizationPercent = 101;
  assert.throws(() => validateSnapshot(badCpu), /cpu/i);

  const badMemory = validSnapshot();
  badMemory.system.memory.totalBytes = 0;
  assert.throws(() => validateSnapshot(badMemory), /memory/i);

  const badMemoryType = validSnapshot();
  badMemoryType.system.memory.usedBytes = '500';
  assert.throws(() => validateSnapshot(badMemoryType), /memory/i);
});

test('validateSnapshot rejects malformed adapters and processes', () => {
  const badAdapter = validSnapshot();
  badAdapter.adapters[0].name = '';
  assert.throws(() => validateSnapshot(badAdapter), /adapter/i);

  const badAdapterLoad = validSnapshot();
  badAdapterLoad.adapters[0].utilizationPercent = -1;
  assert.throws(() => validateSnapshot(badAdapterLoad), /adapter/i);

  const badProcess = validSnapshot();
  badProcess.processes[0].pid = '123';
  assert.throws(() => validateSnapshot(badProcess), /process/i);

  const badProcessCpu = validSnapshot();
  badProcessCpu.processes[0].cpuPercent = 140;
  assert.throws(() => validateSnapshot(badProcessCpu), /process/i);

  const missingProcessArray = validSnapshot();
  missingProcessArray.processes = null;
  assert.throws(() => validateSnapshot(missingProcessArray), /process/i);
});

test('validateSnapshot accepts null memory and path for protected processes', () => {
  const snapshot = validSnapshot();
  snapshot.processes[0].path = null;
  snapshot.processes[0].pathStatus = 'denied';
  snapshot.processes[0].memoryBytes = null;
  snapshot.processes[0].workingSetBytes = null;
  snapshot.processes[0].startTime = null;
  snapshot.adapters[0].memoryUsedBytes = null;
  assert.equal(validateSnapshot(snapshot), snapshot);
});

test('validateSnapshot accepts and checks the v1.1 enrichment fields', () => {
  const snapshot = validSnapshot();
  snapshot.system.cpu = { ...snapshot.system.cpu, physicalCores: 4, clockMhz: 3200, perCoreAvailable: true, perCore: [10, 20] };
  snapshot.system.memory = { ...snapshot.system.memory, commitLimitBytes: 2000, commitAvailableBytes: 800, committedBytes: 1200, commitUtilizationPercent: 60 };
  snapshot.adapters[0].adapterIndex = 0;
  snapshot.adapters[0].sharedMemoryTotalBytes = 4000;
  snapshot.processes[0].user = 'PC\\user';
  snapshot.processes[0].cpuUserPercent = 1;
  snapshot.processes[0].cpuSystemPercent = 0.5;
  snapshot.processes[0].ioReadBytesPerSec = 0;
  snapshot.processes[0].ioWriteBytesPerSec = null;
  snapshot.sources = { ...snapshot.sources, cpuPerCore: 'test', disk: 'test', network: 'test' };
  snapshot.capabilities = { ...snapshot.capabilities, diskCounters: true, networkCounters: true, cpuPerCore: true };
  snapshot.disk = { available: true, activePercent: 12.5, readBytesPerSec: 0, writeBytesPerSec: 1000 };
  snapshot.network = { available: true, receivedBytesPerSec: 10, sentBytesPerSec: 20 };
  snapshot.voidAgentPid = 5;
  assert.equal(validateSnapshot(snapshot), snapshot);

  const badCore = validSnapshot();
  badCore.system.cpu.perCore = [10, 120];
  assert.throws(() => validateSnapshot(badCore), /perCore/i);

  const badDisk = validSnapshot();
  badDisk.disk = { available: true, activePercent: 50, readBytesPerSec: null, writeBytesPerSec: null };
  assert.throws(() => validateSnapshot(badDisk), /disk/i);

  const badNetwork = validSnapshot();
  badNetwork.network = { available: true, receivedBytesPerSec: null, sentBytesPerSec: 5 };
  assert.throws(() => validateSnapshot(badNetwork), /network/i);
});

test('validateSnapshot rejects bad timestamps, warnings, and capabilities', () => {
  const badTime = validSnapshot();
  badTime.timestamp = 'yesterday';
  assert.throws(() => validateSnapshot(badTime), /timestamp/i);

  const badWarnings = validSnapshot();
  badWarnings.warnings = 'none';
  assert.throws(() => validateSnapshot(badWarnings), /warnings/i);

  const badCapabilities = validSnapshot();
  badCapabilities.capabilities = { dxgi: true };
  assert.throws(() => validateSnapshot(badCapabilities), /capabilities/i);
});
