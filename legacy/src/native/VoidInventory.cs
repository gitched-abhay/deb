using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;
using System.Web.Script.Serialization;

namespace DebTelemetry
{
    internal static class InventoryCommands
    {
        public static int Run(string[] args)
        {
            try
            {
                Console.OutputEncoding = new UTF8Encoding(false);
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = int.MaxValue;
                object result;

                string mode = args[0];
                if (mode == "--inventory" && args.Length >= 2)
                {
                    if (args[1] == "apps") result = AppInventory.List();
                    else if (args[1] == "startup") result = StartupInventory.List();
                    else if (args[1] == "services") result = ServiceInventory.List();
                    else result = Error("invalid-argument", "Unknown inventory kind: " + args[1]);
                }
                else if (mode == "--inspect-process" && args.Length >= 2)
                {
                    int pid;
                    if (!int.TryParse(args[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out pid) || pid <= 0)
                    {
                        result = Error("invalid-pid", "The process ID is not valid.");
                    }
                    else
                    {
                        result = ProcessInspector.Inspect(pid);
                    }
                }
                else if (mode == "--startup-action" && args.Length >= 4)
                {
                    result = StartupInventory.Apply(args[1], args[2], args[3]);
                }
                else
                {
                    result = Error("invalid-argument", "Inventory command is missing or incomplete.");
                }

                Console.Out.WriteLine(serializer.Serialize(result));
                Console.Out.Flush();
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("FATAL " + ex.GetType().Name + ": " + ex.Message);
                return 1;
            }
        }

        public static Dictionary<string, object> Error(string code, string message)
        {
            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = false;
            result["code"] = code;
            result["error"] = message;
            return result;
        }

        public static bool IsElevated()
        {
            try
            {
                using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
                {
                    WindowsPrincipal principal = new WindowsPrincipal(identity);
                    return principal.IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch
            {
                return false;
            }
        }

        public static string NowIso()
        {
            return DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
        }
    }

    internal static class RegistryRead
    {
        public static string String(RegistryKey key, string name)
        {
            try
            {
                object value = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                string text = value as string;
                if (text == null) return null;
                text = text.Trim();
                return text.Length == 0 ? null : text;
            }
            catch
            {
                return null;
            }
        }

        public static string RawString(RegistryKey key, string name)
        {
            try
            {
                return key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string;
            }
            catch
            {
                return null;
            }
        }

        public static long Number(RegistryKey key, string name)
        {
            try
            {
                object value = key.GetValue(name, null);
                if (value == null) return 0;
                return Convert.ToInt64(value, CultureInfo.InvariantCulture);
            }
            catch
            {
                return 0;
            }
        }
    }

    internal static class AppInventory
    {
        private sealed class RegRoot
        {
            public RegistryHive Hive;
            public RegistryView View;
            public string Scope;
            public string ViewName;
            public string HiveLabel;
            public RegRoot(RegistryHive hive, RegistryView view, string scope, string viewName, string hiveLabel)
            {
                Hive = hive;
                View = view;
                Scope = scope;
                ViewName = viewName;
                HiveLabel = hiveLabel;
            }
        }

        private static readonly RegRoot[] Roots = new RegRoot[]
        {
            new RegRoot(RegistryHive.LocalMachine, RegistryView.Registry64, "machine", "64-bit", "HKLM"),
            new RegRoot(RegistryHive.LocalMachine, RegistryView.Registry32, "machine", "32-bit", "HKLM (32-bit)"),
            new RegRoot(RegistryHive.CurrentUser, RegistryView.Registry64, "user", "64-bit", "HKCU")
        };

        private const string UninstallPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";

        public static Dictionary<string, object> List()
        {
            List<Dictionary<string, object>> apps = new List<Dictionary<string, object>>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (RegRoot root in Roots)
            {
                try
                {
                    using (RegistryKey baseKey = RegistryKey.OpenBaseKey(root.Hive, root.View))
                    using (RegistryKey uninstall = baseKey.OpenSubKey(UninstallPath, false))
                    {
                        if (uninstall == null) continue;
                        foreach (string subKeyName in uninstall.GetSubKeyNames())
                        {
                            try
                            {
                                using (RegistryKey item = uninstall.OpenSubKey(subKeyName, false))
                                {
                                    if (item == null) continue;
                                    string name = RegistryRead.String(item, "DisplayName");
                                    if (string.IsNullOrWhiteSpace(name)) continue;

                                    string registryPath = root.HiveLabel + "\\" + UninstallPath + "\\" + subKeyName;
                                    string id = root.Scope + ":" + root.ViewName + ":" + subKeyName;
                                    if (!seen.Add(id)) continue;

                                    string publisher = RegistryRead.String(item, "Publisher");
                                    string version = RegistryRead.String(item, "DisplayVersion");
                                    string uninstallString = RegistryRead.String(item, "UninstallString");
                                    long sizeKb = RegistryRead.Number(item, "EstimatedSize");
                                    string iconRaw = RegistryRead.String(item, "DisplayIcon");
                                    string iconPath = CleanIconPath(iconRaw);
                                    string executable = null;
                                    if (!string.IsNullOrEmpty(iconPath) && iconPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                                    {
                                        try { if (File.Exists(iconPath)) executable = iconPath; } catch { }
                                    }

                                    Dictionary<string, object> app = new Dictionary<string, object>();
                                    app["id"] = id;
                                    app["name"] = name;
                                    app["publisher"] = publisher ?? "";
                                    app["version"] = version ?? "";
                                    app["installDate"] = RegistryRead.String(item, "InstallDate") ?? "";
                                    app["installLocation"] = RegistryRead.String(item, "InstallLocation") ?? "";
                                    app["uninstallString"] = uninstallString ?? "";
                                    app["quietUninstallString"] = RegistryRead.String(item, "QuietUninstallString") ?? "";
                                    app["estimatedSizeBytes"] = sizeKb > 0 ? (object)(sizeKb * 1024L) : null;
                                    app["systemComponent"] = RegistryRead.Number(item, "SystemComponent") == 1;
                                    app["windowsInstaller"] = RegistryRead.Number(item, "WindowsInstaller") == 1;
                                    app["parentKeyName"] = RegistryRead.String(item, "ParentKeyName") ?? "";
                                    app["releaseType"] = RegistryRead.String(item, "ReleaseType") ?? "";
                                    app["scope"] = root.Scope;
                                    app["registryView"] = root.ViewName;
                                    app["registryPath"] = registryPath;
                                    app["iconPath"] = iconPath ?? "";
                                    app["executablePath"] = executable ?? "";
                                    app["urlInfoAbout"] = RegistryRead.String(item, "URLInfoAbout") ?? "";
                                    apps.Add(app);
                                }
                            }
                            catch
                            {
                                // One unreadable uninstall key must not hide the rest.
                            }
                        }
                    }
                }
                catch
                {
                    // A missing or unreadable hive is skipped. The result still lists the others.
                }
            }

            apps.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
            {
                int byName = string.Compare((string)a["name"], (string)b["name"], StringComparison.OrdinalIgnoreCase);
                if (byName != 0) return byName;
                return string.Compare((string)a["publisher"], (string)b["publisher"], StringComparison.OrdinalIgnoreCase);
            });

            int systemComponents = 0;
            foreach (Dictionary<string, object> app in apps)
            {
                if ((bool)app["systemComponent"]) systemComponents++;
            }

            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = true;
            result["kind"] = "apps";
            result["elevated"] = InventoryCommands.IsElevated();
            result["scannedAt"] = InventoryCommands.NowIso();
            result["apps"] = apps;
            result["total"] = apps.Count;
            result["systemComponents"] = systemComponents;
            result["note"] = "Entries come from the Windows uninstall registry. Microsoft Store packages are not listed yet.";
            return result;
        }

        private static string CleanIconPath(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return null;
            string value = raw.Trim();
            if (value.StartsWith("\""))
            {
                int endQuote = value.IndexOf('"', 1);
                if (endQuote > 1) return Environment.ExpandEnvironmentVariables(value.Substring(1, endQuote - 1));
            }
            int comma = value.LastIndexOf(',');
            if (comma > 2)
            {
                int iconIndex;
                if (int.TryParse(value.Substring(comma + 1).Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out iconIndex))
                {
                    value = value.Substring(0, comma).Trim();
                }
            }
            return Environment.ExpandEnvironmentVariables(value.Trim());
        }
    }

    internal static class StartupInventory
    {
        private sealed class StartupLocation
        {
            public string Id;
            public RegistryHive Hive;
            public RegistryView View;
            public string SubKey;
            public string Label;
            public string RegistryDisplay;
            public bool RequiresAdmin;
        }

        private const string BackupRoot = @"Software\VOID\StartupBackup\";

        private static readonly StartupLocation[] Locations = new StartupLocation[]
        {
            new StartupLocation { Id = "hkcu-run", Hive = RegistryHive.CurrentUser, View = RegistryView.Registry64, SubKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", Label = "User Run (HKCU)", RegistryDisplay = @"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run", RequiresAdmin = false },
            new StartupLocation { Id = "hkcu-runonce", Hive = RegistryHive.CurrentUser, View = RegistryView.Registry64, SubKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce", Label = "User RunOnce (HKCU)", RegistryDisplay = @"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce", RequiresAdmin = false },
            new StartupLocation { Id = "hklm-run-64", Hive = RegistryHive.LocalMachine, View = RegistryView.Registry64, SubKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", Label = "Machine Run (64-bit)", RegistryDisplay = @"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run", RequiresAdmin = true },
            new StartupLocation { Id = "hklm-run-32", Hive = RegistryHive.LocalMachine, View = RegistryView.Registry32, SubKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", Label = "Machine Run (32-bit)", RegistryDisplay = @"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run", RequiresAdmin = true },
            new StartupLocation { Id = "hklm-runonce-64", Hive = RegistryHive.LocalMachine, View = RegistryView.Registry64, SubKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce", Label = "Machine RunOnce (64-bit)", RegistryDisplay = @"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce", RequiresAdmin = true },
            new StartupLocation { Id = "hklm-runonce-32", Hive = RegistryHive.LocalMachine, View = RegistryView.Registry32, SubKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce", Label = "Machine RunOnce (32-bit)", RegistryDisplay = @"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\RunOnce", RequiresAdmin = true }
        };

        private static readonly Regex ProtectedPattern = new Regex(
            @"securityhealth|windowsdefender|msmpeng|windefend|senseir|sensecnc|sentinel",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static StartupLocation FindLocation(string id)
        {
            foreach (StartupLocation location in Locations)
            {
                if (location.Id == id) return location;
            }
            return null;
        }

        public static Dictionary<string, object> List()
        {
            List<Dictionary<string, object>> entries = new List<Dictionary<string, object>>();
            List<Dictionary<string, object>> locations = new List<Dictionary<string, object>>();
            bool elevated = InventoryCommands.IsElevated();

            foreach (StartupLocation location in Locations)
            {
                Dictionary<string, object> locationInfo = new Dictionary<string, object>();
                locationInfo["id"] = location.Id;
                locationInfo["label"] = location.Label;
                locationInfo["registryPath"] = location.RegistryDisplay;
                locationInfo["requiresAdmin"] = location.RequiresAdmin;
                locationInfo["canToggle"] = !location.RequiresAdmin || elevated;
                locations.Add(locationInfo);

                try
                {
                    using (RegistryKey baseKey = RegistryKey.OpenBaseKey(location.Hive, location.View))
                    using (RegistryKey key = baseKey.OpenSubKey(location.SubKey, false))
                    {
                        if (key != null)
                        {
                            foreach (string name in key.GetValueNames())
                            {
                                if (string.IsNullOrEmpty(name)) continue;
                                try
                                {
                                    object raw = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                                    string command = raw as string;
                                    if (command == null) continue;
                                    RegistryValueKind kind = key.GetValueKind(name);
                                    if (kind != RegistryValueKind.String && kind != RegistryValueKind.ExpandString) continue;
                                    entries.Add(BuildEntry(location, name, command, kind, true, elevated));
                                }
                                catch
                                {
                                    // Skip a value that cannot be read.
                                }
                            }
                        }
                    }
                }
                catch
                {
                    // Keep the other locations usable.
                }

                try
                {
                    using (RegistryKey backupBase = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
                    using (RegistryKey backup = backupBase.OpenSubKey(BackupRoot + location.Id, false))
                    {
                        if (backup != null)
                        {
                            foreach (string name in backup.GetValueNames())
                            {
                                if (string.IsNullOrEmpty(name)) continue;
                                try
                                {
                                    string command = backup.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string;
                                    if (command == null) continue;
                                    RegistryValueKind kind = backup.GetValueKind(name);
                                    entries.Add(BuildEntry(location, name, command, kind, false, elevated));
                                }
                                catch
                                {
                                    // Skip a backup value that cannot be read.
                                }
                            }
                        }
                    }
                }
                catch
                {
                    // A missing backup key is normal.
                }
            }

            entries.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
            {
                bool ae = (bool)a["enabled"];
                bool be = (bool)b["enabled"];
                if (ae != be) return ae ? -1 : 1;
                int byName = string.Compare((string)a["name"], (string)b["name"], StringComparison.OrdinalIgnoreCase);
                if (byName != 0) return byName;
                return string.Compare((string)a["locationId"], (string)b["locationId"], StringComparison.OrdinalIgnoreCase);
            });

            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = true;
            result["kind"] = "startup";
            result["elevated"] = elevated;
            result["scannedAt"] = InventoryCommands.NowIso();
            result["entries"] = entries;
            result["locations"] = locations;
            result["total"] = entries.Count;
            result["note"] = "Registry Run and RunOnce entries only. Startup folders, scheduled tasks, and packaged-app startup tasks are not listed yet.";
            return result;
        }

        private static Dictionary<string, object> BuildEntry(
            StartupLocation location, string name, string command, RegistryValueKind kind, bool enabled, bool elevated)
        {
            string executable = ExtractExecutable(command);
            FileFacts facts = FileFacts.Read(executable);
            int signatureHresult = 0;
            string signature = executable == null
                ? "unavailable"
                : FileFacts.SignatureStatus(executable, out signatureHresult);
            bool isProtected = ProtectedPattern.IsMatch(name + " " + command);

            Dictionary<string, object> entry = new Dictionary<string, object>();
            entry["id"] = (enabled ? "on:" : "off:") + location.Id + ":" + name;
            entry["name"] = name;
            entry["command"] = command;
            entry["locationId"] = location.Id;
            entry["locationLabel"] = location.Label;
            entry["registryPath"] = enabled ? location.RegistryDisplay : @"HKCU\" + BackupRoot + location.Id;
            entry["scope"] = location.RequiresAdmin ? "machine" : "user";
            entry["requiresAdmin"] = location.RequiresAdmin;
            entry["enabled"] = enabled;
            entry["valueKind"] = kind == RegistryValueKind.ExpandString ? "ExpandString" : "String";
            entry["executablePath"] = executable;
            entry["publisher"] = facts.CompanyName ?? "";
            entry["description"] = facts.Description ?? "";
            entry["signature"] = signature;
            entry["signatureHresult"] = "0x" + signatureHresult.ToString("X8", CultureInfo.InvariantCulture);
            entry["protected"] = isProtected;
            entry["protectedReason"] = isProtected
                ? "This looks related to Windows security. VOID will not disable it."
                : "";
            entry["canToggle"] = enabled
                ? (!location.RequiresAdmin || elevated) && !isProtected
                : (!location.RequiresAdmin || elevated);
            return entry;
        }

        private static string ExtractExecutable(string command)
        {
            if (string.IsNullOrWhiteSpace(command)) return null;
            string expanded = Environment.ExpandEnvironmentVariables(command.Trim());
            if (expanded.StartsWith("\""))
            {
                int endQuote = expanded.IndexOf('"', 1);
                if (endQuote < 2) return null;
                string quoted = expanded.Substring(1, endQuote - 1).Trim();
                return ExistingFile(quoted);
            }

            // Unquoted commands can contain spaces in the executable path. Try the full
            // command first, then cut at each space from the right until a real file is found.
            string probe = expanded;
            while (!string.IsNullOrEmpty(probe))
            {
                string found = ExistingFile(probe);
                if (found != null) return found;
                int cut = probe.LastIndexOf(' ');
                if (cut <= 0) break;
                probe = probe.Substring(0, cut).TrimEnd();
            }
            return null;
        }

        private static string ExistingFile(string candidate)
        {
            if (string.IsNullOrEmpty(candidate) || candidate.IndexOf('\\') < 0) return null;
            try
            {
                string fullPath = Path.GetFullPath(candidate);
                return File.Exists(fullPath) ? fullPath : null;
            }
            catch
            {
                return null;
            }
        }

        public static Dictionary<string, object> Apply(string action, string locationId, string valueName)
        {
            if (action != "disable" && action != "restore")
            {
                return InventoryCommands.Error("invalid-action", "Only disable and restore are supported.");
            }
            StartupLocation location = FindLocation(locationId);
            if (location == null) return InventoryCommands.Error("invalid-location", "This startup location is not supported.");
            if (string.IsNullOrEmpty(valueName)) return InventoryCommands.Error("invalid-name", "The startup entry name is empty.");

            try
            {
                return action == "disable" ? Disable(location, valueName) : Restore(location, valueName);
            }
            catch (UnauthorizedAccessException)
            {
                return InventoryCommands.Error(
                    "access-denied",
                    location.RequiresAdmin
                        ? "Windows denied access. Run VOID as administrator to change machine startup entries."
                        : "Windows denied access to this startup entry.");
            }
            catch (System.Security.SecurityException)
            {
                return InventoryCommands.Error("access-denied", "Windows denied access to this startup entry.");
            }
            catch (IOException ex)
            {
                return InventoryCommands.Error("io-error", "Windows could not update the startup entry: " + ex.Message);
            }
        }

        private static Dictionary<string, object> Disable(StartupLocation location, string valueName)
        {
            object raw;
            RegistryValueKind kind;
            using (RegistryKey baseKey = RegistryKey.OpenBaseKey(location.Hive, location.View))
            using (RegistryKey source = baseKey.OpenSubKey(location.SubKey, true))
            {
                if (source == null) return InventoryCommands.Error("not-found", "The startup registry key was not found.");
                if (Array.IndexOf(source.GetValueNames(), valueName) < 0)
                {
                    return InventoryCommands.Error("not-found", "This startup entry no longer exists. Refresh the list.");
                }
                raw = source.GetValue(valueName, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                kind = source.GetValueKind(valueName);
                if (kind != RegistryValueKind.String && kind != RegistryValueKind.ExpandString)
                {
                    return InventoryCommands.Error("unsupported-kind", "VOID can only move text startup commands.");
                }
                string command = raw as string;
                if (ProtectedPattern.IsMatch(valueName + " " + (command ?? "")))
                {
                    return InventoryCommands.Error("protected-entry", "This startup entry looks related to Windows security. VOID will not disable it.");
                }

                bool backupWritten = false;
                try
                {
                    using (RegistryKey backupBase = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
                    using (RegistryKey backup = backupBase.CreateSubKey(BackupRoot + location.Id))
                    {
                        if (Array.IndexOf(backup.GetValueNames(), valueName) >= 0)
                        {
                            return InventoryCommands.Error("conflict", "A disabled backup with this name already exists. Restore it first.");
                        }
                        backup.SetValue(valueName, raw, kind);
                        backupWritten = true;
                    }

                    source.DeleteValue(valueName, false);
                }
                catch (UnauthorizedAccessException)
                {
                    if (backupWritten) TryDeleteBackup(location.Id, valueName);
                    throw;
                }
                catch (IOException)
                {
                    if (backupWritten) TryDeleteBackup(location.Id, valueName);
                    throw;
                }
            }

            return Success("disable", location, valueName, "Startup entry moved to VOID's backup. You can restore it from Startup Manager.");
        }

        private static Dictionary<string, object> Restore(StartupLocation location, string valueName)
        {
            object raw;
            RegistryValueKind kind;
            using (RegistryKey backupBase = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
            using (RegistryKey backup = backupBase.OpenSubKey(BackupRoot + location.Id, false))
            {
                if (backup == null || Array.IndexOf(backup.GetValueNames(), valueName) < 0)
                {
                    return InventoryCommands.Error("not-found", "The backup for this startup entry was not found.");
                }
                raw = backup.GetValue(valueName, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                kind = backup.GetValueKind(valueName);
            }

            using (RegistryKey baseKey = RegistryKey.OpenBaseKey(location.Hive, location.View))
            using (RegistryKey source = baseKey.OpenSubKey(location.SubKey, true))
            {
                if (source == null) return InventoryCommands.Error("not-found", "The target startup registry key was not found.");
                if (Array.IndexOf(source.GetValueNames(), valueName) >= 0)
                {
                    return InventoryCommands.Error("name-in-use", "An enabled entry with this name already exists. VOID kept the backup.");
                }
                source.SetValue(valueName, raw, kind);
            }

            TryDeleteBackup(location.Id, valueName);
            return Success("restore", location, valueName, "Startup entry restored to its original registry key.");
        }

        private static void TryDeleteBackup(string locationId, string valueName)
        {
            try
            {
                using (RegistryKey backupBase = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
                using (RegistryKey backup = backupBase.OpenSubKey(BackupRoot + locationId, true))
                {
                    if (backup == null) return;
                    backup.DeleteValue(valueName, false);
                    if (backup.GetValueNames().Length == 0 && backup.GetSubKeyNames().Length == 0)
                    {
                        backup.Close();
                        backupBase.DeleteSubKey(BackupRoot + locationId, false);
                    }
                }
            }
            catch
            {
                // Leftover backups are safe and can be restored later.
            }
        }

        private static Dictionary<string, object> Success(string action, StartupLocation location, string valueName, string message)
        {
            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = true;
            result["action"] = action;
            result["locationId"] = location.Id;
            result["name"] = valueName;
            result["message"] = message;
            result["time"] = InventoryCommands.NowIso();
            return result;
        }
    }

    internal sealed class FileFacts
    {
        public string Description;
        public string CompanyName;
        public string ProductName;
        public string FileVersion;
        public string ProductVersion;

        public static FileFacts Read(string path)
        {
            FileFacts facts = new FileFacts();
            if (string.IsNullOrEmpty(path)) return facts;
            try
            {
                if (!File.Exists(path)) return facts;
                uint dummyHandle;
                uint size = GetFileVersionInfoSizeW(path, out dummyHandle);
                if (size == 0) return facts;
                IntPtr block = Marshal.AllocHGlobal((int)size);
                try
                {
                    if (!GetFileVersionInfoW(path, 0, size, block)) return facts;
                    string prefix = null;
                    IntPtr translation;
                    uint translationLength;
                    if (VerQueryValueW(block, "\\VarFileInfo\\Translation", out translation, out translationLength)
                        && translation != IntPtr.Zero && translationLength >= 4)
                    {
                        int language = (ushort)Marshal.ReadInt16(translation, 0);
                        int codePage = (ushort)Marshal.ReadInt16(translation, 2);
                        prefix = language.ToString("x4", CultureInfo.InvariantCulture) + codePage.ToString("x4", CultureInfo.InvariantCulture);
                    }
                    if (prefix == null) prefix = "040904b0";
                    facts.CompanyName = QueryString(block, prefix, "CompanyName");
                    facts.Description = QueryString(block, prefix, "FileDescription");
                    facts.ProductName = QueryString(block, prefix, "ProductName");
                    facts.FileVersion = QueryString(block, prefix, "FileVersion");
                    facts.ProductVersion = QueryString(block, prefix, "ProductVersion");
                }
                finally
                {
                    Marshal.FreeHGlobal(block);
                }
            }
            catch
            {
                // File facts are optional. Missing metadata is returned as null.
            }
            return facts;
        }

        private static string QueryString(IntPtr block, string prefix, string key)
        {
            string path = "\\StringFileInfo\\" + prefix + "\\" + key;
            IntPtr buffer;
            uint length;
            if (!VerQueryValueW(block, path, out buffer, out length) || buffer == IntPtr.Zero || length == 0) return null;
            string value = Marshal.PtrToStringUni(buffer);
            if (value == null) return null;
            value = value.Trim();
            return value.Length == 0 ? null : value;
        }

        public static string SignatureStatus(string path, out int hresult)
        {
            hresult = unchecked((int)0x800B0100);
            if (string.IsNullOrEmpty(path)) return "unavailable";
            try
            {
                if (!File.Exists(path)) return "unavailable";
            }
            catch
            {
                return "unavailable";
            }

            IntPtr fileInfoPointer = IntPtr.Zero;
            try
            {
                WINTRUST_FILE_INFO fileInfo = new WINTRUST_FILE_INFO();
                fileInfo.cbStruct = (uint)Marshal.SizeOf(typeof(WINTRUST_FILE_INFO));
                fileInfo.pcwszFilePath = path;
                fileInfo.hFile = IntPtr.Zero;
                fileInfo.pgKnownSubject = IntPtr.Zero;
                fileInfoPointer = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WINTRUST_FILE_INFO)));
                Marshal.StructureToPtr(fileInfo, fileInfoPointer, false);

                Guid action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
                WINTRUST_DATA data = new WINTRUST_DATA();
                data.cbStruct = (uint)Marshal.SizeOf(typeof(WINTRUST_DATA));
                data.dwUIChoice = 2; // WTD_UI_NONE
                data.fdwRevocationChecks = 0; // WTD_REVOKE_NONE (local check, no online lookup)
                data.dwUnionChoice = 1; // WTD_CHOICE_FILE
                data.pFile = fileInfoPointer;
                data.dwStateAction = 1; // WTD_STATEACTION_VERIFY
                data.dwProvFlags = 0x00001010; // cache-only URL retrieval + no revocation network check

                hresult = WinVerifyTrust(IntPtr.Zero, ref action, ref data);
                data.dwStateAction = 2; // WTD_STATEACTION_CLOSE
                WinVerifyTrust(IntPtr.Zero, ref action, ref data);

                if (hresult == 0) return "valid";
                if (hresult == unchecked((int)0x800B0100)) return "unsigned";
                if (hresult == unchecked((int)0x80096010)) return "invalid";
                if (hresult == unchecked((int)0x800B0109)
                    || hresult == unchecked((int)0x800B010A)
                    || hresult == unchecked((int)0x800B0101)
                    || hresult == unchecked((int)0x800B010C)
                    || hresult == unchecked((int)0x80092010)) return "untrusted";
                return "unverified";
            }
            catch
            {
                return "unverified";
            }
            finally
            {
                if (fileInfoPointer != IntPtr.Zero)
                {
                    try { Marshal.DestroyStructure(fileInfoPointer, typeof(WINTRUST_FILE_INFO)); } catch { }
                    Marshal.FreeHGlobal(fileInfoPointer);
                }
            }
        }

        public static string Sha256(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            try
            {
                using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 8192, FileOptions.SequentialScan))
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] hash = sha.ComputeHash(stream);
                    return BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
                }
            }
            catch
            {
                return null;
            }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WINTRUST_FILE_INFO
        {
            public uint cbStruct;
            public string pcwszFilePath;
            public IntPtr hFile;
            public IntPtr pgKnownSubject;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct WINTRUST_DATA
        {
            public uint cbStruct;
            public IntPtr pPolicyCallbackData;
            public IntPtr pSIPClientData;
            public uint dwUIChoice;
            public uint fdwRevocationChecks;
            public uint dwUnionChoice;
            public IntPtr pFile;
            public uint dwStateAction;
            public IntPtr hWVTStateData;
            public IntPtr pwszURLReference;
            public uint dwProvFlags;
            public uint dwUIContext;
            public IntPtr pSignatureSettings;
        }

        [DllImport("version.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint GetFileVersionInfoSizeW(string fileName, out uint handle);

        [DllImport("version.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool GetFileVersionInfoW(string fileName, uint handle, uint length, IntPtr data);

        [DllImport("version.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool VerQueryValueW(IntPtr block, string subBlock, out IntPtr buffer, out uint length);

        [DllImport("wintrust.dll", CharSet = CharSet.Unicode, SetLastError = true, PreserveSig = true)]
        private static extern int WinVerifyTrust(IntPtr hwnd, ref Guid actionId, ref WINTRUST_DATA data);
    }
}
