using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static class LocalDiskContextMenu
{
    private const uint FirstShellCommand = 1;
    private const uint LastShellCommand = 0x6fff;
    private const uint RenameCommand = 0x7001;

    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            return ShowMenu(Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_PATH"),
                Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_BACKGROUND") == "true",
                Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_EXTENDED") == "true");
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 2;
        }
    }

    private static int ShowMenu(string path, bool background, bool extended)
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
                    AppendMenu(menu, 0, new UIntPtr(RenameCommand), Caption("重命名", "Rename"));
                }
                var command = TrackPopupMenuEx(menu, 0x0102, point.X, point.Y, owner.Handle, IntPtr.Zero);
                PostMessage(owner.Handle, 0, IntPtr.Zero, IntPtr.Zero);
                if (command == 0) return 0;
                if (command == RenameCommand) return Rename(path, point, owner) ? 1 : 0;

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

    private static bool Rename(string path, POINT point, IWin32Window owner)
    {
        var original = Path.GetFileName(path.TrimEnd(Path.DirectorySeparatorChar));
        var directory = Path.GetDirectoryName(path.TrimEnd(Path.DirectorySeparatorChar));
        using (var dialog = new Form())
        {
            dialog.Text = Caption("重命名", "Rename");
            dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
            dialog.ShowInTaskbar = false;
            dialog.MaximizeBox = false;
            dialog.MinimizeBox = false;
            dialog.StartPosition = FormStartPosition.Manual;
            var workArea = Screen.FromPoint(new System.Drawing.Point(point.X, point.Y)).WorkingArea;
            dialog.SetBounds(Math.Max(workArea.Left, Math.Min(point.X, workArea.Right - 355)),
                Math.Max(workArea.Top, Math.Min(point.Y, workArea.Bottom - 125)), 355, 125);
            var name = new TextBox { Left = 12, Top = 12, Width = 315, Text = original };
            var apply = new Button { Left = 170, Top = 44, Text = Caption("确定", "OK"), DialogResult = DialogResult.OK };
            var cancel = new Button { Left = 252, Top = 44, Text = Caption("取消", "Cancel"), DialogResult = DialogResult.Cancel };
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
                    MessageBox.Show(owner, Caption("请输入有效的名称。", "Enter a valid name."), dialog.Text);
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

    private static string Caption(string chinese, string english)
    {
        return Environment.GetEnvironmentVariable("CODE_CODEX_CONTEXT_LANG") == "zh" ? chinese : english;
    }

    private static void Check(int result, string stage)
    {
        if (result < 0) throw new COMException(stage + " (0x" + result.ToString("X8") + ")", result);
    }

    private sealed class MenuWindow : NativeWindow, IWin32Window, IDisposable
    {
        internal IContextMenu Context;

        internal MenuWindow(POINT point)
        {
            CreateHandle(new CreateParams {
                Style = unchecked((int)0x80000000), ExStyle = 0x88,
                X = point.X, Y = point.Y, Width = 1, Height = 1
            });
            ShowWindow(Handle, 4);
            SetForegroundWindow(Handle);
        }

        protected override void WndProc(ref Message message)
        {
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

        public void Dispose() { DestroyHandle(); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X, Y; }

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
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
