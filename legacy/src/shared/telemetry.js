export const TELEMETRY_SCHEMA_VERSION = 2;

const SOURCE_KEYS = ['cpu', 'memory', 'gpu', 'adapters'];
const CAPABILITY_KEYS = ['dxgi', 'gpuEngineCounters', 'adapterMemoryCounters'];
const OPTIONAL_SOURCE_KEYS = ['cpuPerCore', 'disk', 'network'];
const OPTIONAL_CAPABILITY_KEYS = ['diskCounters', 'networkCounters', 'cpuPerCore'];
const PATH_STATUSES = new Set(['ok', 'denied', 'unavailable']);

function fail(message) {
  throw new Error(`Invalid telemetry snapshot: ${message}`);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPercent(value) {
  return isFiniteNumber(value) && value >= 0 && value <= 100;
}

function isInteger(value, minimum = 0) {
  return Number.isInteger(value) && value >= minimum;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIsoDate(value) {
  return typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function validateSystem(system) {
  if (!isObject(system)) fail('system must be an object.');
  for (const key of ['hostname', 'osName', 'osVersion', 'osBuild']) {
    if (typeof system[key] !== 'string') fail(`system.${key} must be a string.`);
  }
  if (!isFiniteNumber(system.uptimeSec) || system.uptimeSec < 0) fail('system.uptimeSec must be a non-negative number.');
  if (!isInteger(system.processCount)) fail('system.processCount must be a non-negative integer.');
  if (!isInteger(system.threadCount)) fail('system.threadCount must be a non-negative integer.');

  if (!isObject(system.cpu)) fail('system.cpu must be an object.');
  if (!isNonEmptyString(system.cpu.name)) fail('system.cpu.name must be a non-empty string.');
  if (!isInteger(system.cpu.logicalProcessors, 1)) fail('system.cpu.logicalProcessors must be at least 1.');
  if (!isPercent(system.cpu.utilizationPercent)) fail('system.cpu.utilizationPercent must be between 0 and 100.');
  if (system.cpu.physicalCores !== undefined && system.cpu.physicalCores !== null && !isInteger(system.cpu.physicalCores, 1)) {
    fail('system.cpu.physicalCores must be null or a positive integer.');
  }
  if (system.cpu.clockMhz !== undefined && system.cpu.clockMhz !== null && !isInteger(system.cpu.clockMhz, 1)) {
    fail('system.cpu.clockMhz must be null or a positive integer.');
  }
  if (system.cpu.perCoreAvailable !== undefined && typeof system.cpu.perCoreAvailable !== 'boolean') {
    fail('system.cpu.perCoreAvailable must be a boolean.');
  }
  if (system.cpu.perCore !== undefined) {
    if (!Array.isArray(system.cpu.perCore) || !system.cpu.perCore.every(isPercent)) {
      fail('system.cpu.perCore must be an array of percentages.');
    }
  }

  if (!isObject(system.memory)) fail('system.memory must be an object.');
  const memory = system.memory;
  if (!isFiniteNumber(memory.totalBytes) || memory.totalBytes <= 0) fail('system.memory.totalBytes must be positive.');
  if (!isFiniteNumber(memory.usedBytes) || memory.usedBytes < 0) fail('system.memory.usedBytes must be non-negative.');
  if (!isFiniteNumber(memory.availableBytes) || memory.availableBytes < 0) {
    fail('system.memory.availableBytes must be non-negative.');
  }
  if (memory.usedBytes > memory.totalBytes) fail('system.memory.usedBytes cannot exceed totalBytes.');
  if (!isPercent(memory.utilizationPercent)) fail('system.memory.utilizationPercent must be between 0 and 100.');
  for (const key of ['commitLimitBytes', 'commitAvailableBytes', 'committedBytes', 'commitUtilizationPercent']) {
    if (memory[key] !== undefined && (!isFiniteNumber(memory[key]) || memory[key] < 0)) {
      fail(`system.memory.${key} must be a non-negative number when present.`);
    }
  }
  if (memory.commitUtilizationPercent !== undefined && !isPercent(memory.commitUtilizationPercent)) {
    fail('system.memory.commitUtilizationPercent must be between 0 and 100.');
  }
}

function validateAdapter(adapter, index) {
  if (!isObject(adapter)) fail(`adapter[${index}] must be an object.`);
  if (!isNonEmptyString(adapter.id)) fail(`adapter[${index}].id must be a non-empty string.`);
  if (!isNonEmptyString(adapter.name)) fail(`adapter[${index}].name must be a non-empty string.`);
  if (typeof adapter.vendor !== 'string') fail(`adapter[${index}].vendor must be a string.`);
  if (!isInteger(adapter.vendorId)) fail(`adapter[${index}].vendorId must be a non-negative integer.`);
  if (!isPercent(adapter.utilizationPercent)) fail(`adapter[${index}].utilizationPercent must be between 0 and 100.`);
  if (!isFiniteNumber(adapter.memoryTotalBytes) || adapter.memoryTotalBytes < 0) {
    fail(`adapter[${index}].memoryTotalBytes must be non-negative.`);
  }
  if (adapter.adapterIndex !== undefined && !isInteger(adapter.adapterIndex)) {
    fail(`adapter[${index}].adapterIndex must be a non-negative integer when present.`);
  }
  if (adapter.sharedMemoryTotalBytes !== undefined && (!isFiniteNumber(adapter.sharedMemoryTotalBytes) || adapter.sharedMemoryTotalBytes < 0)) {
    fail(`adapter[${index}].sharedMemoryTotalBytes must be non-negative when present.`);
  }
  for (const key of ['memoryUsedBytes', 'sharedMemoryUsedBytes']) {
    if (adapter[key] !== null && (!isFiniteNumber(adapter[key]) || adapter[key] < 0)) {
      fail(`adapter[${index}].${key} must be null or non-negative.`);
    }
  }
  if (!Array.isArray(adapter.engines)) fail(`adapter[${index}].engines must be an array.`);
  adapter.engines.forEach((engine, engineIndex) => {
    if (!isObject(engine)) fail(`adapter[${index}].engines[${engineIndex}] must be an object.`);
    if (!isInteger(engine.engine)) fail(`adapter[${index}].engines[${engineIndex}].engine must be an integer.`);
    if (typeof engine.engineType !== 'string') {
      fail(`adapter[${index}].engines[${engineIndex}].engineType must be a string.`);
    }
    if (!isPercent(engine.utilizationPercent)) {
      fail(`adapter[${index}].engines[${engineIndex}].utilizationPercent must be between 0 and 100.`);
    }
  });
}

function validateProcess(proc, index) {
  if (!isObject(proc)) fail(`process[${index}] must be an object.`);
  const label = `process[${index}]`;
  if (!isInteger(proc.pid, 1)) fail(`${label}.pid must be a positive integer.`);
  if (!isInteger(proc.ppid)) fail(`${label}.ppid must be a non-negative integer.`);
  if (!isNonEmptyString(proc.name)) fail(`${label}.name must be a non-empty string.`);
  if (!PATH_STATUSES.has(proc.pathStatus)) fail(`${label}.pathStatus is not recognized.`);
  if (proc.pathStatus === 'ok') {
    if (!isNonEmptyString(proc.path)) fail(`${label}.path must be a non-empty string when pathStatus is ok.`);
  } else if (proc.path !== null) {
    fail(`${label}.path must be null when pathStatus is not ok.`);
  }
  if (!isPercent(proc.cpuPercent)) fail(`${label}.cpuPercent must be between 0 and 100.`);
  if (!isPercent(proc.gpuPercent)) fail(`${label}.gpuPercent must be between 0 and 100.`);
  for (const key of ['memoryBytes', 'workingSetBytes']) {
    if (proc[key] !== null && (!isFiniteNumber(proc[key]) || proc[key] < 0)) {
      fail(`${label}.${key} must be null or non-negative.`);
    }
  }
  for (const key of ['cpuUserPercent', 'cpuSystemPercent']) {
    if (proc[key] !== undefined && !isPercent(proc[key])) fail(`${label}.${key} must be between 0 and 100 when present.`);
  }
  if (proc.user !== undefined && proc.user !== null && typeof proc.user !== 'string') {
    fail(`${label}.user must be null or a string when present.`);
  }
  for (const key of ['ioReadBytesPerSec', 'ioWriteBytesPerSec']) {
    if (proc[key] !== undefined && proc[key] !== null && (!isFiniteNumber(proc[key]) || proc[key] < 0)) {
      fail(`${label}.${key} must be null or non-negative when present.`);
    }
  }
  if (!isInteger(proc.threads)) fail(`${label}.threads must be a non-negative integer.`);
  if (proc.startTime !== null && !isIsoDate(proc.startTime)) fail(`${label}.startTime must be null or an ISO date.`);
  if (!Array.isArray(proc.gpuEngines)) fail(`${label}.gpuEngines must be an array.`);
  proc.gpuEngines.forEach((engine, engineIndex) => {
    const engineLabel = `${label}.gpuEngines[${engineIndex}]`;
    if (!isObject(engine)) fail(`${engineLabel} must be an object.`);
    if (!isNonEmptyString(engine.luid)) fail(`${engineLabel}.luid must be a non-empty string.`);
    if (!isInteger(engine.engine)) fail(`${engineLabel}.engine must be an integer.`);
    if (typeof engine.engineType !== 'string') fail(`${engineLabel}.engineType must be a string.`);
    if (!isPercent(engine.percent)) fail(`${engineLabel}.percent must be between 0 and 100.`);
  });
}

/**
 * Validate the shape of a helper sample before it reaches the renderer. Throws
 * an Error that names the broken field. Returns the same object when valid.
 */
export function validateSnapshot(snapshot) {
  if (!isObject(snapshot)) fail('snapshot must be an object.');
  if (snapshot.schemaVersion !== TELEMETRY_SCHEMA_VERSION) fail('schemaVersion is not supported.');
  if (!isIsoDate(snapshot.timestamp)) fail('timestamp must be an ISO date.');
  if (!isFiniteNumber(snapshot.intervalMs) || snapshot.intervalMs <= 0) fail('intervalMs must be positive.');

  validateSystem(snapshot.system);

  if (!Array.isArray(snapshot.adapters)) fail('adapters must be an array.');
  snapshot.adapters.forEach(validateAdapter);

  if (!Array.isArray(snapshot.processes)) fail('processes must be an array.');
  snapshot.processes.forEach(validateProcess);

  if (!isObject(snapshot.sources)) fail('sources must be an object.');
  for (const key of SOURCE_KEYS) {
    if (!isNonEmptyString(snapshot.sources[key])) fail(`sources.${key} must be a non-empty string.`);
  }
  for (const key of OPTIONAL_SOURCE_KEYS) {
    if (snapshot.sources[key] !== undefined && !isNonEmptyString(snapshot.sources[key])) {
      fail(`sources.${key} must be a non-empty string when present.`);
    }
  }

  if (!isObject(snapshot.capabilities)) fail('capabilities must be an object.');
  for (const key of CAPABILITY_KEYS) {
    if (typeof snapshot.capabilities[key] !== 'boolean') fail(`capabilities.${key} must be a boolean.`);
  }
  for (const key of OPTIONAL_CAPABILITY_KEYS) {
    if (snapshot.capabilities[key] !== undefined && typeof snapshot.capabilities[key] !== 'boolean') {
      fail(`capabilities.${key} must be a boolean when present.`);
    }
  }

  for (const key of ['disk', 'network']) {
    if (snapshot[key] !== undefined) {
      if (!isObject(snapshot[key])) fail(`${key} must be an object when present.`);
      if (typeof snapshot[key].available !== 'boolean') fail(`${key}.available must be a boolean.`);
    }
  }
  if (snapshot.disk !== undefined) {
    for (const key of ['activePercent', 'readBytesPerSec', 'writeBytesPerSec']) {
      if (snapshot.disk[key] !== null && (!isFiniteNumber(snapshot.disk[key]) || snapshot.disk[key] < 0)) {
        fail(`disk.${key} must be null or non-negative.`);
      }
    }
    if (snapshot.disk.activePercent !== null && !isPercent(snapshot.disk.activePercent)) {
      fail('disk.activePercent must be null or between 0 and 100.');
    }
    if (snapshot.disk.available) {
      if (!isPercent(snapshot.disk.activePercent)) fail('disk.activePercent must be between 0 and 100 when available.');
      for (const key of ['readBytesPerSec', 'writeBytesPerSec']) {
        if (!isFiniteNumber(snapshot.disk[key]) || snapshot.disk[key] < 0) {
          fail(`disk.${key} must be non-negative when available.`);
        }
      }
    }
  }
  if (snapshot.network !== undefined && snapshot.network.available) {
    for (const key of ['receivedBytesPerSec', 'sentBytesPerSec']) {
      if (!isFiniteNumber(snapshot.network[key]) || snapshot.network[key] < 0) {
        fail(`network.${key} must be non-negative when available.`);
      }
    }
  }

  if (!Array.isArray(snapshot.warnings) || !snapshot.warnings.every((warning) => typeof warning === 'string')) {
    fail('warnings must be an array of strings.');
  }
  if (!isInteger(snapshot.debAgentPid, 1)) fail('debAgentPid must be a positive integer.');
  if (snapshot.voidAgentPid !== undefined && !isInteger(snapshot.voidAgentPid, 1)) {
    fail('voidAgentPid must be a positive integer when present.');
  }

  return snapshot;
}
