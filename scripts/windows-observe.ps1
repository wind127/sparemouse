<#
.SYNOPSIS
Sample the current Windows desktop without generating any input.
.EXAMPLE
powershell -NoProfile -File scripts/windows-observe.ps1 -Seconds 30
.NOTES
Start the demo independently. Leave the pointer and foreground window alone for
the measurement. Repeat with an idle desktop as a control. The JSON counts
changes between adjacent samples. It cannot identify what caused a change,
detect brief changes between samples, or see focus moving inside one window.
No window titles, clipboard contents, keystrokes or pointer coordinates are logged.
#>
[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int] $Seconds = 30
)

$ErrorActionPreference = 'Stop'
$report = [ordered]@{
    status                 = 'unverified'
    reason                 = ''
    interactive            = [Environment]::UserInteractive
    sampleIntervalMs       = 40
    elapsedMs              = 0
    samples                = 0
    foregroundChanges      = $null
    cursorChanges          = $null
    clipboardChanges       = $null
    foregroundUnavailable  = 0
    cursorUnavailable      = 0
    clipboardUnavailable   = 0
    limitations            = 'Counts compare adjacent valid samples only. Brief changes and focus changes within a window can go undetected. Activity cannot be attributed to a specific app.'
}

if ($env:OS -ne 'Windows_NT' -or -not $report.interactive) {
    $report.reason = 'An interactive Windows desktop is required.'
    $report | ConvertTo-Json
    return
}

try {
    if (-not ('Sparemouse.DesktopSampler' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace Sparemouse {
    public sealed class DesktopSampler {
        [StructLayout(LayoutKind.Sequential)]
        private struct Point { public int X, Y; }

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out Point point);
        [DllImport("user32.dll")]
        private static extern uint GetClipboardSequenceNumber();

        private IntPtr lastWindow;
        private Point lastPoint;
        private bool hadPoint;
        private uint lastClipboard;
        public int Samples, ForegroundChanges, CursorChanges, ClipboardChanges;
        public int ForegroundUnavailable, CursorUnavailable, ClipboardUnavailable;

        public void Sample() {
            IntPtr window = GetForegroundWindow();
            if (window == IntPtr.Zero) ForegroundUnavailable++;
            else if (lastWindow != IntPtr.Zero && lastWindow != window) ForegroundChanges++;
            lastWindow = window;

            Point point;
            bool hasPoint = GetCursorPos(out point);
            if (!hasPoint) CursorUnavailable++;
            else if (hadPoint && (point.X != lastPoint.X || point.Y != lastPoint.Y)) CursorChanges++;
            hadPoint = hasPoint;
            lastPoint = point;

            uint clipboard = GetClipboardSequenceNumber();
            if (clipboard == 0) ClipboardUnavailable++;
            else if (lastClipboard != 0 && lastClipboard != clipboard) ClipboardChanges++;
            lastClipboard = clipboard;
            Samples++;
        }
    }
}
'@
    }
    $sampler = New-Object -TypeName Sparemouse.DesktopSampler
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $sampler.Sample()
    while ($timer.ElapsedMilliseconds -lt ($Seconds * 1000)) {
        [Threading.Thread]::Sleep($report.sampleIntervalMs)
        $sampler.Sample()
    }
    $timer.Stop()
    $report.elapsedMs = $timer.ElapsedMilliseconds
    $report.samples = $sampler.Samples
    $report.foregroundUnavailable = $sampler.ForegroundUnavailable
    $report.cursorUnavailable = $sampler.CursorUnavailable
    $report.clipboardUnavailable = $sampler.ClipboardUnavailable

    if ($sampler.ForegroundUnavailable -eq 0) { $report.foregroundChanges = $sampler.ForegroundChanges }
    if ($sampler.CursorUnavailable -eq 0) { $report.cursorChanges = $sampler.CursorChanges }
    if ($sampler.ClipboardUnavailable -eq 0) { $report.clipboardChanges = $sampler.ClipboardChanges }

    if ($sampler.ForegroundUnavailable -or $sampler.CursorUnavailable -or $sampler.ClipboardUnavailable) {
        $report.reason = 'One or more readings were unavailable. A null count is inconclusive.'
    } else {
        $report.status = 'observed'
    }
} catch {
    $report.reason = 'Windows desktop sampling is unavailable in this PowerShell session.'
}
$report | ConvertTo-Json
