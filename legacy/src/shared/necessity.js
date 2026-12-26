import { isProtectedStartup } from './startup-guard.js';

/**
 * VOID's necessity advisor is a small local rule catalog plus honest fallbacks.
 * It never labels an unrecognized item as safe to remove. Unknown stays unknown.
 */
const VERDICT_LABELS = Object.freeze({
  essential: 'Essential',
  system: 'System',
  optional: 'Optional',
  unknown: 'Unknown',
});

const ADVICE = Object.freeze({
  essential: {
    startup: 'Keep it enabled. Windows or security depends on it.',
    service: 'Do not stop or disable it.',
    process: 'Do not end it.',
    app: 'Keep it installed.',
  },
  system: {
    startup: 'Keep it enabled unless you are troubleshooting a specific problem.',
    service: 'Keep it as it is unless you are troubleshooting a specific problem.',
    process: 'Keep it running unless you are troubleshooting a specific problem.',
    app: 'Keep it installed unless you are troubleshooting a specific problem.',
  },
  optional: {
    startup: 'You can disable it if you do not need it to start with Windows. VOID keeps a backup so you can restore it.',
    service: 'This service is usually optional, but service changes are read-only in this version.',
    process: 'You can close it when you are not using it.',
    app: 'You can uninstall it from Windows Settings if you do not use it.',
  },
  unknown: {
    startup: 'Keep it enabled unless you know why it is installed.',
    service: 'Keep it as it is unless you know why it was installed.',
    process: 'Keep it running unless you know why it is running.',
    app: 'Keep it installed unless you know why it was installed.',
  },
});

const ESSENTIAL_PROCESSES = new Map([
  ['system', 'The System process hosts Windows kernel-mode threads.'],
  ['registry', 'The Registry process holds the Windows registry in memory.'],
  ['memory compression', 'Windows keeps compressed memory pages in this process.'],
  ['secure system', 'Windows uses it for virtual secure mode and system integrity.'],
  ['smss.exe', 'Session Manager creates and manages Windows sessions.'],
  ['csrss.exe', 'Client Server Runtime handles core Windows subsystems.'],
  ['wininit.exe', 'Windows Start-up Application initializes essential services.'],
  ['services.exe', 'Service Control Manager runs Windows services.'],
  ['lsass.exe', 'Local Security Authority enforces sign-in and security policy.'],
  ['winlogon.exe', 'Windows Logon manages interactive sign-in and desktop security.'],
  ['svchost.exe', 'Service Host runs shared Windows services.'],
  ['fontdrvhost.exe', 'Windows hosts fonts for the session.'],
  ['dwm.exe', 'Desktop Window Manager draws the desktop and manages display composition.'],
  ['explorer.exe', 'Windows shell provides the desktop, taskbar, and File Explorer.'],
  ['msmpeng.exe', 'Microsoft Defender Antivirus service process.'],
  ['nissrv.exe', 'Microsoft Defender Network Inspection Service.'],
  ['securityhealthservice.exe', 'Windows Security Health Service.'],
  ['securityhealthsystray.exe', 'Windows Security notification icon.'],
]);

const SYSTEM_PROCESSES = new Map([
  ['sihost.exe', 'Shell Infrastructure Host supports the Windows shell.'],
  ['ctfmon.exe', 'CTF Loader provides text input and the language bar.'],
  ['taskhostw.exe', 'Task Host runs background Windows tasks.'],
  ['runtimebroker.exe', 'Runtime Broker manages permissions for packaged apps.'],
  ['startmenuexperiencehost.exe', 'Start Menu host for Windows.'],
  ['shellexperiencehost.exe', 'Shell experience host for Windows flyouts.'],
  ['textinputhost.exe', 'Windows text input host.'],
  ['searchhost.exe', 'Windows Search host for Start menu search.'],
  ['searchindexer.exe', 'Windows Search indexes files and content.'],
  ['audiodg.exe', 'Windows Audio Device Graph isolates audio processing.'],
  ['spoolsv.exe', 'Print Spooler manages print jobs.'],
  ['conhost.exe', 'Console Window Host supports console programs.'],
]);

