import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProcessTree } from '../src/shared/process-tree.js';

function proc(pid, ppid, name, cpuPercent = 0) {
  return { pid, ppid, name, cpuPercent };
}

test('buildProcessTree parents children under their parent and sorts by CPU', () => {
  const tree = buildProcessTree([
    proc(100, 0, 'explorer.exe', 2),
    proc(300, 100, 'game.exe', 30),
    proc(200, 100, 'notes.exe', 5),
    proc(400, 300, 'helper.exe', 1),
    proc(500, 200, 'worker.exe', 12),
  ]);
  assert.deepEqual(tree.rows.map((row) => row.proc.pid), [100, 300, 400, 200, 500]);
  assert.deepEqual(tree.rows.map((row) => row.depth), [0, 1, 2, 1, 2]);
  assert.equal(tree.rows[0].hasChildren, true);
  assert.equal(tree.rows[1].hasChildren, true);
  assert.equal(tree.rows[2].hasChildren, false);
  assert.equal(tree.orphanCount, 0);
  assert.equal(tree.total, 5);
});

test('buildProcessTree flags orphans whose parent is gone but not system roots', () => {
  const tree = buildProcessTree([
    proc(4, 0, 'System'),
    proc(600, 0, 'Registry'),
    proc(700, 9999, 'leftover.exe'),
  ]);
  assert.equal(tree.orphanCount, 1);
  assert.equal(tree.rows.length, 3);
  const leftover = tree.rows.find((row) => row.proc.pid === 700);
  assert.equal(leftover.orphan, true);
  assert.equal(leftover.depth, 0);
});

test('buildProcessTree is safe with PID reuse cycles and duplicate PIDs', () => {
  const tree = buildProcessTree([
    proc(10, 20, 'a.exe'),
    proc(20, 10, 'b.exe'),
    proc(30, 30, 'self.exe'),
    proc(30, 30, 'self-dup.exe'),
  ]);
  assert.equal(tree.rows.length, 3);
  assert.deepEqual(new Set(tree.rows.map((row) => row.proc.pid)), new Set([10, 20, 30]));
});

test('buildProcessTree handles empty and invalid input', () => {
  assert.deepEqual(buildProcessTree(null), { rows: [], roots: [], orphanCount: 0, total: 0 });
  assert.equal(buildProcessTree([null, {}, { pid: 1, ppid: 0, name: 'x' }]).rows.length, 1);
});
