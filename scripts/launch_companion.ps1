<#
.SYNOPSIS
  Launch Assimilis Companion (Roamies) as a compact Always-on-Top floating desktop sidekick
  outside Assimilis World (roams over Chrome, YouTube, VS Code, and your Windows desktop).
#>
param(
  [int]$Port = 8780
)
$ErrorActionPreference = "SilentlyContinue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Url = "http://127.0.0.1:$Port/companion?float=1"
$ProfileDir = Join-Path $RepoRoot "data\companion-app-profile"
New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

# Clear proxy vars so local loopback opens cleanly
Remove-Item Env:HTTP_PROXY,Env:HTTPS_PROXY,Env:http_proxy,Env:https_proxy,Env:ALL_PROXY,Env:all_proxy -ErrorAction SilentlyContinue

# Ensure Assimilis V4 backend is up (/health)
$ready = $false
try {
  $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2 -Proxy $null
  if ($r.StatusCode -eq 200) { $ready = $true }
} catch {}

if (-not $ready) {
  $sArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", (Join-Path $RepoRoot "start.ps1"))
  Start-Process -FilePath "powershell.exe" -ArgumentList $sArgs -WorkingDirectory $RepoRoot -WindowStyle Hidden
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2 -Proxy $null
      if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
  }
}

# Locate installed Chrome or Edge
$Browser = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $Browser) {
  Start-Process $Url
  exit 0
}

# Position compact floating Companion at bottom-right of primary monitor
Add-Type -AssemblyName System.Windows.Forms
$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$w = 430
$h = 560
$x = [Math]::Max(20, $area.Right - $w - 18)
$y = [Math]::Max(20, $area.Bottom - $h - 18)

$argsList = @(
  "--app=$Url",
  "--user-data-dir=$ProfileDir",
  "--window-size=$w,$h",
  "--window-position=$x,$y",
  "--no-first-run",
  "--no-default-browser-check",
  "--proxy-bypass-list=127.0.0.1;localhost",
  "--class=AssimilisCompanion"
)
Start-Process -FilePath $Browser -ArgumentList $argsList

# Pin the floating Companion window ALWAYS ON TOP (HWND_TOPMOST) over Chrome/YouTube/VS Code
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class CompanionTopMost {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  public static bool Pin() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256);
      GetWindowText(h, sb, 256);
      string t = sb.ToString();
      if (t.IndexOf("Assimilis Companion", StringComparison.OrdinalIgnoreCase) >= 0) {
        found = h;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    if (found != IntPtr.Zero) {
      SetWindowPos(found, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
      return true;
    }
    return false;
  }
}
"@

for ($t = 0; $t -lt 20; $t++) {
  Start-Sleep -Milliseconds 350
  if ([CompanionTopMost]::Pin()) { break }
}
