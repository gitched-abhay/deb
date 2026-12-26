using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;

namespace DebTelemetry
{
    internal static class ServiceInventory
    {
        private const uint SC_MANAGER_CONNECT = 0x0001;
        private const uint SC_MANAGER_ENUMERATE_SERVICE = 0x0004;
        private const uint SERVICE_WIN32 = 0x00000030;
        private const uint SERVICE_STATE_ALL = 0x00000003;
        private const uint SERVICE_QUERY_CONFIG = 0x0001;
        private const uint SERVICE_QUERY_STATUS = 0x0004;
        private const uint ERROR_MORE_DATA = 234;
        private const uint ERROR_INSUFFICIENT_BUFFER = 122;

        [StructLayout(LayoutKind.Sequential)]
        private struct SERVICE_STATUS_PROCESS
        {
            public uint dwServiceType;
            public uint dwCurrentState;
            public uint dwControlsAccepted;
            public uint dwWin32ExitCode;
            public uint dwServiceSpecificExitCode;
            public uint dwCheckPoint;
            public uint dwWaitHint;
            public uint dwProcessId;
            public uint dwServiceFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ENUM_SERVICE_STATUS_PROCESS
        {
            public IntPtr lpServiceName;
            public IntPtr lpDisplayName;
            public SERVICE_STATUS_PROCESS ServiceStatusProcess;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct QUERY_SERVICE_CONFIG
        {
            public uint dwServiceType;
            public uint dwStartType;
            public uint dwErrorControl;
            public IntPtr lpBinaryPathName;
            public IntPtr lpLoadOrderGroup;
            public uint dwTagId;
            public IntPtr lpDependencies;
            public IntPtr lpServiceStartName;
            public IntPtr lpDisplayName;
        }

        public static object List()
        {
            IntPtr scm = OpenSCManagerW(null, null, SC_MANAGER_CONNECT | SC_MANAGER_ENUMERATE_SERVICE);
            if (scm == IntPtr.Zero)
            {
                int error = Marshal.GetLastWin32Error();
                return InventoryCommands.Error(
                    "scm-unavailable",
                    "Windows service manager could not be opened (error " + error.ToString(CultureInfo.InvariantCulture) + ").");
            }

            List<Dictionary<string, object>> services = new List<Dictionary<string, object>>();
            IntPtr buffer = IntPtr.Zero;
            try
            {
                int bufferSize = 16 * 1024;
                buffer = Marshal.AllocHGlobal(bufferSize);
                uint resume = 0;
                int stride = Marshal.SizeOf(typeof(ENUM_SERVICE_STATUS_PROCESS));

                while (true)
                {
                    uint needed;
                    uint returned;
                    bool ok = EnumServicesStatusExW(
                        scm, 0, SERVICE_WIN32, SERVICE_STATE_ALL, buffer, (uint)bufferSize,
                        out needed, out returned, ref resume, null);
                    int error = ok ? 0 : Marshal.GetLastWin32Error();
                    if (!ok && error != ERROR_MORE_DATA)
                    {
                        return InventoryCommands.Error(
                            "enumeration-failed",
                            "Windows could not enumerate services (error " + error.ToString(CultureInfo.InvariantCulture) + ").");
                    }

                    for (int i = 0; i < returned; i++)
                    {
                        IntPtr itemPointer = new IntPtr(buffer.ToInt64() + (long)i * stride);
                        ENUM_SERVICE_STATUS_PROCESS item = (ENUM_SERVICE_STATUS_PROCESS)Marshal.PtrToStructure(itemPointer, typeof(ENUM_SERVICE_STATUS_PROCESS));
                        string serviceName = Marshal.PtrToStringUni(item.lpServiceName);
                        string displayName = Marshal.PtrToStringUni(item.lpDisplayName);
                        if (string.IsNullOrEmpty(serviceName)) continue;
                        services.Add(ReadService(scm, serviceName, displayName, item.ServiceStatusProcess));
                    }

                    if (ok && returned == 0) break;
                    if (ok && resume == 0) break;
                    if (!ok)
                    {
                        bufferSize = (int)Math.Max((uint)bufferSize, needed + 8192);
                        buffer = Marshal.ReAllocHGlobal(buffer, new IntPtr(bufferSize));
                    }
                    else
                    {
                        break;
                    }
                }
            }
            finally
            {
                if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer);
                CloseServiceHandle(scm);
            }

            services.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
            {
                int byDisplay = string.Compare((string)a["displayName"], (string)b["displayName"], StringComparison.OrdinalIgnoreCase);
                if (byDisplay != 0) return byDisplay;
                return string.Compare((string)a["name"], (string)b["name"], StringComparison.OrdinalIgnoreCase);
            });

            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = true;
            result["kind"] = "services";
            result["elevated"] = InventoryCommands.IsElevated();
            result["scannedAt"] = InventoryCommands.NowIso();
            result["services"] = services;
            result["total"] = services.Count;
            result["note"] = "Windows services are read-only in this version. VOID does not start, stop, or change service start types.";
            return result;
        }

