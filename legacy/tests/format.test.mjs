import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_HISTORY,
  buildSparkline,
  escapeHtml,
  formatBytes,
  formatClockTime,
  formatEngineType,
  formatPercent,
  formatUptime,
} from '../src/shared/format.js';

test('formatBytes uses readable binary units and marks missing values', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1048576), '1.0 MB');
  assert.equal(formatBytes(5 * 1024 ** 3), '5.00 GB');
  assert.equal(formatBytes(null), '—');
  assert.equal(formatBytes(-1), '—');
});

test('formatPercent clamps live values to 0-100 and marks missing values', () => {
  assert.equal(formatPercent(0), '0.0%');
  assert.equal(formatPercent(12.34), '12.3%');
  assert.equal(formatPercent(100), '100.0%');
  assert.equal(formatPercent(105), '100.0%');
  assert.equal(formatPercent(-3), '0.0%');
  assert.equal(formatPercent(null), '—');
  assert.equal(formatPercent(Number.NaN), '—');
});

test('formatUptime switches units as the value grows', () => {
  assert.equal(formatUptime(45), '45s');
  assert.equal(formatUptime(125), '2m 5s');
  assert.equal(formatUptime(7322), '2h 2m');
  assert.equal(formatUptime(183845), '2d 3h 4m');
});

test('formatClockTime returns a 24-hour clock or a dash for invalid input', () => {
  assert.equal(formatClockTime('not a date'), '—');
  assert.match(formatClockTime('2026-12-25T10:11:12.000Z'), /^\d{2}:\d{2}:\d{2}$/);
});

test('formatEngineType turns PDH engine names into short labels', () => {
  assert.equal(formatEngineType('3d'), '3D');
  assert.equal(formatEngineType('videodecode'), 'Video decode');
  assert.equal(formatEngineType('copy'), 'Copy');
  assert.equal(formatEngineType('legacyoverlay'), 'Legacy overlay');
  assert.equal(formatEngineType(''), 'Engine');
  assert.equal(formatEngineType(undefined), 'Engine');
});

test('escapeHtml escapes text that could become markup', () => {
  assert.equal(
    escapeHtml(`<b>"x" & 'y'</b>`),
    '&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;',
  );
});

test('buildSparkline draws real points newest on the right and closes the area', () => {
  assert.deepEqual(buildSparkline([]), { line: '', area: '' });
  assert.deepEqual(buildSparkline([50]), {
    line: 'M600.00 60.00',
    area: 'M600.00 116.00 L600.00 60.00 L600.00 116.00 Z',
  });

  const chart = buildSparkline([0, 50, 100]);
  const points = [...chart.line.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));
  assert.equal(points.length, 3);
  assert.equal(points[0].y, 116);
  assert.equal(points[1].y, 60);
  assert.equal(points[2].y, 4);
  assert.equal(points[2].x, 600);
  assert.ok(points[0].x > 570 && points[0].x < 590, 'early samples fill from the right');
  assert.match(chart.area, /^M[\d.]+ 116\.00 L/);
  assert.match(chart.area, /L600\.00 116\.00 Z$/);
});

test('buildSparkline keeps only the newest 60 real samples', () => {
  assert.equal(MAX_HISTORY, 60);
  const values = Array.from({ length: 65 }, (_, i) => i);
  const chart = buildSparkline(values);
  const points = [...chart.line.matchAll(/[ML]([\d.]+) ([\d.]+)/g)];
  assert.equal(points.length, 60);
  assert.equal(points[0][1], '0.00');
  assert.equal(points[0][2], '110.40');
  assert.equal(points[59][1], '600.00');
  assert.equal(points[59][2], '44.32');
});

test('buildSparkline clamps out-of-range values', () => {
  const chart = buildSparkline([-20, 250]);
  const ys = [...chart.line.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(ys, [116, 4]);
});
