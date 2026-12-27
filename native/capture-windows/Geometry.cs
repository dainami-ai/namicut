// Win32 supplies physical window bounds and pointer coordinates. No hooks or keyboard input.
using System;
using System.Runtime.InteropServices;

class Geometry {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
    delegate bool Visit(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int button);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out Rect rect, int size);
    static bool Bounds(IntPtr hwnd, out Rect rect) {
        if (DwmGetWindowAttribute(hwnd, 9, out rect, Marshal.SizeOf(typeof(Rect))) == 0 &&
            rect.right > rect.left && rect.bottom > rect.top) return true;
        return GetWindowRect(hwnd, out rect);
    }
    static void Main(string[] args) {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        if (args.Length == 0) {
            EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
                Rect r;
                if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || !Bounds(hwnd, out r)) return true;
                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                Console.WriteLine("{0} {1} {2} {3} {4} {5}", hwnd.ToInt64(), pid, r.left, r.top, r.right-r.left, r.bottom-r.top);
                return true;
            }, IntPtr.Zero);
            return;
        }
        // Read one sample per request. Closing the parent's pipe ends sampling immediately.
        IntPtr window = new IntPtr(long.Parse(args[0]));
        Rect region = new Rect();
        region.left = int.Parse(args[1]); region.top = int.Parse(args[2]);
        region.right = region.left + int.Parse(args[3]); region.bottom = region.top + int.Parse(args[4]);
        while (Console.ReadLine() != null) {
            Point p;
            if (window != IntPtr.Zero && (!Bounds(window, out region) || IsIconic(window))) { Console.WriteLine("-"); continue; }
            if (!GetCursorPos(out p) || p.x < region.left || p.x >= region.right || p.y < region.top || p.y >= region.bottom) {
                Console.WriteLine("-"); continue;
            }
            // Another app can cover the chosen window. Its pointer and clicks are never part of this recording.
            if (window != IntPtr.Zero && GetAncestor(WindowFromPoint(p), 2) != window) { Console.WriteLine("-"); continue; }
            Console.WriteLine("{0} {1} {2} {3} {4}", p.x-region.left, p.y-region.top,
                region.right-region.left, region.bottom-region.top, GetAsyncKeyState(1) < 0 ? 1 : 0);
        }
    }
}