        private static Dictionary<string, object> ReadService(IntPtr scm, string serviceName, string displayName, SERVICE_STATUS_PROCESS status)
        {
            string description = null;
            string binaryPath = null;
            string account = null;
            string startType = "unknown";
            string state = StateName(status.dwCurrentState);
            bool delayedAutoStart = false;
            List<string> dependencies = new List<string>();
            uint pid = status.dwProcessId;

            IntPtr service = OpenServiceW(scm, serviceName, SERVICE_QUERY_CONFIG | SERVICE_QUERY_STATUS);
            if (service != IntPtr.Zero)
            {
                try
                {
                    IntPtr configBuffer = IntPtr.Zero;
                    try
                    {
                        uint configSize = 8192;
                        configBuffer = Marshal.AllocHGlobal((int)configSize);
                        uint needed;
                        if (!QueryServiceConfigW(service, configBuffer, configSize, out needed))
                        {
                            int error = Marshal.GetLastWin32Error();
                            if (error == ERROR_INSUFFICIENT_BUFFER && needed > 0)
                            {
                                configSize = needed;
                                Marshal.FreeHGlobal(configBuffer);
                                configBuffer = Marshal.AllocHGlobal((int)configSize);
                                if (!QueryServiceConfigW(service, configBuffer, configSize, out needed))
                                {
                                    configBuffer = IntPtr.Zero;
                                    Marshal.FreeHGlobal(configBuffer);
                                }
                            }
                            else
                            {
                                Marshal.FreeHGlobal(configBuffer);
                                configBuffer = IntPtr.Zero;
                            }
                        }

                        if (configBuffer != IntPtr.Zero)
                        {
                            QUERY_SERVICE_CONFIG config = (QUERY_SERVICE_CONFIG)Marshal.PtrToStructure(configBuffer, typeof(QUERY_SERVICE_CONFIG));
                            startType = StartTypeName(config.dwStartType);
                            binaryPath = ReadPointerString(config.lpBinaryPathName);
                            account = ReadPointerString(config.lpServiceStartName);
                            ReadDependencies(config.lpDependencies, dependencies);
                        }
                    }
                    finally
                    {
                        if (configBuffer != IntPtr.Zero) Marshal.FreeHGlobal(configBuffer);
                    }

                    IntPtr descriptionBuffer = IntPtr.Zero;
                    try
                    {
                        uint descriptionSize = 4096;
                        descriptionBuffer = Marshal.AllocHGlobal((int)descriptionSize);
                        uint needed;
                        if (!QueryServiceConfig2W(service, 1, descriptionBuffer, descriptionSize, out needed)) // SERVICE_CONFIG_DESCRIPTION
                        {
                            int error = Marshal.GetLastWin32Error();
                            if (error == ERROR_INSUFFICIENT_BUFFER && needed > 0)
                            {
                                descriptionSize = needed;
                                Marshal.FreeHGlobal(descriptionBuffer);
                                descriptionBuffer = Marshal.AllocHGlobal((int)descriptionSize);
                                if (!QueryServiceConfig2W(service, 1, descriptionBuffer, descriptionSize, out needed))
                                {
                                    Marshal.FreeHGlobal(descriptionBuffer);
                                    descriptionBuffer = IntPtr.Zero;
                                }
                            }
                            else
                            {
                                Marshal.FreeHGlobal(descriptionBuffer);
                                descriptionBuffer = IntPtr.Zero;
                            }
                        }
                        if (descriptionBuffer != IntPtr.Zero)
                        {
                            IntPtr descriptionPointer = Marshal.ReadIntPtr(descriptionBuffer);
                            description = ReadPointerString(descriptionPointer);
                        }
                    }
                    finally
                    {
                        if (descriptionBuffer != IntPtr.Zero) Marshal.FreeHGlobal(descriptionBuffer);
                    }

                    IntPtr statusBuffer = IntPtr.Zero;
                    try
                    {
                        int statusSize = Marshal.SizeOf(typeof(SERVICE_STATUS_PROCESS));
                        statusBuffer = Marshal.AllocHGlobal(statusSize);
                        uint needed;
                        if (QueryServiceStatusEx(service, 0, statusBuffer, (uint)statusSize, out needed))
                        {
                            SERVICE_STATUS_PROCESS current = (SERVICE_STATUS_PROCESS)Marshal.PtrToStructure(statusBuffer, typeof(SERVICE_STATUS_PROCESS));
                            state = StateName(current.dwCurrentState);
                            pid = current.dwProcessId;
                        }
                    }
                    finally
                    {
                        if (statusBuffer != IntPtr.Zero) Marshal.FreeHGlobal(statusBuffer);
                    }

                    if (startType == "automatic")
                    {
                        IntPtr delayedBuffer = IntPtr.Zero;
                        try
                        {
                            delayedBuffer = Marshal.AllocHGlobal(4);
                            uint needed;
                            if (QueryServiceConfig2W(service, 3, delayedBuffer, 4, out needed)) // SERVICE_CONFIG_DELAYED_AUTO_START_INFO
                            {
                                delayedAutoStart = Marshal.ReadInt32(delayedBuffer) != 0;
                            }
                        }
                        finally
                        {
                            if (delayedBuffer != IntPtr.Zero) Marshal.FreeHGlobal(delayedBuffer);
                        }
                    }
                }
                finally
                {
                    CloseServiceHandle(service);
                }
            }

            Dictionary<string, object> entry = new Dictionary<string, object>();
            entry["id"] = serviceName;
            entry["name"] = serviceName;
            entry["displayName"] = string.IsNullOrWhiteSpace(displayName) ? serviceName : displayName;
            entry["description"] = description ?? "";
            entry["state"] = state;
            entry["startType"] = startType;
            entry["delayedAutoStart"] = delayedAutoStart;
            entry["pid"] = pid > 0 ? (object)pid : null;
            entry["binaryPath"] = binaryPath ?? "";
            entry["account"] = account ?? "";
            entry["dependencies"] = dependencies;
            entry["canToggle"] = false;
            return entry;
        }

