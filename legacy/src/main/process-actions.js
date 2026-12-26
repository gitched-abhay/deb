import fs from 'node:fs';
import path from 'node:path';
import { checkEndProcess } from '../shared/process-guard.js';

export function findProcess(snapshot, pid) {
  if (!snapshot || !Array.isArray(snapshot.processes) || !Number.isInteger(pid)) return null;
  return snapshot.processes.find((proc) => proc.pid === pid) ?? null;
}

function appendAudit(logPath, entry) {
  if (!logPath) return;
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (error) {
    console.error('[audit] could not write action log:', error.message);
  }
}

function accessDeniedMessage() {
  return 'Windows denied access. The process may run as an administrator or be protected by Windows.';
}

/**
 * Guarded end-task flow. Main calls this with its latest snapshot, the helper
 * PID, and a confirmation callback. The target is resolved from the snapshot,
 * never from renderer-supplied names or paths.
 */
export async function endProcess({
  pid,
  getSnapshot,
  getAgentPid,
  appPid,
  confirm,
  kill = (targetPid) => process.kill(targetPid),
  logPath = null,
  onAudit = null,
  platform = process.platform,
  now = () => new Date().toISOString(),
}) {
  const readSnapshot = typeof getSnapshot === 'function' ? getSnapshot : () => null;
  const readAgentPid = typeof getAgentPid === 'function' ? getAgentPid : () => null;
  const audit = (entry) => {
    const record = {
      time: now(),
      action: 'end-process',
      pid: Number.isInteger(pid) ? pid : null,
      name: entry.name ?? null,
      ...entry,
    };
    appendAudit(logPath, record);
    if (typeof onAudit === 'function') {
      try {
        onAudit(record);
      } catch (error) {
        console.error('[audit] action callback failed:', error.message);
      }
    }
  };
  const refuse = (code, message, name = null) => {
    audit({ ok: false, code, message, name });
    return { ok: false, code, message };
  };

  if (platform !== 'win32') {
    return refuse('unsupported-platform', 'Ending processes is supported only on Windows.');
  }
  if (!Number.isInteger(pid) || pid <= 0) {
    return refuse('invalid-pid', 'This process ID is not valid. Refresh the list and try again.');
  }
  if (pid <= 4) {
    const guard = checkEndProcess({
      targetPid: pid,
      targetName: 'reserved process',
      appPid,
      agentPid: readAgentPid(),
    });
    return refuse(guard.code, guard.message);
  }

  const target = findProcess(readSnapshot(), pid);
  if (!target) {
    return refuse('not_found', 'That process is no longer running. The list will refresh.');
  }

  const guard = checkEndProcess({
    targetPid: pid,
    targetName: target.name,
    appPid,
    agentPid: readAgentPid(),
  });
  if (!guard.allowed) {
    return refuse(guard.code, guard.message, target.name);
  }

  let confirmed = false;
  try {
    confirmed = Boolean(await confirm(target, guard));
  } catch {
    confirmed = false;
  }
  if (!confirmed) {
    return refuse('cancelled', 'No process was ended.', target.name);
  }

  // The live list can change while the confirmation dialog is open. Resolve the
  // target again and refuse if the PID now belongs to a different process.
  const fresh = findProcess(readSnapshot(), pid);
  if (!fresh || fresh.name !== target.name || fresh.startTime !== target.startTime) {
    return refuse(
      'stale-target',
      'That process already exited or changed. VOID did not end anything.',
      target.name,
    );
  }

  const freshGuard = checkEndProcess({
    targetPid: pid,
    targetName: fresh.name,
    appPid,
    agentPid: readAgentPid(),
  });
  if (!freshGuard.allowed) {
    return refuse(freshGuard.code, freshGuard.message, fresh.name);
  }

  try {
    await kill(pid);
  } catch (error) {
    let code = 'kill-failed';
    let message = 'Windows did not end the process. Refresh the list and try again.';
    if (error?.code === 'EPERM') {
      code = 'access-denied';
      message = accessDeniedMessage();
    } else if (error?.code === 'ESRCH') {
      code = 'not_found';
      message = 'That process already exited.';
    }
    return refuse(code, message, fresh.name);
  }

  const message = `Ended ${fresh.name} (PID ${pid}).`;
  audit({ ok: true, code: 'ended', message, name: fresh.name });
  return { ok: true, code: 'ended', message };
}

/**
 * Reveal a process executable in File Explorer. Only a path from the latest
 * helper snapshot is accepted, and only when that file still exists.
 */
export function showInFolder({
  pid,
  getSnapshot,
  existsSync = fs.existsSync,
  reveal,
}) {
  const target = findProcess(typeof getSnapshot === 'function' ? getSnapshot() : null, pid);
  if (!target) {
    return { ok: false, code: 'not_found', message: 'That process is no longer running. The list will refresh.' };
  }
  if (target.pathStatus !== 'ok' || !target.path) {
    const message =
      target.pathStatus === 'denied'
        ? 'Windows denied access to this process path.'
        : 'Windows did not return an executable path for this process.';
    return { ok: false, code: 'no-path', message };
  }
  if (typeof existsSync !== 'function' || !existsSync(target.path)) {
    return { ok: false, code: 'missing-file', message: 'The executable file no longer exists at that path.' };
  }
  if (typeof reveal !== 'function') {
    return { ok: false, code: 'unavailable', message: 'File Explorer is not available.' };
  }
  reveal(target.path);
  return { ok: true, code: 'revealed', message: 'Opened the executable location in File Explorer.' };
}
