/**
 * DENTE Dental CRM — Warm STA Win32 Desktop & UI Automation Worker
 *
 * Single long-lived `powershell.exe -NoProfile -NonInteractive -STA` JSONL worker.
 * Compiles Win32 + UIAutomation C# helpers ONCE via `Add-Type`:
 * - `SetThreadDesktop("default")` (exebox / non-default desktop escape)
 * - `SetProcessDpiAwarenessContext(-4)` (Per-Monitor Aware V2)
 * - Window enumeration, focus (AttachThreadInput fallback), move/resize, min/max/restore, WM_CLOSE
 * - Mouse move/click/drag/scroll, virtual keys, hotkey chords, KEYEVENTF_UNICODE text typing
 * - Bounded UI Automation tree, element lookup, InvokePattern / click fallback, ValuePattern read/set
 * - DPI-aware screen capture (`CopyFromScreen`) fallback for headless/non-Electron contexts
 */

const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { sharedProcessJobGuard } = require("./processJobObjectGuard.cjs");
const { writeBufferDurableSync } = require("./zeroBrickFleetGuard.cjs");

const logger = createDesktopLogger("Win32DesktopWorker");

const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const MAX_RESTARTS_IN_WINDOW = 3;
const RESTART_WINDOW_MS = 30_000;
const MAX_STDOUT_LINE_BYTES = 2 * 1024 * 1024;
const DESKTOP_WORKER_ACCESS_MASK = 0x00c3; // READOBJECTS | CREATEWINDOW | ENUMERATE | WRITEOBJECTS

