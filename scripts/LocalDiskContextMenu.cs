using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class LocalDiskContextMenu
{
    private const uint FirstShellCommand = 1;
    private const uint LastShellCommand = 0x6fff;
    private const uint RenameCommand = 0x7001;

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (args.Length == 1 && args[0] == "--worker") return RunWorker();
        try
        {
            return ShowMenu(Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_PATH"),
                Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_BACKGROUND") == "true",
                Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_EXTENDED") == "true",
                Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_LANG") == "zh", 0);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 2;
        }
    }

    private static int RunWorker()
    {
        // Initialize the windowing runtime while the disk service starts.
        Application.OleRequired();
        using (var window = new MenuWindow(new POINT())) { }
        Console.WriteLine("ready");
        string request;
        while ((request = Console.ReadLine()) != null)
        {
            try
            {
                var fields = request.Split('\t');
                var path = Encoding.UTF8.GetString(Convert.FromBase64String(fields[0]));
                var caller = UInt32.Parse(fields[4]);
                var result = 0;
                Exception failure = null;
                // Give each native menu its own input queue. The previous
                // modal loop can leave activation messages queued on its STA.
                var menuThread = new Thread(delegate() {
                    try
                    {
                        Application.OleRequired();
                        result = ShowMenu(path, fields[1] == "1", fields[2] == "1", fields[3] == "zh", caller);
                    }
                    catch (Exception error) { failure = error; }
                });
                menuThread.SetApartmentState(ApartmentState.STA);
                menuThread.Start();
                menuThread.Join();
                if (failure != null) throw failure;
                Console.WriteLine(result);
            }
            catch (Exception error)
            {
                Console.WriteLine("error:" + Convert.ToBase64String(Encoding.UTF8.GetBytes(error.Message)));
            }
        }
        return 0;
    }

    private static int ShowMenu(string path, bool background, bool extended, bool chinese, uint caller)
    {
        if (String.IsNullOrEmpty(path)) throw new ArgumentException("A file or folder is required.");
        POINT point;
        if (!GetCursorPos(out point)) throw new Win32Exception();
        using (var owner = new MenuWindow(point))
        {
            var menu = CreatePopupMenu();
            IntPtr item = IntPtr.Zero;
            IShellFolder parent = null;
            object handler = null;
            object folder = null;
            try
            {
                if (menu == IntPtr.Zero) throw new Win32Exception();
                var folderId = typeof(IShellFolder).GUID;
                IntPtr child;
                Check(SHParseDisplayName(path, IntPtr.Zero, out item, 0, IntPtr.Zero), "Find the selected item");
                Check(SHBindToParent(item, ref folderId, out parent, out child), "Open the item's parent folder");
                var menuId = typeof(IContextMenu).GUID;
                if (background)
                {
                    Check(parent.BindToObject(child, IntPtr.Zero, ref folderId, out folder), "Open the selected folder");
                    Check(((IShellFolder)folder).CreateViewObject(owner.Handle, ref menuId, out handler), "Create the folder background menu");
                }
                else
                {
                    Check(parent.GetUIObjectOf(owner.Handle, 1, new[] { child }, ref menuId, IntPtr.Zero, out handler), "Create the item menu");
                }
                var context = (IContextMenu)handler;
                owner.Context = context;
                Check(context.QueryContextMenu(menu, 0, FirstShellCommand, LastShellCommand, extended ? 0x100u : 0u), "Populate the menu");

                if (!background && !String.Equals(Path.GetPathRoot(path), path, StringComparison.OrdinalIgnoreCase))
                {
                    AppendMenu(menu, 0x800, UIntPtr.Zero, null);
                    AppendMenu(menu, 0, new UIntPtr(RenameCommand), chinese ? "重命名" : "Rename");
                }
                var command = owner.Track(menu, point, caller);
                if (command == 0) return 0;
                if (command == RenameCommand) return Rename(path, point, owner, chinese) ? 1 : 0;

                var invoke = new CommandInfo {
                    Size = Marshal.SizeOf(typeof(CommandInfo)),
                    Mask = 0x20004000,
                    Owner = owner.Handle,
                    Verb = new IntPtr(command - FirstShellCommand),
                    UnicodeVerb = new IntPtr(command - FirstShellCommand),
                    Show = 1,
                    Point = point
                };
                Marshal.ThrowExceptionForHR(context.InvokeCommand(ref invoke));
                return 1;
            }
            finally
            {
                owner.Context = null;
                if (menu != IntPtr.Zero) DestroyMenu(menu);
                if (handler != null) Marshal.ReleaseComObject(handler);
                if (folder != null) Marshal.ReleaseComObject(folder);
                if (parent != null) Marshal.ReleaseComObject(parent);
                if (item != IntPtr.Zero) Marshal.FreeCoTaskMem(item);
            }
        }
    }

    private static bool Rename(string path, POINT point, IWin32Window owner, bool chinese)
    {
        var original = Path.GetFileName(path.TrimEnd(Path.DirectorySeparatorChar));
        var directory = Path.GetDirectoryName(path.TrimEnd(Path.DirectorySeparatorChar));
        using (var dialog = new Form())
        {
            dialog.Text = chinese ? "重命名" : "Rename";
            dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
            dialog.ShowInTaskbar = false;
            dialog.MaximizeBox = false;
            dialog.MinimizeBox = false;
            dialog.StartPosition = FormStartPosition.Manual;
            var workArea = Screen.FromPoint(new System.Drawing.Point(point.X, point.Y)).WorkingArea;
            dialog.SetBounds(Math.Max(workArea.Left, Math.Min(point.X, workArea.Right - 355)),
                Math.Max(workArea.Top, Math.Min(point.Y, workArea.Bottom - 125)), 355, 125);
            var name = new TextBox { Left = 12, Top = 12, Width = 315, Text = original };
            var apply = new Button { Left = 170, Top = 44, Text = chinese ? "确定" : "OK", DialogResult = DialogResult.OK };
            var cancel = new Button { Left = 252, Top = 44, Text = chinese ? "取消" : "Cancel", DialogResult = DialogResult.Cancel };
            dialog.Controls.AddRange(new Control[] { name, apply, cancel });
            dialog.AcceptButton = apply;
            dialog.CancelButton = cancel;
            dialog.Shown += delegate { name.SelectAll(); };
            while (dialog.ShowDialog(owner) == DialogResult.OK)
            {
                var updated = name.Text.Trim();
                if (updated == original) return false;
                if (updated.Length == 0 || updated == "." || updated == ".." || updated.EndsWith(".") ||
                    updated.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                {
                    MessageBox.Show(owner, chinese ? "请输入有效的名称。" : "Enter a valid name.", dialog.Text);
                    continue;
                }
                try
                {
                    var destination = Path.Combine(directory, updated);
                    if (Directory.Exists(path)) Directory.Move(path, destination);
                    else File.Move(path, destination);
                    return true;
                }
                catch (IOException error) { MessageBox.Show(owner, error.Message, dialog.Text); }
                catch (UnauthorizedAccessException error) { MessageBox.Show(owner, error.Message, dialog.Text); }
            }
        }
        return false;
    }

    private static void Check(int result, string stage)
    {
        if (result < 0) throw new COMException(stage + " (0x" + result.ToString("X8") + ")", result);
    }

    private sealed class MenuWindow : NativeWindow, IWin32Window, IDisposable
    {
        private const int WmActivateApp = 0x001c;
        private const int WmTimer = 0x0113;
        private const int WmCancelPopup = 0x8001;
        private const int WhMouseLowLevel = 14;
        private static readonly IntPtr PerMonitorDpiAware = new IntPtr(-3);
        private const uint TpmRightButton = 0x0002;
        private const uint TpmReturnCmd = 0x0100;
        private bool tracking;
        private IntPtr previousForeground;
        private IntPtr trackingForeground;
        private readonly uint processId = GetCurrentProcessId();
        internal IContextMenu Context;

        internal MenuWindow(POINT point)
        {
            CreateHandle(new CreateParams {
                Style = unchecked((int)0x80000000), ExStyle = 0x88,
                X = point.X, Y = point.Y, Width = 1, Height = 1
            });
        }

        internal uint Track(IntPtr menu, POINT point, uint caller)
        {
            // Shell extensions may take time to populate the menu. Acquire
            // foreground ownership just before tracking, while Codex is active.
            var foreground = GetForegroundWindow();
            uint foregroundProcess;
            var foregroundThread = GetWindowThreadProcessId(foreground, out foregroundProcess);
            if (caller != 0 && foregroundProcess != caller) return 0;
            ShowWindow(Handle, 4); // SW_SHOWNOACTIVATE
            SetForegroundWindow(Handle);
            if (GetForegroundWindow() != Handle && foregroundThread != 0)
            {
                var thread = GetCurrentThreadId();
                if (AttachThreadInput(thread, foregroundThread, true))
                {
                    try
                    {
                        if (GetForegroundWindow() == foreground) SetForegroundWindow(Handle);
                    }
                    finally { AttachThreadInput(thread, foregroundThread, false); }
                }
            }
            previousForeground = foreground;
            trackingForeground = GetForegroundWindow();

            tracking = true;
            // The popup can remain modal without foreground ownership on some
            // desktop configurations. Dismiss it on a real outside mouse press.
            MouseHook callback = OnMouse;
            var hook = SetWindowsHookEx(WhMouseLowLevel, callback, GetModuleHandle(null), 0);
            var timer = SetTimer(Handle, new UIntPtr(1), 80, IntPtr.Zero);
            try { return TrackPopupMenuEx(menu, TpmRightButton | TpmReturnCmd, point.X, point.Y, Handle, IntPtr.Zero); }
            finally
            {
                tracking = false;
                if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
                GC.KeepAlive(callback);
                if (timer != UIntPtr.Zero) KillTimer(Handle, timer);
                PostMessage(Handle, 0, IntPtr.Zero, IntPtr.Zero);
            }
        }

        private IntPtr OnMouse(int code, IntPtr message, IntPtr info)
        {
            if (tracking && code >= 0)
            {
                var button = message.ToInt64();
                if (button == 0x0201 || button == 0x0204 || button == 0x0207 || button == 0x020b)
                {
                    var point = (POINT)Marshal.PtrToStructure(info, typeof(POINT));
                    if (IsOutsidePopup(point)) PostMessage(Handle, WmCancelPopup, IntPtr.Zero, IntPtr.Zero);
                }
            }
            return CallNextHookEx(IntPtr.Zero, code, message, info);
        }

        private static bool IsOutsidePopup(POINT point)
        {
            // The mouse hook already supplies physical coordinates. Read menu
            // bounds in the same scale, including any open native submenus.
            var previousDpi = SetThreadDpiAwarenessContext(PerMonitorDpiAware);
            if (previousDpi == IntPtr.Zero) return false;
            try
            {
                bool found = false;
                bool inside = false;
                var className = new StringBuilder(32);
                EnumThreadWindows(GetCurrentThreadId(), delegate(IntPtr window, IntPtr data)
                {
                    RECT bounds;
                    if (!IsWindowVisible(window) || GetClassName(window, className, className.Capacity) == 0 ||
                        className.ToString() != "#32768" || !GetWindowRect(window, out bounds)) return true;
                    found = true;
                    inside = point.X >= bounds.Left && point.X < bounds.Right &&
                        point.Y >= bounds.Top && point.Y < bounds.Bottom;
                    return !inside;
                }, IntPtr.Zero);
                return found && !inside;
            }
            finally { SetThreadDpiAwarenessContext(previousDpi); }
        }

        protected override void WndProc(ref Message message)
        {
            if (tracking && (message.Msg == WmCancelPopup ||
                (message.Msg == WmActivateApp && message.WParam == IntPtr.Zero))) EndMenu();
            if (tracking && message.Msg == WmTimer && message.WParam == new IntPtr(1))
            {
                var foreground = GetForegroundWindow();
                uint foregroundProcess;
                if (foreground != IntPtr.Zero && foreground != trackingForeground &&
                    GetWindowThreadProcessId(foreground, out foregroundProcess) != 0 &&
                    foregroundProcess != processId) EndMenu();
                return;
            }
            if (message.Msg == 0x117 || message.Msg == 0x2b || message.Msg == 0x2c || message.Msg == 0x120)
            {
                var third = Context as IContextMenu3;
                IntPtr result;
                if (third != null && third.HandleMenuMsg2((uint)message.Msg, message.WParam, message.LParam, out result) == 0)
                {
                    message.Result = result;
                    return;
                }
                var second = Context as IContextMenu2;
                if (message.Msg != 0x120 && second != null && second.HandleMenuMsg((uint)message.Msg, message.WParam, message.LParam) == 0)
                    return;
            }
            base.WndProc(ref message);
        }

        public void Dispose()
        {
            if (previousForeground != IntPtr.Zero && GetForegroundWindow() == Handle)
                SetForegroundWindow(previousForeground);
            DestroyHandle();
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }
    private delegate IntPtr MouseHook(int code, IntPtr message, IntPtr info);
    private delegate bool WindowVisitor(IntPtr window, IntPtr data);

    [StructLayout(LayoutKind.Sequential)]
    private struct CommandInfo
    {
        public int Size;
        public uint Mask;
        public IntPtr Owner, Verb, Parameters, Directory;
        public int Show;
        public uint HotKey;
        public IntPtr Icon, Title, UnicodeVerb, UnicodeParameters, UnicodeDirectory, UnicodeTitle;
        public POINT Point;
    }

    [ComImport, Guid("000214E6-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellFolder
    {
        void ParseDisplayName();
        void EnumObjects();
        [PreserveSig] int BindToObject(IntPtr child, IntPtr bindContext, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object result);
        void BindToStorage();
        void CompareIDs();
        [PreserveSig] int CreateViewObject(IntPtr owner, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object result);
        void GetAttributesOf();
        [PreserveSig] int GetUIObjectOf(IntPtr owner, uint count, [In, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 1)] IntPtr[] children,
            ref Guid iid, IntPtr reserved, [MarshalAs(UnmanagedType.Interface)] out object result);
    }

    [ComImport, Guid("000214E4-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IContextMenu
    {
        [PreserveSig] int QueryContextMenu(IntPtr menu, uint index, uint first, uint last, uint flags);
        [PreserveSig] int InvokeCommand(ref CommandInfo command);
        void GetCommandString();
    }

    [ComImport, Guid("000214F4-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IContextMenu2
    {
        void QueryContextMenu();
        void InvokeCommand();
        void GetCommandString();
        [PreserveSig] int HandleMenuMsg(uint message, IntPtr wParam, IntPtr lParam);
    }

    [ComImport, Guid("BCFCE0A0-EC17-11D0-8D10-00A0C90F2719"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IContextMenu3
    {
        void QueryContextMenu();
        void InvokeCommand();
        void GetCommandString();
        void HandleMenuMsg();
        [PreserveSig] int HandleMenuMsg2(uint message, IntPtr wParam, IntPtr lParam, out IntPtr result);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHParseDisplayName(string path, IntPtr bindContext, out IntPtr item, uint attributes, IntPtr returnedAttributes);
    [DllImport("shell32.dll")]
    private static extern int SHBindToParent(IntPtr item, ref Guid iid, out IShellFolder parent, out IntPtr child);
    [DllImport("user32.dll")] private static extern IntPtr CreatePopupMenu();
    [DllImport("user32.dll")] private static extern bool DestroyMenu(IntPtr menu);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool AppendMenu(IntPtr menu, uint flags, UIntPtr id, string caption);
    [DllImport("user32.dll")] private static extern uint TrackPopupMenuEx(IntPtr menu, uint flags, int x, int y, IntPtr owner, IntPtr parameters);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out POINT point);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint thread, uint other, bool attach);
    [DllImport("user32.dll")] private static extern bool EndMenu();
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread, WindowVisitor callback, IntPtr data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out RECT bounds);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr SetWindowsHookEx(int hook, MouseHook callback, IntPtr module, uint thread);
    [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr info);
    [DllImport("user32.dll")] private static extern UIntPtr SetTimer(IntPtr window, UIntPtr id, uint milliseconds, IntPtr callback);
    [DllImport("user32.dll")] private static extern bool KillTimer(IntPtr window, UIntPtr id);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] private static extern uint GetCurrentProcessId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string module);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
