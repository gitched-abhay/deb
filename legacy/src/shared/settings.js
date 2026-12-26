export const DEFAULT_SETTINGS = Object.freeze({
  alertsEnabled: true,
  alertCpuPercent: 85,
  alertMemoryPercent: 90,
  alertDiskPercent: 90,
  alertGpuPercent: 95,
  historyIntervalSec: 5,
  sampleRetentionDays: 14,
  alertRetentionDays: 30,
});

export const SETTING_LIMITS = Object.freeze({
  alertCpuPercent: [50, 100],
  alertMemoryPercent: [60, 100],
  alertDiskPercent: [50, 100],
  alertGpuPercent: [60, 100],
  historyIntervalSec: [2, 60],
  sampleRetentionDays: [1, 90],
  alertRetentionDays: [1, 180],
});

function applyKnown(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return target;
  if (typeof source.alertsEnabled === 'boolean') target.alertsEnabled = source.alertsEnabled;
  for (const [key, [min, max]] of Object.entries(SETTING_LIMITS)) {
    if (!(key in source)) continue;
    const value = Number(source[key]);
    if (!Number.isFinite(value)) continue;
    target[key] = Math.round(Math.min(max, Math.max(min, value)));
  }
  return target;
}

/** Merge stored or user settings over defaults and clamp every value to a safe range. */
export function sanitizeSettings(input, base = DEFAULT_SETTINGS) {
  const result = applyKnown({ ...DEFAULT_SETTINGS }, base);
  return applyKnown(result, input);
}