const WIN32_WORKER_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	"$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
	"[Console]::InputEncoding = $utf8NoBom",
	"[Console]::OutputEncoding = $utf8NoBom",
	"$OutputEncoding = $utf8NoBom",
	"Add-Type -AssemblyName System.Drawing,System.Windows.Forms,UIAutomationClient,UIAutomationTypes",
	"$cs = @'",
	"using System;",
	"using System.Collections.Generic;",
	"using System.Runtime.InteropServices;",
	"using System.Text;",
	"public static class DenteWin32 {",
	"  private static IntPtr _hDesktop = IntPtr.Zero;",
	"  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);",
	"  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }",
	"  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }",
	"  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion u; }",
	"  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }",
	"  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }",
	"  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }",
	'  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr OpenDesktopW(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);',
	'  [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);',
	'  [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);',
	'  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);',
	'  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);',
	'  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
	'  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);',
	'  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);',
	'  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);',
	'  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);',
	'  [DllImport("user32.dll")] public static extern int GetWindowTextLengthW(IntPtr hWnd);',
	'  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
	'  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);',
	'  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
	'  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
	'  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
	'  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
	'  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
	'  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);',
	'  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);',
	'  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);',
	'  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);',
	'  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);',
	"  public static void InitDesktop() {",
	'    try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch (Exception ex) { Console.Error.WriteLine(ex.Message); }',
	`    try { IntPtr d = OpenDesktopW("default", 0, false, 0x${DESKTOP_WORKER_ACCESS_MASK.toString(16).toUpperCase()}); if (d != IntPtr.Zero) { if (SetThreadDesktop(d)) { _hDesktop = d; } else { CloseDesktop(d); } } } catch (Exception ex) { Console.Error.WriteLine(ex.Message); }`,
	"  }",
	"  public static void CleanupDesktop() {",
	"    if (_hDesktop != IntPtr.Zero) {",
	"      IntPtr h = _hDesktop; _hDesktop = IntPtr.Zero;",
	"      try { CloseDesktop(h); } catch (Exception ex) { Console.Error.WriteLine(ex.Message); }",
	"    }",
	"  }",
	"  public static List<object> ListWindows() {",
	"    var items = new List<object>();",
	"    IntPtr fg = GetForegroundWindow();",
	"    EnumWindows((hWnd, lp) => {",
	"      if (!IsWindowVisible(hWnd)) return true;",
	"      int len = GetWindowTextLengthW(hWnd);",
	"      if (len <= 0) return true;",
	"      var sb = new StringBuilder(len + 1);",
	"      GetWindowTextW(hWnd, sb, sb.Capacity);",
	"      RECT r; GetWindowRect(hWnd, out r);",
	"      uint pid; GetWindowThreadProcessId(hWnd, out pid);",
	"      items.Add(new { hwnd = hWnd.ToInt64(), title = sb.ToString(), pid = (int)pid, x = r.Left, y = r.Top, width = r.Right - r.Left, height = r.Bottom - r.Top, minimized = IsIconic(hWnd), maximized = IsZoomed(hWnd), focused = (hWnd == fg) });",
	"      return true;",
	"    }, IntPtr.Zero);",
	"    return items;",
	"  }",
	"  public static bool FocusWindow(long hwndVal) {",
	"    IntPtr hWnd = new IntPtr(hwndVal);",
	"    if (!IsWindow(hWnd)) return false;",
	"    if (IsIconic(hWnd)) ShowWindow(hWnd, 9);",
	"    if (SetForegroundWindow(hWnd)) return true;",
	"    IntPtr fg = GetForegroundWindow();",
	"    uint dummy; uint fgThread = GetWindowThreadProcessId(fg, out dummy); uint curThread = GetCurrentThreadId();",
	"    bool attached = false;",
	"    if (fgThread != 0 && fgThread != curThread) attached = AttachThreadInput(curThread, fgThread, true);",
	"    try { ShowWindow(hWnd, 5); return SetForegroundWindow(hWnd); } finally { if (attached) AttachThreadInput(curThread, fgThread, false); }",
	"  }",
	"  public static uint SendUnicodeText(string text) {",
	"    if (string.IsNullOrEmpty(text)) return 0u;",
	"    var list = new List<INPUT>(text.Length * 2);",
	"    foreach (char ch in text) {",
	"      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = 0x0004 } } });",
	"      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = 0x0006 } } });",
	"    }",
	"    var arr = list.ToArray();",
	"    return SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));",
	"  }",
	"  public static bool SendVk(ushort vk, bool keyUp) {",
	"    var arr = new INPUT[] { new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = vk, wScan = 0, dwFlags = keyUp ? 0x0002u : 0u } } } };",
	"    return SendInput(1, arr, Marshal.SizeOf(typeof(INPUT))) == 1u;",
	"  }",
	"  public static bool MouseBtn(uint flags, uint data) {",
	"    var arr = new INPUT[] { new INPUT { type = 0, u = new InputUnion { mi = new MOUSEINPUT { dwFlags = flags, mouseData = data } } } };",
	"    return SendInput(1, arr, Marshal.SizeOf(typeof(INPUT))) == 1u;",
	"  }",
	"}",
	"'@",
	"Add-Type -TypeDefinition $cs -Language CSharp",
	"[DenteWin32]::InitDesktop()",
	"$vkMap = @{ ctrl=0x11; control=0x11; alt=0x12; menu=0x12; shift=0x10; win=0x5B; enter=0x0D; return=0x0D; tab=0x09; esc=0x1B; escape=0x1B; space=0x20; backspace=0x08; delete=0x2E; del=0x2E; home=0x24; end=0x23; pageup=0x21; pagedown=0x22; left=0x25; up=0x26; right=0x27; down=0x28; f1=0x70; f2=0x71; f3=0x72; f4=0x73; f5=0x74; f6=0x75; f7=0x76; f8=0x77; f9=0x78; f10=0x79; f11=0x7A; f12=0x7B; c=0x43; v=0x56; x=0x58; a=0x41; z=0x5A; s=0x53; f=0x46; w=0x57; n=0x4E; o=0x4F; p=0x50; r=0x52; t=0x54 }",
	"function Resolve-Vk([string]$k) {",
	"  $lk = ($k + '').Trim().ToLowerInvariant()",
	"  if ($vkMap.ContainsKey($lk)) { return [uint16]$vkMap[$lk] }",
	"  if ($lk.Length -eq 1) { $ch = [int][char]$lk.ToUpperInvariant(); if (($ch -ge 48 -and $ch -le 57) -or ($ch -ge 65 -and $ch -le 90)) { return [uint16]$ch } }",
	"  throw \"Unsupported key: $k\"",
	"}",
	"function Get-TargetElement($p) {",
	"  if ($p.hwnd) { return [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$p.hwnd) }",
	"  return [System.Windows.Automation.AutomationElement]::RootElement",
	"}",
	"function Convert-El($el) {",
	"  $c = $el.Current; $r = $c.BoundingRectangle",
	"  $invalidRect = $r.IsEmpty -or [double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Y) -or [double]::IsInfinity($r.Width) -or [double]::IsInfinity($r.Height) -or [double]::IsNaN($r.X) -or [double]::IsNaN($r.Y) -or [double]::IsNaN($r.Width) -or [double]::IsNaN($r.Height)",
	"  $rectObj = if ($invalidRect) { @{ x = 0; y = 0; width = 0; height = 0 } } else { @{ x = [int][Math]::Round($r.X); y = [int][Math]::Round($r.Y); width = [int][Math]::Round($r.Width); height = [int][Math]::Round($r.Height) } }",
	"  return @{ name = $c.Name; automationId = $c.AutomationId; controlType = $c.ControlType.ProgrammaticName; className = $c.ClassName; isEnabled = $c.IsEnabled; offscreen = [bool]$invalidRect; rect = $rectObj }",
	"}",
	"function Walk-Tree($el, [int]$depth, [int]$maxDepth, [ref]$count, [int]$maxNodes) {",
	"  if ($null -eq $el -or $count.Value -ge $maxNodes) { return $null }",
	"  $count.Value += 1",
	"  $node = Convert-El $el",
	"  if ($depth -lt $maxDepth -and $count.Value -lt $maxNodes) {",
	"    $children = @()",
	"    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker",
	"    $child = $walker.GetFirstChild($el)",
	"    while ($null -ne $child -and $count.Value -lt $maxNodes) {",
	"      $cn = Walk-Tree $child ($depth + 1) $maxDepth $count $maxNodes",
	"      if ($null -ne $cn) { $children += $cn }",
	"      $child = $walker.GetNextSibling($child)",
	"    }",
	"    $node['children'] = $children",
	"  }",
	"  return $node",
	"}",
	"function Find-Els($root, $p) {",
	"  $conds = New-Object System.Collections.Generic.List[System.Windows.Automation.Condition]",
	"  if ($p.name) { $conds.Add((New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, [string]$p.name))) }",
	"  if ($p.automationId) { $conds.Add((New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, [string]$p.automationId))) }",
	"  if ($p.controlType) {",
	"    $ctName = ([string]$p.controlType).Replace('ControlType.','')",
	"    $field = [System.Windows.Automation.ControlType].GetField($ctName, [System.Reflection.BindingFlags]'Public,Static')",
	"    if ($null -ne $field) { $conds.Add((New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $field.GetValue($null)))) }",
	"  }",
	"  if ($conds.Count -eq 0) { $cond = [System.Windows.Automation.Condition]::TrueCondition }",
	"  elseif ($conds.Count -eq 1) { $cond = $conds[0] }",
	"  else { $cond = New-Object System.Windows.Automation.AndCondition($conds.ToArray()) }",
	"  $found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)",
	"  $limit = if ($p.maxResults) { [Math]::Min(100, [int]$p.maxResults) } else { 30 }",
	"  $list = @()",
	"  for ($i = 0; $i -lt $found.Count -and $i -lt $limit; $i++) { $list += $found.Item($i) }",
	"  return $list",
	"}",
	"function Invoke-Op([string]$op, $p) {",
	"  switch ($op) {",
	"    'ping' { return @{ pong = $true } }",
	"    'windows.list' { return @{ windows = [DenteWin32]::ListWindows() } }",
	"    'windows.focus' { return @{ focused = [DenteWin32]::FocusWindow([int64]$p.hwnd) } }",
	"    'windows.minimize' { return @{ ok = [DenteWin32]::ShowWindow([IntPtr][int64]$p.hwnd, 6) } }",
	"    'windows.maximize' { return @{ ok = [DenteWin32]::ShowWindow([IntPtr][int64]$p.hwnd, 3) } }",
	"    'windows.restore' { return @{ ok = [DenteWin32]::ShowWindow([IntPtr][int64]$p.hwnd, 9) } }",
	"    'windows.move_resize' { return @{ ok = [DenteWin32]::MoveWindow([IntPtr][int64]$p.hwnd, [int]$p.x, [int]$p.y, [int]$p.width, [int]$p.height, $true) } }",
	"    'windows.close' { return @{ ok = [DenteWin32]::PostMessageW([IntPtr][int64]$p.hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) } }",
	"    'clipboard.read_text' { return @{ text = [System.Windows.Forms.Clipboard]::GetText() } }",
	"    'clipboard.write_text' { $txt = if ($null -eq $p.text) { '' } else { [string]$p.text }; if ([string]::IsNullOrEmpty($txt)) { [System.Windows.Forms.Clipboard]::Clear() } else { [System.Windows.Forms.Clipboard]::SetText($txt) }; return @{ written = $true; cleared = [string]::IsNullOrEmpty($txt) } }",
	"    'input.mouse_move' { [DenteWin32]::SetCursorPos([int]$p.x, [int]$p.y) | Out-Null; return @{ x = [int]$p.x; y = [int]$p.y } }",
	"    'input.mouse_click' {",
	"      if ($null -ne $p.x -and $null -ne $p.y) { [DenteWin32]::SetCursorPos([int]$p.x, [int]$p.y) | Out-Null }",
	"      $btn = if ($p.button) { ([string]$p.button).ToLowerInvariant() } else { 'left' }",
	"      $dn = if ($btn -eq 'right') { 0x0008 } elseif ($btn -eq 'middle') { 0x0020 } else { 0x0002 }",
	"      $up = if ($btn -eq 'right') { 0x0010 } elseif ($btn -eq 'middle') { 0x0040 } else { 0x0004 }",
	"      $clicks = if ($p.clicks) { [Math]::Min(3, [Math]::Max(1, [int]$p.clicks)) } else { 1 }",
	"      for ($i = 0; $i -lt $clicks; $i++) {",
	"        $downOk = $false",
	"        try {",
	"          if (-not [DenteWin32]::MouseBtn($dn, 0)) { throw 'SEND_INPUT_BLOCKED: mouse down rejected' }",
	"          $downOk = $true",
	"        } finally {",
	"          if ($downOk) { if (-not [DenteWin32]::MouseBtn($up, 0)) { throw 'SEND_INPUT_BLOCKED: mouse up rejected' } }",
	"        }",
	"      }",
	"      return @{ clicked = $true; button = $btn; clicks = $clicks }",
	"    }",
	"    'input.mouse_drag' {",
	"      $mouseDown = $false",
	"      try {",
	"        [DenteWin32]::SetCursorPos([int]$p.fromX, [int]$p.fromY) | Out-Null",
	"        if (-not [DenteWin32]::MouseBtn(0x0002, 0)) { throw 'SEND_INPUT_BLOCKED: mouse down rejected' }",
	"        $mouseDown = $true",
	"        $steps = 10",
	"        for ($i = 1; $i -le $steps; $i++) { $cx = [int]($p.fromX + ($p.toX - $p.fromX) * $i / $steps); $cy = [int]($p.fromY + ($p.toY - $p.fromY) * $i / $steps); [DenteWin32]::SetCursorPos($cx, $cy) | Out-Null; Start-Sleep -Milliseconds 12 }",
	"      } finally {",
	"        if ($mouseDown) { [void][DenteWin32]::MouseBtn(0x0004, 0) }",
	"      }",
	"      return @{ dragged = $true }",
	"    }",
	"    'input.scroll' {",
	"      if ($null -ne $p.x -and $null -ne $p.y) { [DenteWin32]::SetCursorPos([int]$p.x, [int]$p.y) | Out-Null }",
	"      $delta = if ($null -ne $p.deltaY) { [int]$p.deltaY } else { -120 }",
	"      if (-not [DenteWin32]::MouseBtn(0x0800, [uint32]([int64]$delta -band 0xFFFFFFFFL))) { throw 'SEND_INPUT_BLOCKED: scroll rejected' }",
	"      return @{ scrolled = $true; deltaY = $delta }",
	"    }",
	"    'input.type_text' {",
	"      $textVal = [string]$p.text",
	"      $expected = [uint32]($textVal.Length * 2)",
	"      $sent = [DenteWin32]::SendUnicodeText($textVal)",
	"      if ($sent -ne $expected) { return @{ ok = $false; code = 'SEND_INPUT_BLOCKED'; sent = $sent; expected = $expected; error = \"SendInput inserted $sent of $expected events (UIPI block or locked desktop)\" } }",
	"      return @{ typed = $true; length = $textVal.Length; sent = $sent; expected = $expected }",
	"    }",
	"    'input.press_key' {",
	"      $vk = Resolve-Vk ([string]$p.key)",
	"      $downOk = $false",
	"      try {",
	"        if (-not [DenteWin32]::SendVk($vk, $false)) { throw \"SEND_INPUT_BLOCKED: key down rejected ($($p.key))\" }",
	"        $downOk = $true",
	"      } finally {",
	"        if ($downOk) { [void][DenteWin32]::SendVk($vk, $true) }",
	"      }",
	"      return @{ pressed = [string]$p.key }",
	"    }",
	"    'input.hotkey' {",
	"      $keys = @($p.keys); $vks = @()",
	"      foreach ($k in $keys) { $vks += Resolve-Vk ([string]$k) }",
	"      $pressed = New-Object System.Collections.Generic.List[uint16]",
	"      try {",
	"        foreach ($vk in $vks) {",
	"          if (-not [DenteWin32]::SendVk($vk, $false)) { throw \"SEND_INPUT_BLOCKED: hotkey key down rejected (vk=$vk)\" }",
	"          [void]$pressed.Add($vk)",
	"        }",
	"      } finally {",
	"        for ($i = $pressed.Count - 1; $i -ge 0; $i--) { [void][DenteWin32]::SendVk($pressed[$i], $true) }",
	"      }",
	"      return @{ hotkey = $keys }",
	"    }",
	"    'ui.tree' {",
	"      $root = Get-TargetElement $p; $c = 0",
	"      $md = if ($p.maxDepth) { [Math]::Min(6, [Math]::Max(1, [int]$p.maxDepth)) } else { 3 }",
	"      $mn = if ($p.maxNodes) { [Math]::Min(250, [Math]::Max(10, [int]$p.maxNodes)) } else { 120 }",
	"      return @{ tree = (Walk-Tree $root 0 $md ([ref]$c) $mn); nodeCount = $c }",
	"    }",
	"    'ui.find' {",
	"      $root = Get-TargetElement $p; $els = Find-Els $root $p",
	"      return @{ elements = @($els | ForEach-Object { Convert-El $_ }) }",
	"    }",
	"    'ui.click_element' {",
	"      $root = Get-TargetElement $p; $els = Find-Els $root $p",
	"      if ($els.Count -eq 0) { return @{ found = $false; error = 'UI element not found' } }",
	"      $el = $els[0]; $invObj = $null",
	"      if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invObj)) { $invObj.Invoke(); return @{ found = $true; method = 'invoke'; element = (Convert-El $el) } }",
	"      $r = $el.Current.BoundingRectangle",
	"      if ($r.IsEmpty -or [double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Y) -or [double]::IsInfinity($r.Width) -or [double]::IsInfinity($r.Height) -or [double]::IsNaN($r.X) -or [double]::IsNaN($r.Y) -or [double]::IsNaN($r.Width) -or [double]::IsNaN($r.Height) -or $r.Width -le 0 -or $r.Height -le 0) { return @{ found = $true; ok = $false; offscreen = $true; error = 'UI element has empty or offscreen bounding rectangle' } }",
	"      $cx = [int][Math]::Round($r.X + $r.Width / 2); $cy = [int][Math]::Round($r.Y + $r.Height / 2)",
	"      [DenteWin32]::SetCursorPos($cx, $cy) | Out-Null",
	"      $downOk = $false",
	"      try {",
	"        if (-not [DenteWin32]::MouseBtn(0x0002, 0)) { throw 'SEND_INPUT_BLOCKED: ui element mouse down rejected' }",
	"        $downOk = $true",
	"      } finally {",
	"        if ($downOk) { if (-not [DenteWin32]::MouseBtn(0x0004, 0)) { throw 'SEND_INPUT_BLOCKED: ui element mouse up rejected' } }",
	"      }",
	"      return @{ found = $true; method = 'mouse_click'; x = $cx; y = $cy; element = (Convert-El $el) }",
	"    }",
	"    'ui.set_value' {",
	"      $root = Get-TargetElement $p; $els = Find-Els $root $p",
	"      if ($els.Count -eq 0) { return @{ found = $false; error = 'UI element not found' } }",
	"      $el = $els[0]; $vp = $null",
	"      if (-not $el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) { return @{ found = $true; ok = $false; error = 'Element does not support ValuePattern' } }",
	"      $vp.SetValue([string]$p.value); return @{ found = $true; ok = $true }",
	"    }",
	"    'ui.read_value' {",
	"      $root = Get-TargetElement $p; $els = Find-Els $root $p",
	"      if ($els.Count -eq 0) { return @{ found = $false; error = 'UI element not found' } }",
	"      $el = $els[0]; $vp = $null",
	"      if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) { return @{ found = $true; value = $vp.Current.Value } }",
	"      return @{ found = $true; value = $el.Current.Name }",
	"    }",
	"    'screen.capture' {",
	"      $screens = [System.Windows.Forms.Screen]::AllScreens",
	"      $idx = if ($null -ne $p.screenIndex) { [Math]::Max(0, [Math]::Min($screens.Length - 1, [int]$p.screenIndex)) } else { 0 }",
	"      $b = $screens[$idx].Bounds",
	"      if ($p.roi) {",
	"        $rx = [int]$p.roi.x; $ry = [int]$p.roi.y; $rw = [int]$p.roi.width; $rh = [int]$p.roi.height",
	"        if ($rx -lt 0 -or $ry -lt 0 -or $rw -lt 1 -or $rh -lt 1 -or $rw -gt $b.Width -or $rh -gt $b.Height -or ([int64]$rx + [int64]$rw) -gt [int64]$b.Width -or ([int64]$ry + [int64]$rh) -gt [int64]$b.Height) { throw 'INVALID_ROI: roi exceeds screen bounds' }",
	"        $rect = New-Object System.Drawing.Rectangle(($b.X + $rx), ($b.Y + $ry), $rw, $rh)",
	"      } else { $rect = $b }",
	"      $outPath = if ($p.outputPath) { [string]$p.outputPath } else { $capDir = if ($env:DENTE_CAPTURES_DIR) { $env:DENTE_CAPTURES_DIR } else { [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), 'dente-captures') }; [void][System.IO.Directory]::CreateDirectory($capDir); [System.IO.Path]::Combine($capDir, ('screen_w32_' + [Guid]::NewGuid().ToString('N') + '.png')) }",
	"      $outDir = [System.IO.Path]::GetDirectoryName($outPath)",
	"      if ($outDir) { [void][System.IO.Directory]::CreateDirectory($outDir) }",
	"      $tmpOut = $outPath + '.tmp'",
	"      if ([System.IO.File]::Exists($outPath) -and (([System.IO.File]::GetAttributes($outPath) -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) { throw 'SYMLINK_FORBIDDEN: outputPath is a reparse point' }",
	"      if ([System.IO.File]::Exists($tmpOut) -and (([System.IO.File]::GetAttributes($tmpOut) -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) { throw 'SYMLINK_FORBIDDEN: temp outputPath is a reparse point' }",
	"      $bmp = New-Object System.Drawing.Bitmap $rect.Width, $rect.Height",
	"      $g = [System.Drawing.Graphics]::FromImage($bmp)",
	"      try { $g.CopyFromScreen($rect.Location, [System.Drawing.Point]::Empty, $rect.Size); $bmp.Save($tmpOut, [System.Drawing.Imaging.ImageFormat]::Png); if ([System.IO.File]::Exists($outPath)) { if (([System.IO.File]::GetAttributes($outPath) -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'SYMLINK_FORBIDDEN: outputPath is a reparse point' }; [System.IO.File]::Delete($outPath) }; [System.IO.File]::Move($tmpOut, $outPath); $fi = New-Object System.IO.FileInfo($outPath); return @{ filePath = $outPath; bytes = $fi.Length; width = $rect.Width; height = $rect.Height; screenIndex = $idx } } catch { if ([System.IO.File]::Exists($tmpOut)) { [System.IO.File]::Delete($tmpOut) }; throw } finally { $g.Dispose(); $bmp.Dispose() }",
	"    }",
	"    default { throw \"Unknown op: $op\" }",
	"  }",
	"}",
	"$stdinReader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8NoBom)",
	"$stdoutWriter = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8NoBom)",
	"$stdoutWriter.AutoFlush = $true",
	"try {",
	"  while ($null -ne ($line = $stdinReader.ReadLine())) {",
	"    if ([string]::IsNullOrWhiteSpace($line)) { continue }",
	"    $reqId = ''",
	"    try {",
	"      $req = $line | ConvertFrom-Json",
	"      $reqId = [string]$req.id",
	"      $res = Invoke-Op ([string]$req.op) $req.params",
	"      $out = @{ id = $reqId; ok = $true; data = $res } | ConvertTo-Json -Depth 12 -Compress",
	"      $stdoutWriter.WriteLine($out)",
	"    } catch {",
	"      $err = @{ id = $reqId; ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Depth 4 -Compress",
	"      $stdoutWriter.WriteLine($err)",
	"    }",
	"  }",
	"} finally {",
	"  [DenteWin32]::CleanupDesktop()",
	"}",
].join("\n");

