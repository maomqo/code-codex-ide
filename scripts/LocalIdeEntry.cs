using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

internal static class LocalIdeEntry
{
    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    private static string Quote(string value)
    {
        return "\"" + value + "\"";
    }

    [STAThread]
    private static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        try
        {
            string mode = args.Length == 0 ? "codex" : args[0];
            string plus = args.Length == 2 ? " " + Quote(args[1]) : "";
            var settings = new ProcessStartInfo
            {
                FileName = Path.Combine(root, "node.exe"),
                Arguments = Quote(Path.Combine(root, "start-local-ide.mjs")) + " " + Quote(mode) + plus,
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardError = true,
                RedirectStandardOutput = true,
                StandardErrorEncoding = Encoding.UTF8,
                StandardOutputEncoding = Encoding.UTF8
            };
            using (Process child = Process.Start(settings))
            {
                var output = child.StandardOutput.ReadToEndAsync();
                var error = child.StandardError.ReadToEndAsync();
                child.WaitForExit();
                if (child.ExitCode != 0) throw new InvalidOperationException(error.Result.Trim());
                int processId;
                if (mode != "attach" && int.TryParse(output.Result.Trim(), out processId))
                {
                    try
                    {
                        using (Process app = Process.GetProcessById(processId))
                        {
                            IntPtr window = app.MainWindowHandle;
                            if (window != IntPtr.Zero)
                            {
                                if (IsIconic(window)) ShowWindowAsync(window, 9);
                                SetForegroundWindow(window);
                            }
                        }
                    }
                    catch (ArgumentException) { }
                }
                return child.ExitCode;
            }
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Code-Codex IDE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
