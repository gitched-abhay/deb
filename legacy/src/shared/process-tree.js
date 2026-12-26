/**
 * Build a parent/child view of the process table. A process whose parent PID
 * is absent from the snapshot becomes a root and is counted as an orphan.
 * The walk is cycle-safe because Windows can reuse PIDs.
 */
export function buildProcessTree(processes) {
  const list = Array.isArray(processes) ? processes.filter((proc) => proc && Number.isInteger(proc.pid)) : [];
  const byPid = new Map(list.map((proc) => [proc.pid, proc]));
  const children = new Map();
  const roots = [];
  let orphanCount = 0;

  for (const proc of list) {
    const parentPid = proc.ppid;
    const hasParent = parentPid > 0 && parentPid !== proc.pid && byPid.has(parentPid);
    if (hasParent) {
      if (!children.has(parentPid)) children.set(parentPid, []);
      children.get(parentPid).push(proc);
    } else {
      const orphan = parentPid > 0 && parentPid !== proc.pid && !byPid.has(parentPid);
      roots.push({ proc, orphan });
      if (orphan) orphanCount += 1;
    }
  }

  const compare = (a, b) => {
    const load = (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0);
    if (load !== 0) return load;
    const byName = String(a.name ?? '').localeCompare(String(b.name ?? ''), undefined, { sensitivity: 'base' });
    if (byName !== 0) return byName;
    return (a.pid ?? 0) - (b.pid ?? 0);
  };

  const rows = [];
  const visited = new Set();
  const walk = (proc, depth, orphan) => {
    if (visited.has(proc.pid) || depth > 64) return;
    visited.add(proc.pid);
    const kids = (children.get(proc.pid) ?? []).slice().sort(compare);
    rows.push({ proc, depth, hasChildren: kids.length > 0, orphan });
    for (const child of kids) walk(child, depth + 1, false);
  };

  roots.sort((a, b) => compare(a.proc, b.proc));
  for (const root of roots) walk(root.proc, 0, root.orphan);
  // Any remaining node sits in a PID-reuse cycle. Show it at the top level.
  if (visited.size < byPid.size) {
    for (const proc of list) {
      if (!visited.has(proc.pid)) walk(proc, 0, false);
    }
  }

  return {
    rows,
    roots: roots.map((root) => root.proc.pid),
    orphanCount,
    total: rows.length,
  };
}
