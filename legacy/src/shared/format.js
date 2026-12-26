export const MAX_HISTORY = 60;

export function formatBytes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let scaled = value / 1024;
  let unitIndex = 0;
  while (scaled >= 1024 && unitIndex < units.length - 1) {
    scaled /= 1024;
    unitIndex += 1;
  }
  const decimals = unitIndex >= 2 ? 2 : 1;
  return `${scaled.toFixed(decimals)} ${units[unitIndex]}`;
}

export function formatPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const clamped = Math.min(100, Math.max(0, value));
  return `${clamped.toFixed(1)}%`;
}

export function formatUptime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

export function formatClockTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

const ENGINE_LABELS = new Map([
  ['3d', '3D'],
  ['videodecode', 'Video decode'],
  ['videoencode', 'Video encode'],
  ['videoprocessing', 'Video processing'],
  ['videoscale', 'Video scale'],
  ['copy', 'Copy'],
  ['legacyoverlay', 'Legacy overlay'],
  ['overlay', 'Overlay'],
  ['compute', 'Compute'],
  ['security', 'Security'],
]);

export function formatEngineType(value) {
  if (typeof value !== 'string') return 'Engine';
  const trimmed = value.trim();
  if (!trimmed) return 'Engine';
  const key = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
  if (ENGINE_LABELS.has(key)) return ENGINE_LABELS.get(key);
  const words = trimmed.replace(/[_-]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/**
 * Build an SVG path for a CPU history ribbon. The newest sample sits at the right
 * edge; earlier samples fill in from the right. Values are clamped to 0-100.
 */
export function buildSparkline(values, width = 600, height = 120, maxPoints = MAX_HISTORY) {
  if (!Array.isArray(values)) return { line: '', area: '' };
  const clean = values
    .filter((value) => typeof value === 'number' && Number.isFinite(value))
    .slice(-maxPoints)
    .map((value) => Math.min(100, Math.max(0, value)));

  if (clean.length === 0) return { line: '', area: '' };

  const limit = Math.max(2, maxPoints);
  const top = 4;
  const bottom = height - 4;
  const points = clean.map((value, index) => {
    const x = width - ((clean.length - 1 - index) / (limit - 1)) * width;
    const y = bottom - (value / 100) * (bottom - top);
    return { x, y };
  });

  const line = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const area = `${`M${first.x.toFixed(2)} ${bottom.toFixed(2)}`} ${line.replace(/^M/, 'L')} L${last.x.toFixed(2)} ${bottom.toFixed(2)} Z`;

  return { line, area };
}

export function formatProcessPath(proc) {
  if (!proc) return '';
  if (proc.path) return proc.path;
  if (proc.pathStatus === 'denied') return 'Executable path denied by Windows';
  return 'Executable path unavailable';
}
