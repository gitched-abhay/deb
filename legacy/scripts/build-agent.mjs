import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceNames = ['DebTelemetry.cs', 'VoidInventory.cs', 'VoidServices.cs', 'VoidProcessInspector.cs'];
const sources = sourceNames.map((name) => path.join(root, 'src', 'native', name));
const outputDir = path.join(root, 'dist', 'agent');
const output = path.join(outputDir, 'DebTelemetry.exe');

const frameworkDir = path.join(
  process.env.WINDIR || 'C:\\Windows',
  'Microsoft.NET',
  'Framework64',
  'v4.0.30319',
);
const compiler = path.join(frameworkDir, 'csc.exe');
const webExtensions = path.join(frameworkDir, 'System.Web.Extensions.dll');
const force = process.argv.includes('--force');

if (process.platform !== 'win32') {
  console.error('[agent] DebTelemetry can only be built on Windows.');
  process.exit(1);
}
if (!existsSync(compiler)) {
  console.error(`[agent] C# compiler not found: ${compiler}`);
  console.error('[agent] Install .NET Framework 4.x or build the helper on a Windows machine with it.');
  process.exit(1);
}
if (!existsSync(webExtensions)) {
  console.error(`[agent] System.Web.Extensions.dll not found: ${webExtensions}`);
  process.exit(1);
}
for (const source of sources) {
  if (!existsSync(source)) {
    console.error(`[agent] Source not found: ${source}`);
    process.exit(1);
  }
}

const newestSource = Math.max(...sources.map((source) => statSync(source).mtimeMs));
if (!force && existsSync(output) && statSync(output).mtimeMs >= newestSource) {
  console.log(`[agent] up to date: ${path.relative(root, output)}`);
  process.exit(0);
}

mkdirSync(outputDir, { recursive: true });

const result = spawnSync(
  compiler,
  [
    '/nologo',
    '/optimize+',
    '/checked-',
    '/target:exe',
    '/platform:x64',
    `/r:${webExtensions}`,
    `/out:${output}`,
    ...sources,
  ],
  { cwd: root, encoding: 'utf8', windowsHide: true },
);

if (result.error) {
  console.error(`[agent] could not start compiler: ${result.error.message}`);
  process.exit(1);
}
if (result.stdout?.trim()) process.stdout.write(result.stdout);
if (result.stderr?.trim()) process.stderr.write(result.stderr);
if (result.status !== 0) {
  console.error(`[agent] build failed with exit code ${result.status}`);
  process.exit(result.status ?? 1);
}

const built = statSync(output);
console.log(`[agent] built ${path.relative(root, output)} (${Math.round(built.size / 1024)} KB)`);