const OPTIONAL_PATTERNS = [
  { pattern: /steam/i, label: 'Steam', reason: 'Steam is a game launcher and store. Windows does not need it to start.' },
  { pattern: /docker/i, label: 'Docker', reason: 'Docker Desktop is a developer tool. Start it when you need containers.' },
  { pattern: /onedrive/i, label: 'OneDrive', reason: 'OneDrive is a file sync client. You can open it yourself when you need it.' },
  { pattern: /epicgames|epic games|easervice|easyanticheat|eadm|ea desktop/i, label: 'Epic or EA launcher', reason: 'Game launchers and their helpers are optional at startup.' },
  { pattern: /roblox/i, label: 'Roblox', reason: 'Roblox is a game client. Windows does not need it to start.' },
  { pattern: /spotify|discord|slack|telegram/i, label: 'Chat or music app', reason: 'Chat and music apps are optional at startup.' },
  { pattern: /jusched|java.*update/i, label: 'Java Update Scheduler', reason: 'Java Update checks for updates on a schedule. You can check manually instead.' },
  { pattern: /microsoftedgeautolaunch|msedge\.exe/i, label: 'Microsoft Edge auto-launch', reason: 'Edge can be opened manually; it does not need to launch with Windows.' },
  { pattern: /parakeet/i, label: 'Parakeet AI', reason: 'Parakeet AI is a third-party app. Start it only when you need it.' },
  { pattern: /hpseu|hp system event/i, label: 'HP System Event Utility', reason: 'HP hotkey and event helper. Optional unless you rely on its special keys.' },
  { pattern: /adobe|lightroom|photoshop/i, label: 'Adobe app', reason: 'Adobe apps are optional at startup; open them when you need them.' },
  { pattern: /antigravity|freebuff|code\.exe|discord|brave\.exe|chrome\.exe|firefox\.exe/i, label: 'Desktop app', reason: 'This desktop app does not need to start with Windows.' },
];

const SYSTEM_STARTUP_PATTERNS = [
  { pattern: /rtkaud|realtek.*audio/i, label: 'Realtek audio helper', reason: 'This Realtek startup item supports the audio driver. Keep it so audio features keep working.' },
  { pattern: /nvidia|nvcontainer|nvdisplay/i, label: 'NVIDIA helper', reason: 'This NVIDIA startup item belongs to the graphics driver. Keep it unless NVIDIA support asks you to remove it.' },
  { pattern: /intel.*graphics|igfx/i, label: 'Intel graphics helper', reason: 'This Intel startup item belongs to the graphics driver. Keep it.' },
];

const ESSENTIAL_SERVICES = new Set([
  'rpcss', 'rpceptmapper', 'dcomlaunch', 'power', 'plugplay', 'samss', 'lsm', 'eventlog',
  'mpssvc', 'bfe', 'windefend', 'wdnissvc', 'securityhealthservice', 'wscsvc', 'sense', 'gpsvc',
  'brokerinfrastructure', 'systemeventsbroker', 'coremessagingregistrar', 'profsvc', 'usermanager',
  'staterepository', 'cryptsvc', 'dhcp', 'dnscache', 'nlasvc', 'netprofm', 'lanmanworkstation',
  'audiosrv', 'audioendpointbuilder', 'winmgmt', 'schedule',
]);

const SYSTEM_SERVICES = new Map([
  ['wsearch', 'Windows Search indexes files and powers Start menu search. Keep it unless you are troubleshooting search.'],
  ['spooler', 'Print Spooler is needed for printing. Service changes are read-only in this version.'],
  ['wuauserv', 'Windows Update installs security and system updates. Keep it as it is.'],
  ['bits', 'Background Intelligent Transfer Service supports Windows Update and app downloads.'],
  ['dosvc', 'Delivery Optimization shares and downloads Windows updates.'],
  ['trustedinstaller', 'Windows Modules Installer applies Windows updates and optional features.'],
  ['msiserver', 'Windows Installer installs and repairs MSI packages.'],
]);

