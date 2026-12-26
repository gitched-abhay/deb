import test from 'node:test';
import assert from 'node:assert/strict';
import { PROTECTED_NAMES, checkEndProcess } from '../src/shared/process-guard.js';

const base = { targetPid: 4242, targetName: 'notepad.exe', appPid: 1000, agentPid: 1001 };

test('allows ending an ordinary user process', () => {
  assert.deepEqual(checkEndProcess(base), { allowed: true });
});

test('rejects invalid PIDs', () => {
  for (const pid of [-1, 0, 1.5, '4242', null, Number.NaN]) {
    const result = checkEndProcess({ ...base, targetPid: pid });
    assert.equal(result.allowed, false, `pid ${String(pid)} must be blocked`);
    assert.equal(result.code, 'invalid-pid');
  }
});

test('blocks critical PIDs 1-4 and allows ordinary small PIDs', () => {
  for (const pid of [1, 2, 3, 4]) {
    const result = checkEndProcess({ ...base, targetPid: pid });
    assert.equal(result.allowed, false);
    assert.equal(result.code, 'protected-pid');
  }
  for (const pid of [8, 12, 100]) {
    const result = checkEndProcess({ ...base, targetPid: pid });
    assert.equal(result.allowed, true, `ordinary PID ${pid} should be allowed`);
  }
});

test('blocks Deb itself and its telemetry helper', () => {
  assert.equal(checkEndProcess({ ...base, targetPid: 1000 }).code, 'self-process');
  assert.equal(checkEndProcess({ ...base, targetPid: 1001 }).code, 'telemetry-agent');
});

test('blocks missing names and critical Windows processes regardless of case', () => {
  for (const name of ['', null, undefined, '   ']) {
    const result = checkEndProcess({ ...base, targetName: name });
    assert.equal(result.allowed, false);
    assert.equal(result.code, 'missing-name');
  }
  for (const name of ['lsass.exe', 'LSASS.EXE', 'Csrss.exe', 'svchost.exe', 'dwm.exe', 'smss.exe', 'services.exe', 'winlogon.exe', 'wininit.exe', 'System', 'Registry', 'Memory Compression', 'Secure System', 'fontdrvhost.exe']) {
    assert.equal(checkEndProcess({ ...base, targetName: name }).code, 'protected-process', `${name} must be protected`);
  }
});

test('allows ordinary process names that contain a protected word', () => {
  for (const name of ['Code.exe', 'system-informer.exe', 'svchost-monitor.exe', 'notepad.exe']) {
    assert.equal(checkEndProcess({ ...base, targetName: name }).allowed, true, `${name} is not protected`);
  }
});

test('protected-name coverage includes lsass, csrss, winlogon, and svchost', () => {
  for (const name of ['lsass.exe', 'csrss.exe', 'winlogon.exe', 'svchost.exe']) {
    assert.ok(PROTECTED_NAMES.has(name), `${name} missing from protected set`);
  }
});

test('every blocked result carries a plain-language message', () => {
  for (const patch of [
    { targetPid: 0 },
    { targetPid: 1000 },
    { targetPid: 1001 },
    { targetName: '' },
    { targetName: 'lsass.exe' },
  ]) {
    const result = checkEndProcess({ ...base, ...patch });
    assert.equal(result.allowed, false);
    assert.equal(typeof result.message, 'string');
    assert.ok(result.message.length > 10);
  }
});
