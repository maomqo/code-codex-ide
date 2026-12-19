using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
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

    private static int RunNativeLauncher(string root, string[] args)
    {
        if (args.Length < 2 || (args[1] != "run" && args[1] != "attach"))
            return 2;

        // Give the launcher a hidden console so its App Server children can
        // inherit it even if their own creation flags differ by version.
        using (var child = Process.Start(new ProcessStartInfo
        {
            FileName = Path.Combine(root, "code-codex.exe"),
            Arguments = String.Join(" ", args.Skip(1).Select(arg => arg.Any(Char.IsWhiteSpace) ? Quote(arg) : arg)),
            WorkingDirectory = root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        }))
        using (var output = Console.OpenStandardOutput())
        using (var error = Console.OpenStandardError())
        {
            var copyOutput = child.StandardOutput.BaseStream.CopyToAsync(output);
            var copyError = child.StandardError.BaseStream.CopyToAsync(error);
            child.WaitForExit();
            System.Threading.Tasks.Task.WaitAll(copyOutput, copyError);
            return child.ExitCode;
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        try
        {
            string mode = args.Length == 0 ? "codex" : args[0];
            if (mode == "native")
                return RunNativeLauncher(root, args);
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
            if (mode == "watch")
            {
                settings.RedirectStandardError = false;
                settings.RedirectStandardOutput = false;
                settings.StandardErrorEncoding = null;
                settings.StandardOutputEncoding = null;
                using (Process child = Process.Start(settings)) { }
                return 0;
            }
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
            if (args.Length > 0 && args[0] == "native")
            {
                Console.Error.WriteLine(error.Message);
                return 1;
            }
            MessageBox.Show(error.Message, "Code-Codex IDE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