function resolveDefaultWorkerScriptDir() {
	const explicitUserData = process.env.DENTE_USER_DATA_DIR?.trim();
	if (explicitUserData) {
		return path.join(explicitUserData, "win32-worker");
	}
	const localAppData = process.env.LOCALAPPDATA?.trim();
	if (process.platform === "win32" && localAppData) {
		return path.join(localAppData, "DENTE", "win32-worker");
	}
	return path.join(os.homedir(), ".dente-desktop", "win32-worker");
}

function fileMatchesExpectedSha256(filePath, expectedBytes, expectedSha256) {
	const stat = fs.lstatSync(filePath);
	if (stat.isSymbolicLink() || !stat.isFile()) {
		throw new Error(`Refusing to execute or overwrite symlink/non-regular Win32 worker script: ${filePath}`);
	}
	if (stat.size !== expectedBytes) {
		return false;
	}
	const existingBytes = fs.readFileSync(filePath);
	const actualSha256 = crypto.createHash("sha256").update(existingBytes).digest("hex");
	return actualSha256 === expectedSha256;
}

function ensureWorkerScriptFile(targetDir = resolveDefaultWorkerScriptDir()) {
	const payload = `\uFEFF${WIN32_WORKER_SCRIPT}`;
	const payloadBytes = Buffer.from(payload, "utf8");
	const expectedBytes = payloadBytes.byteLength;
	const expectedSha256 = crypto.createHash("sha256").update(payloadBytes).digest("hex");
	const hash = expectedSha256.slice(0, 16);

	fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
	const dirStat = fs.lstatSync(targetDir);
	if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
		throw new Error(`Refusing symlink/non-directory Win32 worker directory: ${targetDir}`);
	}

	const scriptPath = path.join(targetDir, `dente-win32-worker-${hash}.ps1`);
	try {
		if (fileMatchesExpectedSha256(scriptPath, expectedBytes, expectedSha256)) {
			return scriptPath;
		}
	} catch (statErr) {
		if (statErr instanceof Error && statErr.message.includes("symlink/non-regular")) {
			throw statErr;
		}
		const code = statErr && typeof statErr === "object" && "code" in statErr ? String(statErr.code) : "";
		if (code !== "ENOENT") {
			logger.debug("Rewriting unreadable cached Win32 worker script file", {
				scriptPath,
				error: statErr instanceof Error ? statErr.message : String(statErr),
			});
		}
	}
	try {
		// PowerShell 5.1 reads .ps1 without BOM as Windows-1251; write UTF-8 BOM atomically.
		writeBufferDurableSync(scriptPath, payload, { mode: 0o600, encoding: "utf8" });
		if (!fileMatchesExpectedSha256(scriptPath, expectedBytes, expectedSha256)) {
			throw new Error(`Win32 worker script SHA-256 verification failed after write: ${scriptPath}`);
		}
	} catch (err) {
		let validExisting = false;
		try {
			validExisting = fileMatchesExpectedSha256(scriptPath, expectedBytes, expectedSha256);
		} catch (statErr) {
			logger.debug("No valid Win32 worker script present after write error", {
				scriptPath,
				error: statErr instanceof Error ? statErr.message : String(statErr),
			});
		}
		if (!validExisting) {
			throw err;
		}
	}
	return scriptPath;
}

