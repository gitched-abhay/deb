const NUMERIC_KEYS = new Set(['cpu', 'gpu', 'memory', 'io', 'pid', 'threads', 'started']);

function numericValue(proc, key) {
  switch (key) {
    case 'cpu':
      return proc.cpuPercent;
    case 'gpu':
      return proc.gpuPercent;
    case 'memory':
      return proc.memoryBytes ?? 0;
    case 'io':
      return (proc.ioReadBytesPerSec ?? 0) + (proc.ioWriteBytesPerSec ?? 0);
    case 'pid':
      return proc.pid;
    case 'threads':
      return proc.threads;
    case 'started': {
      const time = Date.parse(proc.startTime ?? '');
      return Number.isNaN(time) ? 0 : time;
    }
    default:
      return 0;
  }
}

function compareNames(a, b) {
  return String(a.name ?? '').localeCompare(String(b.name ?? ''), undefined, {
    sensitivity: 'base',
  });
}

function matchesQuery(proc, query) {
  if (!query) return true;
  const haystack = `${proc.name ?? ''}\n${proc.pid ?? ''}\n${proc.path ?? ''}\n${proc.user ?? ''}`.toLowerCase();
  return haystack.includes(query);
}

/**
 * Return a filtered, sorted copy of the process list. Default sort is CPU
 * descending. Ties always fall back to name then PID so rows do not jump.
 */
export function filterAndSortProcesses(processes, options = {}) {
  const list = Array.isArray(processes) ? processes : [];
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  const gpuOnly = Boolean(options.gpuOnly);
  const requestedKey = typeof options.sortKey === 'string' ? options.sortKey : 'cpu';
  const sortKey = ['cpu', 'gpu', 'memory', 'io', 'name', 'pid', 'threads', 'started'].includes(requestedKey)
    ? requestedKey
    : 'cpu';
  const sortDir = options.sortDir === 'asc' || options.sortDir === 'desc' ? options.sortDir : 'desc';
  const direction = sortDir === 'asc' ? 1 : -1;
  const numeric = NUMERIC_KEYS.has(sortKey);

  return list
    .filter((proc) => proc && matchesQuery(proc, query))
    // 0.05% is the smallest value that displays as more than 0.0% at one decimal.
    .filter((proc) => !gpuOnly || (typeof proc.gpuPercent === 'number' && proc.gpuPercent >= 0.05))
    .sort((a, b) => {
      let primary;
      if (numeric) {
        primary = (numericValue(a, sortKey) - numericValue(b, sortKey)) * direction;
      } else {
        primary = compareNames(a, b) * direction;
      }
      if (primary !== 0) return primary;
      const byName = compareNames(a, b);
      if (byName !== 0) return byName;
      return (a.pid ?? 0) - (b.pid ?? 0);
    });
}
