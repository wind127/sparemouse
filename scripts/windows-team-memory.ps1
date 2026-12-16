<#
.SYNOPSIS
Measure one temporary SpareMouse Team process and its browser descendants.
.EXAMPLE
powershell -NoProfile -File scripts/windows-team-memory.ps1 -Jobs 2
.NOTES
Run from a checkout with dependencies and a supported browser already present.
Choose 1, 2 or 4 jobs. The offline tasks pause during note entry, then close.
Peaks are maxima of simultaneous samples, not sums of individual process peaks.
RSS includes shared pages counted once per process. Brief peaks and processes
that both start and exit between snapshots may be missed.
Only aggregate JSON goes to stdout. No viewer, model client or sampler is counted.
#>
[CmdletBinding()]
param(
    [ValidateSet('1', '2', '4')] [int] $Jobs = 2,
    [ValidateRange(50, 500)] [int] $IntervalMs = 100,
    [ValidateRange(1500, 10000)] [int] $HoldMs = 2000
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This sampler requires Windows.' }

# Read only parent/child IDs from Toolhelp. Keep handles to observed descendants
# so we can check lifetimes on PID reuse, without changing Chromium's sandbox jobs.
if (-not ('SpareMouse.MemoryTree' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace SpareMouse {
    public sealed class MemoryTree : IDisposable {
        [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
        struct Entry {
            public uint Size, Usage;
            public int Id;
            public UIntPtr Heap;
            public uint Module, Threads;
            public int Parent, Priority;
            public uint Flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string Unused;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct Counters {
            public uint Size, PageFaults;
            public UIntPtr PeakSet, WorkingSet, PeakPaged, Paged, PeakNonPaged, NonPaged;
            public UIntPtr Pagefile, PeakPagefile, PrivateUsage;
        }
        [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint id);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool Process32FirstW(IntPtr snapshot, ref Entry entry);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool Process32NextW(IntPtr snapshot, ref Entry entry);
        [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int id);
        [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
        [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
        [DllImport("kernel32.dll")] static extern bool K32GetProcessMemoryInfo(IntPtr process, ref Counters data, uint size);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

        const uint QueryLimitedInformation = 0x1000, StillActive = 259;
        readonly Dictionary<int, IntPtr> known = new Dictionary<int, IntPtr>();
        public void Attach(int id) {
            var handle = OpenProcess(QueryLimitedInformation, false, id);
            if (handle == IntPtr.Zero) throw new Win32Exception();
            known.Add(id, handle);
        }
        static bool Overlap(IntPtr parent, IntPtr child) {
            long born, exited, started, unused;
            uint status;
            if (!GetProcessTimes(child, out started, out unused, out unused, out unused) ||
                !GetExitCodeProcess(parent, out status) ||
                !GetProcessTimes(parent, out born, out exited, out unused, out unused)) throw new Win32Exception();
            return born <= started && (status == StillActive || started <= exited);
        }
        static Dictionary<int, List<int>> Children() {
            var result = new Dictionary<int, List<int>>();
            IntPtr snapshot = CreateToolhelp32Snapshot(2, 0); // TH32CS_SNAPPROCESS
            if (snapshot == new IntPtr(-1)) throw new Win32Exception();
            try {
                var entry = new Entry();
                entry.Size = (uint)Marshal.SizeOf(entry);
                if (!Process32FirstW(snapshot, ref entry)) throw new Win32Exception();
                do {
                    List<int> list;
                    if (!result.TryGetValue(entry.Parent, out list))
                        result[entry.Parent] = list = new List<int>();
                    list.Add(entry.Id);
                } while (Process32NextW(snapshot, ref entry));
                if (Marshal.GetLastWin32Error() != 18) throw new Win32Exception(); // ERROR_NO_MORE_FILES
            } finally { CloseHandle(snapshot); }
            return result;
        }
        public long[] Sample() {
            long count = 0, privateBytes = 0, rss = 0, missed = 0;
            var children = Children();
            var queue = new Queue<int>(known.Keys);
            while (queue.Count > 0) {
                int parent = queue.Dequeue();
                List<int> ids;
                if (!children.TryGetValue(parent, out ids)) continue;
                foreach (int id in ids) {
                    if (known.ContainsKey(id)) continue;
                    var handle = OpenProcess(QueryLimitedInformation, false, id);
                    if (handle == IntPtr.Zero) { missed++; continue; }
                    try {
                        if (!Overlap(known[parent], handle)) continue;
                        known.Add(id, handle);
                        queue.Enqueue(id);
                    } finally { if (!known.ContainsKey(id)) CloseHandle(handle); }
                }
            }
            foreach (var handle in known.Values) {
                uint status;
                if (!GetExitCodeProcess(handle, out status)) { missed++; continue; }
                if (status != StillActive) continue;
                count++;
                var c = new Counters();
                c.Size = (uint)Marshal.SizeOf(c);
                if (!K32GetProcessMemoryInfo(handle, ref c, c.Size)) { missed++; continue; }
                privateBytes += (long)c.PrivateUsage.ToUInt64();
                rss += (long)c.WorkingSet.ToUInt64();
            }
            return new long[] { count, privateBytes, rss, missed };
        }
        public void Dispose() {
            foreach (var handle in known.Values) CloseHandle(handle);
            known.Clear();
        }
    }
}
'@
}

$report = [ordered]@{
    status = 'unverified'
    jobs = $Jobs
    intervalMs = $IntervalMs
    meanIntervalMs = 0
    maxIntervalMs = 0
    samples = 0
    incompleteSamples = 0
    pausedSamples = 0
    pausedMs = 0
    peakProcesses = 0
    peakPrivateBytes = [long]0
    peakRssBytes = [long]0
    remainingProcesses = $null
    elapsedMs = 0
    reason = ''
}
$tree = New-Object SpareMouse.MemoryTree
$child = New-Object System.Diagnostics.Process
$stage = 'Could not start a private Node process.'
$timer = [Diagnostics.Stopwatch]::StartNew()
try {
    $child.StartInfo.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Path
    $child.StartInfo.WorkingDirectory = Split-Path -Parent $PSScriptRoot
    $child.StartInfo.Arguments = 'scripts/memory-probe.js ' + $Jobs
    $child.StartInfo.UseShellExecute = $false
    $child.StartInfo.CreateNoWindow = $true
    $child.StartInfo.RedirectStandardInput = $true
    $child.StartInfo.RedirectStandardOutput = $true
    $child.StartInfo.RedirectStandardError = $true
    foreach ($name in 'DEBUG', 'PWDEBUG', 'NODE_OPTIONS') { $child.StartInfo.EnvironmentVariables.Remove($name) }
    if (-not $child.Start()) { throw $stage }
    $stage = 'Cannot track the dedicated Node process.'
    $tree.Attach($child.Id)
    $null = $child.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
    $ready = $child.StandardOutput.ReadLineAsync()
    $child.StandardInput.WriteLine('start')
    $pausedAt = $null
    $previous = $null
    $stage = 'Could not sample the requested browser count. Check the browser with npm run doctor.'
    while ($true) {
        $now = $timer.ElapsedMilliseconds
        if ($now -gt 75000 -or $child.HasExited) { throw $stage }
        if ($null -eq $pausedAt -and $ready.IsCompleted) {
            if ($ready.Result -ne "paused $Jobs") { throw $stage }
            $pausedAt = $now
        }
        $count, $privateBytes, $rss, $missed = $tree.Sample()
        if ($null -eq $previous) { $first = $now }
        else { $report.maxIntervalMs = [Math]::Max([long]$report.maxIntervalMs, ($now - $previous)) }
        $previous = $now
        $report.samples++
        if ($missed) { $report.incompleteSamples++ }
        else {
            $report.peakPrivateBytes = [Math]::Max($report.peakPrivateBytes, $privateBytes)
            $report.peakRssBytes = [Math]::Max($report.peakRssBytes, $rss)
            $report.peakProcesses = [Math]::Max([long]$report.peakProcesses, $count)
            if ($null -ne $pausedAt -and $count -gt $Jobs) { $report.pausedSamples++ }
        }
        if ($null -ne $pausedAt -and $now - $pausedAt -ge $HoldMs) { break }
        Start-Sleep -Milliseconds $IntervalMs
    }
    $report.pausedMs = $now - $pausedAt
    $report.meanIntervalMs = [Math]::Round(($now - $first) / ($report.samples - 1), 1)
    $stage = 'The probe did not exit cleanly.'
    $child.StandardInput.WriteLine('close')
    $child.StandardInput.Close()
    if (-not $child.WaitForExit(15000) -or $child.ExitCode -ne 0) { throw $stage }
    $deadline = $timer.ElapsedMilliseconds + 2000
    do {
        $after = $tree.Sample()
        $report.remainingProcesses = $after[0]
        if (-not $after[0] -and -not $after[3]) { break }
        Start-Sleep -Milliseconds 100
    } while ($timer.ElapsedMilliseconds -lt $deadline)
    if ($report.remainingProcesses -or $after[3]) { throw $stage }
    $stage = 'Insufficient complete samples while all browsers were paused.'
    if ($report.pausedSamples -lt 3) { throw $stage }
    $report.status = 'ok'
} catch {
    $report.reason = $stage
} finally {
    if ($child.StartInfo.RedirectStandardInput) {
        try {
            $child.StandardInput.Close()
            $null = $child.WaitForExit(15000)
        } catch {}
    }
    $tree.Dispose()
    $child.Dispose()
    $report.elapsedMs = $timer.ElapsedMilliseconds
}
$report | ConvertTo-Json
if ($report.status -ne 'ok') { exit 1 }
