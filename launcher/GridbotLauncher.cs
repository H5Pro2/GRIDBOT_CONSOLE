using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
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
    private bool hovered;
    private bool pressed;
    public LauncherButton()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
    }
    internal static GraphicsPath Rounded(RectangleF bounds, float radius)
    {
        var path = new GraphicsPath();
        float diameter = radius * 2;
        path.AddArc(bounds.X, bounds.Y, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Y, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }
    protected override void OnMouseEnter(EventArgs e) { hovered = true; base.OnMouseEnter(e); Invalidate(); }
    protected override void OnMouseLeave(EventArgs e) { hovered = pressed = false; base.OnMouseLeave(e); Invalidate(); }
    protected override void OnMouseDown(MouseEventArgs e) { pressed = e.Button == MouseButtons.Left; base.OnMouseDown(e); Invalidate(); }
    protected override void OnMouseUp(MouseEventArgs e) { pressed = false; base.OnMouseUp(e); Invalidate(); }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.Clear(Parent == null ? Color.FromArgb(15, 21, 30) : Parent.BackColor);
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        var color = !Enabled ? Color.FromArgb(22, 30, 41) : hovered ? FlatAppearance.MouseOverBackColor : BackColor;
        if (pressed && Enabled) color = ControlPaint.Dark(color, 0.1f);
        using (var shape = Rounded(new RectangleF(0.5f, 0.5f, Width - 1, Height - 1), 8f * Height / 42f))
        using (var fill = new SolidBrush(color))
        using (var border = new Pen(Enabled ? FlatAppearance.BorderColor : Color.FromArgb(37, 48, 62))) {
            e.Graphics.FillPath(fill, shape);
            e.Graphics.DrawPath(border, shape);
        }
        TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, Enabled ? ForeColor : Color.FromArgb(113, 129, 148), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        if (Focused && ShowFocusCues) {
            using (var outline = Rounded(new RectangleF(3, 3, Width - 6, Height - 6), 6f * Height / 42f))
            using (var pen = new Pen(Color.FromArgb(129, 225, 209))) e.Graphics.DrawPath(pen, outline);
        }
    }
}

public sealed class StatusPanel : Panel
{
    public Color Indicator = Color.FromArgb(144, 161, 181);
    public StatusPanel() { DoubleBuffered = true; }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using (var shape = LauncherButton.Rounded(new RectangleF(0.5f, 0.5f, Width - 1, Height - 1), 10f * Height / 66f))
        using (var fill = new SolidBrush(Color.FromArgb(20, 30, 41)))
        using (var border = new Pen(Color.FromArgb(35, 51, 65))) {
            e.Graphics.FillPath(fill, shape);
            e.Graphics.DrawPath(border, shape);
        }
        float size = Height * 0.12f;
        using (var dot = new SolidBrush(Indicator)) e.Graphics.FillEllipse(dot, Height * 0.28f, (Height - size) / 2, size, size);
    }
}

// Draw the existing grid mark as vectors so it stays sharp at every display scale.
public sealed class LauncherMark : Control
{
    public LauncherMark() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); }
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.ScaleTransform(Width / 48f, Height / 48f);
        using (var shape = LauncherButton.Rounded(new RectangleF(0.5f, 0.5f, 47, 47), 12))
        using (var fill = new SolidBrush(Color.FromArgb(24, 39, 48)))
        using (var border = new Pen(Color.FromArgb(43, 62, 70))) {
            e.Graphics.FillPath(fill, shape); e.Graphics.DrawPath(border, shape);
        }
        using (var grid = new Pen(Color.FromArgb(53, 76, 86), 1)) {
            for (int n = 12; n <= 36; n += 12) {
                e.Graphics.DrawLine(grid, n, 9, n, 39);
                e.Graphics.DrawLine(grid, 9, n, 39, n);
            }
        }
        using (var line = new Pen(Color.FromArgb(83, 211, 177), 3.5f)) {
            line.StartCap = line.EndCap = LineCap.Round; line.LineJoin = LineJoin.Round;
            e.Graphics.DrawLines(line, new[] { new PointF(10, 32), new PointF(20, 23), new PointF(28, 27), new PointF(38, 15) });
        }
        using (var dot = new SolidBrush(Color.FromArgb(172, 245, 220))) e.Graphics.FillEllipse(dot, 17.5f, 20.5f, 5, 5);
    }
}