class Win32DesktopWorker extends EventEmitter {
	constructor(options = {}) {
		super();
		this.platform = options.platform || process.platform;
		this.spawnFn = typeof options.spawnFn === "function" ? options.spawnFn : null;
		this.jobGuard = options.jobGuard || sharedProcessJobGuard;
		this.requestTimeoutMs = Number(options.requestTimeoutMs) || DEFAULT_REQUEST_TIMEOUT_MS;
		this.maxStdoutLineBytes = Math.max(4096, Number(options.maxStdoutLineBytes) || MAX_STDOUT_LINE_BYTES);
		this.child = null;
		this.stdoutListener = null;
		this.stdoutBuffer = Buffer.alloc(0);
		this.discardingOversizedLine = false;
		this.pending = new Map();
		this.seq = 0;
		this.restartTimestamps = [];
		this.startingPromise = null;
		this.restartingPromise = null;
		this.disposed = false;
	}

	isSupported() {
		return this.platform === "win32";
	}

	async ensureStartedSerialized() {
		while (this.restartingPromise || this.startingPromise) {
			await (this.restartingPromise || this.startingPromise);
		}
		if (this.child && !this.child.killed && this.child.exitCode === null) {
			return { ok: true };
		}
		let resolveStart;
		this.startingPromise = new Promise((r) => {
			resolveStart = r;
		});
		try {
			return this.ensureStarted();
		} finally {
			this.startingPromise = null;
			resolveStart();
		}
	}

