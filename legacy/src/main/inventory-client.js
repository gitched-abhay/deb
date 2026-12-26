import { execFile } from 'node:child_process';

const INVENTORY_KINDS = new Set(['apps', 'startup', 'services']);

/**
 * Run one short-lived helper command and parse its single JSON result.
 * Expected failures (access denied, missing entry) still return {ok:false}.
 */
export function runHelper(agentPath, args, { timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    execFile(
      agentPath,
      args,
      { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const timedOut = Boolean(error.killed);
          const detail = String(stderr ?? '').trim() || error.message;
          resolve({
            ok: false,
            code: timedOut ? 'timeout' : 'helper-error',
            error: timedOut ? 'The helper took too long to respond.' : detail.slice(0, 500),
          });
          return;
        }
        try {
          resolve(JSON.parse(String(stdout ?? '').trim()));
        } catch {
          resolve({ ok: false, code: 'invalid-output', error: 'The helper returned invalid JSON.' });
        }
      },
    );
  });
}

/** Cached, on-demand inventory and process inspection commands. */
export class InventoryClient {
  constructor({ agentPath, ttlMs = 30000 } = {}) {
    this.agentPath = agentPath;
    this.ttlMs = ttlMs;
    this.cache = new Map();
    this.pending = new Map();
  }

  async get(kind, { force = false } = {}) {
    if (!INVENTORY_KINDS.has(kind)) {
      return { ok: false, code: 'invalid-kind', error: 'Unknown inventory kind.' };
    }
    const cached = this.cache.get(kind);
    if (!force && cached && Date.now() - cached.at < this.ttlMs) return cached.data;
    if (this.pending.has(kind)) return this.pending.get(kind);

    const task = runHelper(this.agentPath, ['--inventory', kind], { timeoutMs: 30000 }).then((data) => {
      if (data && data.ok) this.cache.set(kind, { at: Date.now(), data });
      return data;
    });
    this.pending.set(kind, task);
    try {
      return await task;
    } finally {
      this.pending.delete(kind);
    }
  }

  invalidate(kind) {
    if (kind) this.cache.delete(kind);
    else this.cache.clear();
  }

  inspectProcess(pid) {
    return runHelper(this.agentPath, ['--inspect-process', String(pid)], { timeoutMs: 20000 });
  }

  setStartup(action, locationId, name) {
    return runHelper(this.agentPath, ['--startup-action', action, locationId, name], { timeoutMs: 20000 });
  }
}