public sealed class GridbotLauncher : Form
{
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
    private readonly HttpClient http = new HttpClient(new HttpClientHandler { UseProxy = false });
    private readonly Button start = new LauncherButton { Text = "Start" };
    private readonly Button stop = new LauncherButton { Text = "Beenden" };
    private readonly Button open = new LauncherButton { Text = "Öffnen" };
    private readonly Label status = new Label { Text = "Status wird geprüft", AutoSize = true };
    private readonly StatusPanel statusPanel = new StatusPanel();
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
        int round = 2;
        DwmSetWindowAttribute(Handle, 33, ref round, sizeof(int));
    }

    public GridbotLauncher()
    {
        SuspendLayout();
        Text = "Gridbot Console";
        AutoScaleDimensions = new SizeF(96f, 96f);
        ClientSize = new Size(440, 268);
        DoubleBuffered = true;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI", 10f);
        BackColor = Color.FromArgb(16, 22, 30);
        ForeColor = Color.FromArgb(232, 239, 247);
        var resources = typeof(GridbotLauncher).Assembly;
        Icon = new Icon(resources.GetManifestResourceStream("Gridbot.ico"));
        var logo = new LauncherMark();
        logo.SetBounds(24, 24, 48, 48);
        var title = new Label { Text = "Gridbot Console", AutoSize = true, Font = new Font("Segoe UI", 16, FontStyle.Bold), Location = new Point(86, 21) };
        var subtitle = new Label { Text = "Dein Trading. Klar im Blick.", AutoSize = true, ForeColor = Color.FromArgb(151, 165, 181), Location = new Point(88, 52) };
        statusPanel.SetBounds(24, 94, 392, 66);
        var statusCaption = new Label { Text = "CONSOLE", AutoSize = true, Font = new Font("Segoe UI", 8, FontStyle.Bold), ForeColor = Color.FromArgb(141, 158, 177), BackColor = Color.FromArgb(20, 30, 41), Location = new Point(38, 12) };
        status.Location = new Point(38, 31);
        status.Font = new Font("Segoe UI", 10, FontStyle.Bold);
        status.BackColor = Color.FromArgb(20, 30, 41);
        statusPanel.Controls.AddRange(new Control[] { statusCaption, status });
        start.SetBounds(24, 178, 160, 42);
        open.SetBounds(194, 178, 106, 42);
        stop.SetBounds(310, 178, 106, 42);
        foreach (var button in new[] { start, open, stop }) {
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderColor = Color.FromArgb(48, 63, 81);
            button.BackColor = Color.FromArgb(26, 36, 49);
            button.ForeColor = ForeColor;
            button.Cursor = Cursors.Hand;
            button.FlatAppearance.MouseOverBackColor = Color.FromArgb(38, 53, 69);
        }
        start.BackColor = Color.FromArgb(92, 216, 184);
        start.ForeColor = Color.FromArgb(7, 31, 32);
        start.Font = new Font(Font, FontStyle.Bold);
        start.FlatAppearance.BorderColor = Color.FromArgb(109, 228, 198);
        start.FlatAppearance.MouseOverBackColor = Color.FromArgb(120, 232, 203);
        stop.ForeColor = Color.FromArgb(192, 201, 214);
        var note = new Label { Text = "Offene Börsenorders bleiben beim Beenden bestehen.", AutoSize = true, Font = new Font("Segoe UI", 8.5f), ForeColor = Color.FromArgb(132, 149, 169), Location = new Point(24, 238) };
        Controls.AddRange(new Control[] { logo, title, subtitle, statusPanel, start, open, stop, note });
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
        AutoScaleDimensions = new SizeF(96f, 96f);
        ResumeLayout(true);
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
            statusPanel.Indicator = status.ForeColor;
            statusPanel.Invalidate();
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
        statusPanel.Indicator = Color.FromArgb(109, 228, 198);
        statusPanel.Invalidate();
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
