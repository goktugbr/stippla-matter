<#
  Açılışı görünmeyen ayrı bir masaüstünde ölçer: pencere ilk göründüğü anda boyutu ve rengi doğru mu? SPDX-License-Identifier: GPL-3.0-or-later
  .\scripts\startup.ps1 -Exe <yol> -Out <klasör> [-Runs 3] [-Window "-1020,60,960,900"]
  Görünmesinden 3 sn sonrasına kadar (en çok -Ms) ölçer; süreç erken kapanırsa çıkış kodunu yazar. Her değişikliği yazar, görünür kareleri PNG olarak kaydeder; yalnız kendi açtığı süreci kapatır.
#>
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Out, [int]$Runs = 3, [string]$Window = '-1020,60,960,900', [int]$Ms = 12000, [int]$Gap = 800)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class StartupProbe {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr d);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr d, Each e, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, int f);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string a, StringBuilder c, IntPtr p, IntPtr t, bool i, int f, IntPtr e, string d, ref SI s, out PI o);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr p, out uint code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  static IntPtr desk;
  public static int Pid;
  public static List<string> Run(string exe, string name, string outDir, int run, int ms) {
    var log = new List<string>(); Exception err = null;
    var th = new Thread(() => { try { Go(exe, name, outDir, run, ms, log); } catch (Exception e) { err = e; } }); th.Start(); th.Join();
    if (err != null) throw err; return log;
  }
  static void Go(string exe, string name, string outDir, int run, int ms, List<string> log) {
    desk = CreateDesktopW(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero); if (desk == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
    if (!SetThreadDesktop(desk)) throw new System.ComponentModel.Win32Exception(); SetThreadDpiAwarenessContext(new IntPtr(-4));
    var s = new SI(); s.cb = Marshal.SizeOf(typeof(SI)); s.desktop = "winsta0\\" + name; PI o;
    if (!CreateProcessW(exe, new StringBuilder("\"" + exe + "\""), IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref s, out o)) throw new System.ComponentModel.Win32Exception();
    Pid = o.pid; var sw = Stopwatch.StartNew(); string last = ""; int n = 0; long first = -1;
    while (sw.ElapsedMilliseconds < ms && (first < 0 || sw.ElapsedMilliseconds < first + 3000)) {
      if (WaitForSingleObject(o.p, 0) == 0) { uint code; GetExitCodeProcess(o.p, out code); log.Add(run + "  " + sw.ElapsedMilliseconds + " ms  süreç kapandı, kod " + code); Pid = 0; return; }
      IntPtr w = IntPtr.Zero; EnumDesktopWindows(desk, (h, l) => { int p; GetWindowThreadProcessId(h, out p); var t = new StringBuilder(80); GetWindowTextW(h, t, 80); if (p == o.pid && t.ToString().StartsWith("Stippla")) { w = h; return false; } return true; }, IntPtr.Zero);
      if (w != IntPtr.Zero) {
        RECT r; GetWindowRect(w, out r); int c; DwmGetWindowAttribute(w, 14, out c, 4); bool on = IsWindowVisible(w) && c == 0; long at = sw.ElapsedMilliseconds; string color = ""; if (on && first < 0) first = at;
        int W = r.r - r.l, H = r.b - r.t;
        if (on && W > 0 && H > 0) using (var b = new Bitmap(W, H)) {
          using (var g = Graphics.FromImage(b)) { var dc = g.GetHdc(); PrintWindow(w, dc, 2); g.ReleaseHdc(dc); }
          double sum = 0; int k = 0; for (int y = 10; y < H - 10; y += 40) for (int x = 10; x < W - 10; x += 40) { sum += b.GetPixel(x, y).GetBrightness(); k++; }
          color = " parlaklık " + Math.Round(sum / Math.Max(k, 1), 2).ToString("0.00");
          string now0 = r.l + "," + r.t + " " + W + "x" + H + color; if (now0 != last && n < 12) b.Save(System.IO.Path.Combine(outDir, "acilis" + run + "-" + (++n) + "-" + at + "ms.png"));
        }
        string now = r.l + "," + r.t + " " + W + "x" + H + color; if (!on) now += IsWindowVisible(w) ? " perdeli" : " gizli";
        if (now != last) { log.Add(run + "  " + at + " ms  " + now); last = now; }
      }
      Thread.Sleep(5);
    }
  }
  public static void End() { if (desk != IntPtr.Zero) { CloseDesktop(desk); desk = IntPtr.Zero; } }
}
'@
New-Item -ItemType Directory -Force $Out | Out-Null; $Out = (Resolve-Path $Out).Path; $env:STIPPLA_WINDOW = $Window
for ($i = 1; $i -le $Runs; $i++) {
    try { [StartupProbe]::Run((Resolve-Path $Exe).Path, "StipplaStart$PID-$i", $Out, $i, $Ms) | Tee-Object -FilePath (Join-Path $Out 'acilis.txt') -Append }
    finally { if ([StartupProbe]::Pid) { taskkill /PID ([StartupProbe]::Pid) /T /F 2>$null | Out-Null }; [StartupProbe]::End() }
    Start-Sleep -Milliseconds $Gap
}