        private static string ReadPointerString(IntPtr pointer)
        {
            if (pointer == IntPtr.Zero) return null;
            return Marshal.PtrToStringUni(pointer);
        }

        private static void ReadDependencies(IntPtr pointer, List<string> dependencies)
        {
            if (pointer == IntPtr.Zero) return;
            long offset = 0;
            while (true)
            {
                IntPtr current = new IntPtr(pointer.ToInt64() + offset);
                string value = Marshal.PtrToStringUni(current);
                if (string.IsNullOrEmpty(value)) break;
                dependencies.Add(value);
                offset += (value.Length + 1) * 2L;
                if (dependencies.Count > 64) break;
            }
        }

        private static string StateName(uint state)
        {
            switch (state)
            {
                case 1: return "stopped";
                case 2: return "start-pending";
                case 3: return "stop-pending";
                case 4: return "running";
                case 5: return "continue-pending";
                case 6: return "pause-pending";
                case 7: return "paused";
                default: return "unknown";
            }
        }

        private static string StartTypeName(uint startType)
        {
            switch (startType)
            {
                case 0: return "boot";
                case 1: return "system";
                case 2: return "automatic";
                case 3: return "manual";
                case 4: return "disabled";
                default: return "unknown";
            }
        }

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr OpenSCManagerW(string machineName, string databaseName, uint access);

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr OpenServiceW(IntPtr scManager, string serviceName, uint access);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool CloseServiceHandle(IntPtr handle);

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool EnumServicesStatusExW(
            IntPtr scManager, int infoLevel, uint serviceType, uint serviceState,
            IntPtr services, uint bufferSize, out uint bytesNeeded, out uint servicesReturned,
            ref uint resumeHandle, string groupName);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool QueryServiceConfigW(IntPtr service, IntPtr config, uint bufferSize, out uint bytesNeeded);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool QueryServiceConfig2W(IntPtr service, uint infoLevel, IntPtr buffer, uint bufferSize, out uint bytesNeeded);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool QueryServiceStatusEx(IntPtr service, int infoLevel, IntPtr buffer, uint bufferSize, out uint bytesNeeded);
    }
}
