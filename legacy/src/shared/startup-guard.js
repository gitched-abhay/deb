export const STARTUP_LOCATIONS = Object.freeze({
  'hkcu-run': { label: 'User Run (HKCU)', requiresAdmin: false },
  'hkcu-runonce': { label: 'User RunOnce (HKCU)', requiresAdmin: false },
  'hklm-run-64': { label: 'Machine Run (64-bit)', requiresAdmin: true },
  'hklm-run-32': { label: 'Machine Run (32-bit)', requiresAdmin: true },
  'hklm-runonce-64': { label: 'Machine RunOnce (64-bit)', requiresAdmin: true },
  'hklm-runonce-32': { label: 'Machine RunOnce (32-bit)', requiresAdmin: true },
});

export const STARTUP_LOCATION_IDS = Object.freeze(Object.keys(STARTUP_LOCATIONS));

const PROTECTED_PATTERN = /securityhealth|windowsdefender|msmpeng|windefend|senseir|sensecnc|sentinel/i;

/** Security-related startup entries are never disabled, even by an administrator. */
export function isProtectedStartup(name, command) {
  return PROTECTED_PATTERN.test(`${name ?? ''} ${command ?? ''}`);
}

/**
 * Validate a startup change before any helper process or confirmation runs.
 * The helper repeats these checks; main also checks the fresh inventory entry.
 */
export function checkStartupAction({ action, locationId, name, entry = null, elevated = false } = {}) {
  if (action !== 'disable' && action !== 'restore') {
    return { allowed: false, code: 'invalid-action', message: 'Only disable and restore are supported.' };
  }
  if (!STARTUP_LOCATION_IDS.includes(locationId)) {
    return { allowed: false, code: 'invalid-location', message: 'This startup location is not supported.' };
  }
  if (
    typeof name !== 'string' ||
    name.trim().length === 0 ||
    name.length > 512 ||
    /[\u0000-\u001f]/.test(name)
  ) {
    return { allowed: false, code: 'invalid-name', message: 'The startup entry name is not valid.' };
  }

  const location = STARTUP_LOCATIONS[locationId];
  if (entry) {
    if (entry.locationId !== locationId || entry.name !== name) {
      return { allowed: false, code: 'stale-entry', message: 'The startup entry changed. Refresh the list and try again.' };
    }
    if (action === 'disable') {
      if (!entry.enabled) {
        return { allowed: false, code: 'not-enabled', message: 'This startup entry is already disabled.' };
      }
      if (entry.protected || isProtectedStartup(entry.name, entry.command)) {
        return {
          allowed: false,
          code: 'protected-entry',
          message: 'This startup entry looks related to Windows security. VOID will not disable it.',
        };
      }
    } else if (entry.enabled) {
      return { allowed: false, code: 'not-disabled', message: 'This startup entry is already enabled.' };
    }
  }

  if ((entry ? entry.requiresAdmin : location.requiresAdmin) && !elevated) {
    return {
      allowed: false,
      code: 'access-denied',
      message: 'This is a machine startup entry. Run VOID as administrator to change it.',
    };
  }

  return { allowed: true };
}
