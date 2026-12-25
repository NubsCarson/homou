# Screen, mouse and keys of Windows for scripts/use-app.mjs. Reads one command per line, answers each with one line.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Drawing @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  public delegate bool Each(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Mode {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device; public short Spec, Driver, Size, Extra; public int Fields, X, Y, Turn, Fixed; public short Color, Duplex, YRes, TT, Collate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Form; public short Log; public int Bits, Width, Height, Flags, Hz, A, B, C, D, E, F, G, H; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumDisplaySettings(string d, int n, ref Mode m);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int ChangeDisplaySettings(ref Mode m, int f);
  public static string Size(int w, int h) { var m = new Mode(); m.Size = (short)Marshal.SizeOf(m); EnumDisplaySettings(null, -1, ref m); m.Width = w; m.Height = h; m.Fields = 0x180000; return ChangeDisplaySettings(ref m, 0).ToString(); }
  public static string List() {
    var all = new List<string>(); var front = GetForegroundWindow();
    EnumWindows((h, l) => { if (!IsWindowVisible(h)) return true; uint p; GetWindowThreadProcessId(h, out p); Rect r; GetWindowRect(h, out r); var t = new StringBuilder(300); GetWindowText(h, t, 300); var c = new StringBuilder(300); GetClassName(h, c, 300);
      string name = ""; try { name = System.Diagnostics.Process.GetProcessById((int)p).ProcessName; } catch {}
      all.Add(string.Join("\t", name, c, t, r.L, r.T, r.R - r.L, r.B - r.T, IsIconic(h) ? 1 : 0, IsZoomed(h) ? 1 : 0, h == front ? 1 : 0)); return true; }, IntPtr.Zero);
    return string.Join("\u001e", all); }
}
'@
[void][Win]::SetProcessDPIAware()
[Console]::OutputEncoding = [Text.Encoding]::UTF8
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $what, $rest = $line -split "`t"
  # One word alone would be taken apart into letters.
  $rest = @($rest)
  $said = 'ok'
  try {
    switch ($what) {
      'size' { $said = [Win]::Size([int]$rest[0], [int]$rest[1]) }
      'list' { $said = [Win]::List() }
      'click' { [void][Win]::SetCursorPos([int]$rest[0], [int]$rest[1]); Start-Sleep -Milliseconds 150; [Win]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [Win]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) }
      'point' { [void][Win]::SetCursorPos([int]$rest[0], [int]$rest[1]) }
      'keys' { [Windows.Forms.SendKeys]::SendWait($rest[0]) }
      'shot' {
        $b = [Windows.Forms.SystemInformation]::VirtualScreen
        $p = New-Object Drawing.Bitmap $b.Width, $b.Height
        $g = [Drawing.Graphics]::FromImage($p); $g.CopyFromScreen($b.X, $b.Y, 0, 0, $p.Size); $p.Save($rest[0]); $g.Dispose(); $p.Dispose()
      }
    }
  } catch { $said = "error $($_.Exception.Message)" -replace "\s+", ' ' }
  [Console]::Out.WriteLine($said)
}
