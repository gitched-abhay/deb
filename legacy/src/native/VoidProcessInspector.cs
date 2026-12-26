using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

namespace DebTelemetry
{
    internal static class ProcessInspector
    {
        public static Dictionary<string, object> Inspect(int pid)
        {
            IntPtr handle = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if (handle == IntPtr.Zero)
            {
                int error = Marshal.GetLastWin32Error();
                if (error == 5)
                {
                    return InventoryCommands.Error("access-denied", "Windows denied access to this process. Run VOID as administrator to inspect it.");
                }
                if (error == 87)
                {
                    return InventoryCommands.Error("invalid-pid", "The process ID is not valid.");
                }
                return InventoryCommands.Error("not-found", "The process is not running or cannot be opened (Windows error " + error.ToString(CultureInfo.InvariantCulture) + ").");
            }

            try
            {
                string path = QueryPath(handle);
                string name = null;
                if (path != null)
                {
                    try { name = Path.GetFileName(path); } catch { }
                }
                if (string.IsNullOrEmpty(name))
                {
                    try
                    {
                        using (Process running = Process.GetProcessById(pid)) name = running.ProcessName + ".exe";
                    }
                    catch { }
                }

                string owner = QueryOwner(handle);
                string commandLine = QueryCommandLine(handle);
                string startTime = null;
                long kernelMs = 0;
                long userMs = 0;
                FILETIME creation, exit, kernel, user;
                if (GetProcessTimes(handle, out creation, out exit, out kernel, out user))
                {
                    long creationTicks = ToLong(creation);
                    if (creationTicks > 0)
                    {
                        try { startTime = DateTime.FromFileTimeUtc(creationTicks).ToString("o", CultureInfo.InvariantCulture); } catch { }
                    }
                    kernelMs = ToLong(kernel) / 10000L;
                    userMs = ToLong(user) / 10000L;
                }

                FileFacts facts = FileFacts.Read(path);
                int signatureHresult = 0;
                string signature = path == null ? "unavailable" : FileFacts.SignatureStatus(path, out signatureHresult);
                string hash = path == null ? null : FileFacts.Sha256(path);
                long? fileSize = null;
                if (path != null)
                {
                    try
                    {
                        FileInfo info = new FileInfo(path);
                        if (info.Exists) fileSize = info.Length;
                    }
                    catch { }
                }

                Dictionary<string, object> process = new Dictionary<string, object>();
                process["pid"] = pid;
                process["name"] = name ?? "";
                process["path"] = path;
                process["pathAvailable"] = path != null;
                process["owner"] = owner ?? "";
                process["commandLine"] = commandLine;
                process["startTime"] = startTime;
                process["kernelTimeMs"] = kernelMs;
                process["userTimeMs"] = userMs;
                process["description"] = facts.Description ?? "";
                process["companyName"] = facts.CompanyName ?? "";
                process["productName"] = facts.ProductName ?? "";
                process["fileVersion"] = facts.FileVersion ?? "";
                process["productVersion"] = facts.ProductVersion ?? "";
                process["signature"] = signature;
                process["signatureHresult"] = "0x" + signatureHresult.ToString("X8", CultureInfo.InvariantCulture);
                process["sha256"] = hash;
                process["fileSizeBytes"] = fileSize;
                process["note"] = "Owner, command line, signature, and hash are read on demand for this process only. A valid signature and a hash do not prove that software is safe.";

                Dictionary<string, object> result = new Dictionary<string, object>();
                result["ok"] = true;
                result["process"] = process;
                return result;
            }
            finally
            {
                CloseHandle(handle);
            }
        }

        private static string QueryPath(IntPtr handle)
        {
            StringBuilder buffer = new StringBuilder(32768);
            uint size = (uint)buffer.Capacity;
            if (QueryFullProcessImageNameW(handle, 0, buffer, ref size)) return buffer.ToString();
            return null;
        }

        private static string QueryOwner(IntPtr handle)
        {
            IntPtr token = IntPtr.Zero;
            IntPtr buffer = IntPtr.Zero;
            try
            {
                if (!OpenProcessToken(handle, 0x0008, out token)) return null; // TOKEN_QUERY
                uint needed = 0;
                GetTokenInformation(token, 1, IntPtr.Zero, 0, out needed); // TokenUser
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

        private static string QueryCommandLine(IntPtr handle)
        {
            IntPtr buffer = IntPtr.Zero;
            try
            {
                int length = 0;
                int status = NtQueryInformationProcess(handle, 60, IntPtr.Zero, 0, out length); // ProcessCommandLineInformation
                if (length <= 0) return null;
                buffer = Marshal.AllocHGlobal(length);
                status = NtQueryInformationProcess(handle, 60, buffer, length, out length);
                if (status != 0) return null;

                int lengthField = (ushort)Marshal.ReadInt16(buffer, 0);
                int pointerOffset = IntPtr.Size == 8 ? 8 : 4;
                IntPtr stringPointer = Marshal.ReadIntPtr(buffer, pointerOffset);
                if (lengthField <= 0 || stringPointer == IntPtr.Zero) return null;
                return Marshal.PtrToStringUni(stringPointer, lengthField / 2);
            }
            catch
            {
                return null;
            }
            finally
            {
                if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer);
            }
        }

        private static long ToLong(FILETIME time)
        {
            return ((long)time.high << 32) | time.low;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct FILETIME
        {
            public uint low;
            public uint high;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint access, bool inheritHandle, int processId);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder exeName, ref uint size);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetProcessTimes(IntPtr process, out FILETIME creation, out FILETIME exit, out FILETIME kernel, out FILETIME user);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool GetTokenInformation(IntPtr token, int infoClass, IntPtr info, uint length, out uint returnLength);

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool LookupAccountSidW(string systemName, IntPtr sid, StringBuilder name, ref int nameLength, StringBuilder domain, ref int domainLength, out int sidType);

        [DllImport("ntdll.dll")]
        private static extern int NtQueryInformationProcess(IntPtr process, int infoClass, IntPtr info, int infoLength, out int returnLength);
    }
}
