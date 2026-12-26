import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sanitizeSettings } from '../shared/settings.js';

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function maxGpuPercent(snapshot) {
  const values = Array.isArray(snapshot?.adapters)
    ? snapshot.adapters.map((adapter) => finiteOrNull(adapter.utilizationPercent)).filter((value) => value !== null)
    : [];
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * SQLite history store using Node's built-in node:sqlite module. All writes are
 * local. If the database cannot be opened, the caller can keep running without
 * history and show that state to the user.
 */
export class HistoryStore {
  constructor(dbPath) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        ts_ms INTEGER NOT NULL,
        cpu REAL,
        mem REAL,
        commit_used REAL,
        disk REAL,
        net_rx REAL,
        net_tx REAL,
        gpu REAL,
        process_count INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_samples_ts_ms ON samples(ts_ms);
      CREATE TABLE IF NOT EXISTS alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        type TEXT NOT NULL,
        severity TEXT,
        title TEXT,
        detail TEXT,
        value REAL,
        threshold REAL
      );
      CREATE TABLE IF NOT EXISTS actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        action TEXT NOT NULL,
        ok INTEGER NOT NULL,
        code TEXT,
        message TEXT,
        target TEXT
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    this.stmtInsertSample = this.db.prepare(`
      INSERT INTO samples (ts, ts_ms, cpu, mem, commit_used, disk, net_rx, net_tx, gpu, process_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.stmtInsertAlert = this.db.prepare(`
      INSERT INTO alerts (ts, type, severity, title, detail, value, threshold) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    this.stmtInsertAction = this.db.prepare(`
      INSERT INTO actions (ts, action, ok, code, message, target) VALUES (?, ?, ?, ?, ?, ?)
    `);
    this.stmtGetSettings = this.db.prepare(`SELECT value FROM settings WHERE key = 'settings'`);
    this.stmtSaveSettings = this.db.prepare(`
      INSERT INTO settings (key, value) VALUES ('settings', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
  }

  insertSample(snapshot) {
    const ts = typeof snapshot?.timestamp === 'string' ? snapshot.timestamp : new Date().toISOString();
    const parsed = Date.parse(ts);
    const tsMs = Number.isNaN(parsed) ? Date.now() : parsed;
    const memory = snapshot?.system?.memory ?? {};
    const disk = snapshot?.disk?.available === true ? finiteOrNull(snapshot.disk.activePercent) : null;
    const network = snapshot?.network?.available === true ? snapshot.network : null;
    const result = this.stmtInsertSample.run(
      ts,
      tsMs,
      finiteOrNull(snapshot?.system?.cpu?.utilizationPercent),
      finiteOrNull(memory.utilizationPercent),
      finiteOrNull(memory.commitUtilizationPercent),
      disk,
      network ? finiteOrNull(network.receivedBytesPerSec) : null,
      network ? finiteOrNull(network.sentBytesPerSec) : null,
      maxGpuPercent(snapshot),
      Number.isInteger(snapshot?.system?.processCount) ? snapshot.system.processCount : null,
    );
    return Number(result.lastInsertRowid);
  }

  insertAlert(alert, time = new Date().toISOString()) {
    const result = this.stmtInsertAlert.run(
      time,
      String(alert?.id ?? 'unknown'),
      String(alert?.severity ?? 'info'),
      String(alert?.title ?? ''),
      String(alert?.detail ?? ''),
      finiteOrNull(alert?.value),
      finiteOrNull(alert?.threshold),
    );
    return Number(result.lastInsertRowid);
  }

  insertAction(entry, time = null) {
    const ts = typeof entry?.time === 'string' ? entry.time : (time ?? new Date().toISOString());
    const target = entry?.target ?? entry?.name ?? '';
    const result = this.stmtInsertAction.run(
      ts,
      String(entry?.action ?? 'unknown'),
      entry?.ok ? 1 : 0,
      String(entry?.code ?? ''),
      String(entry?.message ?? ''),
      String(target),
    );
    return Number(result.lastInsertRowid);
  }

  getSettings() {
    const row = this.stmtGetSettings.get();
    if (!row) return sanitizeSettings({});
    try {
      return sanitizeSettings(JSON.parse(row.value));
    } catch {
      return sanitizeSettings({});
    }
  }

  saveSettings(settings) {
    const clean = sanitizeSettings(settings);
    this.stmtSaveSettings.run(JSON.stringify(clean));
    return clean;
  }

  prune({ sampleRetentionDays, alertRetentionDays }, nowMs = Date.now()) {
    const sampleCutoff = nowMs - sampleRetentionDays * 86400000;
    const alertCutoffIso = new Date(nowMs - alertRetentionDays * 86400000).toISOString();
    const samples = this.db.prepare('DELETE FROM samples WHERE ts_ms < ?').run(sampleCutoff);
    const alerts = this.db.prepare('DELETE FROM alerts WHERE ts < ?').run(alertCutoffIso);
    return { samplesDeleted: Number(samples.changes), alertsDeleted: Number(alerts.changes) };
  }

  queryHistory({ sinceMs, untilMs = Date.now(), maxPoints = 600 } = {}) {
    if (!Number.isFinite(sinceMs)) throw new Error('sinceMs must be a number.');
    const safeMax = Math.max(20, Math.min(2000, Math.round(maxPoints)));
    const span = Math.max(1000, untilMs - sinceMs);
    const bucketMs = Math.max(1000, Math.ceil(span / safeMax / 1000) * 1000);

    const rows = this.db.prepare(`
      SELECT MIN(ts) AS ts,
             AVG(cpu) AS cpu,
             AVG(mem) AS mem,
             AVG(commit_used) AS commitUsed,
             AVG(disk) AS disk,
             AVG(net_rx) AS netRx,
             AVG(net_tx) AS netTx,
             MAX(gpu) AS gpu,
             AVG(process_count) AS processCount
      FROM samples
      WHERE ts_ms >= ? AND ts_ms <= ?
      GROUP BY CAST(ts_ms / ? AS INTEGER)
      ORDER BY MIN(ts_ms) ASC
    `).all(sinceMs, untilMs, bucketMs);

    const recent = this.db.prepare(`
      SELECT ts, cpu, mem, commit_used AS commitUsed, disk, net_rx AS netRx, net_tx AS netTx, gpu, process_count AS processCount
      FROM samples WHERE ts_ms >= ? AND ts_ms <= ? ORDER BY ts_ms DESC LIMIT 25
    `).all(sinceMs, untilMs);

    return {
      bucketMs,
      samples: rows.map((row) => ({
        ts: row.ts,
        cpu: finiteOrNull(row.cpu),
        mem: finiteOrNull(row.mem),
        commitUsed: finiteOrNull(row.commitUsed),
        disk: finiteOrNull(row.disk),
        netRx: finiteOrNull(row.netRx),
        netTx: finiteOrNull(row.netTx),
        gpu: finiteOrNull(row.gpu),
        processCount: finiteOrNull(row.processCount),
      })),
      recent: recent.map((row) => ({
        ts: row.ts,
        cpu: finiteOrNull(row.cpu),
        mem: finiteOrNull(row.mem),
        commitUsed: finiteOrNull(row.commitUsed),
        disk: finiteOrNull(row.disk),
        netRx: finiteOrNull(row.netRx),
        netTx: finiteOrNull(row.netTx),
        gpu: finiteOrNull(row.gpu),
        processCount: finiteOrNull(row.processCount),
      })),
    };
  }

  listAlerts(limit = 100) {
    const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
    return this.db.prepare(`
      SELECT id, ts, type, severity, title, detail, value, threshold FROM alerts ORDER BY id DESC LIMIT ?
    `).all(safeLimit).map((row) => ({
      id: Number(row.id),
      time: row.ts,
      type: row.type,
      severity: row.severity,
      title: row.title,
      detail: row.detail,
      value: finiteOrNull(row.value),
      threshold: finiteOrNull(row.threshold),
    }));
  }

  listActions(limit = 100) {
    const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
    return this.db.prepare(`
      SELECT id, ts, action, ok, code, message, target FROM actions ORDER BY id DESC LIMIT ?
    `).all(safeLimit).map((row) => ({
      id: Number(row.id),
      time: row.ts,
      action: row.action,
      ok: Boolean(row.ok),
      code: row.code ?? '',
      message: row.message ?? '',
      target: row.target ?? '',
    }));
  }

  clearHistory() {
    const samples = Number(this.db.prepare('DELETE FROM samples').run().changes);
    const alerts = Number(this.db.prepare('DELETE FROM alerts').run().changes);
    const actions = Number(this.db.prepare('DELETE FROM actions').run().changes);
    return { samplesDeleted: samples, alertsDeleted: alerts, actionsDeleted: actions };
  }

  close() {
    try {
      this.db.close();
    } catch {
      // Already closed.
    }
  }
}
