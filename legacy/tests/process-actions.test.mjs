import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { endProcess, showInFolder } from '../src/main/process-actions.js';

const START = '2026-12-25T09:00:00.000Z';

function target(overrides = {}) {
  return {
    pid: 4242,
    name: 'notepad.exe',
    startTime: START,
    path: 'C:\\Windows\\System32\\notepad.exe',
    pathStatus: 'ok',
    ...overrides,
  };
}

function parseLog(log) {
  return log
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test('ends an ordinary process after confirmation and logs the result', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deb-actions-'));
  const logPath = path.join(dir, 'actions.jsonl');
  let current = { processes: [target()] };
  let confirmCalls = 0;
  const killed = [];
  try {
    const result = await endProcess({
      pid: 4242,
      getSnapshot: () => current,
      getAgentPid: () => 9001,
      appPid: 9000,
      confirm: async () => {
        confirmCalls += 1;
        return true;
      },
      kill: async (pid) => killed.push(pid),
      logPath,
      platform: 'win32',
      now: () => '2026-12-25T10:00:00.000Z',
    });
    assert.equal(result.ok, true);
    assert.equal(result.code, 'ended');
    assert.deepEqual(killed, [4242]);
    assert.equal(confirmCalls, 1);
    const entries = parseLog(readFileSync(logPath, 'utf8'));
    assert.equal(entries.length, 1);
    assert.equal(entries[0].action, 'end-process');
    assert.equal(entries[0].pid, 4242);
    assert.equal(entries[0].name, 'notepad.exe');
    assert.equal(entries[0].ok, true);
    assert.equal(entries[0].code, 'ended');
    assert.equal(entries[0].time, '2026-12-25T10:00:00.000Z');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('blocks a protected process before asking for confirmation', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deb-actions-'));
  const logPath = path.join(dir, 'actions.jsonl');
  let confirmCalls = 0;
  const killed = [];
  try {
    const result = await endProcess({
      pid: 4242,
      getSnapshot: () => ({ processes: [target({ name: 'lsass.exe' })] }),
      getAgentPid: () => 9001,
      appPid: 9000,
      confirm: async () => {
        confirmCalls += 1;
        return true;
      },
      kill: async (pid) => killed.push(pid),
      logPath,
      platform: 'win32',
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'protected-process');
    assert.equal(confirmCalls, 0);
    assert.deepEqual(killed, []);
    const entries = parseLog(readFileSync(logPath, 'utf8'));
    assert.equal(entries[0].code, 'protected-process');
    assert.equal(entries[0].ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('does not end anything when the confirmation is cancelled', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deb-actions-'));
  const logPath = path.join(dir, 'actions.jsonl');
  const killed = [];
  try {
    const result = await endProcess({
      pid: 4242,
      getSnapshot: () => ({ processes: [target()] }),
      getAgentPid: () => 9001,
      appPid: 9000,
      confirm: async () => false,
      kill: async (pid) => killed.push(pid),
      logPath,
      platform: 'win32',
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'cancelled');
    assert.deepEqual(killed, []);
    assert.equal(parseLog(readFileSync(logPath, 'utf8'))[0].code, 'cancelled');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refuses a stale target when the process changed during confirmation', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deb-actions-'));
  const logPath = path.join(dir, 'actions.jsonl');
  let current = { processes: [target()] };
  const killed = [];
  try {
    const result = await endProcess({
      pid: 4242,
      getSnapshot: () => current,
      getAgentPid: () => 9001,
      appPid: 9000,
      confirm: async () => {
        current = { processes: [target({ name: 'other.exe', startTime: '2026-12-25T09:59:00.000Z' })] };
        return true;
      },
      kill: async (pid) => killed.push(pid),
      logPath,
      platform: 'win32',
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'stale-target');
    assert.deepEqual(killed, []);
    assert.equal(parseLog(readFileSync(logPath, 'utf8'))[0].code, 'stale-target');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refuses a target that already exited before confirmation', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deb-actions-'));
  const logPath = path.join(dir, 'actions.jsonl');
  let confirmCalls = 0;
  try {
    const result = await endProcess({
      pid: 4242,
      getSnapshot: () => ({ processes: [] }),
      getAgentPid: () => 9001,
      appPid: 9000,
      confirm: async () => {
        confirmCalls += 1;
        return true;
      },
      kill: async () => assert.fail('must not kill a missing process'),
      logPath,
      platform: 'win32',
    });
    assert.equal(result.code, 'not_found');
    assert.equal(confirmCalls, 0);
    assert.equal(parseLog(readFileSync(logPath, 'utf8'))[0].code, 'not_found');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reports Windows access denial in plain language', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deb-actions-'));
  const logPath = path.join(dir, 'actions.jsonl');
  try {
    const result = await endProcess({
      pid: 4242,
      getSnapshot: () => ({ processes: [target()] }),
      getAgentPid: () => 9001,
      appPid: 9000,
      confirm: async () => true,
      kill: async () => {
        const error = new Error('operation not permitted');
        error.code = 'EPERM';
        throw error;
      },
      logPath,
      platform: 'win32',
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'access-denied');
    assert.match(result.message, /administrator|protected/i);
    assert.equal(parseLog(readFileSync(logPath, 'utf8'))[0].code, 'access-denied');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('blocks Deb itself and unsupported platforms without killing', async () => {
  for (const platform of ['linux', 'darwin']) {
    const result = await endProcess({
      pid: 4242,
      getSnapshot: () => ({ processes: [target()] }),
      getAgentPid: () => 9001,
      appPid: 9000,
      confirm: async () => true,
      kill: async () => assert.fail('must not kill on another platform'),
      platform,
    });
    assert.equal(result.code, 'unsupported-platform');
  }

  const self = await endProcess({
    pid: 9000,
    getSnapshot: () => ({ processes: [target({ pid: 9000, name: 'electron.exe' })] }),
    getAgentPid: () => 9001,
    appPid: 9000,
    confirm: async () => true,
    kill: async () => assert.fail('must not kill Deb'),
    platform: 'win32',
  });
  assert.equal(self.code, 'self-process');
});

test('showInFolder reveals an existing executable and refuses missing paths', async () => {
  const snapshot = () => ({ processes: [target()] });
  const revealed = [];
  const ok = showInFolder({
    pid: 4242,
    getSnapshot: snapshot,
    existsSync: () => true,
    reveal: (filePath) => revealed.push(filePath),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.code, 'revealed');
  assert.deepEqual(revealed, ['C:\\Windows\\System32\\notepad.exe']);

  const missingFile = showInFolder({
    pid: 4242,
    getSnapshot: snapshot,
    existsSync: () => false,
    reveal: () => assert.fail('must not reveal a missing file'),
  });
  assert.equal(missingFile.ok, false);
  assert.equal(missingFile.code, 'missing-file');
});

test('showInFolder refuses denied paths and vanished processes', () => {
  const noPath = showInFolder({
    pid: 4242,
    getSnapshot: () => ({ processes: [target({ name: 'lsass.exe', path: null, pathStatus: 'denied' })] }),
    existsSync: () => true,
    reveal: () => assert.fail('must not reveal a denied path'),
  });
  assert.equal(noPath.code, 'no-path');
  assert.match(noPath.message, /denied/i);

  const gone = showInFolder({
    pid: 9999,
    getSnapshot: () => ({ processes: [] }),
    existsSync: () => true,
    reveal: () => assert.fail('must not reveal a missing process'),
  });
  assert.equal(gone.code, 'not_found');
});