	attachStdoutReader(child) {
		this.stdoutBuffer = Buffer.alloc(0);
		this.discardingOversizedLine = false;
		const onData = (chunk) => {
			if (this.child !== child) return;
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			let offset = 0;
			while (offset < buf.length) {
				const nlIdx = buf.indexOf(0x0a, offset);
				if (this.discardingOversizedLine) {
					if (nlIdx === -1) {
						return;
					}
					this.discardingOversizedLine = false;
					offset = nlIdx + 1;
					continue;
				}
				if (nlIdx === -1) {
					const tail = buf.subarray(offset);
					if (this.stdoutBuffer.length + tail.length > this.maxStdoutLineBytes) {
						this.handleOversizedStdoutLine();
						this.stdoutBuffer = Buffer.alloc(0);
						this.discardingOversizedLine = true;
						return;
					}
					this.stdoutBuffer = Buffer.concat([this.stdoutBuffer, tail]);
					return;
				}
				const segment = buf.subarray(offset, nlIdx);
				if (this.stdoutBuffer.length + segment.length > this.maxStdoutLineBytes) {
					this.handleOversizedStdoutLine();
					this.stdoutBuffer = Buffer.alloc(0);
					offset = nlIdx + 1;
					continue;
				}
				const fullLine =
					this.stdoutBuffer.length > 0
						? Buffer.concat([this.stdoutBuffer, segment])
						: segment;
				this.stdoutBuffer = Buffer.alloc(0);
				offset = nlIdx + 1;
				this.handleStdoutLine(fullLine.toString("utf8"));
			}
		};
		this.stdoutListener = onData;
		child.stdout.on("data", onData);
	}

