import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAndSortProcesses } from '../src/shared/process-view.js';

const processes = [
  { pid: 300, name: 'beta.exe', path: 'C:\\Tools\\beta.exe', cpuPercent: 20, gpuPercent: 0, memoryBytes: 300, threads: 3 },
  { pid: 100, name: 'Alpha.exe', path: 'C:\\Program Files\\Alpha\\alpha.exe', cpuPercent: 10, gpuPercent: 45, memoryBytes: 500, threads: 8 },
  { pid: 200, name: 'alpha.exe', path: null, cpuPercent: 10, gpuPercent: 5, memoryBytes: 100, threads: 2 },
];

test('filterAndSortProcesses does not mutate its input', () => {
  const copy = structuredClone(processes);
  const sorted = filterAndSortProcesses(processes, { sortKey: 'cpu', sortDir: 'desc' });
  assert.notEqual(sorted, processes);
  assert.deepEqual(processes, copy);
});

test('filterAndSortProcesses sorts by CPU with a stable name and PID tie-break', () => {
  const sorted = filterAndSortProcesses(processes, { sortKey: 'cpu', sortDir: 'desc' });
  assert.deepEqual(sorted.map((p) => p.pid), [300, 100, 200]);
});

test('filterAndSortProcesses sorts names, GPU, memory, PID, and threads', () => {
  assert.deepEqual(
    filterAndSortProcesses(processes, { sortKey: 'name', sortDir: 'asc' }).map((p) => p.pid),
    [100, 200, 300],
  );
  assert.deepEqual(
    filterAndSortProcesses(processes, { sortKey: 'gpu', sortDir: 'desc' }).map((p) => p.pid),
    [100, 200, 300],
  );
  assert.deepEqual(
    filterAndSortProcesses(processes, { sortKey: 'memory', sortDir: 'desc' }).map((p) => p.pid),
    [100, 300, 200],
  );
  assert.deepEqual(
    filterAndSortProcesses(processes, { sortKey: 'pid', sortDir: 'asc' }).map((p) => p.pid),
    [100, 200, 300],
  );
  assert.deepEqual(
    filterAndSortProcesses(processes, { sortKey: 'threads', sortDir: 'desc' }).map((p) => p.pid),
    [100, 300, 200],
  );
});

test('filterAndSortProcesses searches name, PID, and executable path without case sensitivity', () => {
  assert.deepEqual(
    filterAndSortProcesses(processes, { query: 'ALPHA', sortKey: 'pid', sortDir: 'asc' }).map((p) => p.pid),
    [100, 200],
  );
  assert.deepEqual(
    filterAndSortProcesses(processes, { query: 'program files', sortKey: 'pid', sortDir: 'asc' }).map((p) => p.pid),
    [100],
  );
  assert.deepEqual(
    filterAndSortProcesses(processes, { query: '300', sortKey: 'pid', sortDir: 'asc' }).map((p) => p.pid),
    [300],
  );
  assert.deepEqual(
    filterAndSortProcesses(processes, { query: 'no-such-process' }),
    [],
  );
});

test('filterAndSortProcesses keeps only processes with GPU activity when asked', () => {
  assert.deepEqual(
    filterAndSortProcesses(processes, { gpuOnly: true, sortKey: 'gpu', sortDir: 'desc' }).map((p) => p.pid),
    [100, 200],
  );
});

test('GPU active filter matches the one-decimal GPU display', () => {
  const tiny = [
    { pid: 1, name: 'a.exe', gpuPercent: 0.01, cpuPercent: 0, memoryBytes: 1, threads: 1 },
    { pid: 2, name: 'b.exe', gpuPercent: 0.05, cpuPercent: 0, memoryBytes: 1, threads: 1 },
    { pid: 3, name: 'c.exe', gpuPercent: 0.1, cpuPercent: 0, memoryBytes: 1, threads: 1 },
  ];
  assert.deepEqual(
    filterAndSortProcesses(tiny, { gpuOnly: true, sortKey: 'gpu', sortDir: 'desc' }).map((p) => p.pid),
    [3, 2],
  );
});

test('filterAndSortProcesses falls back to CPU descending for bad sort options', () => {
  assert.deepEqual(
    filterAndSortProcesses(processes, { sortKey: 'bogus', sortDir: 'sideways' }).map((p) => p.pid),
    [300, 100, 200],
  );
  assert.deepEqual(filterAndSortProcesses(null, {}), []);
});

test('filterAndSortProcesses treats missing memory as zero for sorting', () => {
  const withMissing = [
    { pid: 1, name: 'a.exe', cpuPercent: 0, gpuPercent: 0, memoryBytes: 10, threads: 1 },
    { pid: 2, name: 'b.exe', cpuPercent: 0, gpuPercent: 0, memoryBytes: null, threads: 1 },
  ];
  assert.deepEqual(
    filterAndSortProcesses(withMissing, { sortKey: 'memory', sortDir: 'desc' }).map((p) => p.pid),
    [1, 2],
  );
});
