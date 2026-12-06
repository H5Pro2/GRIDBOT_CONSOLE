using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Runtime.InteropServices;

public sealed class LauncherButton : Button
{
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (!Enabled) {
            using (var fill = new SolidBrush(Color.FromArgb(22, 30, 41))) e.Graphics.FillRectangle(fill, 1, 1, Width - 2, Height - 2);
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, Color.FromArgb(117, 132, 150), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        }
    }
}

public sealed class GridbotLauncher : Form
{
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
    private readonly HttpClient http = new HttpClient(new HttpClientHandler { UseProxy = false });
    private readonly Button start = new LauncherButton { Text = "Starten" };
    private readonly Button stop = new LauncherButton { Text = "Beenden" };
    private readonly Button open = new LauncherButton { Text = "Öffnen" };
    private readonly Label status = new Label { Text = "Status wird geprüft", AutoSize = true };
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 2000 };
    private readonly object logLock = new object();
    private bool busy;
    private bool polling;
    private bool running;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int dark = 1;
        DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
    }

    public GridbotLauncher()
    {
        Text = "Gridbot Console";
        ClientSize = new Size(410, 204);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI", 9.5f);
        BackColor = Color.FromArgb(15, 21, 30);
        ForeColor = Color.FromArgb(232, 239, 247);
        var resources = typeof(GridbotLauncher).Assembly;
        Icon = new Icon(resources.GetManifestResourceStream("Gridbot.ico"));
        var logo = new PictureBox { Image = Image.FromStream(resources.GetManifestResourceStream("Gridbot.png")), SizeMode = PictureBoxSizeMode.Zoom };
        logo.SetBounds(20, 20, 48, 48);
        var title = new Label { Text = "Gridbot Console", AutoSize = true, Font = new Font("Segoe UI", 14, FontStyle.Bold), Location = new Point(80, 19) };
        var subtitle = new Label { Text = "Deine Grid-Trading-Konsole", AutoSize = true, ForeColor = Color.FromArgb(144, 161, 181), Location = new Point(82, 47) };
        status.Location = new Point(20, 88);
        start.SetBounds(20, 121, 116, 36);
        open.SetBounds(147, 121, 116, 36);
        stop.SetBounds(274, 121, 116, 36);
        foreach (var button in new[] { start, open, stop }) {
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderColor = Color.FromArgb(48, 63, 81);
            button.BackColor = Color.FromArgb(26, 36, 49);
            button.ForeColor = ForeColor;
            button.Cursor = Cursors.Hand;
            button.FlatAppearance.MouseOverBackColor = Color.FromArgb(38, 53, 69);
        }
        start.BackColor = Color.FromArgb(25, 99, 79);
        start.FlatAppearance.BorderColor = Color.FromArgb(48, 166, 131);
        start.FlatAppearance.MouseOverBackColor = Color.FromArgb(29, 122, 96);
        stop.ForeColor = Color.FromArgb(245, 161, 161);
        var note = new Label { Text = "Offene Börsenorders bleiben beim Beenden bestehen.", AutoSize = true, Font = new Font("Segoe UI", 8.5f), ForeColor = Color.FromArgb(144, 161, 181), Location = new Point(20, 176) };
        Controls.AddRange(new Control[] { logo, title, subtitle, status, start, open, stop, note });
        start.Enabled = open.Enabled = stop.Enabled = false;
        start.Click += async (sender, args) => await StartConsole();
        stop.Click += async (sender, args) => await StopConsole();
        open.Click += (sender, args) => OpenBrowser();
        timer.Tick += async (sender, args) => await RefreshStatus();
        Shown += async (sender, args) => { await RefreshStatus(); timer.Start(); };
        FormClosing += async (sender, args) => {
            if (busy) { args.Cancel = true; return; }
            if (running) {
                args.Cancel = true;
                await StopConsole();
                if (!running && !PortBusy(5173) && !PortBusy(5174)) Close();
            }
        };
        FormClosed += (sender, args) => { timer.Stop(); timer.Dispose(); http.Dispose(); };
    }

    private string ProjectId()
    {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(root.ToLowerInvariant()))).Replace("-", "").ToLowerInvariant();
    }

    private static bool PortBusy(int port)
    {
        foreach (var endpoint in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners())
            if (endpoint.Port == port) return true;
        return false;
    }

    private async Task<bool> IsOurServer()
    {
        try {
            using (var timeout = new CancellationTokenSource(1500))
            using (var response = await http.GetAsync("http://127.0.0.1:5174/api/health", timeout.Token)) {
                if (!response.IsSuccessStatusCode) return false;
                var data = new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string, object>>(await response.Content.ReadAsStringAsync());
                return data.ContainsKey("application") && (string)data["application"] == "Gridbot Console"
                    && data.ContainsKey("project") && (string)data["project"] == ProjectId();
            }
        } catch { return false; }
    }

    private async Task RefreshStatus()
    {
        if (busy || polling || IsDisposed) return;
        polling = true;
        try {
            bool ours = await IsOurServer();
            if (IsDisposed || busy) return;
            running = ours;
            bool occupied = PortBusy(5173) || PortBusy(5174);
            status.Text = ours ? "Läuft" : occupied ? "Port belegt / Server nicht erkannt" : "Beendet";
            status.ForeColor = ours ? Color.FromArgb(79, 211, 165) : occupied ? Color.FromArgb(245, 161, 161) : Color.FromArgb(144, 161, 181);
            start.Enabled = !occupied;
            stop.Enabled = ours;
            open.Enabled = ours && PortBusy(5173);
        } finally { polling = false; }
    }

    private void SetBusy(string message)
    {
        busy = true;
        start.Enabled = stop.Enabled = open.Enabled = false;
        status.Text = message;
        status.ForeColor = Color.FromArgb(144, 161, 181);
    }

    private void OpenBrowser()
    {
        try { Process.Start(new ProcessStartInfo("http://127.0.0.1:5173/") { UseShellExecute = true }); }
        catch (Exception error) { MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }

    private void Log(object sender, DataReceivedEventArgs args)
    {
        if (args.Data == null) return;
        try { lock (logLock) File.AppendAllText(Path.Combine(root, "gridbot-launcher.log"), args.Data + Environment.NewLine); }
        catch { /* Logging must not interrupt the running server. */ }
    }

    private async Task StartConsole()
    {
        SetBusy("Startet …");
        try {
            if (await IsOurServer()) { OpenBrowser(); return; }
            if (PortBusy(5173) || PortBusy(5174)) throw new InvalidOperationException("Port 5173 oder 5174 ist belegt. Es wird kein zweiter Server gestartet.");
            if (!File.Exists(Path.Combine(root, "scripts", "dev.mjs")) || !File.Exists(Path.Combine(root, "node_modules", "vite", "bin", "vite.js")))
                throw new InvalidOperationException("Die EXE muss im Projektordner liegen. Die Projektabhängigkeiten müssen installiert sein (npm install).");
            string node = null;
            foreach (var directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator)) {
                var candidate = Path.Combine(directory.Trim('"'), "node.exe");
                if (File.Exists(candidate)) { node = candidate; break; }
            }
            if (node == null) throw new InvalidOperationException("Node.js wurde nicht im PATH gefunden.");
            var process = new Process { StartInfo = new ProcessStartInfo(node, "scripts/dev.mjs") {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden, RedirectStandardOutput = true, RedirectStandardError = true
            }};
            process.StartInfo.EnvironmentVariables["PORT"] = "5174";
            process.OutputDataReceived += Log;
            process.ErrorDataReceived += Log;
            process.Start(); process.BeginOutputReadLine(); process.BeginErrorReadLine();
            for (int attempt = 0; attempt < 40; attempt++) {
                await Task.Delay(500);
                if (await IsOurServer() && PortBusy(5173)) { OpenBrowser(); return; }
                if (process.HasExited) throw new InvalidOperationException("Der Start wurde abgebrochen. Details stehen in gridbot-launcher.log.");
            }
            throw new InvalidOperationException("Der Start dauert länger als erwartet. Status und gridbot-launcher.log prüfen; kein weiterer Server wurde gestartet.");
        } catch (Exception error) { MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error); }
        finally { busy = false; }
        await RefreshStatus();
    }

    private async Task StopConsole()
    {
        if (MessageBox.Show(this, "Gridbot Console beenden? Die Überwachung stoppt. Offene Börsenorders bleiben bestehen.", Text,
            MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        SetBusy("Wird beendet …");
        try {
            if (!await IsOurServer()) throw new InvalidOperationException("Der Server gehört nicht zu diesem Projekt oder ist nicht erreichbar. Es wird kein Prozess beendet.");
            using (var request = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:5174/api/shutdown")) {
                request.Headers.Add("Origin", "http://127.0.0.1:5174");
                request.Headers.Add("X-Gridbot-Shutdown", "confirm");
                using (var response = await http.SendAsync(request)) response.EnsureSuccessStatusCode();
            }
            for (int attempt = 0; attempt < 40 && (PortBusy(5173) || PortBusy(5174)); attempt++) await Task.Delay(500);
            if (PortBusy(5173) || PortBusy(5174)) throw new InvalidOperationException("Ein Port ist noch belegt. Es werden keine Prozesse zwangsweise beendet.");
        } catch (Exception error) { MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error); }
        finally { busy = false; }
        await RefreshStatus();
    }

    [STAThread]
    public static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool first;
        using (var mutex = new Mutex(true, "Local\\GridbotConsoleLauncher", out first)) {
            if (!first) { MessageBox.Show("Das Startfenster ist bereits geöffnet.", "Gridbot Console"); return; }
            Application.Run(new GridbotLauncher());
        }
    }
}