const OPTIONAL_SERVICE_PATTERNS = [
  { pattern: /docker/i, label: 'Docker service', reason: 'Docker Desktop services are developer tools. Start Docker only when you need it.' },
  { pattern: /steam/i, label: 'Steam service', reason: 'Steam Client Service supports the game launcher. Optional if you do not need Steam running.' },
  { pattern: /epic|easyanticheat/i, label: 'Game launcher service', reason: 'Game launcher services are optional when you are not playing.' },
  { pattern: /parakeet/i, label: 'Parakeet AI service', reason: 'Parakeet AI is a third-party app service. Optional.' },
  { pattern: /roblox/i, label: 'Roblox service', reason: 'Roblox updater or helper. Optional.' },
  { pattern: /spotify|discord|slack/i, label: 'Chat or music service', reason: 'Chat and music helpers are optional.' },
];

const SYSTEM_APP_PATTERNS = [
  { pattern: /microsoft visual c\+\+.*redistributable/i, label: 'Visual C++ runtime', reason: 'Many apps need the Microsoft Visual C++ runtime. Removing it can break other programs.' },
  { pattern: /microsoft \.net .*runtime|\.net (desktop|core) runtime/i, label: '.NET runtime', reason: 'Many apps need the .NET runtime. Removing it can break other programs.' },
  { pattern: /microsoft edge webview2 runtime/i, label: 'WebView2 runtime', reason: 'Many Windows apps use WebView2 to show embedded web content.' },
  { pattern: /directx|directx.*runtime/i, label: 'DirectX component', reason: 'DirectX supports graphics in games and media apps.' },
  { pattern: /windows software development kit|windows sdk/i, label: 'Windows SDK', reason: 'Developer component. Remove it only if you do not build Windows software.' },
  { pattern: /windows driver package|driver package/i, label: 'Driver package', reason: 'Driver packages support hardware. Remove one only if you know which device uses it.' },
  { pattern: /realtek.*(audio|ethernet|wireless|driver)/i, label: 'Realtek driver software', reason: 'Supports Realtek audio or network hardware. Keep it.' },
  { pattern: /intel\(r\).*(driver|graphics)/i, label: 'Intel driver software', reason: 'Supports Intel hardware. Keep it unless you are troubleshooting that device.' },
  { pattern: /nvidia.*(driver|physx|graphics)/i, label: 'NVIDIA driver software', reason: 'Supports NVIDIA graphics hardware. Keep it.' },
  { pattern: /microsoft update health tools/i, label: 'Windows Update component', reason: 'Supports Windows Update. Keep it.' },
];

const SYSTEM_PUBLISHER_HINT = 'Built-in Windows file. VOID keeps this at System unless it recognizes the specific component.';

function isWindowsPath(filePath) {
  return typeof filePath === 'string' && /^[a-z]:\\windows\\/i.test(filePath.trim());
}

function makeResult(kind, title, verdict, confidence, reason) {
  return {
    kind,
    title,
    verdict,
    label: VERDICT_LABELS[verdict],
    confidence,
    reason,
    advice: ADVICE[verdict][kind] ?? ADVICE[verdict].process,
  };
}

function matchPattern(patterns, haystack) {
  return patterns.find((entry) => entry.pattern.test(haystack)) ?? null;
}

function adviseStartup(item) {
  const name = String(item.name ?? '').trim();
  const title = name || String(item.displayName ?? 'Startup entry');
  const command = String(item.command ?? '');
  const haystack = [name, command, item.executablePath ?? ''].join(' ');

  if (item.protected || isProtectedStartup(name, command)) {
    return makeResult('startup', title, 'essential', 'high', 'This entry looks related to Windows security. VOID protects it and will not disable it.');
  }

  const system = matchPattern(SYSTEM_STARTUP_PATTERNS, haystack);
  if (system) return makeResult('startup', title, 'system', 'medium', system.reason);

  const optional = matchPattern(OPTIONAL_PATTERNS, haystack);
  if (optional) {
    const result = makeResult('startup', title, 'optional', 'high', optional.reason);
    if (item.enabled === false) {
      result.advice = 'Currently disabled in VOID’s backup. Restore it only if you need it to start with Windows again.';
    }
    return result;
  }

  if (isWindowsPath(item.executablePath)) {
    return makeResult('startup', title, 'system', 'low', SYSTEM_PUBLISHER_HINT);
  }

  const signed = item.signature === 'valid' && item.publisher
    ? ` It is signed by ${item.publisher}, but a signature only proves who published the file.`
    : '';
  return makeResult('startup', title, 'unknown', 'low', `VOID does not recognize this startup entry.${signed}`);
}

