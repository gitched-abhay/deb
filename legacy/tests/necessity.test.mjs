import test from 'node:test';
import assert from 'node:assert/strict';
import { adviseAll, adviseItem } from '../src/shared/necessity.js';

test('adviseItem keeps core processes and security startup entries essential', () => {
  const process = adviseItem({ kind: 'process', name: 'lsass.exe' });
  assert.equal(process.verdict, 'essential');
  assert.equal(process.confidence, 'high');
  assert.match(process.advice, /Do not end/i);

  const startup = adviseItem({ kind: 'startup', name: 'SecurityHealth', command: 'C:\\Windows\\System32\\SecurityHealthSystray.exe', protected: true });
  assert.equal(startup.verdict, 'essential');
  assert.match(startup.reason, /security/i);
});

test('adviseItem marks known optional startup apps as optional with a restore reminder', () => {
  const enabled = adviseItem({ kind: 'startup', name: 'Steam', command: '"C:\\Program Files (x86)\\Steam\\steam.exe" -silent', enabled: true });
  assert.equal(enabled.verdict, 'optional');
  assert.match(enabled.advice, /backup|restore/i);

  const disabled = adviseItem({ kind: 'startup', name: 'Steam', command: '"C:\\Program Files (x86)\\Steam\\steam.exe"', enabled: false });
  assert.equal(disabled.verdict, 'optional');
  assert.match(disabled.advice, /Currently disabled/i);

  const audio = adviseItem({ kind: 'startup', name: 'RtkAudUService', command: 'C:\\Windows\\System32\\RtkAudUService64.exe', executablePath: 'C:\\Windows\\System32\\RtkAudUService64.exe' });
  assert.equal(audio.verdict, 'system');
});

test('adviseItem never calls an unrecognized item optional', () => {
  const startup = adviseItem({ kind: 'startup', name: 'MysteryTool', command: 'C:\\Tools\\mystery.exe --run', publisher: 'Mystery Corp', signature: 'valid' });
  assert.equal(startup.verdict, 'unknown');
  assert.match(startup.advice, /unless you know/i);
  assert.match(startup.reason, /Mystery Corp/);

  const service = adviseItem({ kind: 'service', name: 'MysterySvc', displayName: 'Mystery Service', binaryPath: 'C:\\Tools\\mystery.exe' });
  assert.equal(service.verdict, 'unknown');

  const app = adviseItem({ kind: 'app', name: 'Mystery App', publisher: 'Mystery Corp' });
  assert.equal(app.verdict, 'unknown');
});

test('adviseItem classifies services and apps with specific reasons', () => {
  assert.equal(adviseItem({ kind: 'service', name: 'RpcSs', displayName: 'Remote Procedure Call (RPC)' }).verdict, 'essential');
  assert.equal(adviseItem({ kind: 'service', name: 'WSearch', displayName: 'Windows Search' }).verdict, 'system');
  assert.equal(adviseItem({ kind: 'service', name: 'UnknownWindowsSvc', displayName: 'Some Windows Service', binaryPath: 'C:\\Windows\\System32\\svchost.exe -k netsvcs' }).verdict, 'system');
  assert.equal(adviseItem({ kind: 'service', name: 'com.docker.service', displayName: 'Docker Desktop Service', binaryPath: 'C:\\Program Files\\Docker\\com.docker.service' }).verdict, 'optional');

  const vc = adviseItem({ kind: 'app', name: 'Microsoft Visual C++ 2015-2022 Redistributable (x64)', publisher: 'Microsoft Corporation' });
  assert.equal(vc.verdict, 'system');
  assert.match(vc.reason, /break other programs/i);
  assert.equal(adviseItem({ kind: 'app', name: 'Steam', publisher: 'Valve Corporation' }).verdict, 'optional');
});

test('adviseAll returns counts and keeps the original item', () => {
  const { results, counts } = adviseAll([
    { kind: 'service', name: 'RpcSs', displayName: 'RPC' },
    { kind: 'service', name: 'UnknownSvc', displayName: 'Unknown', binaryPath: 'C:\\Apps\\x.exe' },
    { kind: 'service', name: 'Docker Service', displayName: 'Docker', binaryPath: 'C:\\Docker\\docker.exe' },
  ]);
  assert.equal(results.length, 3);
  assert.deepEqual(counts, { essential: 1, system: 0, optional: 1, unknown: 1 });
  assert.equal(results[0].item.name, 'RpcSs');
});
