using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace NarvaloApp;

public sealed class MainForm : Form
{
    private readonly Process _server;
    private readonly int _port;
    private readonly WebView2 _web = new() { Dock = DockStyle.Fill };
    private readonly Label _loading = new()
    {
        Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
        Text = "Chargement de Narvalo…", ForeColor = Color.FromArgb(238, 244, 250), BackColor = Color.FromArgb(10, 14, 19),
        Font = new Font("Segoe UI", 13f),
    };

    public MainForm(Process server, int port)
    {
        _server = server;
        _port = port;
        Text = "Narvalo · Dashboard Satisfactory";
        Width = 1500; Height = 940; MinimumSize = new Size(1080, 680);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(10, 14, 19);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        Controls.Add(_loading);
        Controls.Add(_web);
        _loading.BringToFront();
        Load += async (_, _) => await InitAsync();
        FormClosing += (_, _) =>
        {
            if (_server != null && !_server.HasExited) { try { _server.Kill(true); } catch { } }
        };
    }

    private async Task InitAsync()
    {
        try
        {
            string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NarvaloDashboard", "WebView2-" + _port);
            Directory.CreateDirectory(dataDir);
            var env = await CoreWebView2Environment.CreateAsync(null, dataDir);
            await _web.EnsureCoreWebView2Async(env);
            _web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            _web.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            _web.CoreWebView2.NewWindowRequested += (s, e) => { e.Handled = true; };
            string origin = $"http://localhost:{_port}/";
            _web.CoreWebView2.NavigationStarting += (s, e) => { if (!e.Uri.StartsWith(origin, StringComparison.OrdinalIgnoreCase)) e.Cancel = true; };
            _web.Source = new Uri(origin);
            _web.Visible = true;
            _loading.Visible = false;
        }
        catch (WebView2RuntimeNotFoundException)
        {
            _loading.Text = "Le composant WebView2 de Microsoft Edge est requis.\nInstallez « Microsoft Edge WebView2 Runtime » puis relancez l'application.";
        }
        catch (Exception ex)
        {
            _loading.Text = "Impossible d'ouvrir la fenêtre du dashboard :\n" + ex.Message;
        }
    }
}