	handleOversizedStdoutLine() {
		logger.warn("Dropped oversized JSONL stdout line from Win32 worker", {
			maxStdoutLineBytes: this.maxStdoutLineBytes,
		});
		for (const [id, entry] of this.pending.entries()) {
			clearTimeout(entry.timer);
			entry.resolve({
				ok: false,
				code: "WORKER_LINE_TOO_LARGE",
				error: `Win32 worker response exceeded ${this.maxStdoutLineBytes} bytes`,
			});
			this.pending.delete(id);
		}
	}

	ensureStarted() {
		if (this.disposed) {
			return { ok: false, code: "WORKER_DISPOSED", error: "Win32 desktop worker has been disposed." };
		}
		if (!this.isSupported()) {
			return { ok: false, code: "UNSUPPORTED_PLATFORM", error: `Win32 desktop control requires Windows (current: ${this.platform}).` };
		}
		if (this.child && !this.child.killed && this.child.exitCode === null) {
			return { ok: true };
		}

		const now = Date.now();
		this.restartTimestamps = this.restartTimestamps.filter((ts) => now - ts < RESTART_WINDOW_MS);
		if (this.restartTimestamps.length >= MAX_RESTARTS_IN_WINDOW) {
			return { ok: false, code: "WORKER_CRASH_LOOP", error: "Win32 desktop worker exceeded restart limit in window." };
		}
		this.restartTimestamps.push(now);

		let scriptPath;
		try {
			scriptPath = ensureWorkerScriptFile();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			logger.warn("Failed to materialize Win32 desktop worker script file", { error: msg });
			return { ok: false, code: "WORKER_SCRIPT_WRITE_FAILED", error: msg };
		}
		let child;
		try {
			const opts = {
				label: "dente-win32-worker",
				stdio: ["pipe", "pipe", "pipe"],
				...(this.spawnFn ? { spawnFn: this.spawnFn } : {}),
			};
			child = this.jobGuard.spawnManagedProcess(
				"powershell.exe",
				["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
				opts,
			);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			logger.warn("Failed to spawn Win32 desktop worker", { error: msg });
			return { ok: false, code: "WORKER_SPAWN_FAILED", error: msg };
		}

		this.child = child;
		this.attachStdoutReader(child);

		if (child.stderr && typeof child.stderr.on === "function") {
			child.stderr.on("data", (chunk) => {
				const text = String(chunk).trim();
				if (text) logger.warn("Win32 worker stderr", { text: text.slice(0, 400) });
			});
		}

		const failAll = (code, reason) => {
			for (const [id, entry] of this.pending.entries()) {
				clearTimeout(entry.timer);
				entry.resolve({ ok: false, code, error: reason });
				this.pending.delete(id);
			}
		};

		if (typeof child.on === "function") {
			child.on("error", (err) => {
				const msg = err instanceof Error ? err.message : String(err);
				logger.warn("Win32 desktop worker process error", { error: msg });
				if (this.child === child) {
					this.cleanupStreams();
					this.child = null;
				}
				failAll("WORKER_ERROR", msg);
			});
			child.on("exit", (code, signal) => {
				logger.info("Win32 desktop worker exited", { code, signal });
				if (this.child === child) {
					this.cleanupStreams();
					this.child = null;
				}
				failAll("WORKER_EXITED", `Win32 worker exited (code=${code ?? "null"}, signal=${signal ?? "null"})`);
			});
		}

		return { ok: true };
	}

	handleStdoutLine(line) {
		const cleaned = String(line || "").replace(/^\uFEFF+/, "").trim();
		if (!cleaned || !cleaned.startsWith("{")) return;
		let parsed;
		try {
			parsed = JSON.parse(cleaned);
		} catch (err) {
			logger.debug("Ignored non-JSON line from Win32 worker", {
				sample: cleaned.slice(0, 120),
				error: err instanceof Error ? err.message : String(err),
			});
			return;
		}
		const id = parsed && typeof parsed.id === "string" ? parsed.id : "";
		const pending = this.pending.get(id);
		if (!pending) return;
		clearTimeout(pending.timer);
		this.pending.delete(id);
		if (parsed.ok) {
			pending.resolve({ ok: true, data: parsed.data });
		} else {
			pending.resolve({ ok: false, code: "WIN32_OP_FAILED", error: String(parsed.error || "Win32 operation failed") });
		}
	}

	async call(op, params = {}, options = {}) {
		const started = await this.ensureStartedSerialized();
		if (!started.ok) return started;
		const callChild = this.child;
		if (!callChild || !callChild.stdin) {
			return { ok: false, code: "WORKER_UNAVAILABLE", error: "Win32 desktop worker stdin unavailable." };
		}

		this.seq += 1;
		const id = `w32-${Date.now()}-${this.seq}`;
		const timeoutMs = Number(options.timeoutMs) || this.requestTimeoutMs;

		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				if (this.child === callChild) {
					this.restartAfterTimeout(op, timeoutMs, callChild);
				}
				resolve({ ok: false, code: "WIN32_OP_TIMEOUT", error: `Win32 operation '${op}' timed out after ${timeoutMs}ms` });
			}, timeoutMs);
			if (typeof timer.unref === "function") timer.unref();

