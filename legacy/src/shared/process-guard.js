/**
 * Processes Windows needs to stay responsive or to enforce security. Deb refuses
 * to end them, even after a user confirmation. Names are compared as complete,
 * case-insensitive strings from the process table.
 */
export const PROTECTED_NAMES = new Set([
  'system',
  'idle',
  'registry',
  'memory compression',
  'secure system',
  'smss.exe',
  'csrss.exe',
  'wininit.exe',
  'services.exe',
  'lsass.exe',
  'winlogon.exe',
  'svchost.exe',
  'fontdrvhost.exe',
  'dwm.exe',
]);

/**
 * Decide whether Deb may offer or perform an end-task operation.
 * Main calls this again right before terminating, regardless of UI state.
 */
export function checkEndProcess({ targetPid, targetName, appPid, agentPid } = {}) {
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    return {
      allowed: false,
      code: 'invalid-pid',
      message: 'This process ID is not valid. Refresh the list and try again.',
    };
  }
  if (targetPid <= 4) {
    return {
      allowed: false,
      code: 'protected-pid',
      message: 'Windows reserves this process ID. VOID will not end it.',
    };
  }
  if (targetPid === appPid) {
    return {
      allowed: false,
      code: 'self-process',
      message: 'VOID will not end itself. Close the window to exit VOID.',
    };
  }
  if (targetPid === agentPid) {
    return {
      allowed: false,
      code: 'telemetry-agent',
      message: 'This is VOID’s telemetry helper. It stops when VOID exits.',
    };
  }
  if (typeof targetName !== 'string' || targetName.trim() === '') {
    return {
      allowed: false,
      code: 'missing-name',
      message: 'VOID could not read this process name, so it will not end it.',
    };
  }
  if (PROTECTED_NAMES.has(targetName.trim().toLowerCase())) {
    return {
      allowed: false,
      code: 'protected-process',
      message: 'Windows needs this process. VOID will not end it.',
    };
  }
  return { allowed: true };
}
