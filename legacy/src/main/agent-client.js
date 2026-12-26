import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { validateSnapshot } from '../shared/telemetry.js';

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
const DEFAULT_INTERVAL_MS = 1000;

function nowIso() {
  return new Date().toISOString();
}

/**
 * Owns the native telemetry helper process. It validates each JSON line, keeps
 * the latest valid sample, and restarts a crashed helper with bounded backoff.
 */
export class AgentClient extends EventEmitter {
  constructor({ agentPath, intervalMs = DEFAULT_INTERVAL_MS, platform = process.platform } = {}) {
    super();
    this.agentPath = agentPath;
    this.intervalMs = intervalMs;
    this.platform = platform;
    this.child = null;
    this.latest = null;
    this.stopped = false;
    this.restartTimer = null;
    this.attempt = 0;
    this.lastError = null;
    this.stderrTail = [];
    this.status = {
      state: 'starting',
      message: 'Starting the telemetry helper.',
      since: nowIso(),
      updatedAt: nowIso(),
      agentPid: null,
      lastSampleAt: null,
      intervalMs,
    };
  }

  get agentPid() {
    return this.child?.pid ?? null;
  }

  getState() {
    return { snapshot: this.latest, status: this.status };
  }

  start() {
    if (this.stopped || this.child || this.restartTimer) return;

    if (this.platform !== 'win32') {
      this.setStatus({
        state: 'error',
        message: 'VOID reads telemetry through Windows APIs. This build supports Windows 10 and 11 only.',
        agentPid: null,
      });
      return;
    }

    if (!existsSync(this.agentPath)) {
      this.setStatus({
        state: 'error',
        message: `The telemetry helper is missing at ${this.agentPath}. Run "npm run build:agent" and restart VOID.`,
        agentPid: null,
      });
      this.scheduleRestart();
      return;
    }

    this.spawnChild();
  }

  stop() {
    this.stopped = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      try {
        child.kill();
      } catch {
        // The helper may already be gone.
      }
    }
  }

  spawnChild() {
    this.lastError = null;
    this.stderrTail = [];
    const child = spawn(
      this.agentPath,
      ['--interval-ms', String(this.intervalMs), '--parent-pid', String(process.pid)],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    this.child = child;
    this.setStatus({
      state: 'starting',
      message: 'Waiting for the first live sample from Windows.',
      agentPid: child.pid ?? null,
    });

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => this.handleLine(line));

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      this.stderrTail.push(chunk);
      if (this.stderrTail.length > 8) this.stderrTail.shift();
      this.emit('log', String(chunk).trim());
    });

    const finish = (reason) => {
      if (this.child !== child) return;
      this.child = null;
      if (this.stopped) return;
      this.setStatus({
        state: 'reconnecting',
        message: `Telemetry helper stopped (${reason}). Reconnecting.`,
        agentPid: null,
      });
      this.scheduleRestart();
    };

    child.on('error', (error) => {
      this.lastError = error.message;
      finish(error.message);
    });

    child.on('exit', (code, signal) => {
      const stderr = this.stderrTail.join('').trim();
      const reason = this.lastError || (stderr ? stderr.slice(-220) : `exit code ${code ?? signal ?? 'unknown'}`);
      finish(reason);
    });
  }

  handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;

    let snapshot;
    try {
      snapshot = validateSnapshot(JSON.parse(trimmed));
    } catch (error) {
      const message = `Rejected a malformed telemetry sample: ${error.message}`;
      this.emit('parse-error', error);
      if (this.latest) {
        this.setStatus({ state: 'live', message, agentPid: this.agentPid });
      } else {
        this.setStatus({ state: 'error', message, agentPid: this.agentPid });
      }
      return;
    }

    this.latest = snapshot;
    this.attempt = 0;
    this.lastError = null;
    this.setStatus({
      state: 'live',
      message: 'Live telemetry from Windows APIs.',
      agentPid: this.agentPid,
      lastSampleAt: snapshot.timestamp,
    });
    this.emit('snapshot', snapshot);
  }

  scheduleRestart() {
    if (this.stopped || this.restartTimer) return;
    const delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
    this.attempt += 1;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start();
    }, delay);
    this.restartTimer.unref?.();
  }

  setStatus(patch) {
    const timestamp = nowIso();
    const next = { ...this.status, ...patch, updatedAt: timestamp };
    if (patch.state !== this.status.state || patch.message !== this.status.message) {
      next.since = timestamp;
    }
    this.status = next;
    this.emit('status', next);
  }
}