			this.pending.set(id, { resolve, timer });
			try {
				callChild.stdin.write(`${JSON.stringify({ id, op, params })}\n`, "utf8");
			} catch (err) {
				clearTimeout(timer);
				this.pending.delete(id);
				const msg = err instanceof Error ? err.message : String(err);
				resolve({ ok: false, code: "WORKER_WRITE_FAILED", error: msg });
			}
		});
	}

	restartAfterTimeout(op, timeoutMs, targetChild = this.child) {
		if (this.restartingPromise) {
			return this.restartingPromise;
		}
		if (!targetChild || this.child !== targetChild) {
			return Promise.resolve();
		}
		const hungChild = this.child;
		this.child = null;
		this.cleanupStreams(hungChild);

		// Unblock any queued pending calls stuck behind the hung STA thread
		for (const [pendingId, entry] of this.pending.entries()) {
			clearTimeout(entry.timer);
			this.pending.delete(pendingId);
			entry.resolve({
				ok: false,
				code: "WIN32_WORKER_RESTARTED",
				error: `Win32 STA worker restarted after '${op}' timed out (${timeoutMs}ms)`,
			});
		}

		const waitForHungExit = async () => {
			if (!hungChild) return;
			try {
				if (typeof hungChild.kill === "function") {
					hungChild.kill();
				}
			} catch (killErr) {
				logger.warn("Failed to kill hung Win32 STA worker", {
					error: killErr instanceof Error ? killErr.message : String(killErr),
				});
			}
			if (this.jobGuard && typeof this.jobGuard.terminateProcessTree === "function") {
				try {
					await this.jobGuard.terminateProcessTree(hungChild, { gracefulTimeoutMs: 250 });
				} catch (termErr) {
					logger.warn("terminateProcessTree after STA timeout failed", {
						error: termErr instanceof Error ? termErr.message : String(termErr),
					});
				}
			}
		};

		this.restartingPromise = waitForHungExit().finally(() => {
			this.restartingPromise = null;
		});
		return this.restartingPromise;
	}

	cleanupStreams(targetChild = this.child) {
		if (this.stdoutListener && targetChild?.stdout && typeof targetChild.stdout.removeListener === "function") {
			try {
				targetChild.stdout.removeListener("data", this.stdoutListener);
			} catch (err) {
				logger.debug("stdout listener removal ignored", { error: err instanceof Error ? err.message : String(err) });
			}
		}
		this.stdoutListener = null;
		this.stdoutBuffer = Buffer.alloc(0);
		this.discardingOversizedLine = false;
	}

	async dispose() {
		this.disposed = true;
		for (const [id, entry] of this.pending.entries()) {
			clearTimeout(entry.timer);
			entry.resolve({ ok: false, code: "WORKER_DISPOSED", error: "Win32 desktop worker disposed." });
			this.pending.delete(id);
		}
		this.cleanupStreams();
		const child = this.child;
		this.child = null;
		if (child) {
			await this.jobGuard.terminateProcessTree(child, { gracefulTimeoutMs: 1500 });
		}
	}
}

module.exports = {
	DEFAULT_REQUEST_TIMEOUT_MS,
	MAX_STDOUT_LINE_BYTES,
	DESKTOP_WORKER_ACCESS_MASK,
	WIN32_WORKER_SCRIPT,
	ensureWorkerScriptFile,
	Win32DesktopWorker,
};