function adviseService(item) {
  const name = String(item.name ?? '').trim();
  const displayName = String(item.displayName ?? name).trim();
  const key = name.toLowerCase();
  const haystack = [name, displayName, item.binaryPath ?? '', item.description ?? ''].join(' ');

  if (ESSENTIAL_SERVICES.has(key)) {
    return makeResult('service', displayName, 'essential', 'high', 'Core Windows, audio, network, or security service. Windows needs it to run correctly.');
  }

  const optional = matchPattern(OPTIONAL_SERVICE_PATTERNS, haystack);
  if (optional) return makeResult('service', displayName, 'optional', 'medium', optional.reason);

  if (SYSTEM_SERVICES.has(key)) {
    return makeResult('service', displayName, 'system', 'medium', SYSTEM_SERVICES.get(key));
  }

  if (key.startsWith('wdn') || /defender|antivirus|security/i.test(displayName)) {
    const verdict = item.state === 'running' ? 'essential' : 'system';
    return makeResult('service', displayName, verdict, 'medium', 'This service appears related to Windows security. Keep it running.');
  }

  if (isWindowsPath(item.binaryPath)) {
    return makeResult('service', displayName, 'system', 'low', `Built-in Windows service (${item.binaryPath.split(' ')[0]}). VOID does not have a specific recommendation for it.`);
  }

  return makeResult('service', displayName, 'unknown', 'low', 'VOID does not recognize this service. It may belong to an app or a driver. Keep it unless you know why it is installed.');
}

function adviseApp(item) {
  const title = String(item.name ?? '').trim() || 'Application';
  const haystack = [title, item.publisher ?? '', item.parentKeyName ?? ''].join(' ');

  const system = matchPattern(SYSTEM_APP_PATTERNS, haystack);
  if (system) {
    const result = makeResult('app', title, 'system', 'high', system.reason);
    if (/windows sdk|driver package/i.test(system.label)) result.advice = 'Keep it unless you know that no app or device uses it.';
    return result;
  }

  const optional = matchPattern(OPTIONAL_PATTERNS, haystack);
  if (optional) return makeResult('app', title, 'optional', 'medium', optional.reason);

  const publisher = item.publisher ? ` Publisher: ${item.publisher}.` : '';
  return makeResult('app', title, 'unknown', 'low', `VOID does not recognize this app.${publisher} Keep it unless you know what it does.`);
}

export function adviseItem(item) {
  if (!item || typeof item !== 'object') {
    return makeResult('process', 'Unknown item', 'unknown', 'low', 'No item data was supplied.');
  }
  if (item.kind === 'startup') return adviseStartup(item);
  if (item.kind === 'service') return adviseService(item);
  if (item.kind === 'app') return adviseApp(item);

  const procKind = 'process';
  const name = String(item.name ?? '').trim();
  const title = name || 'Process';
  const key = name.toLowerCase();
  if (ESSENTIAL_PROCESSES.has(key)) {
    return makeResult(procKind, title, 'essential', 'high', ESSENTIAL_PROCESSES.get(key));
  }
  if (SYSTEM_PROCESSES.has(key)) {
    return makeResult(procKind, title, 'system', 'medium', SYSTEM_PROCESSES.get(key));
  }
  const haystack = [name, item.path ?? '', item.user ?? ''].join(' ');
  const optional = matchPattern(OPTIONAL_PATTERNS, haystack);
  if (optional) return makeResult(procKind, title, 'optional', 'medium', optional.reason);
  return makeResult(procKind, title, 'unknown', 'low', 'VOID does not recognize this process. Keep it unless you know why it is running.');
}

export function adviseAll(items) {
  const counts = { essential: 0, system: 0, optional: 0, unknown: 0 };
  const results = (Array.isArray(items) ? items : []).map((item) => {
    const advice = adviseItem(item);
    counts[advice.verdict] += 1;
    return { ...advice, item };
  });
  return { results, counts };
}
