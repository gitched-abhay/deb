using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace DebTelemetry
{
    internal static class Program
    {
        private static int Main(string[] args)
        {
            if (args.Length > 0 && (args[0] == "--inventory" || args[0] == "--inspect-process" || args[0] == "--startup-action"))
            {
                return InventoryCommands.Run(args);
            }

            int intervalMs = 1000;
            int parentPid = 0;
            bool once = false;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--once")
                {
                    once = true;
                }
                else if (args[i] == "--interval-ms" && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[++i], NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                    {
                        intervalMs = parsed;
                    }
                }
                else if (args[i] == "--parent-pid" && i + 1 < args.Length)
                {
                    int.TryParse(args[++i], NumberStyles.Integer, CultureInfo.InvariantCulture, out parentPid);
                }
            }

            if (intervalMs < 250) intervalMs = 250;
            if (intervalMs > 60000) intervalMs = 60000;

            TelemetryCollector collector = null;
            try
            {
                Console.OutputEncoding = new UTF8Encoding(false);
                collector = new TelemetryCollector(intervalMs);
                collector.Initialize();
                // Let the first CPU and PDH deltas cover a short real interval.
                Thread.Sleep(450);

                while (true)
                {
                    string line = collector.SampleJson();
                    Console.Out.WriteLine(line);
                    Console.Out.Flush();
                    if (once) break;

                    int remaining = intervalMs;
                    while (remaining > 0)
                    {
                        int slice = Math.Min(remaining, 200);
                        Thread.Sleep(slice);
                        remaining -= slice;
                        if (parentPid > 0 && !IsProcessAlive(parentPid)) return 0;
                    }
                }
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("FATAL " + ex.GetType().Name + ": " + ex.Message);
                return 1;
            }
            finally
            {
                if (collector != null) collector.Close();
            }
        }

        private static bool IsProcessAlive(int pid)
        {
            try
            {
                using (Process process = Process.GetProcessById(pid))
                {
                    return !process.HasExited;
                }
            }
            catch
            {
                return false;
            }
        }
    }

    internal sealed class CpuBaseline
    {
        public ulong CpuTime;
        public ulong UserCpuTime;
        public ulong KernelCpuTime;
        public ulong IoReadBytes;
        public ulong IoWriteBytes;
        public long Creation;
        public string Owner;
        public bool OwnerChecked;
    }

    internal sealed class GpuAdapter
    {
        public string Id;
        public string Name;
        public string Vendor;
        public uint VendorId;
        public ulong MemoryTotalBytes;
        public ulong SharedMemoryBytes;
        public string Luid;
    }

    internal sealed class GpuEngineUse
    {
        public int Pid;
        public string Luid;
        public int Engine;
        public string EngineType;
        public double Percent;
    }

    internal sealed class TelemetryCollector
    {
        private const uint ProcessQueryLimitedInformation = 0x1000;
        private const uint ProcessQueryInformation = 0x0400;
        private const uint ProcessVmRead = 0x0010;
        private const uint Th32csSnapProcess = 0x00000002;
        private const uint PdhFmtDouble = 0x00000200;
        private const uint PdhFmtNoCap100 = 0x00008000;
        private const uint PdhMoreData = 0x800007D2;
        private const double TicksPerSecond = 10000000.0;

        private static readonly Regex EngineInstanceRegex = new Regex(
            @"^pid_(\d+)_luid_(0x[0-9a-fA-F]+)_(0x[0-9a-fA-F]+)_phys_(\d+)_eng_(\d+)_engtype_(.*)$",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex MemoryInstanceRegex = new Regex(
            @"^luid_(0x[0-9a-fA-F]+)_(0x[0-9a-fA-F]+)_phys_(\d+)$",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex DuplicateNetworkInstanceRegex = new Regex(@"_\d+$", RegexOptions.Compiled);

        private static readonly string[] VirtualNetworkMarkers = new string[]
        {
            "isatap", "teredo", "loopback", "pseudo", "hyper-v", "vethernet", "virtual", "vpn",
            "tap-windows", "wintun", "bluetooth", "kernel debugger", "gtdis", "tdx"
        };

        private readonly int intervalMs;
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();
        private readonly List<string> warnings = new List<string>();
        private readonly HashSet<string> warningSet = new HashSet<string>(StringComparer.Ordinal);
        private readonly List<GpuAdapter> adapters = new List<GpuAdapter>();
        private readonly Dictionary<int, CpuBaseline> cpuBaselines = new Dictionary<int, CpuBaseline>();

        private string hostname = "Unknown host";
        private string osName = "Windows";
        private string osVersion = "";
        private string osBuild = "";
        private string cpuName = "Unknown processor";
        private int logicalProcessors = 1;
        private int physicalCores = 0;
        private int clockMhz = 0;
        private bool dxgiAvailable = false;

        private IntPtr pdhQuery = IntPtr.Zero;
        private IntPtr gpuEngineCounter = IntPtr.Zero;
        private IntPtr gpuDedicatedCounter = IntPtr.Zero;
        private IntPtr gpuSharedCounter = IntPtr.Zero;
        private bool pdhQueryOpen = false;
        private bool gpuEngineAdded = false;
        private bool gpuDedicatedAdded = false;
        private bool gpuSharedAdded = false;
        private bool lastEngineReadOk = false;
        private bool lastAdapterMemoryReadOk = false;
        private bool gpuEngineAvailable = false;
        private bool adapterMemoryAvailable = false;

        private IntPtr diskTimeCounter = IntPtr.Zero;
        private IntPtr diskReadCounter = IntPtr.Zero;
        private IntPtr diskWriteCounter = IntPtr.Zero;
        private bool diskTimeAdded = false;
        private bool diskReadAdded = false;
        private bool diskWriteAdded = false;
        private IntPtr networkReceiveCounter = IntPtr.Zero;
        private IntPtr networkSendCounter = IntPtr.Zero;
        private bool networkReceiveAdded = false;
        private bool networkSendAdded = false;
        private long[] lastCoreIdle = null;
        private long[] lastCoreKernel = null;
        private long[] lastCoreUser = null;

        private double lastTimestamp = 0;
        private ulong lastSystemIdle = 0;
        private ulong lastSystemKernel = 0;
        private ulong lastSystemUser = 0;

        public TelemetryCollector(int intervalMs)
        {
            this.intervalMs = intervalMs;
            serializer.MaxJsonLength = int.MaxValue;
        }

        public void Initialize()
        {
            serializer.MaxJsonLength = int.MaxValue;
            LoadSystemIdentity();
            LoadAdapters();
            LoadCpuTopology();
            InitPdh();
            PrimeCpuBaseline();
            PrimeCoreBaseline();
        }

        public void Close()
        {
            if (pdhQueryOpen && pdhQuery != IntPtr.Zero)
            {
                PdhCloseQuery(pdhQuery);
                pdhQuery = IntPtr.Zero;
                pdhQueryOpen = false;
            }
        }

        public string SampleJson()
        {
            double now = NowSeconds();
            double dt = lastTimestamp > 0 ? now - lastTimestamp : 0;
            if (dt < 0) dt = 0;

            ulong idle;
            ulong kernel;
            ulong user;
            ReadSystemTimes(out idle, out kernel, out user);

            double cpuPercent = 0;
            if (lastTimestamp > 0 && dt > 0)
            {
                ulong idleDelta = idle >= lastSystemIdle ? idle - lastSystemIdle : 0;
                ulong kernelDelta = kernel >= lastSystemKernel ? kernel - lastSystemKernel : 0;
                ulong userDelta = user >= lastSystemUser ? user - lastSystemUser : 0;
                double total = (double)kernelDelta + userDelta; // kernel time includes idle time
                double busy = Math.Max(0, total - idleDelta);
                if (total > 0)
                {
                    cpuPercent = ClampPercent((busy / total) * 100.0);
                }
            }

            lastSystemIdle = idle;
            lastSystemKernel = kernel;
            lastSystemUser = user;

            Dictionary<int, List<GpuEngineUse>> gpuByPid;
            Dictionary<string, double[]> gpuMemory;
            CollectGpu(out gpuByPid, out gpuMemory);

            int threadCount;
            int processCount;
            List<Dictionary<string, object>> processes = EnumerateProcesses(now, dt, gpuByPid, out threadCount, out processCount);

            lastTimestamp = now;

            Dictionary<string, object> root = new Dictionary<string, object>();
            root["schemaVersion"] = 2;
            root["timestamp"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            root["intervalMs"] = intervalMs;

            List<double> perCore = SampleCoreUsage();
            Dictionary<string, object> disk = CollectDisk();
            Dictionary<string, object> network = CollectNetwork();

            root["system"] = BuildSystemSnapshot(cpuPercent, processCount, threadCount, perCore);
            root["adapters"] = BuildAdapterSnapshots(gpuByPid, gpuMemory);
            root["processes"] = processes;
            root["disk"] = disk;
            root["network"] = network;

            Dictionary<string, object> sources = new Dictionary<string, object>();
            sources["cpu"] = "Win32 GetSystemTimes + GetProcessTimes";
            sources["memory"] = "Win32 GlobalMemoryStatusEx + GetProcessMemoryInfo";
            sources["gpu"] = gpuEngineAdded
                ? "PDH GPU Engine Utilization Percentage"
                : "PDH GPU Engine counters (unavailable)";
            sources["adapters"] = "DXGI EnumAdapters1 + PDH GPU Adapter Memory";
            sources["cpuPerCore"] = "NtQuerySystemInformation(SystemProcessorPerformanceInformation)";
            sources["disk"] = "PDH PhysicalDisk(_Total) counters";
            sources["network"] = "PDH Network Interface(*) counters, filtered to named interfaces";
            root["sources"] = sources;

            Dictionary<string, object> capabilities = new Dictionary<string, object>();
            capabilities["dxgi"] = dxgiAvailable;
            capabilities["gpuEngineCounters"] = gpuEngineAvailable;
            capabilities["adapterMemoryCounters"] = adapterMemoryAvailable;
            capabilities["diskCounters"] = (bool)disk["available"];
            capabilities["networkCounters"] = (bool)network["available"];
            capabilities["cpuPerCore"] = perCore.Count > 0;
            root["capabilities"] = capabilities;

            root["warnings"] = new List<string>(warnings);
            root["debAgentPid"] = Process.GetCurrentProcess().Id;
            root["voidAgentPid"] = Process.GetCurrentProcess().Id;

            return serializer.Serialize(root);
        }

        private Dictionary<string, object> BuildSystemSnapshot(double cpuPercent, int processCount, int threadCount, List<double> perCore)
        {
            MEMORYSTATUSEX memory = new MEMORYSTATUSEX();
            memory.dwLength = (uint)Marshal.SizeOf(typeof(MEMORYSTATUSEX));
            bool memoryOk = GlobalMemoryStatusEx(ref memory);
            ulong total = memoryOk ? memory.ullTotalPhys : 0;
            ulong available = memoryOk ? memory.ullAvailPhys : 0;
            ulong used = total >= available ? total - available : 0;
            double memoryPercent = total > 0 ? ClampPercent(((double)used / total) * 100.0) : 0;

            Dictionary<string, object> cpu = new Dictionary<string, object>();
            cpu["name"] = cpuName;
            cpu["logicalProcessors"] = logicalProcessors;
            cpu["physicalCores"] = physicalCores > 0 ? (object)physicalCores : null;
            cpu["clockMhz"] = clockMhz > 0 ? (object)clockMhz : null;
            cpu["utilizationPercent"] = Round2(cpuPercent);
            cpu["perCoreAvailable"] = perCore.Count > 0;
            cpu["perCore"] = perCore;

            Dictionary<string, object> memoryMap = new Dictionary<string, object>();
            memoryMap["totalBytes"] = total;
            memoryMap["usedBytes"] = used;
            memoryMap["availableBytes"] = available;
            memoryMap["utilizationPercent"] = Round2(memoryPercent);
            ulong commitLimit = memoryOk ? memory.ullTotalPageFile : 0;
            ulong commitAvailable = memoryOk ? memory.ullAvailPageFile : 0;
            ulong committed = commitLimit >= commitAvailable ? commitLimit - commitAvailable : 0;
            memoryMap["commitLimitBytes"] = commitLimit;
            memoryMap["commitAvailableBytes"] = commitAvailable;
            memoryMap["committedBytes"] = committed;
            memoryMap["commitUtilizationPercent"] = commitLimit > 0
                ? Round2(ClampPercent(((double)committed / commitLimit) * 100.0))
                : 0;

            Dictionary<string, object> system = new Dictionary<string, object>();
            system["hostname"] = hostname;
            system["osName"] = osName;
            system["osVersion"] = osVersion;
            system["osBuild"] = osBuild;
            system["uptimeSec"] = (ulong)(GetTickCount64() / 1000UL);
            system["processCount"] = processCount;
            system["threadCount"] = threadCount;
            system["cpu"] = cpu;
            system["memory"] = memoryMap;
            return system;
        }

        private void LoadSystemIdentity()
        {
            hostname = Environment.MachineName;
            logicalProcessors = Math.Max(1, Environment.ProcessorCount);

            try
            {
                using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion"))
                {
                    if (key != null)
                    {
                        string productName = (key.GetValue("ProductName") as string) ?? "Windows";
                        string build = (key.GetValue("CurrentBuildNumber") as string) ?? "";
                        string display = (key.GetValue("DisplayVersion") as string) ?? "";
                        object ubrValue = key.GetValue("UBR");
                        int ubr = 0;
                        if (ubrValue != null)
                        {
                            try { ubr = Convert.ToInt32(ubrValue, CultureInfo.InvariantCulture); } catch { ubr = 0; }
                        }

                        int buildNumber = 0;
                        int.TryParse(build, NumberStyles.Integer, CultureInfo.InvariantCulture, out buildNumber);
                        if (buildNumber >= 22000 && productName.StartsWith("Windows 10", StringComparison.OrdinalIgnoreCase))
                        {
                            productName = "Windows 11" + productName.Substring("Windows 10".Length);
                        }

                        osName = productName;
                        osVersion = display;
                        osBuild = ubr > 0 ? build + "." + ubr.ToString(CultureInfo.InvariantCulture) : build;
                    }
                }
            }
            catch (Exception ex)
            {
                WarnOnce("Could not read Windows version from the registry: " + ex.Message);
            }

            try
            {
                using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0"))
                {
                    if (key != null)
                    {
                        string name = key.GetValue("ProcessorNameString") as string;
                        if (!string.IsNullOrWhiteSpace(name)) cpuName = name.Trim();
                    }
                }
            }
            catch (Exception ex)
            {
                WarnOnce("Could not read the processor name from the registry: " + ex.Message);
            }
        }

        private void WarnOnce(string message)
        {
            if (string.IsNullOrWhiteSpace(message)) return;
            if (warningSet.Add(message)) warnings.Add(message);
        }

        private static double NowSeconds()
        {
            return (double)Stopwatch.GetTimestamp() / Stopwatch.Frequency;
        }

        private static bool ReadSystemTimes(out ulong idle, out ulong kernel, out ulong user)
        {
            FILETIME idleTime;
            FILETIME kernelTime;
            FILETIME userTime;
            if (!GetSystemTimes(out idleTime, out kernelTime, out userTime))
            {
                idle = 0;
                kernel = 0;
                user = 0;
                return false;
            }
            idle = ToU64(idleTime);
            kernel = ToU64(kernelTime);
            user = ToU64(userTime);
            return true;
        }

        private static double ClampPercent(double value)
        {
            if (double.IsNaN(value) || double.IsInfinity(value) || value < 0) return 0;
            if (value > 100) return 100;
            return value;
        }

        private static double Round2(double value)
        {
            return Math.Round(ClampPercent(value), 2, MidpointRounding.AwayFromZero);
        }

        // ------------------------------------------------------------------
        // CPU baseline and process enumeration
        // ------------------------------------------------------------------

        private void PrimeCpuBaseline()
        {
            ulong idle;
            ulong kernel;
            ulong user;
            ReadSystemTimes(out idle, out kernel, out user);
            lastSystemIdle = idle;
            lastSystemKernel = kernel;
            lastSystemUser = user;
            lastTimestamp = NowSeconds();

            IntPtr snapshot = CreateToolhelp32Snapshot(Th32csSnapProcess, 0);
            if (snapshot == InvalidHandleValue) return;
            try
            {
                PROCESSENTRY32W entry = new PROCESSENTRY32W();
                entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
                if (!Process32FirstW(snapshot, ref entry)) return;

                do
                {
                    int pid = (int)entry.th32ProcessID;
                    if (pid <= 0) continue;
                    CpuBaseline baseline = ReadCpuBaseline(pid);
                    if (baseline != null) cpuBaselines[pid] = baseline;
                }
                while (Process32NextW(snapshot, ref entry));
            }
            finally
            {
                CloseHandle(snapshot);
            }
        }

        private CpuBaseline ReadCpuBaseline(int pid)
        {
            IntPtr handle = OpenProcess(ProcessQueryLimitedInformation, false, pid);
            if (handle == IntPtr.Zero) return null;
            try
            {
                FILETIME creation;
                FILETIME exit;
                FILETIME kernel;
                FILETIME user;
                if (!GetProcessTimes(handle, out creation, out exit, out kernel, out user)) return null;
                CpuBaseline baseline = new CpuBaseline();
                baseline.UserCpuTime = ToU64(user);
                baseline.KernelCpuTime = ToU64(kernel);
                baseline.CpuTime = baseline.UserCpuTime + baseline.KernelCpuTime;
                baseline.Creation = (long)ToU64(creation);
                IO_COUNTERS io;
                if (GetProcessIoCounters(handle, out io))
                {
                    baseline.IoReadBytes = io.ReadTransferCount.ToUInt64();
                    baseline.IoWriteBytes = io.WriteTransferCount.ToUInt64();
                }
                return baseline;
            }
            finally
            {
                CloseHandle(handle);
            }
        }

        private List<Dictionary<string, object>> EnumerateProcesses(
            double now,
            double dt,
            Dictionary<int, List<GpuEngineUse>> gpuByPid,
            out int totalThreads,
            out int totalProcesses)
        {
            List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
            Dictionary<int, CpuBaseline> nextBaselines = new Dictionary<int, CpuBaseline>();
            totalThreads = 0;
            totalProcesses = 0;

            IntPtr snapshot = CreateToolhelp32Snapshot(Th32csSnapProcess, 0);
            if (snapshot == InvalidHandleValue)
            {
                WarnOnce("Process enumeration failed with Win32 error " + Marshal.GetLastWin32Error() + ".");
                return result;
            }

            try
            {
                PROCESSENTRY32W entry = new PROCESSENTRY32W();
                entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
                if (!Process32FirstW(snapshot, ref entry))
                {
                    WarnOnce("Process enumeration returned no processes (Win32 error " + Marshal.GetLastWin32Error() + ").");
                    return result;
                }

                do
                {
                    int pid = (int)entry.th32ProcessID;
                    if (pid <= 0) continue; // PID 0 is the Idle pseudo-process.

                    string name = string.IsNullOrEmpty(entry.szExeFile) ? "Unknown process" : entry.szExeFile;
                    int threads = (int)entry.cntThreads;
                    totalThreads += threads;
                    totalProcesses++;

                    string path = null;
                    string pathStatus = "unavailable";
                    ulong? privateBytes = null;
                    ulong? workingSetBytes = null;
                    string startTime = null;
                    double cpuPercent = 0;
                    double userCpuPercent = 0;
                    double kernelCpuPercent = 0;
                    double? ioReadRate = null;
                    double? ioWriteRate = null;
                    string owner = null;

                    IntPtr handle = OpenProcess(ProcessQueryLimitedInformation, false, pid);
                    int openError = handle == IntPtr.Zero ? Marshal.GetLastWin32Error() : 0;
                    if (handle == IntPtr.Zero)
                    {
                        pathStatus = openError == 5 ? "denied" : "unavailable";
                    }
                    else
                    {
                        try
                        {
                            StringBuilder pathBuffer = new StringBuilder(32768);
                            uint pathLength = (uint)pathBuffer.Capacity;
                            if (QueryFullProcessImageNameW(handle, 0, pathBuffer, ref pathLength))
                            {
                                path = pathBuffer.ToString();
                                pathStatus = "ok";
                            }
                            else
                            {
                                int pathError = Marshal.GetLastWin32Error();
                                pathStatus = pathError == 5 ? "denied" : "unavailable";
                            }

                            FILETIME creation;
                            FILETIME exit;
                            FILETIME kernel;
                            FILETIME user;
                            if (GetProcessTimes(handle, out creation, out exit, out kernel, out user))
                            {
                                ulong cpuTime = ToU64(kernel) + ToU64(user);
                                long creationTime = (long)ToU64(creation);
                                if (creationTime > 0)
                                {
                                    startTime = DateTime.FromFileTimeUtc(creationTime)
                                        .ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                                }

                                ulong userTicks = ToU64(user);
                                ulong kernelTicks = ToU64(kernel);
                                CpuBaseline previous;
                                bool sameProcess = cpuBaselines.TryGetValue(pid, out previous) && previous.Creation == creationTime;
                                double elapsedCpuTicks = dt * logicalProcessors * TicksPerSecond;
                                if (sameProcess && dt > 0)
                                {
                                    ulong delta = cpuTime >= previous.CpuTime ? cpuTime - previous.CpuTime : 0;
                                    if (elapsedCpuTicks > 0)
                                    {
                                        cpuPercent = ClampPercent(((double)delta / elapsedCpuTicks) * 100.0);
                                    }
                                    ulong userDelta = userTicks >= previous.UserCpuTime ? userTicks - previous.UserCpuTime : 0;
                                    ulong kernelDelta = kernelTicks >= previous.KernelCpuTime ? kernelTicks - previous.KernelCpuTime : 0;
                                    if (elapsedCpuTicks > 0)
                                    {
                                        userCpuPercent = ClampPercent(((double)userDelta / elapsedCpuTicks) * 100.0);
                                        kernelCpuPercent = ClampPercent(((double)kernelDelta / elapsedCpuTicks) * 100.0);
                                    }
                                }

                                CpuBaseline next = new CpuBaseline();
                                next.CpuTime = cpuTime;
                                next.UserCpuTime = userTicks;
                                next.KernelCpuTime = kernelTicks;
                                next.Creation = creationTime;
                                if (sameProcess)
                                {
                                    next.Owner = previous.Owner;
                                    next.OwnerChecked = previous.OwnerChecked;
                                }
                                if (next.OwnerChecked)
                                {
                                    owner = next.Owner;
                                }
                                else
                                {
                                    owner = QueryProcessOwner(handle);
                                    next.Owner = owner;
                                    next.OwnerChecked = true;
                                }

                                IO_COUNTERS io;
                                if (GetProcessIoCounters(handle, out io))
                                {
                                    ulong readBytes = io.ReadTransferCount.ToUInt64();
                                    ulong writeBytes = io.WriteTransferCount.ToUInt64();
                                    if (sameProcess && dt > 0)
                                    {
                                        if (readBytes >= previous.IoReadBytes)
                                        {
                                            ioReadRate = Math.Round((double)(readBytes - previous.IoReadBytes) / dt, 0, MidpointRounding.AwayFromZero);
                                        }
                                        if (writeBytes >= previous.IoWriteBytes)
                                        {
                                            ioWriteRate = Math.Round((double)(writeBytes - previous.IoWriteBytes) / dt, 0, MidpointRounding.AwayFromZero);
                                        }
                                    }
                                    next.IoReadBytes = readBytes;
                                    next.IoWriteBytes = writeBytes;
                                }
                                nextBaselines[pid] = next;
                            }

                            PROCESS_MEMORY_COUNTERS_EX counters = new PROCESS_MEMORY_COUNTERS_EX();
                            counters.cb = (uint)Marshal.SizeOf(typeof(PROCESS_MEMORY_COUNTERS_EX));
                            bool memoryOk = GetProcessMemoryInfo(handle, out counters, counters.cb);
                            if (!memoryOk)
                            {
                                // A limited-information handle is enough for paths and times on most
                                // processes, but memory counters can need VM_READ for same-user processes.
                                IntPtr memoryHandle = OpenProcess(ProcessQueryInformation | ProcessVmRead, false, pid);
                                if (memoryHandle != IntPtr.Zero)
                                {
                                    try
                                    {
                                        PROCESS_MEMORY_COUNTERS_EX retry = new PROCESS_MEMORY_COUNTERS_EX();
                                        retry.cb = (uint)Marshal.SizeOf(typeof(PROCESS_MEMORY_COUNTERS_EX));
                                        if (GetProcessMemoryInfo(memoryHandle, out retry, retry.cb))
                                        {
                                            counters = retry;
                                            memoryOk = true;
                                        }
                                    }
                                    finally
                                    {
                                        CloseHandle(memoryHandle);
                                    }
                                }
                            }

                            if (memoryOk)
                            {
                                privateBytes = counters.PrivateUsage.ToUInt64();
                                workingSetBytes = counters.WorkingSetSize.ToUInt64();
                            }
                        }
                        finally
                        {
                            CloseHandle(handle);
                        }
                    }

                    double gpuPercent = 0;
                    List<Dictionary<string, object>> gpuEngines = new List<Dictionary<string, object>>();
                    List<GpuEngineUse> uses;
                    if (gpuByPid != null && gpuByPid.TryGetValue(pid, out uses))
                    {
                        double totalGpu = 0;
                        uses.Sort(delegate(GpuEngineUse a, GpuEngineUse b) { return b.Percent.CompareTo(a.Percent); });
                        foreach (GpuEngineUse use in uses)
                        {
                            totalGpu += use.Percent;
                            Dictionary<string, object> engine = new Dictionary<string, object>();
                            engine["luid"] = use.Luid;
                            engine["engine"] = use.Engine;
                            engine["engineType"] = use.EngineType;
                            engine["percent"] = Round2(use.Percent);
                            gpuEngines.Add(engine);
                        }
                        gpuPercent = ClampPercent(totalGpu);
                    }

                    Dictionary<string, object> process = new Dictionary<string, object>();
                    process["pid"] = pid;
                    process["ppid"] = (int)entry.th32ParentProcessID;
                    process["name"] = name;
                    process["path"] = path;
                    process["pathStatus"] = pathStatus;
                    process["cpuPercent"] = Round2(cpuPercent);
                    process["gpuPercent"] = Round2(gpuPercent);
                    process["memoryBytes"] = privateBytes.HasValue ? (object)privateBytes.Value : null;
                    process["workingSetBytes"] = workingSetBytes.HasValue ? (object)workingSetBytes.Value : null;
                    process["threads"] = threads;
                    process["startTime"] = startTime;
                    process["user"] = owner;
                    process["cpuUserPercent"] = Round2(userCpuPercent);
                    process["cpuSystemPercent"] = Round2(kernelCpuPercent);
                    process["ioReadBytesPerSec"] = ioReadRate.HasValue ? (object)ioReadRate.Value : null;
                    process["ioWriteBytesPerSec"] = ioWriteRate.HasValue ? (object)ioWriteRate.Value : null;
                    process["gpuEngines"] = gpuEngines;
                    result.Add(process);
                }
                while (Process32NextW(snapshot, ref entry));
            }
            finally
            {
                CloseHandle(snapshot);
            }

            cpuBaselines.Clear();
            foreach (KeyValuePair<int, CpuBaseline> pair in nextBaselines)
            {
                cpuBaselines[pair.Key] = pair.Value;
            }
            return result;
        }

        // ------------------------------------------------------------------
        // DXGI adapter discovery
        // ------------------------------------------------------------------

        private void LoadAdapters()
        {
            adapters.Clear();
            dxgiAvailable = false;
            Guid iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
            IDXGIFactory1 factory = null;
            try
            {
                int hr = CreateDXGIFactory1(ref iid, out factory);
                if (hr != 0 || factory == null)
                {
                    WarnOnce("DXGI adapter discovery failed (HRESULT 0x" + hr.ToString("X8", CultureInfo.InvariantCulture) + ").");
                    return;
                }

                for (uint index = 0; index < 32; index++)
                {
                    IntPtr adapterPointer;
                    int nextHr = factory.EnumAdapters1(index, out adapterPointer);
                    if (nextHr != 0) break;

                    try
                    {
                        IDXGIAdapter1 adapter = (IDXGIAdapter1)Marshal.GetObjectForIUnknown(adapterPointer);
                        try
                        {
                            DXGI_ADAPTER_DESC1 desc;
                            if (adapter.GetDesc1(out desc) == 0 && (desc.Flags & 2u) == 0)
                            {
                                uint low = (uint)(desc.AdapterLuid & 0xffffffffL);
                                uint high = (uint)(((ulong)desc.AdapterLuid >> 32) & 0xffffffffUL);
                                string luid = string.Format(
                                    CultureInfo.InvariantCulture,
                                    "luid_0x{0:x8}_0x{1:x8}",
                                    high,
                                    low);

                                GpuAdapter item = new GpuAdapter();
                                item.Luid = luid;
                                item.Id = luid;
                                item.Name = (desc.Description ?? "Unknown adapter").Trim();
                                item.VendorId = desc.VendorId;
                                item.Vendor = VendorName(desc.VendorId);
                                item.MemoryTotalBytes = desc.DedicatedVideoMemory.ToUInt64();
                                item.SharedMemoryBytes = desc.SharedSystemMemory.ToUInt64();
                                adapters.Add(item);
                            }
                        }
                        finally
                        {
                            Marshal.ReleaseComObject(adapter);
                        }
                    }
                    finally
                    {
                        Marshal.Release(adapterPointer);
                    }
                }

                dxgiAvailable = adapters.Count > 0;
                if (!dxgiAvailable)
                {
                    WarnOnce("DXGI reported no hardware display adapters.");
                }
            }
            catch (Exception ex)
            {
                WarnOnce("DXGI adapter discovery failed: " + ex.Message);
            }
            finally
            {
                if (factory != null) Marshal.ReleaseComObject(factory);
            }
        }

        private static string VendorName(uint vendorId)
        {
            switch (vendorId)
            {
                case 0x10DE: return "NVIDIA";
                case 0x8086: return "Intel";
                case 0x1002: return "AMD";
                case 0x1414: return "Microsoft";
                default: return "Other";
            }
        }

        // ------------------------------------------------------------------
        // PDH GPU counters
        // ------------------------------------------------------------------

        private void InitPdh()
        {
            uint status = PdhOpenQueryW(null, IntPtr.Zero, out pdhQuery);
            if (status != 0 || pdhQuery == IntPtr.Zero)
            {
                pdhQuery = IntPtr.Zero;
                WarnOnce("Windows performance counters could not be opened (PDH status 0x" + status.ToString("X8", CultureInfo.InvariantCulture) + ").");
                return;
            }
            pdhQueryOpen = true;

            IntPtr counter;
            status = PdhAddEnglishCounterW(pdhQuery, @"\GPU Engine(*)\Utilization Percentage", IntPtr.Zero, out counter);
            gpuEngineAdded = status == 0;
            if (gpuEngineAdded) gpuEngineCounter = counter;
            else WarnOnce("GPU Engine counters are unavailable (PDH status 0x" + status.ToString("X8", CultureInfo.InvariantCulture) + ").");

            status = PdhAddEnglishCounterW(pdhQuery, @"\GPU Adapter Memory(*)\Dedicated Usage", IntPtr.Zero, out counter);
            gpuDedicatedAdded = status == 0;
            if (gpuDedicatedAdded) gpuDedicatedCounter = counter;
            else WarnOnce("GPU dedicated memory counters are unavailable (PDH status 0x" + status.ToString("X8", CultureInfo.InvariantCulture) + ").");

            status = PdhAddEnglishCounterW(pdhQuery, @"\GPU Adapter Memory(*)\Shared Usage", IntPtr.Zero, out counter);
            gpuSharedAdded = status == 0;
            if (gpuSharedAdded) gpuSharedCounter = counter;
            else WarnOnce("GPU shared memory counters are unavailable (PDH status 0x" + status.ToString("X8", CultureInfo.InvariantCulture) + ").");

            status = PdhAddEnglishCounterW(pdhQuery, @"\PhysicalDisk(_Total)\% Disk Time", IntPtr.Zero, out counter);
            diskTimeAdded = status == 0;
            if (diskTimeAdded) diskTimeCounter = counter;

            status = PdhAddEnglishCounterW(pdhQuery, @"\PhysicalDisk(_Total)\Disk Read Bytes/sec", IntPtr.Zero, out counter);
            diskReadAdded = status == 0;
            if (diskReadAdded) diskReadCounter = counter;

            status = PdhAddEnglishCounterW(pdhQuery, @"\PhysicalDisk(_Total)\Disk Write Bytes/sec", IntPtr.Zero, out counter);
            diskWriteAdded = status == 0;
            if (diskWriteAdded) diskWriteCounter = counter;

            status = PdhAddEnglishCounterW(pdhQuery, @"\Network Interface(*)\Bytes Received/sec", IntPtr.Zero, out counter);
            networkReceiveAdded = status == 0;
            if (networkReceiveAdded) networkReceiveCounter = counter;

            status = PdhAddEnglishCounterW(pdhQuery, @"\Network Interface(*)\Bytes Sent/sec", IntPtr.Zero, out counter);
            networkSendAdded = status == 0;
            if (networkSendAdded) networkSendCounter = counter;

            if (!diskTimeAdded || !diskReadAdded || !diskWriteAdded)
            {
                WarnOnce("Disk performance counters are unavailable (PDH status 0x" + status.ToString("X8", CultureInfo.InvariantCulture) + ").");
            }
            if (!networkReceiveAdded || !networkSendAdded)
            {
                WarnOnce("Network performance counters are unavailable (PDH status 0x" + status.ToString("X8", CultureInfo.InvariantCulture) + ").");
            }

            // First collection primes rate counters; SampleJson needs a second one.
            uint collectStatus = PdhCollectQueryData(pdhQuery);
            if (collectStatus != 0)
            {
                WarnOnce("GPU performance counters could not be primed (PDH status 0x" + collectStatus.ToString("X8", CultureInfo.InvariantCulture) + ").");
            }
        }

        private void CollectGpu(out Dictionary<int, List<GpuEngineUse>> gpuByPid, out Dictionary<string, double[]> gpuMemory)
        {
            gpuByPid = new Dictionary<int, List<GpuEngineUse>>();
            gpuMemory = new Dictionary<string, double[]>();
            gpuEngineAvailable = false;
            adapterMemoryAvailable = false;

            if (!pdhQueryOpen)
            {
                lastEngineReadOk = false;
                lastAdapterMemoryReadOk = false;
                return;
            }

            uint collectStatus = PdhCollectQueryData(pdhQuery);
            if (collectStatus != 0)
            {
                WarnOnce("GPU performance counters could not be collected (PDH status 0x" + collectStatus.ToString("X8", CultureInfo.InvariantCulture) + ").");
                lastEngineReadOk = false;
                lastAdapterMemoryReadOk = false;
                return;
            }

            if (gpuEngineAdded)
            {
                List<KeyValuePair<string, double>> engineItems;
                uint readStatus = ReadFormattedArray(gpuEngineCounter, out engineItems);
                lastEngineReadOk = readStatus == 0;
                if (!lastEngineReadOk)
                {
                    WarnOnce("GPU Engine counter data could not be read (PDH status 0x" + readStatus.ToString("X8", CultureInfo.InvariantCulture) + ").");
                }
                else
                {
                    foreach (KeyValuePair<string, double> item in engineItems)
                    {
                        Match match = EngineInstanceRegex.Match(item.Key);
                        if (!match.Success) continue;
                        if (double.IsNaN(item.Value) || double.IsInfinity(item.Value) || item.Value <= 0.005) continue;

                        int pid;
                        if (!int.TryParse(match.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out pid) || pid <= 0) continue;
                        int engine;
                        if (!int.TryParse(match.Groups[5].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out engine)) continue;

                        string luid = LuidFromGroups(match.Groups[2].Value, match.Groups[3].Value);
                        GpuEngineUse use = new GpuEngineUse();
                        use.Pid = pid;
                        use.Luid = luid;
                        use.Engine = engine;
                        use.EngineType = (match.Groups[6].Value ?? "").Trim();
                        use.Percent = ClampPercent(item.Value);

                        List<GpuEngineUse> list;
                        if (!gpuByPid.TryGetValue(pid, out list))
                        {
                            list = new List<GpuEngineUse>();
                            gpuByPid[pid] = list;
                        }
                        list.Add(use);
                    }
                }
            }

            if (gpuDedicatedAdded)
            {
                Dictionary<string, double> dedicated;
                uint dedicatedStatus = ReadMemoryCounter(gpuDedicatedCounter, out dedicated);
                if (dedicatedStatus != 0)
                {
                    WarnOnce("GPU memory counter data could not be read (PDH status 0x" + dedicatedStatus.ToString("X8", CultureInfo.InvariantCulture) + ").");
                }
                else
                {
                    foreach (KeyValuePair<string, double> pair in dedicated)
                    {
                        double[] values;
                        if (!gpuMemory.TryGetValue(pair.Key, out values))
                        {
                            values = new double[] { 0, 0 };
                            gpuMemory[pair.Key] = values;
                        }
                        values[0] = pair.Value;
                    }
                    lastAdapterMemoryReadOk = true;
                }
            }

            if (gpuSharedAdded)
            {
                Dictionary<string, double> shared;
                uint sharedStatus = ReadMemoryCounter(gpuSharedCounter, out shared);
                if (sharedStatus == 0)
                {
                    foreach (KeyValuePair<string, double> pair in shared)
                    {
                        double[] values;
                        if (!gpuMemory.TryGetValue(pair.Key, out values))
                        {
                            values = new double[] { 0, 0 };
                            gpuMemory[pair.Key] = values;
                        }
                        values[1] = pair.Value;
                    }
                }
            }

            gpuEngineAvailable = gpuEngineAdded && lastEngineReadOk;
            adapterMemoryAvailable = gpuDedicatedAdded && lastAdapterMemoryReadOk;
        }

        private static uint ReadMemoryCounter(IntPtr counter, out Dictionary<string, double> values)
        {
            values = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            List<KeyValuePair<string, double>> items;
            uint status = ReadFormattedArray(counter, out items);
            if (status != 0) return status;
            foreach (KeyValuePair<string, double> item in items)
            {
                Match match = MemoryInstanceRegex.Match(item.Key);
                if (!match.Success) continue;
                if (double.IsNaN(item.Value) || double.IsInfinity(item.Value) || item.Value < 0) continue;
                string luid = LuidFromGroups(match.Groups[1].Value, match.Groups[2].Value);
                double existing;
                values.TryGetValue(luid, out existing);
                values[luid] = existing + item.Value;
            }
            return 0;
        }

        private static uint ReadFormattedArray(IntPtr counter, out List<KeyValuePair<string, double>> items)
        {
            items = new List<KeyValuePair<string, double>>();
            if (counter == IntPtr.Zero) return 0xC0000BBC; // PDH_INVALID_HANDLE

            uint format = PdhFmtDouble | PdhFmtNoCap100;
            uint bufferSize = 0;
            uint itemCount = 0;
            uint status = PdhGetFormattedCounterArrayW(counter, format, ref bufferSize, ref itemCount, IntPtr.Zero);
            if (status == 0)
            {
                return 0;
            }
            if (status != PdhMoreData)
            {
                return status;
            }

            // Guard against a bogus buffer size from a failing counter provider.
            if (bufferSize == 0 || bufferSize > 64u * 1024u * 1024u)
            {
                return 0xC0000BC6; // PDH_INVALID_DATA
            }

            IntPtr buffer = Marshal.AllocHGlobal((int)bufferSize);
            try
            {
                status = PdhGetFormattedCounterArrayW(counter, format, ref bufferSize, ref itemCount, buffer);
                if (status != 0) return status;

                int stride = Marshal.SizeOf(typeof(PDH_FMT_COUNTERVALUE_ITEM));
                IntPtr cursor = buffer;
                for (int i = 0; i < (int)itemCount; i++)
                {
                    PDH_FMT_COUNTERVALUE_ITEM item =
                        (PDH_FMT_COUNTERVALUE_ITEM)Marshal.PtrToStructure(cursor, typeof(PDH_FMT_COUNTERVALUE_ITEM));
                    string name = item.szName == IntPtr.Zero ? null : Marshal.PtrToStringUni(item.szName);
                    if (!string.IsNullOrEmpty(name) && item.FmtValue.CStatus == 0)
                    {
                        items.Add(new KeyValuePair<string, double>(name, item.FmtValue.doubleValue));
                    }
                    cursor = IntPtr.Add(cursor, stride);
                }
                return 0;
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }

        private static string LuidFromGroups(string highHex, string lowHex)
        {
            string highPart = highHex.StartsWith("0x", StringComparison.OrdinalIgnoreCase) ? highHex.Substring(2) : highHex;
            string lowPart = lowHex.StartsWith("0x", StringComparison.OrdinalIgnoreCase) ? lowHex.Substring(2) : lowHex;
            uint high;
            uint low;
            uint.TryParse(highPart, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out high);
            uint.TryParse(lowPart, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out low);
            return string.Format(CultureInfo.InvariantCulture, "luid_0x{0:x8}_0x{1:x8}", high, low);
        }

        private List<Dictionary<string, object>> BuildAdapterSnapshots(
            Dictionary<int, List<GpuEngineUse>> gpuByPid,
            Dictionary<string, double[]> gpuMemory)
        {
            // Busiest-engine attribution: sum each engine across processes per adapter,
            // then the adapter load is the highest engine load (0-100%).
            Dictionary<string, Dictionary<int, double>> engineTotals = new Dictionary<string, Dictionary<int, double>>(StringComparer.OrdinalIgnoreCase);
            Dictionary<string, Dictionary<int, string>> engineTypes = new Dictionary<string, Dictionary<int, string>>(StringComparer.OrdinalIgnoreCase);

            if (gpuByPid != null)
            {
                foreach (List<GpuEngineUse> uses in gpuByPid.Values)
                {
                    foreach (GpuEngineUse use in uses)
                    {
                        Dictionary<int, double> byEngine;
                        if (!engineTotals.TryGetValue(use.Luid, out byEngine))
                        {
                            byEngine = new Dictionary<int, double>();
                            engineTotals[use.Luid] = byEngine;
                        }
                        double existing;
                        byEngine.TryGetValue(use.Engine, out existing);
                        byEngine[use.Engine] = existing + use.Percent;

                        Dictionary<int, string> typeMap;
                        if (!engineTypes.TryGetValue(use.Luid, out typeMap))
                        {
                            typeMap = new Dictionary<int, string>();
                            engineTypes[use.Luid] = typeMap;
                        }
                        if (!string.IsNullOrEmpty(use.EngineType)) typeMap[use.Engine] = use.EngineType;
                    }
                }
            }

            List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
            for (int adapterIndex = 0; adapterIndex < adapters.Count; adapterIndex++)
            {
                GpuAdapter adapter = adapters[adapterIndex];
                double utilization = 0;
                List<Dictionary<string, object>> engines = new List<Dictionary<string, object>>();

                Dictionary<int, double> byEngine;
                if (engineTotals.TryGetValue(adapter.Luid, out byEngine))
                {
                    Dictionary<int, string> typeMap;
                    engineTypes.TryGetValue(adapter.Luid, out typeMap);
                    List<KeyValuePair<int, double>> loads = new List<KeyValuePair<int, double>>();
                    foreach (KeyValuePair<int, double> pair in byEngine)
                    {
                        double load = ClampPercent(pair.Value);
                        loads.Add(new KeyValuePair<int, double>(pair.Key, load));
                        utilization = Math.Max(utilization, load);
                    }
                    loads.Sort(delegate(KeyValuePair<int, double> a, KeyValuePair<int, double> b) { return b.Value.CompareTo(a.Value); });

                    foreach (KeyValuePair<int, double> load in loads)
                    {
                        if (load.Value <= 0.005) continue;
                        string type = "";
                        if (typeMap != null) typeMap.TryGetValue(load.Key, out type);
                        Dictionary<string, object> engine = new Dictionary<string, object>();
                        engine["engine"] = load.Key;
                        engine["engineType"] = type ?? "";
                        engine["utilizationPercent"] = Round2(load.Value);
                        engines.Add(engine);
                    }
                }

                object memoryUsed = null;
                object sharedUsed = null;
                if (adapterMemoryAvailable)
                {
                    double[] values;
                    if (gpuMemory.TryGetValue(adapter.Luid, out values))
                    {
                        memoryUsed = (ulong)Math.Max(0, values[0]);
                        sharedUsed = (ulong)Math.Max(0, values[1]);
                    }
                    else
                    {
                        memoryUsed = null;
                        sharedUsed = null;
                    }
                }

                Dictionary<string, object> item = new Dictionary<string, object>();
                item["id"] = adapter.Id;
                item["adapterIndex"] = adapterIndex;
                item["name"] = adapter.Name;
                item["vendor"] = adapter.Vendor;
                item["vendorId"] = adapter.VendorId;
                item["utilizationPercent"] = Round2(utilization);
                item["memoryTotalBytes"] = adapter.MemoryTotalBytes;
                item["memoryUsedBytes"] = memoryUsed;
                item["sharedMemoryTotalBytes"] = adapter.SharedMemoryBytes;
                item["sharedMemoryUsedBytes"] = sharedUsed;
                item["engines"] = engines;
                result.Add(item);
            }
            return result;
        }

        // ------------------------------------------------------------------
        // CPU topology, per-core usage, disk/network counters, process owner
        // ------------------------------------------------------------------

        private void LoadCpuTopology()
        {
            physicalCores = 0;
            clockMhz = 0;

            try
            {
                uint length = 0;
                GetLogicalProcessorInformation(IntPtr.Zero, ref length);
                if (length > 0)
                {
                    IntPtr buffer = Marshal.AllocHGlobal((int)length);
                    try
                    {
                        if (GetLogicalProcessorInformation(buffer, ref length))
                        {
                            int stride = Marshal.SizeOf(typeof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION));
                            int count = (int)(length / (uint)stride);
                            int cores = 0;
                            for (int i = 0; i < count; i++)
                            {
                                IntPtr pointer = new IntPtr(buffer.ToInt64() + (long)i * stride);
                                SYSTEM_LOGICAL_PROCESSOR_INFORMATION info =
                                    (SYSTEM_LOGICAL_PROCESSOR_INFORMATION)Marshal.PtrToStructure(pointer, typeof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION));
                                if (info.Relationship == 0) cores++; // RelationProcessorCore
                            }
                            if (cores > 0) physicalCores = cores;
                        }
                    }
                    finally
                    {
                        Marshal.FreeHGlobal(buffer);
                    }
                }
            }
            catch (Exception ex)
            {
                WarnOnce("Physical core count is unavailable: " + ex.Message);
            }

            try
            {
                using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0"))
                {
                    if (key != null)
                    {
                        object mhzValue = key.GetValue("~MHz");
                        if (mhzValue != null)
                        {
                            int mhz = Convert.ToInt32(mhzValue, CultureInfo.InvariantCulture);
                            if (mhz > 0) clockMhz = mhz;
                        }
                    }
                }
            }
            catch
            {
                // The nominal clock is optional.
            }
        }

        private void PrimeCoreBaseline()
        {
            long[] idle;
            long[] kernel;
            long[] user;
            if (TryReadCoreTimes(out idle, out kernel, out user))
            {
                lastCoreIdle = idle;
                lastCoreKernel = kernel;
                lastCoreUser = user;
            }
        }

        private bool TryReadCoreTimes(out long[] idle, out long[] kernel, out long[] user)
        {
            idle = null;
            kernel = null;
            user = null;
            int capacity = Math.Max(1, Math.Min(logicalProcessors, 256));
            int size = Marshal.SizeOf(typeof(SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION));
            int bytes = capacity * size;
            IntPtr buffer = Marshal.AllocHGlobal(bytes);
            try
            {
                int returned;
                int status = NtQuerySystemInformation(8, buffer, bytes, out returned); // SystemProcessorPerformanceInformation
                if (status != 0 || returned <= 0)
                {
                    WarnOnce("Per-core CPU counters are unavailable (NTSTATUS 0x" + status.ToString("X8", CultureInfo.InvariantCulture) + ").");
                    return false;
                }
                int count = Math.Min(capacity, returned / size);
                if (count <= 0) return false;

                long[] idleValues = new long[count];
                long[] kernelValues = new long[count];
                long[] userValues = new long[count];
                for (int i = 0; i < count; i++)
                {
                    IntPtr pointer = new IntPtr(buffer.ToInt64() + (long)i * size);
                    SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION info =
                        (SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION)Marshal.PtrToStructure(pointer, typeof(SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION));
                    idleValues[i] = info.IdleTime;
                    kernelValues[i] = info.KernelTime;
                    userValues[i] = info.UserTime;
                }
                idle = idleValues;
                kernel = kernelValues;
                user = userValues;
                return true;
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }

        private List<double> SampleCoreUsage()
        {
            List<double> result = new List<double>();
            long[] idle;
            long[] kernel;
            long[] user;
            if (!TryReadCoreTimes(out idle, out kernel, out user)) return result;

            if (lastCoreIdle == null || lastCoreKernel == null || lastCoreUser == null
                || lastCoreIdle.Length != idle.Length)
            {
                lastCoreIdle = idle;
                lastCoreKernel = kernel;
                lastCoreUser = user;
                return result;
            }

            for (int i = 0; i < idle.Length; i++)
            {
                long idleDelta = idle[i] >= lastCoreIdle[i] ? idle[i] - lastCoreIdle[i] : 0;
                long kernelDelta = kernel[i] >= lastCoreKernel[i] ? kernel[i] - lastCoreKernel[i] : 0;
                long userDelta = user[i] >= lastCoreUser[i] ? user[i] - lastCoreUser[i] : 0;
                long total = kernelDelta + userDelta;
                long busy = Math.Max(0, total - idleDelta);
                result.Add(total > 0 ? Round2(((double)busy / total) * 100.0) : 0);
            }

            lastCoreIdle = idle;
            lastCoreKernel = kernel;
            lastCoreUser = user;
            return result;
        }

        private static bool TryReadCounter(IntPtr counter, out double value)
        {
            value = 0;
            if (counter == IntPtr.Zero) return false;
            uint counterType;
            PDH_FMT_COUNTERVALUE raw;
            uint status = PdhGetFormattedCounterValue(counter, PdhFmtDouble | PdhFmtNoCap100, out counterType, out raw);
            if (status != 0 || raw.CStatus != 0) return false;
            if (double.IsNaN(raw.doubleValue) || double.IsInfinity(raw.doubleValue)) return false;
            value = raw.doubleValue;
            return true;
        }

        private Dictionary<string, object> CollectDisk()
        {
            object active = null;
            object read = null;
            object write = null;

            if (pdhQueryOpen)
            {
                double value;
                if (diskTimeAdded && TryReadCounter(diskTimeCounter, out value)) active = Round2(value);
                if (diskReadAdded && TryReadCounter(diskReadCounter, out value))
                {
                    read = (long)Math.Round(Math.Max(0, value), 0, MidpointRounding.AwayFromZero);
                }
                if (diskWriteAdded && TryReadCounter(diskWriteCounter, out value))
                {
                    write = (long)Math.Round(Math.Max(0, value), 0, MidpointRounding.AwayFromZero);
                }
            }

            Dictionary<string, object> disk = new Dictionary<string, object>();
            disk["available"] = active != null && read != null && write != null;
            disk["activePercent"] = active;
            disk["readBytesPerSec"] = read;
            disk["writeBytesPerSec"] = write;
            disk["note"] = "Totals across physical disks from PDH. % Disk Time is capped at 100%.";
            return disk;
        }

        private static bool IsPhysicalNetworkInstance(string name)
        {
            if (string.IsNullOrWhiteSpace(name)) return false;
            if (DuplicateNetworkInstanceRegex.IsMatch(name)) return false;
            string lower = name.ToLowerInvariant();
            foreach (string marker in VirtualNetworkMarkers)
            {
                if (lower.IndexOf(marker, StringComparison.Ordinal) >= 0) return false;
            }
            return true;
        }

        private static bool ReadNetworkCounter(IntPtr counter, out double total, List<string> names)
        {
            total = 0;
            List<KeyValuePair<string, double>> items;
            if (ReadFormattedArray(counter, out items) != 0) return false;
            foreach (KeyValuePair<string, double> item in items)
            {
                if (double.IsNaN(item.Value) || double.IsInfinity(item.Value) || item.Value < 0) continue;
                if (!IsPhysicalNetworkInstance(item.Key)) continue;
                total += item.Value;
                if (names != null && !names.Contains(item.Key)) names.Add(item.Key);
            }
            return true;
        }

        private Dictionary<string, object> CollectNetwork()
        {
            double received = 0;
            double sent = 0;
            bool receiveOk = false;
            bool sendOk = false;
            List<string> names = new List<string>();

            if (pdhQueryOpen && networkReceiveAdded && networkSendAdded)
            {
                receiveOk = ReadNetworkCounter(networkReceiveCounter, out received, names);
                sendOk = ReadNetworkCounter(networkSendCounter, out sent, names);
            }

            bool available = receiveOk && sendOk && names.Count > 0;
            Dictionary<string, object> network = new Dictionary<string, object>();
            network["available"] = available;
            network["receivedBytesPerSec"] = available
                ? (object)(long)Math.Round(Math.Max(0, received), 0, MidpointRounding.AwayFromZero)
                : null;
            network["sentBytesPerSec"] = available
                ? (object)(long)Math.Round(Math.Max(0, sent), 0, MidpointRounding.AwayFromZero)
                : null;
            network["adapters"] = names;
            network["note"] = "Sum of named network interfaces. Loopback, virtual, VPN, and duplicate \"_2\"-style instances are skipped.";
            return network;
        }

        private static string QueryProcessOwner(IntPtr handle)
        {
            IntPtr token = IntPtr.Zero;
            IntPtr buffer = IntPtr.Zero;
            try
            {
                if (!OpenProcessToken(handle, 0x0008, out token)) return null;
                uint needed = 0;
                GetTokenInformation(token, 1, IntPtr.Zero, 0, out needed);
                if (needed == 0) return null;
                buffer = Marshal.AllocHGlobal((int)needed);
                if (!GetTokenInformation(token, 1, buffer, needed, out needed)) return null;
                IntPtr sid = Marshal.ReadIntPtr(buffer);
                if (sid == IntPtr.Zero) return null;
                int nameLength = 260;
                int domainLength = 260;
                StringBuilder name = new StringBuilder(nameLength);
                StringBuilder domain = new StringBuilder(domainLength);
                int sidType;
                if (!LookupAccountSidW(null, sid, name, ref nameLength, domain, ref domainLength, out sidType)) return null;
                string account = name.ToString();
                string domainText = domain.ToString();
                if (account.Length == 0) return null;
                return domainText.Length > 0 ? domainText + "\\" + account : account;
            }
            catch
            {
                return null;
            }
            finally
            {
                if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer);
                if (token != IntPtr.Zero) CloseHandle(token);
            }
        }

        // ------------------------------------------------------------------
        // Win32 structures and imports
        // ------------------------------------------------------------------

        private static readonly IntPtr InvalidHandleValue = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential)]
        private struct FILETIME
        {
            public uint dwLowDateTime;
            public uint dwHighDateTime;
        }

        private static ulong ToU64(FILETIME value)
        {
            return ((ulong)value.dwHighDateTime << 32) | value.dwLowDateTime;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct PROCESSENTRY32W
        {
            public uint dwSize;
            public uint cntUsage;
            public uint th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID;
            public uint cntThreads;
            public uint th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string szExeFile;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_MEMORY_COUNTERS_EX
        {
            public uint cb;
            public uint PageFaultCount;
            public UIntPtr PeakWorkingSetSize;
            public UIntPtr WorkingSetSize;
            public UIntPtr QuotaPeakPagedPoolUsage;
            public UIntPtr QuotaPagedPoolUsage;
            public UIntPtr QuotaPeakNonPagedPoolUsage;
            public UIntPtr QuotaNonPagedPoolUsage;
            public UIntPtr PagefileUsage;
            public UIntPtr PeakPagefileUsage;
            public UIntPtr PrivateUsage;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DXGI_ADAPTER_DESC1
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
            public string Description;
            public uint VendorId;
            public uint DeviceId;
            public uint SubSysId;
            public uint Revision;
            public UIntPtr DedicatedVideoMemory;
            public UIntPtr DedicatedSystemMemory;
            public UIntPtr SharedSystemMemory;
            public long AdapterLuid;
            public uint Flags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PDH_FMT_COUNTERVALUE
        {
            public uint CStatus;
            public double doubleValue;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PDH_FMT_COUNTERVALUE_ITEM
        {
            public IntPtr szName;
            public PDH_FMT_COUNTERVALUE FmtValue;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION
        {
            public long IdleTime;
            public long KernelTime;
            public long UserTime;
            public long DpcTime;
            public long InterruptTime;
            public uint InterruptCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public UIntPtr ReadOperationCount;
            public UIntPtr WriteOperationCount;
            public UIntPtr OtherOperationCount;
            public UIntPtr ReadTransferCount;
            public UIntPtr WriteTransferCount;
            public UIntPtr OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SYSTEM_LOGICAL_PROCESSOR_INFORMATION
        {
            public UIntPtr ProcessorMask;
            public int Relationship;
            public long Union1;
            public long Union2;
        }

        // Vtable order matches the COM interfaces. Only the methods Deb calls are used.
        [ComImport, Guid("770aae78-f26f-4dba-a829-253c83d1b387"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IDXGIFactory1
        {
            [PreserveSig] int SetPrivateData(ref Guid name, uint dataSize, IntPtr data);
            [PreserveSig] int SetPrivateDataInterface(ref Guid name, IntPtr unknown);
            [PreserveSig] int GetPrivateData(ref Guid name, ref uint dataSize, IntPtr data);
            [PreserveSig] int GetParent(ref Guid riid, out IntPtr parent);
            [PreserveSig] int EnumAdapters(uint adapter, out IntPtr ppAdapter);
            [PreserveSig] int MakeWindowAssociation(IntPtr windowHandle, uint flags);
            [PreserveSig] int GetWindowAssociation(out IntPtr windowHandle);
            [PreserveSig] int CreateSwapChain(IntPtr device, IntPtr desc, out IntPtr swapChain);
            [PreserveSig] int CreateSoftwareAdapter(IntPtr module, out IntPtr ppAdapter);
            [PreserveSig] int EnumAdapters1(uint adapter, out IntPtr ppAdapter);
            [PreserveSig] int IsCurrent();
        }

        [ComImport, Guid("29038f61-3839-4626-91fd-086879011a05"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IDXGIAdapter1
        {
            [PreserveSig] int SetPrivateData(ref Guid name, uint dataSize, IntPtr data);
            [PreserveSig] int SetPrivateDataInterface(ref Guid name, IntPtr unknown);
            [PreserveSig] int GetPrivateData(ref Guid name, ref uint dataSize, IntPtr data);
            [PreserveSig] int GetParent(ref Guid riid, out IntPtr parent);
            [PreserveSig] int EnumOutputs(uint output, out IntPtr ppOutput);
            [PreserveSig] int GetDesc(IntPtr desc);
            [PreserveSig] int CheckInterfaceSupport(ref Guid interfaceName, out long umdVersion);
            [PreserveSig] int GetDesc1(out DXGI_ADAPTER_DESC1 desc);
        }

        [DllImport("dxgi.dll", ExactSpelling = true, PreserveSig = true)]
        private static extern int CreateDXGIFactory1(
            ref Guid riid,
            [MarshalAs(UnmanagedType.Interface)] out IDXGIFactory1 factory);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetSystemTimes(out FILETIME idleTime, out FILETIME kernelTime, out FILETIME userTime);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetProcessTimes(IntPtr process, out FILETIME creationTime, out FILETIME exitTime, out FILETIME kernelTime, out FILETIME userTime);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint access, bool inheritHandle, int processId);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder exeName, ref uint size);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool Process32FirstW(IntPtr snapshot, ref PROCESSENTRY32W entry);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool Process32NextW(IntPtr snapshot, ref PROCESSENTRY32W entry);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX buffer);

        [DllImport("kernel32.dll")]
        private static extern ulong GetTickCount64();

        [DllImport("psapi.dll", SetLastError = true)]
        private static extern bool GetProcessMemoryInfo(IntPtr process, out PROCESS_MEMORY_COUNTERS_EX counters, uint size);

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        private static extern uint PdhOpenQueryW(string dataSource, IntPtr userData, out IntPtr query);

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        private static extern uint PdhAddEnglishCounterW(IntPtr query, string fullCounterPath, IntPtr userData, out IntPtr counter);

        [DllImport("pdh.dll")]
        private static extern uint PdhCollectQueryData(IntPtr query);

        [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
        private static extern uint PdhGetFormattedCounterArrayW(IntPtr counter, uint format, ref uint bufferSize, ref uint itemCount, IntPtr buffer);

        [DllImport("pdh.dll")]
        private static extern uint PdhCloseQuery(IntPtr query);

        [DllImport("pdh.dll")]
        private static extern uint PdhGetFormattedCounterValue(IntPtr counter, uint format, out uint counterType, out PDH_FMT_COUNTERVALUE value);

        [DllImport("ntdll.dll")]
        private static extern int NtQuerySystemInformation(int infoClass, IntPtr info, int infoLength, out int returnLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetLogicalProcessorInformation(IntPtr buffer, ref uint length);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetProcessIoCounters(IntPtr process, out IO_COUNTERS counters);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool GetTokenInformation(IntPtr token, int infoClass, IntPtr info, uint length, out uint returnLength);

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool LookupAccountSidW(string systemName, IntPtr sid, StringBuilder name, ref int nameLength, StringBuilder domain, ref int domainLength, out int sidType);
    }
}
